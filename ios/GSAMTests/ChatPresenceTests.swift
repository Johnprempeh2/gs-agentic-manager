import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ChatPresenceTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let typing = #"{"typing":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","expiresAt":null}]}"#
    static let receipts = #"{"receipts":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","lastReadAt":"2026-12-15T10:42:30.000Z","lastReadCommentId":"m2"}]}"#

    func message(_ id: String, fromMe: Bool, status: ChatModel.Message.Status = .sent) -> ChatModel.Message {
        ChatModel.Message(id: id, body: id, createdAt: Date(), fromMe: fromMe, author: fromMe ? nil : "Everest", status: status)
    }

    func receipt(_ name: String, read commentId: String?) -> ChatReadReceipts.Receipt {
        .init(actorType: "agent", name: name, lastReadAt: ISO8601.parse("2026-12-15T10:42:30.000Z")!, lastReadCommentId: commentId)
    }

    @Test func decodesTypingAndReceipts() async throws {
        transport.on("GET /api/issues/chat1/typing", json: Self.typing)
        transport.on("GET /api/issues/chat1/read-receipts", json: Self.receipts)
        let client = session.client

        let typing = try await client.typing(issueId: "chat1")
        let read = try await client.readReceipts(issueId: "chat1")

        #expect(typing.typing.map(\.name) == ["Everest"])
        #expect(typing.typing.first?.actorType == "agent")
        #expect(read.receipts.first?.lastReadCommentId == "m2")
        #expect(read.receipts.first?.lastReadAt == ISO8601.parse("2026-12-15T10:42:30Z"))
    }

    @Test func typingPingSendsTheFlag() async throws {
        transport.on("POST /api/issues/chat1/typing", Reply(status: 204, body: ""))
        try await session.client.setTyping(issueId: "chat1", true)

        let body = try #require(transport.sent.last?.httpBody)
        #expect(try JSONSerialization.jsonObject(with: body) as? [String: Bool] == ["typing": true])
    }

    @Test func seenShowsUnderMyLastMessageOnceRead() {
        let utc = TimeZone(identifier: "UTC")!
        let mineLast = [message("m1", fromMe: false), message("m2", fromMe: true)]

        #expect(ChatPresence.seenLabel(messages: mineLast, receipts: [receipt("Everest", read: "m2")], timeZone: utc) == "Seen 10:42")
        // Read only up to an earlier message, or nobody has read.
        #expect(ChatPresence.seenLabel(messages: mineLast, receipts: [receipt("Everest", read: "m1")], timeZone: utc) == nil)
        #expect(ChatPresence.seenLabel(messages: mineLast, receipts: [receipt("Everest", read: nil)], timeZone: utc) == nil)
        #expect(ChatPresence.seenLabel(messages: mineLast, receipts: [], timeZone: utc) == nil)
        // The agent has the last word, or my message is still sending.
        let theirsLast = [message("m2", fromMe: true), message("m3", fromMe: false)]
        #expect(ChatPresence.seenLabel(messages: theirsLast, receipts: [receipt("Everest", read: "m3")], timeZone: utc) == nil)
        let sending = [message("m1", fromMe: false), message("local", fromMe: true, status: .sending)]
        #expect(ChatPresence.seenLabel(messages: sending, receipts: [receipt("Everest", read: "m1")], timeZone: utc) == nil)
        // Several readers: who has seen it.
        let group = [receipt("Ben", read: "m2"), receipt("Everest", read: "m1"), receipt("Mica", read: "m2")]
        #expect(ChatPresence.seenLabel(messages: mineLast, receipts: group, timeZone: utc) == "Seen by Ben, Mica")
    }

    @Test func chatShowsTheAgentTypingAndSeen() async {
        transport.on("GET /api/issues/chat1/comments", json: """
        [{"id":"m2","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Shorter please","createdAt":"2026-12-15T10:40:00.000Z"},
         {"id":"m1","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"body":"Deck ready","createdAt":"2026-12-15T10:00:00.000Z"}]
        """)
        transport.on("GET /api/issues/chat1/typing", json: Self.typing)
        transport.on("GET /api/issues/chat1/read-receipts", json: Self.receipts)
        transport.on("/api/issues/chat1", json: "[]")
        let conversation = Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: ["ag1": "Everest"]
        )
        let chat = ChatModel(conversation: conversation, session: session, outbox: .fresh)

        await chat.loadLatest()
        await chat.refreshPresence(receipts: true)

        #expect(chat.typingNames == ["Everest"])
        #expect(chat.seenLabel?.hasPrefix("Seen ") == true)
        // Viewing the chat marks it read for John, as the website does.
        #expect(transport.sent.contains { $0.httpMethod == "POST" && $0.url?.path() == "/api/issues/chat1/read" })
    }

    @Test func anOlderServerShowsNeither() async {
        transport.on("/typing", json: #"{"error":"Not found"}"#, status: 404)
        transport.on("/read-receipts", json: #"{"error":"Not found"}"#, status: 404)
        let conversation = Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
        )
        let chat = ChatModel(conversation: conversation, session: session, outbox: .fresh)

        await chat.refreshPresence(receipts: true)

        #expect(chat.typingNames.isEmpty)
        #expect(chat.seenLabel == nil)
    }
}

private typealias Reply = FakeTransport.Reply
