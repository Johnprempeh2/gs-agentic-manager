import Foundation
import Testing
@testable import GSAM

/// "Why is the reply slow": the status line under John's message in an agent chat.
@MainActor
@Suite struct ReplyStatusTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let sentAt = ISO8601.parse("2026-12-19T10:00:00.000Z")!

    static func run(_ status: String, step: String? = nil, tool: String? = nil, created: String = "2026-12-19T10:00:05.000Z") -> String {
        let step = step.map { #""\#($0)""# } ?? "null"
        let tool = tool.map { #""\#($0)""# } ?? "null"
        return #"{"id":"r-\#(status)","status":"\#(status)","createdAt":"\#(created)","startedAt":null,"agentId":"ag2","currentStatusMessage":\#(step),"currentToolName":\#(tool)}"#
    }

    func runs(_ json: String) throws -> [WatchedRun] {
        try GSAMClient.decoder.decode([WatchedRun].self, from: Data(json.utf8))
    }

    func mica(_ company: Company) -> Conversation {
        Conversation(id: "agent:ag2", kind: .agent, company: company, name: "Mica", agentId: "ag2", issueId: "chat2",
                     lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: true, unreadCount: 0, muted: false, names: ["ag2": "Mica"])
    }

    // MARK: State mapping

    @Test func mapsQueuedStartingWorkingAndUnknown() throws {
        let queued = try runs("[\(Self.run("queued"))]")
        #expect(ReplyStatus.from(queued) == .queued(since: ISO8601.parse("2026-12-19T10:00:05.000Z")!))
        #expect(ReplyStatus.from(try runs("[\(Self.run("running"))]")) == .starting)
        #expect(ReplyStatus.from(try runs("[\(Self.run("running", step: "Reading the task"))]")) == .working("Reading the task"))
        #expect(ReplyStatus.from(try runs("[\(Self.run("running", tool: "Bash"))]")) == .working("Running a command"))
        // Running beats queued; nothing listed says nothing.
        #expect(ReplyStatus.from(try runs("[\(Self.run("queued")),\(Self.run("running", step: "Writing"))]")) == .working("Writing"))
        #expect(ReplyStatus.from([]) == .unknown)
    }

    @Test func labelsAndNoQueuePosition() {
        let since = Self.sentAt
        let queued = ReplyStatus.queued(since: since)
        #expect(queued.label(now: since.addingTimeInterval(30)) == "Waiting for a free slot · just now")
        #expect(queued.label(now: since.addingTimeInterval(65)) == "Waiting for a free slot · 1 min")
        // The server gives no place in line: never "ahead".
        #expect(queued.label(now: since.addingTimeInterval(600))?.contains("ahead") == false)
        #expect(ReplyStatus.starting.label() == "Starting…")
        #expect(ReplyStatus.working("Reading the task…").label() == "Reading the task…")
        #expect(ReplyStatus.unknown.label() == nil)
        // VoiceOver hears the status, not the ticking minutes.
        #expect(queued.announcement == "Waiting for a free slot")
    }

    @Test func readsTheChatsLiveRuns() async {
        transport.on("GET /api/issues/chat2/live-runs", json: "[\(Self.run("queued"))]")
        let model = ReplyStatusModel()
        await model.refresh(client: session.client, issueId: "chat2")
        #expect(model.status == .queued(since: ISO8601.parse("2026-12-19T10:00:05.000Z")!))
        // An older server without the route keeps today's dots.
        let older = FakeTransport()
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: older)
        await model.refresh(client: client, issueId: "chat2")
        #expect(model.status == .unknown)
    }

    // MARK: Polling

    @Test func pollsEvery5sThen15sAndStopsWhenTheReplyArrives() async {
        transport.on("GET /api/issues/chat2/live-runs", json: "[\(Self.run("queued"))]")
        let model = ReplyStatusModel()
        var clock = Self.sentAt
        var sleeps: [Duration] = []
        var pending = true
        await model.watch(
            client: session.client, issueId: "chat2", sentAt: Self.sentAt,
            now: { clock },
            sleep: { duration in
                sleeps.append(duration)
                clock = clock.addingTimeInterval(TimeInterval(duration.components.seconds))
                // The reply lands after a minute and a half.
                if clock.timeIntervalSince(Self.sentAt) >= 90 { pending = false }
            },
            isPending: { pending }
        )
        #expect(sleeps == Array(repeating: .seconds(5), count: 12) + [.seconds(15), .seconds(15)])
        #expect(transport.sent.count == 14)
        // Stopped: the line goes, no read after the reply.
        #expect(model.status == .unknown)
        #expect(ReplyStatus.pollInterval(waited: 59) == .seconds(5))
        #expect(ReplyStatus.pollInterval(waited: 60) == .seconds(15))
    }

    @Test func stopsWhenTheChatCloses() async {
        transport.on("GET /api/issues/chat2/live-runs", json: "[]")
        let model = ReplyStatusModel()
        let watching = Task { await model.watch(client: session.client, issueId: "chat2", sentAt: Date()) { true } }
        await eventually { transport.sent.count == 1 } // the first read; the next is 5 s away
        watching.cancel()
        await watching.value
        let reads = transport.sent.count
        #expect(reads == 1)
    }

    @Test func waitsOnlyForMySentLastMessageInAnAgentChat() {
        let company = session.companies[0]
        let mine = ChatModel.Message(id: "m2", body: "Smaller logo?", createdAt: Self.sentAt, fromMe: true, author: nil)
        let theirs = ChatModel.Message(id: "m3", body: "Done", createdAt: Self.sentAt, fromMe: false, author: "Mica")
        var sending = mine
        sending.status = .sending
        #expect(ReplyStatus.awaiting([theirs, mine], conversation: mica(company))?.id == "m2")
        #expect(ReplyStatus.awaiting([mine, theirs], conversation: mica(company)) == nil)
        #expect(ReplyStatus.awaiting([sending], conversation: mica(company)) == nil)
        let group = Conversation(id: "chat:tc1", kind: .group, company: company, name: "Ops room", agentId: nil, issueId: "tc1",
                                 lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: true, unreadCount: 0, muted: false, names: [:])
        #expect(ReplyStatus.awaiting([mine], conversation: group) == nil)
    }

    // MARK: Ask Everest instead

    @Test func offersTheLeadAfterTwoMinutesQueuedOrSilent() {
        let queued = ReplyStatus.queued(since: Self.sentAt)
        #expect(!ReplyStatus.offersLead(queued, waited: 119, isLeadChat: false))
        #expect(ReplyStatus.offersLead(queued, waited: 120, isLeadChat: false))
        #expect(ReplyStatus.offersLead(.unknown, waited: 300, isLeadChat: false))
        // Not while it works, and never in the lead's own chat.
        #expect(!ReplyStatus.offersLead(.working("Writing"), waited: 300, isLeadChat: false))
        #expect(!ReplyStatus.offersLead(.starting, waited: 300, isLeadChat: false))
        #expect(!ReplyStatus.offersLead(queued, waited: 300, isLeadChat: true))
    }

    func loadedPresenter() async -> AskAboutPresenter {
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: "[]")
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredAgentIds":[]}"#)
        transport.on("GET /api/sidebar-preferences/me/layout", json: #"{"layout":{}}"#)
        let presenter = AskAboutPresenter(messages: ConversationsModel(session: session, defaults: .fresh))
        await presenter.messages.load()
        return presenter
    }

    @Test func theLeadIsFoundByRoleAndHiddenInItsOwnChat() async {
        let presenter = await loadedPresenter()
        let company = session.companies[0]
        #expect(presenter.leadOffer(for: mica(company))?.name == "Everest")
        let everest = Conversation(id: "agent:ag1", kind: .agent, company: company, name: "Everest", agentId: "ag1", issueId: "chat1",
                                   lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: true, unreadCount: 0, muted: false, names: [:])
        #expect(presenter.leadOffer(for: everest) == nil)
    }

    @Test func askingTheLeadPrefillsAndNeverSends() async {
        let presenter = await loadedPresenter()
        presenter.askLeadInstead("Can you make the header logo smaller?", from: mica(session.companies[0]))
        #expect(presenter.request?.conversation.agentId == "ag1")
        #expect(presenter.request?.draft == "Can you make the header logo smaller?")
        #expect(!transport.sent.contains { $0.httpMethod == "POST" })
    }
}
