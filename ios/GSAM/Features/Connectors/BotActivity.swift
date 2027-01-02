import SwiftUI

// What a chat bot did: the conversations it is in, and each message in and
// out. One that failed can go again; one that may have arrived is settled here.

struct BotConversation: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let externalLabel: String
    var externalUrl: String? = nil
    var issueId: String? = nil
    var issueIdentifier: String? = nil
    var issueTitle: String? = nil
    var state: String? = nil
    var lastActivityAt: Date? = nil

    /// The task it feeds, as the app's own link.
    var taskHref: String? {
        if let issueIdentifier, let prefix = issueIdentifier.split(separator: "-").first { return "/\(prefix)/issues/\(issueIdentifier)" }
        return issueId.map { "/issues/\($0)" }
    }

    var ended: String? {
        switch state {
        case "completed": "Finished"
        case "unavailable", "endpoint_removed": "The bot can no longer write here"
        default: nil
        }
    }
}

struct BotActivity: Decodable, Identifiable, Equatable, Sendable {
    struct FileTransfer: Decodable, Equatable, Sendable {
        let phase: String
        let version: Int
        let filename: String
    }

    enum Settle: String, CaseIterable, Identifiable, Sendable {
        case arrived = "mark_delivered", again = "retry_anyway", drop = "cancel"
        var id: String { rawValue }
        var title: String {
            switch self {
            case .arrived: "It arrived"
            case .again: "Send it again"
            case .drop: "Don\u{2019}t send it"
            }
        }
    }

    let id: String
    let kind: String
    let status: String
    let summary: String
    let createdAt: Date
    var actionType: String? = nil
    var detail: String? = nil
    var replayable: Bool? = nil
    var resolutionActions: [String]? = nil
    var fileTransfer: FileTransfer? = nil

    var title: String {
        switch kind {
        case "delivery":
            switch status {
            case "failed": "A message was not read"
            case "filtered": "A message was ignored"
            case "processed": "A message came in"
            default: "A message is being read"
            }
        case "publication":
            switch status {
            case "failed": "An answer was not sent"
            case "delivery_unknown": "An answer may not have arrived"
            case "cancelled": "An answer was dropped"
            case "published": "An answer was sent"
            default: "An answer is being sent"
            }
        // The server's own words for the rest name the thing ("Slack Stop request").
        default: summary
        }
    }

    var needsYou: Bool { status == "failed" || status == "delivery_unknown" }

    /// As on the website: only what failed outright goes again without asking.
    var canGoAgain: Bool { fileTransfer == nil && replayable == true && status == "failed" && ["delivery", "publication"].contains(kind) }

    /// How to settle one nobody knows arrived. A file partway up can only be dropped.
    var choices: [Settle] {
        guard status == "delivery_unknown", ["publication", "action"].contains(kind) else { return [] }
        let offered = Settle.allCases.filter { resolutionActions?.contains($0.rawValue) == true }
        guard let fileTransfer else { return offered }
        guard kind == "publication", fileTransfer.version > 0 else { return [] }
        switch fileTransfer.phase {
        case "file_info_unknown": return offered
        case "consent_unknown", "upload_unknown", "conflict": return offered.filter { $0 == .drop }
        default: return []
        }
    }
}

struct BotActivityPage: Decodable, Sendable {
    let items: [BotActivity]
    var nextCursor: String? = nil
}

extension GSAMClient {
    func botConversations(botId: String) async throws -> [BotConversation] { try await send("GET", "/api/chat-endpoints/\(botId)/conversations") }

    func botActivity(botId: String, after cursor: String? = nil) async throws -> BotActivityPage {
        var query = ["limit": "25"]
        query["cursor"] = cursor
        return try await send("GET", "/api/chat-endpoints/\(botId)/activity", query: query)
    }

    func replay(_ item: BotActivity, botId: String) async throws {
        try await change("POST", "/api/chat-endpoints/\(botId)/\(item.kind == "publication" ? "publications" : "deliveries")/\(item.id)/replay")
    }

    func settle(_ item: BotActivity, _ choice: BotActivity.Settle, botId: String) async throws {
        var body: [String: JSONValue] = ["action": .string(choice.rawValue)]
        // The server refuses if the file has moved on since this was read.
        if item.kind == "publication", let file = item.fileTransfer {
            body["fileTransfer"] = .object(["phase": .string(file.phase), "version": .number(Double(file.version))])
        }
        try await change("POST", "/api/chat-endpoints/\(botId)/\(item.kind == "publication" ? "publications" : "actions")/\(item.id)/resolve", body)
    }
}

struct BotActivityView: View {
    let client: GSAMClient
    let botId: String
    let appName: String
    let canChange: Bool
    @State private var conversations: [BotConversation]?
    @State private var items: [BotActivity] = []
    @State private var cursor: String?
    @State private var failure: String?
    @State private var loadingMore = false
    @State private var settling: BotActivity?
    @State private var runner = SettingsRunner()
    @Environment(\.openInApp) private var openInApp
    @Environment(\.openURL) private var openURL

    var body: some View {
        SettingsScroll {
            if let conversations {
                SettingsSection {
                    if conversations.isEmpty { Text("Nobody has written to it yet.").foregroundStyle(GS.mutedForeground) }
                    ForEach(conversations, content: conversation)
                } header: { Text("Conversations") }
                SettingsSection {
                    if items.isEmpty { Text("Nothing yet.").foregroundStyle(GS.mutedForeground) }
                    ForEach(items, content: row)
                    if cursor != nil {
                        Button("Show more") { Task { await more() } }.disabled(loadingMore)
                    }
                } header: { Text("Messages") }
                .settingsErrors(runner)
            } else if let failure {
                SettingsSection {
                    Text(failure).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await load() } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, GS.Space.xl)
            }
        }
        .settingsPage("What it did")
        .task { await load() }
        .gsRefreshable { await load() }
        .confirmationDialog("Did it arrive?", isPresented: Binding(get: { settling != nil }, set: { if !$0 { settling = nil } }), titleVisibility: .visible, presenting: settling) { item in
            ForEach(item.choices) { choice in
                Button(choice.title, role: choice == .drop ? .destructive : nil) { act(choice.title) { try await client.settle(item, choice, botId: botId) } }
            }
        } message: { item in
            Text(item.choices == [.drop] ? "Look in \(appName) first. This stops the file here; anything already sent stays there."
                : "Look in \(appName) first. Sending it again could make a second copy.")
        }
    }

    @ViewBuilder
    private func conversation(_ row: BotConversation) -> some View {
        Button {
            if let href = row.taskHref { openInApp(.open(href)) }
            else if let url = row.externalUrl.flatMap(URL.init(string:)) { openURL(url) }
        } label: {
            SettingsChevron {
                SettingsFact(title: row.externalLabel, detail: [row.issueTitle ?? "Waiting for its task", row.ended,
                                                                row.lastActivityAt?.formatted(.relative(presentation: .named))].compactMap { $0 }.joined(separator: " · "))
            }
        }
        .buttonStyle(.plain)
        .disabled(row.taskHref == nil && row.externalUrl == nil)
    }

    private func row(_ item: BotActivity) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            SettingsFact(title: item.title, detail: [item.fileTransfer?.filename, item.createdAt.formatted(.relative(presentation: .named))].compactMap { $0 }.joined(separator: " · "))
            if let detail = item.detail, !detail.isEmpty {
                Text(detail).font(GS.font(.footnote)).foregroundStyle(item.needsYou ? GS.destructive : GS.mutedForeground)
            }
            if canChange, item.canGoAgain {
                Button("Try again") { act("Try again") { try await client.replay(item, botId: botId) } }.disabled(runner.busy)
            }
            if canChange, !item.choices.isEmpty {
                Button("Did it arrive?") { settling = item }.disabled(runner.busy)
            }
        }
        .buttonStyle(.borderless)
    }

    private func act(_ title: String, _ work: @escaping () async throws -> Void) {
        Task {
            await runner.run(title) { try await work() }
            await load()
        }
    }

    private func load() async {
        do {
            async let rooms = client.botConversations(botId: botId)
            let page = try await client.botActivity(botId: botId)
            conversations = try await rooms
            items = page.items
            cursor = page.nextCursor
            failure = nil
        } catch is CancellationError {
        } catch {
            failure = ConnectorProblem.text(error)
        }
    }

    private func more() async {
        loadingMore = true
        defer { loadingMore = false }
        await runner.run("Show more") {
            let page = try await client.botActivity(botId: botId, after: cursor)
            let known = Set(items.map(\.id))
            items += page.items.filter { !known.contains($0.id) }
            cursor = page.nextCursor
        }
    }
}
