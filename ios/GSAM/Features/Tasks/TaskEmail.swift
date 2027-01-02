import Foundation
import Observation
import SwiftUI

// Email on a task: what a client wrote, whether each answer went out, a
// reply sent by a person, and a new email about the task, each with its files. An agent that may not send email by itself writes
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
        struct Request: Decodable, Equatable, Sendable {
            let text: String
            var to: [String]? = nil
        }
        let id: String
        /// The email's own task: for a new email, one under the task it was written from.
        var issueId: String? = nil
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

    /// Queued by the server, which sends it within seconds.
    func sendEmail(companyId: String, _ fields: [String: JSONValue]) async throws -> TaskEmailThread.Delivery {
        try await change("POST", "/api/companies/\(companyId)/email/send", fields)
    }

    func emailDelivery(companyId: String, id: String) async throws -> TaskEmailThread.Delivery {
        try await send("GET", "/api/companies/\(companyId)/email/deliveries/\(id)")
    }

    /// Tells the server what a person found in AgentMail; nothing is sent. With `messageId` it was sent, and the server checks that message.
    func settleEmail(companyId: String, id: String, messageId: String?) async throws {
        var fields: [String: JSONValue] = ["outcome": .string(messageId == nil ? "failed" : "sent")]
        if let messageId { fields["providerMessageId"] = .string(messageId) }
        try await change("POST", "/api/companies/\(companyId)/email/deliveries/\(id)/resolve", fields)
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
    /// Files of this task that go with it.
    var fileIds: [String] = [] { didSet { if fileIds != oldValue { key = UUID() } } }
    // A new email, on a task that is not an email conversation.
    var to = "" { didSet { if to != oldValue { key = UUID() } } }
    var subject = "" { didSet { if subject != oldValue { key = UUID() } } }
    var inboxId: String? { didSet { if inboxId != oldValue { key = UUID() } } }
    /// The agents' addresses that can send now.
    private(set) var inboxes: [AgentInbox] = []
    /// The new email sent from here, and how it went.
    private(set) var written: TaskEmailThread.Delivery?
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
        guard let fresh = try? await client.taskEmail(companyId: companyId, issueId: issueId) else {
            if thread == nil, inboxes.isEmpty, let found = try? await client.agentInboxes(companyId: companyId) {
                inboxes = found.filter { $0.status == "active" && $0.address != nil }
            }
            return
        }
        thread = fresh
    }

    var inbox: AgentInbox? { inboxes.first { $0.id == inboxId } ?? inboxes.first }
    var isNew: Bool { thread == nil }

    /// "pat@a.example, Sam <sam@b.example>" as two addresses; nil while one of them is not an address.
    static func addresses(_ text: String) -> [String]? {
        let parts = text.split(whereSeparator: { ",;\n".contains($0) }).map { TaskEmailThread.Message.address(String($0)) }.filter { !$0.isEmpty }
        guard !parts.isEmpty, parts.allSatisfy({ $0.wholeMatch(of: /[^\s@<>]+@[^\s@<>]+\.[^\s@<>.]+/) != nil }) else { return nil }
        return parts
    }

    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var title: String { subject.trimmingCharacters(in: .whitespacesAndNewlines) }
    var isReady: Bool {
        !words.isEmpty && !sending && (isNew ? inbox != nil && !title.isEmpty && Self.addresses(to) != nil : !recipients.isEmpty)
    }

    /// What is sent, or nil while something is missing.
    private var fields: [String: JSONValue]? {
        guard isReady else { return nil }
        var fields: [String: JSONValue] = ["text": .string(words), "attachmentIds": .strings(fileIds), "idempotencyKey": .string(key.uuidString.lowercased())]
        if let thread {
            guard let last = thread.lastInbound else { return nil }
            fields["endpointId"] = .string(thread.endpoint.id)
            fields["conversationId"] = .string(thread.conversationId)
            fields["replyToMessageId"] = .string(last.providerMessageId)
            fields["replyAll"] = .bool(toEveryone)
        } else {
            guard let inbox, let people = Self.addresses(to) else { return nil }
            fields["endpointId"] = .string(inbox.id)
            fields["parentIssueId"] = .string(issueId)
            fields["to"] = .strings(people)
            fields["subject"] = .string(title)
        }
        return fields
    }

    func send() async -> Bool {
        guard let fields else { return false }
        let new = isNew
        sending = true
        error = nil
        defer { sending = false }
        do {
            let queued = try await client.sendEmail(companyId: companyId, fields)
            if new { written = queued }
            text = ""
            toEveryone = false
            fileIds = []
            to = ""
            subject = ""
            await load()
            Task { await follow(queued.id, new: new) }
            return true
        } catch GSAMError.forbidden {
            error = "Your login may not send email from this address. Ask an owner or admin of the company."
        } catch {
            self.error = error.localizedDescription
        }
        return false
    }

    /// The server sends it within seconds; the page shows how it went.
    private func follow(_ id: String, new: Bool) async {
        for _ in 0 ..< 10 {
            try? await Task.sleep(for: .seconds(2))
            if new {
                if let now = try? await client.emailDelivery(companyId: companyId, id: id) { written = now }
                if written?.outcome != "queued" { return }
            } else {
                await load()
                if thread?.publications.first(where: { $0.id == id })?.outcome != "queued" { return }
            }
        }
    }

    /// Says how a send ended that the server could not follow.
    func settle(_ delivery: TaskEmailThread.Delivery, messageId: String? = nil) async {
        guard !sending else { return }
        sending = true
        error = nil
        defer { sending = false }
        do {
            try await client.settleEmail(companyId: companyId, id: delivery.id, messageId: messageId)
        } catch GSAMError.forbidden {
            error = "Only an owner or admin who manages connectors can settle this."
        } catch {
            self.error = error.localizedDescription
        }
        await load()
    }
}

struct TaskEmailSection: View {
    @Bindable var model: TaskEmailModel
    /// The agent's name and its last words in the task, to start the reply from.
    let agentName: String
    let agentWords: String?
    var agentNames: [String: String] = [:]
    /// The task's own files, any of which can go with an email.
    var files: [TaskAttachment] = []
    @State private var replying = false
    @State private var expanded = false
    @State private var settling: TaskEmailThread.Delivery?
    @State private var messageId = ""
    @Environment(\.openURL) private var openURL

    var body: some View {
        section
            .sheet(isPresented: $replying) { TaskEmailCompose(model: model, agentName: agentName, agentWords: agentWords, agentNames: agentNames, files: files) }
            .alert("It was sent", isPresented: Binding(get: { settling != nil }, set: { if !$0 { settling = nil } }), presenting: settling) { delivery in
                TextField("Message ID", text: $messageId).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Save") { Task { await model.settle(delivery, messageId: messageId.trimmingCharacters(in: .whitespacesAndNewlines)) } }
                    .disabled(messageId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Cancel", role: .cancel) {}
            } message: { _ in Text("Open the sent message in AgentMail and copy its message ID here. GSAM checks that it is this email.") }
    }

    @ViewBuilder
    private var section: some View {
        if let thread = model.thread {
            VStack(alignment: .leading, spacing: 12) {
                Label("Email", systemImage: "envelope")
                    .font(GS.font(.headline, .bold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                if let last = thread.messages.last { message(last) }
                ForEach(thread.unsettled) { delivery($0) }
                if !replying, let error = model.error {
                    Label(error, systemImage: "exclamationmark.triangle.fill").font(GS.font(.footnote, .medium)).foregroundStyle(GS.destructive)
                }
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
        } else if !model.inboxes.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if let written = model.written {
                    delivery(written)
                    if let task = written.issueId {
                        Button("Open its task") { if let url = URL(string: "/issues/\(task)") { openURL(url) } }
                            .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary).buttonStyle(.gsTap)
                    }
                }
                Button { replying = true } label: {
                    Label(model.text.isEmpty ? "Email someone about this" : "Finish your email", systemImage: "envelope")
                        .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        .frame(maxWidth: .infinity, minHeight: 48)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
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
                .padding(.top, 10)
            if message.text.count > 220 {
                Button(expanded ? "Show less" : "Show more") { expanded.toggle() }
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                    .buttonStyle(.gsTap)
            }
        }
    }

    private func delivery(_ delivery: TaskEmailThread.Delivery) -> some View {
        let waiting = delivery.outcome == "queued"
        let went = ["sent", "delivered"].contains(delivery.outcome)
        let title = switch delivery.outcome {
        case "queued": "Sending"
        case "sent", "delivered": "Your email was sent"
        case "failed": "This email was not sent"
        default: "GSAM cannot tell if this email was sent. Check in AgentMail before you send it again."
        }
        return VStack(alignment: .leading, spacing: 4) {
            words(of: delivery, title: title, symbol: went ? "checkmark.circle.fill" : waiting ? "paperplane" : "exclamationmark.triangle.fill",
                  color: went ? GS.primary : waiting ? GS.mutedForeground : GS.destructive)
            // Only what is still in the task's own thread can be settled.
            if delivery.outcome == "uncertain", model.thread != nil {
                GSAdaptiveStack(spacing: 16) {
                    Button("It was not sent") { Task { await model.settle(delivery) } }.buttonStyle(.gsTap)
                    Button("It was sent") { messageId = ""; settling = delivery }.buttonStyle(.gsTap)
                }
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                .disabled(model.sending)
            }
        }
    }

    private func words(of delivery: TaskEmailThread.Delivery, title: String, symbol: String, color: Color) -> some View {
        Label {
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                if let error = delivery.error { Text(error).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                if let text = delivery.request?.text { Text(text).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).lineLimit(2) }
            }
        } icon: {
            Image(systemName: symbol).foregroundStyle(color)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A reply, or a new email about the task.
private struct TaskEmailCompose: View {
    @Bindable var model: TaskEmailModel
    let agentName: String
    let agentWords: String?
    let agentNames: [String: String]
    let files: [TaskAttachment]
    @Environment(\.dismiss) private var dismiss
    @FocusState private var writing: Bool

    private var sender: String { model.isNew ? model.inbox.flatMap { agentNames[$0.assignedAgentId] } ?? "The agent" : agentName }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if model.isNew { newHeader } else { VStack(alignment: .leading, spacing: 4) {
                        Text("To: \(model.recipients.joined(separator: ", "))").foregroundStyle(GS.foreground)
                        if let address = model.thread?.endpoint.address { Text("From: \(address)").foregroundStyle(GS.mutedForeground) }
                    }
                    .font(GS.font(.subheadline)) }
                    if model.hasMoreRecipients {
                        Toggle("Reply to everyone on the email", isOn: $model.toEveryone).font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                    }
                    if let agentWords, model.text.isEmpty {
                        Button { model.text = TaskEmailModel.plain(agentWords) } label: {
                            Label("Start from \(agentName)'s last message", systemImage: "text.insert")
                                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary).frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    TextField(model.isNew ? "Write your email" : "Write your reply", text: $model.text, axis: .vertical)
                        .font(GS.font(.body)).foregroundStyle(GS.foreground)
                        .lineLimit(8...)
                        .focused($writing)
                        .padding(14)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(writing ? GS.primary : GS.border))
                    if !files.isEmpty { attachments }
                    if let error = model.error {
                        Label(error, systemImage: "exclamationmark.triangle.fill").font(GS.font(.footnote, .medium)).foregroundStyle(GS.destructive)
                    }
                    Text("It goes out as an email from \(sender)'s address, exactly as written here.\(model.isNew ? " It gets its own task under this one, where answers arrive and \(sender) can see them." : "")")
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                .padding(20)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(GS.background)
            .navigationTitle(model.isNew ? "New email" : "Reply by email")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if model.sending { ProgressView() } else {
                        Button("Send") { Task { if await model.send() { dismiss() } } }.disabled(!model.isReady)
                    }
                }
            }
        }
        .interactiveDismissDisabled(model.sending)
    }

    private var newHeader: some View {
        VStack(alignment: .leading, spacing: 10) {
            if model.inboxes.count > 1 {
                Picker("From", selection: Binding(get: { model.inbox?.id }, set: { model.inboxId = $0 })) {
                    ForEach(model.inboxes) { inbox in
                        Text("\(agentNames[inbox.assignedAgentId].map { "\($0), " } ?? "")\(inbox.address ?? "")").tag(Optional(inbox.id))
                    }
                }
                .tint(GS.primary)
            } else if let address = model.inbox?.address {
                Text("From: \(address)").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            field("To", text: $model.to).keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            if model.to.hasSuffix(" ") || writing, !model.to.isEmpty, TaskEmailModel.addresses(model.to) == nil {
                Text("Write whole addresses, with a comma between them.").font(GS.font(.footnote)).foregroundStyle(GS.destructive)
            }
            field("Subject", text: $model.subject)
        }
    }

    private func field(_ title: String, text: Binding<String>) -> some View {
        TextField(title, text: text)
            .font(GS.font(.body)).foregroundStyle(GS.foreground)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
    }

    private var attachments: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Files to send with it").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
            ForEach(files) { file in
                Toggle(isOn: Binding(get: { model.fileIds.contains(file.id) }, set: { on in
                    if on { model.fileIds.append(file.id) } else { model.fileIds.removeAll { $0 == file.id } }
                })) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(file.originalFilename ?? "File").font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                        if let size = file.byteSize { Text(size.formatted(.byteCount(style: .file))).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                    }
                }
                .tint(GS.primary)
                .disabled(!model.fileIds.contains(file.id) && model.fileIds.count >= 20)
                .frame(minHeight: 44)
            }
        }
    }
}
