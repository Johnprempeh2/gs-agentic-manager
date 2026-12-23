import Foundation
import Observation
import SwiftUI

// Email on a task: what a client wrote, whether each answer went out, and a
// reply sent by a person. An agent that may not send email by itself writes
// its answer in the task; this is where a person checks and sends it.
// Shapes follow packages/shared/src/types/email.ts.

struct TaskEmailThread: Decodable, Equatable, Sendable {
    struct Message: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let providerMessageId: String
        /// `inbound` or `outbound`.
        let direction: String
        let from: String
        var to: [String]? = nil
        var cc: [String]? = nil
        var replyTo: [String]? = nil
        let text: String
        var commentId: String? = nil
        let timestamp: Date

        var isInbound: Bool { direction == "inbound" }

        /// Who a reply goes to, as the server works it out (`emailReplyRecipients`).
        func recipients(all: Bool, own: String?) -> [String] {
            let targets = replyTo.flatMap { $0.isEmpty ? nil : $0 } ?? [from]
            var seen: Set<String> = [own.map(Self.address)?.lowercased() ?? ""]
            return (targets + (all ? (to ?? []) + (cc ?? []) : [])).map(Self.address).filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
        }

        /// "Pat <pat@example.com>" is pat@example.com.
        static func address(_ text: String) -> String {
            guard let open = text.firstIndex(of: "<"), let close = text[open...].firstIndex(of: ">") else { return text.trimmingCharacters(in: .whitespaces) }
            return text[text.index(after: open) ..< close].trimmingCharacters(in: .whitespaces)
        }
    }

    struct Delivery: Decodable, Equatable, Identifiable, Sendable {
        struct Request: Decodable, Equatable, Sendable { let text: String }
        let id: String
        /// `queued`, `sent`, `delivered`, `failed` or `uncertain`.
        let outcome: String
        var error: String? = nil
        var createdAt: Date? = nil
        var request: Request? = nil
    }

    let conversationId: String
    let endpoint: AgentInbox
    let subject: String
    let messages: [Message]
    let publications: [Delivery]

    /// The one a reply answers.
    var lastInbound: Message? { messages.last(where: \.isInbound) }
    /// Sends that need a person's eye, or are still on their way. A failed one is settled once a later one went out.
    var unsettled: [Delivery] {
        func went(_ delivery: Delivery) -> Bool { ["sent", "delivered"].contains(delivery.outcome) }
        let lastSent = publications.filter(went).compactMap(\.createdAt).max() ?? .distantPast
        return publications.filter { !went($0) && !($0.outcome == "failed" && ($0.createdAt ?? .distantFuture) < lastSent) }
    }
}

extension GSAMClient {
    /// Nil when the task is not an email conversation.
    func taskEmail(companyId: String, issueId: String) async throws -> TaskEmailThread? {
        try await send("GET", "/api/companies/\(companyId)/email/tasks/\(issueId)")
    }

    func replyByEmail(companyId: String, thread: TaskEmailThread, to message: TaskEmailThread.Message, text: String, all: Bool, key: UUID) async throws -> TaskEmailThread.Delivery {
        let body: [String: JSONValue] = [
            "endpointId": .string(thread.endpoint.id), "conversationId": .string(thread.conversationId), "replyToMessageId": .string(message.providerMessageId),
            "replyAll": .bool(all), "text": .string(text), "idempotencyKey": .string(key.uuidString.lowercased()),
        ]
        return try await send("POST", "/api/companies/\(companyId)/email/send", rawBody: try JSONEncoder().encode(body))
    }
}

@MainActor
@Observable
final class TaskEmailModel {
    private(set) var thread: TaskEmailThread?
    private(set) var sending = false
    private(set) var error: String?
    /// Kept here, so closing the sheet does not lose what was written.
    var text = "" { didSet { if text != oldValue { key = UUID() } } }
    var toEveryone = false { didSet { if toEveryone != oldValue { key = UUID() } } }
    /// One per reply: trying the same one again never sends it twice.
    @ObservationIgnored private var key = UUID()

    @ObservationIgnored private let client: GSAMClient
    @ObservationIgnored private let companyId: String
    @ObservationIgnored private let issueId: String

    init(client: GSAMClient, companyId: String, issueId: String) {
        self.client = client
        self.companyId = companyId
        self.issueId = issueId
    }

    /// An agent's Markdown as an email reads it: no marks, and each link's address after its words.
    static func plain(_ text: String) -> String {
        guard let styled = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return text }
        return styled.runs.map { run in
            let words = String(styled[run.range].characters)
            guard let link = run.link, ["http", "https"].contains(link.scheme), !link.absoluteString.contains(words) else { return words }
            return "\(words) (\(link.absoluteString))"
        }.joined()
    }

    var canReply: Bool { thread?.endpoint.status == "active" && thread?.lastInbound != nil }
    var recipients: [String] { thread?.lastInbound?.recipients(all: toEveryone, own: thread?.endpoint.address) ?? [] }
    var hasMoreRecipients: Bool {
        guard let thread, let last = thread.lastInbound else { return false }
        return last.recipients(all: true, own: thread.endpoint.address).count > last.recipients(all: false, own: thread.endpoint.address).count
    }

    /// A task with no email shows nothing, so a failed first look stays quiet; the page's other parts say the server is away.
    func load() async {
        if let fresh = try? await client.taskEmail(companyId: companyId, issueId: issueId) { thread = fresh }
    }

    func send() async -> Bool {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let thread, let last = thread.lastInbound, !words.isEmpty, !sending else { return false }
        sending = true
        error = nil
        defer { sending = false }
        do {
            let queued = try await client.replyByEmail(companyId: companyId, thread: thread, to: last, text: words, all: toEveryone, key: key)
            text = ""
            toEveryone = false
            await load()
            Task { await follow(queued.id) }
            return true
        } catch GSAMError.forbidden {
            error = "Your login may not send email from this address. Ask an owner or admin of the company."
        } catch {
            self.error = error.localizedDescription
        }
        return false
    }

    /// The server sends it within seconds; the page shows how it went.
    private func follow(_ id: String) async {
        for _ in 0 ..< 10 {
            try? await Task.sleep(for: .seconds(2))
            await load()
            if thread?.publications.first(where: { $0.id == id })?.outcome != "queued" { return }
        }
    }
}

struct TaskEmailSection: View {
    @Bindable var model: TaskEmailModel
    /// The agent's name and its last words in the task, to start the reply from.
    let agentName: String
    let agentWords: String?
    @State private var replying = false
    @State private var expanded = false

    var body: some View {
        if let thread = model.thread {
            VStack(alignment: .leading, spacing: 12) {
                Label("Email", systemImage: "envelope")
                    .font(GS.font(.headline, .bold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                if let last = thread.messages.last { message(last) }
                ForEach(thread.unsettled) { delivery($0) }
                if model.canReply {
                    Button { replying = true } label: {
                        Label(model.text.isEmpty ? "Reply by email" : "Finish your reply", systemImage: "arrowshape.turn.up.left")
                            .font(GS.font(.body, .semibold))
                            .foregroundStyle(GS.primaryForeground)
                            .frame(maxWidth: .infinity, minHeight: 48)
                            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.primary))
                    }
                    .buttonStyle(.plain)
                } else if thread.endpoint.status != "active" {
                    Text("\(agentName)'s email address is not active, so nothing can be sent from it.")
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
            .sheet(isPresented: $replying) { TaskEmailReply(model: model, agentName: agentName, agentWords: agentWords) }
        }
    }

    private func message(_ message: TaskEmailThread.Message) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(message.isInbound ? "From \(message.from)" : "Sent to \((message.to ?? []).joined(separator: ", "))")
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
            Text(message.timestamp.formatted(.relative(presentation: .named)))
                .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
            Text(message.text)
                .font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                .lineLimit(expanded ? nil : 5)
                .textSelection(.enabled)
                .padding(.top, 4)
            if message.text.count > 220 {
                Button(expanded ? "Show less" : "Show more") { expanded.toggle() }
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                    .frame(minHeight: 44)
            }
        }
    }

    private func delivery(_ delivery: TaskEmailThread.Delivery) -> some View {
        let waiting = delivery.outcome == "queued"
        let title = switch delivery.outcome {
        case "queued": "Sending"
        case "failed": "This email was not sent"
        default: "GSAM cannot tell if this email was sent. Check in AgentMail before you send it again."
        }
        return Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                if let error = delivery.error { Text(error).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                if let text = delivery.request?.text { Text(text).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).lineLimit(2) }
            }
        } icon: {
            Image(systemName: waiting ? "paperplane" : "exclamationmark.triangle.fill").foregroundStyle(waiting ? GS.mutedForeground : GS.destructive)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct TaskEmailReply: View {
    @Bindable var model: TaskEmailModel
    let agentName: String
    let agentWords: String?
    @Environment(\.dismiss) private var dismiss
    @FocusState private var writing: Bool

    private var ready: Bool { !model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !model.recipients.isEmpty && !model.sending }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("To: \(model.recipients.joined(separator: ", "))").foregroundStyle(GS.foreground)
                        if let address = model.thread?.endpoint.address { Text("From: \(address)").foregroundStyle(GS.mutedForeground) }
                    }
                    .font(GS.font(.subheadline))
                    if model.hasMoreRecipients {
                        Toggle("Reply to everyone on the email", isOn: $model.toEveryone).font(GS.font(.subheadline)).foregroundStyle(GS.foreground).tint(GS.primary)
                    }
                    if let agentWords, model.text.isEmpty {
                        Button { model.text = TaskEmailModel.plain(agentWords) } label: {
                            Label("Start from \(agentName)'s last message", systemImage: "text.insert")
                                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary).frame(minHeight: 44)
                        }
                        .buttonStyle(.plain)
                    }
                    TextField("Write your reply", text: $model.text, axis: .vertical)
                        .font(GS.font(.body)).foregroundStyle(GS.foreground)
                        .lineLimit(8...)
                        .focused($writing)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(writing ? GS.primary : GS.border))
                    if let error = model.error {
                        Label(error, systemImage: "exclamationmark.triangle.fill").font(GS.font(.footnote, .medium)).foregroundStyle(GS.destructive)
                    }
                    Text("It goes out as an email from \(agentName)'s address, exactly as written here.")
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                .padding(20)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(GS.background)
            .navigationTitle("Reply by email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.sending { ProgressView() } else {
                        Button("Send") { Task { if await model.send() { dismiss() } } }.disabled(!ready)
                    }
                }
            }
        }
        .interactiveDismissDisabled(model.sending)
    }
}
