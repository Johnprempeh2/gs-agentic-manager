import Foundation
import Testing
@testable import GSAM

/// Pinned chats and chatting with people (APP-19).
@MainActor
@Suite struct ChatPinsTests {
    let transport = FakeTransport()
    let defaults = UserDefaults(suiteName: "gsam.tests.pins.\(UUID().uuidString)")!

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let chatId = "0b4c3a3e-1111-4222-8333-444455556666"

    static let teamChats = """
    [{"id":"tc1","kind":"group","title":"Ops room","members":[{"type":"user","id":"u1","name":"John"}],
      "lastMessageAt":"2026-12-15T12:00:00.000Z","lastMessagePreview":"Deploy after six","lastMessageFromMe":false,"unreadCount":0,"muted":false},
     {"id":"\(chatId)","kind":"direct","title":"Direct message","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"}],
      "lastMessageAt":"2026-12-14T12:00:00.000Z","lastMessagePreview":"See you","lastMessageFromMe":false,"unreadCount":0,"muted":false}]
    """

    /// Specific routes first: FakeTransport matches by "contains".
    func serve(starred: String = "[]", pinnedChats: String = "[]") {
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: Self.teamChats)
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredAgentIds":\#(starred)}"#)
        transport.on("GET /api/sidebar-preferences/me/layout", json: #"{"layout":{"collapsed":{"work":true},"pinnedChats":\#(pinnedChats)},"updatedAt":null}"#)
    }

    func loaded(_ model: ConversationsModel) -> [Conversation] {
        guard case let .loaded(rows) = model.state else { return [] }
        return rows
    }

    func body(_ request: URLRequest?) -> [String: Any] {
        (request?.httpBody).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
    }

    // MARK: Ordering

    @Test func theLeadIsPinnedFirstThenStarsThenPinnedChatsThenNewest() async {
        serve(starred: #"["ag2"]"#, pinnedChats: #"["chat:\#(Self.chatId)"]"#)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()

        let rows = loaded(model)
        #expect(rows.map(\.name) == ["Everest", "Mica", "Ben Carter", "Ops room"])
        #expect(rows.map(\.isPinned) == [true, true, true, false])
        #expect(rows[0].isLead)
    }

    @Test func aStarredAgentIsListedBeforeItsFirstMessage() {
        let company = session.companies[0]
        let agents = [
            Agent(id: "ag1", name: "Everest", title: nil, role: nil, status: "idle", reportsTo: nil),
            Agent(id: "ag4", name: "Quill", title: nil, role: nil, status: "idle", reportsTo: "ag1"),
        ]
        let rows = ConversationsModel.build(company: company, agents: agents, agentChats: [], teamChats: [], starred: ["ag4"])
        #expect(rows.map(\.name) == ["Everest", "Quill"])
    }

    @Test func unpinningTheLeadKeepsItOnThisPhoneOnly() async {
        serve()
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()
        let everest = loaded(model)[0]

        await model.togglePin(everest)

        #expect(loaded(model).map(\.name) == ["Ops room", "Mica", "Ben Carter", "Everest"])
        #expect(loaded(model).filter(\.isPinned).isEmpty)
        // Not starred, so nothing goes to the server.
        #expect(!transport.sent.contains { $0.httpMethod == "PUT" })

        // Kept per company: a new model (the next launch) still has it unpinned.
        let again = ConversationsModel(session: session, defaults: defaults)
        await again.load()
        #expect(loaded(again).last?.name == "Everest")

        await again.togglePin(loaded(again).last!)
        #expect(loaded(again).first?.name == "Everest")
        #expect(defaults.stringArray(forKey: ChatPins.leadUnpinnedKey) == [])
    }

    @Test func pinningAnAgentStarsItOnTheServer() async {
        serve()
        transport.on("PUT /api/companies/c1/resource-memberships/me/agents/ag2", json: #"{"ok":true}"#)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()

        await model.togglePin(loaded(model).first { $0.name == "Mica" }!)

        #expect(loaded(model).prefix(2).map(\.name) == ["Everest", "Mica"])
        let put = transport.sent.last { $0.httpMethod == "PUT" }
        #expect(put?.url?.path() == "/api/companies/c1/resource-memberships/me/agents/ag2")
        #expect(body(put)["starred"] as? Bool == true)
    }

    @Test func pinningATeamChatSavesTheWholeLayoutWithIt() async {
        serve()
        transport.on("PUT /api/sidebar-preferences/me/layout", json: #"{"layout":{}}"#)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()

        await model.togglePin(loaded(model).first { $0.name == "Ben Carter" }!)

        #expect(loaded(model).prefix(2).map(\.name) == ["Everest", "Ben Carter"])
        let put = transport.sent.last { $0.httpMethod == "PUT" }
        let layout = body(put)["layout"] as? [String: Any]
        #expect(layout?["pinnedChats"] as? [String] == ["chat:\(Self.chatId)"])
        #expect((layout?["collapsed"] as? [String: Bool])?["work"] == true, "the website's own layout is kept")
    }

    @Test func aFailedPinIsPutBackAndSaysSo() async {
        serve()
        transport.on("PUT /api/companies/c1/resource-memberships", json: #"{"error":"nope"}"#, status: 500)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()

        await model.togglePin(loaded(model).first { $0.name == "Mica" }!)

        #expect(loaded(model).first { $0.name == "Mica" }?.isPinned == false)
        #expect(model.pinError == "Could not pin Mica. Try again in a moment.")
    }

    @Test func theCapBlocksAPinButNotAnUnpin() async {
        transport.on("GET /api/companies/c1/agents", json: """
        [{"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null},
         {"id":"ag2","name":"Mica","title":null,"role":"designer","status":"idle","reportsTo":"ag1"},
         {"id":"ag4","name":"Quill","title":null,"role":"general","status":"idle","reportsTo":"ag1"},
         {"id":"ag5","name":"Ridge","title":null,"role":"engineer","status":"idle","reportsTo":"ag1"}]
        """)
        transport.on("GET /api/companies/c1/chats", json: """
        [{"agentId":"ag5","issueId":"chat5","lastMessageAt":"2026-12-16T10:00:00.000Z","lastMessagePreview":"Done","lastMessageFromMe":false,"unreadCount":0}]
        """)
        transport.on("GET /api/companies/c1/team-chats", json: Self.teamChats)
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredAgentIds":["ag2","ag4"]}"#)
        transport.on("GET /api/sidebar-preferences/me/layout", json: #"{"layout":{"pinnedChats":["chat:tc1","chat:\#(Self.chatId)"]}}"#)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()

        #expect(model.pinnedCount == ChatPins.cap)
        #expect(loaded(model).map(\.name) == ["Everest", "Mica", "Quill", "Ops room", "Ben Carter", "Ridge"])
        let ridge = loaded(model).last!
        #expect(!model.canTogglePin(ridge))
        await model.togglePin(ridge)
        #expect(loaded(model).last?.isPinned == false)
        #expect(!transport.sent.contains { $0.httpMethod == "PUT" })
        #expect(model.canTogglePin(loaded(model)[1]), "unpinning is always allowed")
    }

    @Test func serversWithoutPinsStillListEveryChat() async {
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: Self.teamChats)
        let model = ConversationsModel(session: session, defaults: defaults)
        await model.load()
        #expect(loaded(model).map(\.name) == ["Everest", "Ops room", "Mica", "Ben Carter"])
    }

    // MARK: Sign-out

    @Test func signOutForgetsTheUnpinnedLead() async throws {
        let tokens = InMemoryTokenStore()
        try tokens.save("saved-token")
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        defaults.set(["c1"], forKey: ChatPins.leadUnpinnedKey)
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        transport.on("POST /api/cli-auth/revoke-current", json: #"{"revoked":true}"#)
        let store = SessionStore(tokenStore: tokens, transport: transport, defaults: defaults, sleep: { _ in })
        await store.restore()

        await store.signOut()

        #expect(defaults.stringArray(forKey: ChatPins.leadUnpinnedKey) == nil)
    }

    // MARK: People

    @Test func newMessageListsActivePeopleButNotMe() async {
        transport.on("GET /api/companies/c1/user-directory", json: """
        {"users":[
         {"principalId":"u1","status":"active","membershipRole":"owner","user":{"id":"u1","name":"John","email":"john@example.com","image":null}},
         {"principalId":"u3","status":"active","membershipRole":"member","user":{"id":"u3","name":null,"email":"priya@example.com","image":null}},
         {"principalId":"u2","status":"active","membershipRole":"member","user":{"id":"u2","name":"Ben Carter","email":null,"image":null}},
         {"principalId":"u9","status":"suspended","membershipRole":null,"user":null}
        ]}
        """)
        let model = ConversationsModel(session: session, defaults: defaults)

        await model.loadPeople()

        #expect(model.people.first?.people.map(\.name) == ["Ben Carter", "priya@example.com"])
        #expect(model.people.first?.people.map(\.id) == ["u2", "u3"])
    }

    @Test func aPersonOpensTheirDirectChat() async throws {
        transport.on("POST /api/companies/c1/team-chats/direct", json: """
        {"id":"\(Self.chatId)","kind":"direct","title":"Direct message","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"}],
         "lastMessageAt":null,"lastMessagePreview":null,"lastMessageFromMe":false,"unreadCount":0,"muted":false}
        """)
        let model = ConversationsModel(session: session, defaults: defaults)

        let chat = try await model.startDirect(with: CompanyPerson(id: "u2", name: "Ben Carter"), in: session.companies[0])

        #expect(chat.id == "chat:\(Self.chatId)")
        #expect(chat.kind == .direct)
        #expect(chat.name == "Ben Carter")
        let post = transport.sent.last
        #expect(post?.httpMethod == "POST")
        #expect(post?.url?.path() == "/api/companies/c1/team-chats/direct")
        #expect(body(post) as? [String: String] == ["userId": "u2"])
    }

    @Test func aGroupIsMadeWithItsPeopleAndAgents() async throws {
        transport.on("POST /api/companies/c1/team-chats", json: """
        {"id":"\(Self.chatId)","kind":"group","title":"Launch crew","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"},{"type":"agent","id":"ag2","name":"Mica"}],
         "lastMessageAt":null,"lastMessagePreview":null,"lastMessageFromMe":false,"unreadCount":0,"muted":false}
        """)
        let model = ConversationsModel(session: session, defaults: defaults)
        let mica = Agent(id: "ag2", name: "Mica", title: nil, role: nil, status: "idle", reportsTo: nil)

        let chat = try await model.startGroup(
            title: "  Launch crew ", people: [CompanyPerson(id: "u2", name: "Ben Carter")], agents: [mica], in: session.companies[0]
        )

        #expect(chat.kind == .group)
        #expect(chat.name == "Launch crew")
        let post = transport.sent.last
        #expect(post?.url?.path() == "/api/companies/c1/team-chats")
        let sent = body(post)
        #expect(sent["title"] as? String == "Launch crew")
        #expect(sent["userIds"] as? [String] == ["u2"])
        #expect(sent["agentIds"] as? [String] == ["ag2"])
    }
}
