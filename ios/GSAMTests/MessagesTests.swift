import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct MessagesTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let agents = """
    [{"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null},
     {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"idle","reportsTo":"ag1"},
     {"id":"ag3","name":"Old","title":null,"role":"general","status":"terminated","reportsTo":"ag1"}]
    """

    static let agentChats = """
    [{"agentId":"ag2","issueId":"chat2","lastMessageAt":"2026-12-15T10:00:00.000Z","lastMessagePreview":"Logo files?","lastMessageFromMe":true,"unreadCount":0}]
    """

    static let teamChats = """
    [{"id":"tc1","identifier":"GRE-1","kind":"group","title":"Ops room","members":[{"type":"user","id":"u1","name":"John"},{"type":"agent","id":"ag2","name":"Mica"}],
      "lastMessageAt":"2026-12-15T12:00:00.000Z","lastMessagePreview":"Deploy after six","lastMessageFromMe":false,"unreadCount":3,"muted":false}]
    """

    @Test func listsChatsNewestFirstWithTheLeadAlwaysShown() async {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/chats", json: Self.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: Self.teamChats)
        let model = ConversationsModel(session: session)

        await model.load()

        guard case let .loaded(rows) = model.state else {
            Issue.record("Expected loaded, got \(model.state)")
            return
        }
        #expect(rows.map(\.name) == ["Everest", "Ops room", "Mica"]) // the lead is pinned by default (APP-19)
        #expect(rows[2].subtitle == "You: Logo files?")
        #expect(rows[0].subtitle == "Start a chat")
        #expect(model.unreadCount == 3)
        #expect(model.agents.first?.agents.map(\.name) == ["Everest", "Mica"])
    }

    @Test func searchMatchesNamesAndMessages() async {
        transport.on("/agents", json: Self.agents)
        transport.on("/chats", json: Self.agentChats)
        transport.on("/team-chats", json: Self.teamChats)
        let model = ConversationsModel(session: session)
        await model.load()

        model.search = "deploy"
        #expect(model.visible.map(\.name) == ["Ops room"])
        model.search = "mic"
        #expect(model.visible.map(\.name) == ["Mica"])
    }

    @Test func firstMessageToAnAgentOpensTheChatThenSends() async {
        transport.on("POST /api/companies/c1/chats/ag1", json: #"{"id":"chat1","title":"Chat"}"#)
        transport.on("POST /api/issues/chat1/comments", json: """
        {"id":"m1","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Hello","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
        let model = ConversationsModel(session: session)
        let agent = Agent(id: "ag1", name: "Everest", title: nil, role: nil, status: "idle", reportsTo: nil)
        let chat = ChatModel(conversation: model.conversation(for: agent, in: session.companies[0]), session: session, outbox: .fresh)

        chat.draft = "  Hello "
        await chat.send()

        #expect(chat.messages.map(\.body) == ["Hello"])
        #expect(chat.messages.first?.fromMe == true)
        #expect(chat.messages.first?.status == .sent)
        #expect(chat.conversation.issueId == "chat1")
        #expect(chat.draft.isEmpty)
        let post = transport.sent.last
        let body = try? JSONSerialization.jsonObject(with: post?.httpBody ?? Data()) as? [String: String]
        #expect(body?["body"] == "Hello")
        #expect(body?["clientRequestId"]?.isEmpty == false)
    }

    @Test func aFailedSendStaysWithTheReasonAndRetries() async {
        transport.on("POST /api/issues/chat2/comments", .init(status: 500), .init(body: """
        {"id":"m9","issueId":"chat2","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Hi","createdAt":"2026-12-15T12:00:00.000Z"}
        """))
        let conversation = Conversation(
            id: "agent:ag2", kind: .agent, company: session.companies[0], name: "Mica", agentId: "ag2", issueId: "chat2",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
        )
        let chat = ChatModel(conversation: conversation, session: session, outbox: .fresh)

        chat.draft = "Hi"
        await chat.send()
        guard let failed = chat.messages.first, case .failed = failed.status else {
            Issue.record("Expected a failed message, got \(chat.messages)")
            return
        }

        await chat.retry(failed)
        #expect(chat.messages.map(\.id) == ["m9"])
    }

    @Test func loadsHistoryOldestFirstAndNamesAuthors() async {
        transport.on("GET /api/issues/tc1/comments", json: """
        [{"id":"m2","issueId":"tc1","authorType":"agent","authorAgentId":"ag2","authorUserId":null,"body":"Done","createdAt":"2026-12-15T12:01:00.000Z"},
         {"id":"m1","issueId":"tc1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Go","createdAt":"2026-12-15T12:00:00.000Z"}]
        """)
        transport.on("POST /api/issues/tc1/read", json: #"{"id":"tc1"}"#)
        let conversation = Conversation(
            id: "chat:tc1", kind: .group, company: session.companies[0], name: "Ops room", agentId: nil, issueId: "tc1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 1, muted: false,
            names: ["ag2": "Mica", "u1": "John"]
        )
        let chat = ChatModel(conversation: conversation, session: session, outbox: .fresh)

        await chat.loadLatest()

        #expect(chat.messages.map(\.body) == ["Go", "Done"])
        #expect(chat.messages[0].fromMe)
        #expect(chat.messages[1].author == "Mica")
        #expect(transport.sent.contains { $0.url?.path() == "/api/issues/tc1/read" })
    }
}
