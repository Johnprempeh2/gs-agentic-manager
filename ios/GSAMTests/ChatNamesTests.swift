import Foundation
import Testing
@testable import GSAM

/// APP-18: chats and link cards are named by people and titles, not "GRE-4241".
@Suite struct ChatNamesTests {
    static let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")
    static let agents = [Agent(id: "ag1", name: "Everest", title: "Lead", role: "ceo", status: "idle", reportsTo: nil)]
    static let agentChats = [AgentChatSummary(agentId: "ag1", issueId: "chat1", lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0)]

    static func chat(_ id: String, _ title: String, kind: String = "group", members: [TeamChatMember] = []) -> TeamChatSummary {
        TeamChatSummary(id: id, kind: kind, title: title, members: members, lastMessageAt: nil, lastMessagePreview: nil,
                        lastMessageFromMe: nil, unreadCount: 0, muted: false)
    }

    static func names(_ chats: [TeamChatSummary], titles: [String: TaskTitles.Entry] = [:]) -> [String: String] {
        let rows = ConversationsModel.build(company: company, agents: agents, agentChats: agentChats, teamChats: chats, me: "u1", titles: titles)
        return Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0.name) })
    }

    @Test func chatsAreNamedByPeopleAndTitles() {
        let names = Self.names([
            Self.chat("t1", "GRE-4241"),
            Self.chat("t2", "GRE-4242"),
            Self.chat("t3", "GRE-4243: Plan the launch"),
            Self.chat("g1", "Ops room"),
            Self.chat("g2", "COVID-19 rota"),
            Self.chat("d1", "Direct message", kind: "direct", members: [
                TeamChatMember(type: "user", id: "u1", name: "John"), TeamChatMember(type: "user", id: "u2", name: "Ben Carter"),
            ]),
        ], titles: ["GRE-4241": .init(title: "Redraw the board header", identifier: "GRE-4241")])

        #expect(names["agent:ag1"] == "Everest")
        // A task chat with a known title shows the title.
        #expect(names["chat:t1"] == "Redraw the board header")
        // Without one: what follows the id, else "Task chat"; never the bare id.
        #expect(names["chat:t2"] == "Task chat")
        #expect(names["chat:t3"] == "Plan the launch")
        // Groups keep their title, even one that only looks like an id.
        #expect(names["chat:g1"] == "Ops room")
        #expect(names["chat:g2"] == "COVID-19 rota")
        // A direct message is the other person.
        #expect(names["chat:d1"] == "Ben Carter")
    }

    @Test func taskReferencesNeedTheCompanysPrefix() {
        #expect(ChatName.taskReference("GRE-4241", prefix: "GRE")?.id == "GRE-4241")
        #expect(ChatName.taskReference("GRE-4241 · Fix it", prefix: "GRE")?.rest == "Fix it")
        #expect(ChatName.taskReference("GRE-4241", prefix: "SEC") == nil)
        #expect(ChatName.taskReference("GRE-4241x", prefix: "GRE") == nil)
        #expect(ChatName.taskReference("About GRE-4241", prefix: "GRE") == nil)
        #expect(ChatName.taskReference("GRE-4241", prefix: nil) == nil)
    }

    @Test func linkCardsShowTheTaskTitleWithTheIdUnder() throws {
        let link = try #require(ChatLinkCards.cards(in: "Done: GRE-4241.", server: Fixtures.baseURL, prefixes: ["GRE"]).first)
        #expect(link.shown(nil) == ("Task", "GRE-4241"))
        #expect(link.shown(.init(title: "Redraw the board header", identifier: "GRE-4241")) == ("Redraw the board header", "Task · GRE-4241"))

        // A link with its own words keeps them, with the id under.
        let labelled = try #require(ChatLinkCards.cards(in: "[the header](/GRE/issues/GRE-4241)", server: Fixtures.baseURL, prefixes: ["GRE"]).first)
        #expect(labelled.taskRef == nil)
        #expect(labelled.shown(nil) == ("the header", "Task · GRE-4241"))

        // A uuid link reads as "Task" until its title and identifier come.
        let uuid = "8c0a4f8e-1b2c-4d3e-9f00-0123456789ab"
        let raw = try #require(ChatLinkCards.cards(in: "[\(uuid)](/GRE/issues/\(uuid))", server: Fixtures.baseURL, prefixes: []).first)
        #expect(raw.shown(nil) == ("Task", ""))
        #expect(raw.shown(.init(title: "Fix it", identifier: "GRE-7")) == ("Fix it", "Task · GRE-7"))
    }

    @Test func oneListCallNamesManyChats() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/issues", json: """
        [{"id":"i1","companyId":"c1","identifier":"GRE-1","title":"First","description":null,"status":"todo","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false},
         {"id":"i2","companyId":"c1","identifier":"GRE-2","title":"Second","description":null,"status":"blocked","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false},
         {"id":"i3","companyId":"c1","identifier":"GRE-3","title":"Third","description":null,"status":"in_review","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false}]
        """)
        transport.on("GET /api/issues/GRE-9", json: #"{"id":"i9","companyId":"c1","identifier":"GRE-9","title":"Ninth","description":null,"status":"done","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false}"#)
        // The titles' clock moves only when the test moves it: a simulator that
        // stalls past `Freshness.window` mid-test made the list stale and asked
        // for it again (3 calls, run 50648299387).
        let clock = TestClock()
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport, taskTitles: TaskTitles(now: { clock.now }))
        client.taskTitles.know([Self.company])

        // Many rows at once (as link cards ask): one request between them.
        async let a = client.taskTitles(["GRE-1"])
        async let b = client.taskTitles(["GRE-2"])
        async let c = client.taskTitles(["GRE-1", "GRE-3"])
        let (first, second, third) = await (a, b, c)
        #expect(first["GRE-1"]?.title == "First")
        #expect(second["GRE-2"]?.title == "Second")
        #expect(third["GRE-3"]?.title == "Third")
        #expect(transport.sent.count == 1)

        // Known now: no request. One the list missed is asked for once.
        #expect(await client.taskTitles(["GRE-2", "i3"]).count == 2)
        #expect(await client.taskTitles(["GRE-9"])["GRE-9"]?.title == "Ninth")
        #expect(await client.taskTitles(["GRE-9"])["GRE-9"]?.title == "Ninth")
        #expect(transport.sent.count == 2)
        #expect(transport.sent.last?.url?.path() == "/api/issues/GRE-9")

        // Once the window has passed, a miss asks for the list again.
        clock.advance(.seconds(Freshness.window))
        transport.on("GET /api/issues/GRE-10", json: #"{"id":"i10","companyId":"c1","identifier":"GRE-10","title":"Tenth","description":null,"status":"done","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false}"#)
        #expect(await client.taskTitles(["GRE-10"])["GRE-10"]?.title == "Tenth")
        #expect(transport.sent.map { $0.url?.path() } == ["/api/companies/c1/issues", "/api/issues/GRE-9", "/api/companies/c1/issues", "/api/issues/GRE-10"])
    }

    @MainActor
    @Test func messagesNamesTaskChatsWithOneListCall() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: "[]")
        transport.on("GET /api/companies/c1/team-chats", json: """
        [{"id":"tc1","kind":"group","title":"GRE-1","members":[],"lastMessageAt":null,"unreadCount":0,"muted":false},
         {"id":"tc2","kind":"group","title":"GRE-2","members":[],"lastMessageAt":null,"unreadCount":0,"muted":false}]
        """)
        transport.on("GET /api/companies/c1/issues", json: """
        [{"id":"i1","companyId":"c1","identifier":"GRE-1","title":"First","description":null,"status":"todo","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false},
         {"id":"i2","companyId":"c1","identifier":"GRE-2","title":"Second","description":null,"status":"todo","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"executionRunId":null,"isUnreadForMe":false}]
        """)
        let decoder = GSAMClient.decoder
        // A clock that does not move, so a slow runner cannot make the list stale between loads.
        let start = Date.now
        let session = Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport, taskTitles: TaskTitles(now: { start })),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Self.company]
        )
        let model = ConversationsModel(session: session)
        await model.load()
        await model.load()

        guard case let .loaded(rows) = model.state else {
            Issue.record("Expected loaded")
            return
        }
        #expect(Set(rows.map(\.name)) == ["First", "Second", "Everest"])
        #expect(transport.sent.filter { $0.url?.path() == "/api/companies/c1/issues" }.count == 1)
    }
}
