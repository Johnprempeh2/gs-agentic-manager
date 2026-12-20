import Foundation
import Testing
@testable import GSAM

/// Back-to-back messages join the agent's current reply (build 85 report).
@MainActor
@Suite struct ChatSteerTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    var everest: Conversation {
        Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: ["ag1": "Everest"]
        )
    }

    static let posted = FakeTransport.Reply(status: 201, body: """
    {"id":"c2","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Five slides","createdAt":"2026-12-20T12:00:00.000Z"}
    """)

    static func queue(_ disposition: String, revision: String = "r1", holds: Bool = true) -> FakeTransport.Reply {
        .init(body: """
        {"issueId":"chat1","queueId":"wake7","state":"deferred","targetRunId":"run7","revision":"\(revision)","protocol":"paperclip_runner_v1",
         "steeringDisposition":"\(disposition)","entries":\(holds ? #"[{"comment":{"id":"c2"},"position":0,"canEdit":true,"canDiscard":true}]"# : "[]")}
        """)
    }

    func requests(_ method: String, _ suffix: String) -> [URLRequest] {
        transport.sent.filter { $0.httpMethod == method && ($0.url?.path() ?? "").hasSuffix(suffix) }
    }

    func json(_ request: URLRequest?) -> [String: String] {
        (try? JSONSerialization.jsonObject(with: request?.httpBody ?? Data()) as? [String: String]) ?? [:]
    }

    func chat() -> ChatModel {
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        chat.draft = "Five slides"
        return chat
    }

    @Test func aMessageDuringALiveReplyIsSteeredIntoIt() async {
        transport.on("POST /api/issues/chat1/queued-comments/c2/steer", Self.queue("temporarily_unavailable", holds: false))
        transport.on("GET /api/issues/chat1/queued-comments", Self.queue("available"))
        transport.on("POST /api/issues/chat1/comments", Self.posted)
        let chat = chat()

        await chat.send(steer: ChatSteer.steers(.working("Drafting slide 3"), asNewMessage: false))

        let steer = requests("POST", "/steer")
        #expect(steer.count == 1)
        #expect(json(steer.first) == ["queueId": "wake7", "revision": "r1", "targetRunId": "run7"])
        #expect(chat.messages.map(\.id) == ["c2"])
        #expect(chat.messages.first?.status == .sent)
        #expect(chat.messages.first?.steer == .accepted)
        #expect(ChatSteer.label(.accepted, agent: "Everest") == "Everest is taking this into account")
    }

    @Test func aRefusedSteerLeavesTheMessageQueuedForTheNextReply() async {
        // The runner cannot steer (409 twice): the posted message is kept.
        transport.on("POST /api/issues/chat1/queued-comments/c2/steer",
                     .init(status: 409, body: #"{"error":"This runner does not support same-turn steering","code":"steering_unsupported"}"#))
        transport.on("GET /api/issues/chat1/queued-comments", Self.queue("available"))
        transport.on("POST /api/issues/chat1/comments", Self.posted)
        let chat = chat()

        await chat.send(steer: true)

        #expect(requests("POST", "/steer").count == 2)
        #expect(requests("POST", "/chat1/comments").count == 1)
        #expect(chat.messages.map(\.id) == ["c2"])
        #expect(chat.messages.first?.status == .sent)
        #expect(chat.messages.first?.steer == .queued)
        #expect(chat.draft.isEmpty)
    }

    @Test func anUnsupportedRunnerIsNeverAskedToSteer() async {
        // Agent chats answer "unsupported": no steer request, queued for the next reply.
        transport.on("GET /api/issues/chat1/queued-comments", Self.queue("unsupported"))
        transport.on("POST /api/issues/chat1/comments", Self.posted)
        let chat = chat()

        await chat.send(steer: true)

        #expect(requests("POST", "/steer").isEmpty)
        #expect(chat.messages.first?.steer == .queued)
    }

    @Test func anIdleAgentGetsAnOrdinaryMessage() async {
        transport.on("POST /api/issues/chat1/comments", Self.posted)
        let chat = chat()

        await chat.send(steer: ChatSteer.steers(.unknown, asNewMessage: false))

        #expect(requests("GET", "/queued-comments").isEmpty)
        #expect(requests("POST", "/steer").isEmpty)
        #expect(chat.messages.first?.steer == nil)
        #expect(!ChatSteer.steers(.queued(since: Date()), asNewMessage: false))
    }

    @Test func sendAsANewMessageBypassesSteering() async {
        transport.on("GET /api/issues/chat1/queued-comments", Self.queue("available"))
        transport.on("POST /api/issues/chat1/comments", Self.posted)
        let chat = chat()

        await chat.send(steer: ChatSteer.steers(.working("Drafting"), asNewMessage: true))

        #expect(requests("GET", "/queued-comments").isEmpty)
        #expect(requests("POST", "/steer").isEmpty)
        #expect(chat.messages.first?.steer == nil)
    }

    @Test func aRetryKeepsTheIdempotencyKeyAndStillSteers() async {
        transport.on("POST /api/issues/chat1/queued-comments/c2/steer", Self.queue("temporarily_unavailable", holds: false))
        transport.on("GET /api/issues/chat1/queued-comments", Self.queue("available"))
        transport.on("POST /api/issues/chat1/comments", .init(status: 500, body: #"{"error":"Busy"}"#), Self.posted)
        let chat = chat()

        await chat.send(steer: true)
        guard let failed = chat.messages.first, case .failed = failed.status else {
            Issue.record("Expected a failed send, got \(chat.messages)")
            return
        }
        #expect(failed.steer == .adding)
        await chat.retry(failed)

        let keys = requests("POST", "/chat1/comments").map { json($0)["clientRequestId"] }
        #expect(keys.count == 2)
        #expect(keys[0] != nil && keys[0] == keys[1])
        #expect(chat.messages.first?.steer == .accepted)
    }

    @Test func noConnectionSendsItLaterAsAnOrdinaryMessage() async {
        transport.on("POST /api/issues/chat1/comments", .init(error: URLError(.notConnectedToInternet)))
        let chat = chat()

        await chat.send(steer: true)

        #expect(chat.messages.first?.status == .queued)
        #expect(chat.messages.first?.steer == nil)
        #expect(requests("GET", "/queued-comments").isEmpty)
    }
}
