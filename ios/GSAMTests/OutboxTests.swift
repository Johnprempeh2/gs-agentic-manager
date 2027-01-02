import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct OutboxTests {
    let transport = FakeTransport()
    let directory = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
    let outbox: Outbox

    init() {
        outbox = Outbox(directory: directory)
    }

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    func chat(_ issueId: String) -> Conversation {
        Conversation(
            id: "chat:\(issueId)", kind: .group, company: session.companies[0], name: "Ops", agentId: nil, issueId: issueId,
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
        )
    }

    static func comment(_ id: String, issue: String) -> FakeTransport.Reply {
        .init(status: 201, body: """
        {"id":"\(id)","issueId":"\(issue)","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"x","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
    }

    /// The request ids of the comments posted to one chat, in order.
    func postedIds(_ issueId: String) -> [String] {
        transport.sent.filter { $0.httpMethod == "POST" && $0.url?.path() == "/api/issues/\(issueId)/comments" }.compactMap {
            (try? JSONSerialization.jsonObject(with: $0.httpBody ?? Data()) as? [String: String])?["clientRequestId"]
        }
    }

    /// GSAM starting again: the message waits, and goes once it answers.
    @Test func queuesWhileTheServerIsAway() async {
        transport.on("POST /api/issues/away/comments", .init(status: 502, body: "<html>"))
        let model = ChatModel(conversation: chat("away"), session: session, outbox: outbox)
        model.draft = "Hi"
        await model.send()
        #expect(model.messages.map(\.status) == [.queued])
        #expect(outbox.items.map(\.id) == postedIds("away"))
    }

    @Test func queuesOnNoConnectionButNotOnARefusal() async {
        transport.on("POST /api/issues/off/comments", .init(error: URLError(.notConnectedToInternet)))
        transport.on("POST /api/issues/gone/comments", .init(status: 404, body: #"{"error":"Issue not found"}"#))
        let offline = ChatModel(conversation: chat("off"), session: session, outbox: outbox)
        let refused = ChatModel(conversation: chat("gone"), session: session, outbox: outbox)

        offline.draft = "Hi"
        await offline.send()
        refused.draft = "Hello"
        await refused.send()

        #expect(offline.messages.map(\.status) == [.queued])
        #expect(outbox.items.map(\.id) == postedIds("off"))
        #expect(outbox.items.map(\.body) == ["Hi"])
        guard case .failed = refused.messages.first?.status else {
            Issue.record("Expected failed, got \(refused.messages)")
            return
        }
        #expect(outbox.items.count == 1)
    }

    @Test func flushesInOrderPerChatPostingEachOnceWithItsRequestId() async throws {
        transport.on("POST /api/issues/a/comments", .init(error: URLError(.timedOut)), Self.comment("ca1", issue: "a"), Self.comment("ca2", issue: "a"))
        transport.on("POST /api/issues/b/comments", Self.comment("cb1", issue: "b"))
        try outbox.add(id: "a1", conversation: chat("a"), body: "first", files: [])
        try outbox.add(id: "b1", conversation: chat("b"), body: "other", files: [])
        try outbox.add(id: "a2", conversation: chat("a"), body: "second", files: [])

        await outbox.flush(client: session.client)
        #expect(outbox.items.count == 3)
        await outbox.flush(client: session.client)
        await outbox.flush(client: session.client)

        #expect(outbox.items.isEmpty)
        // The first try failed; the retry kept a1's id, and nothing posted twice.
        #expect(postedIds("a") == ["a1", "a1", "a2"])
        #expect(postedIds("b") == ["b1"])
        #expect(outbox.sent["a1"]?.id == "ca1")
    }

    @Test func uploadsAFileAfterItsMessage() async throws {
        transport.on("POST /api/issues/a/comments", Self.comment("c9", issue: "a"))
        transport.on("POST /api/companies/c1/issues/a/attachments", .init(status: 201, body: """
        {"id":"f1","issueCommentId":"c9","contentType":"audio/mp4","byteSize":3,"originalFilename":"voice-note.m4a","contentPath":"/api/attachments/f1/content"}
        """))
        let note = ChatUpload(data: Data("m4a".utf8), filename: "voice-note.m4a", contentType: "audio/mp4")
        try outbox.add(id: "v1", conversation: chat("a"), body: "🎤 Hello", files: [note])

        await outbox.flush(client: session.client)

        #expect(outbox.items.isEmpty)
        let paths = transport.sent.compactMap { $0.url?.path() }
        #expect(paths == ["/api/issues/a/comments", "/api/companies/c1/issues/a/attachments"])
        let upload = String(decoding: transport.sent[1].httpBody ?? Data(), as: UTF8.self)
        #expect(upload.contains("c9"))
        #expect(upload.contains("m4a"))
        let left = try FileManager.default.contentsOfDirectory(atPath: directory.path())
        #expect(left == ["outbox.json"])
    }

    @Test func aRefusalMarksItFailedAndMovesOn() async throws {
        transport.on("POST /api/issues/a/comments", .init(status: 422, body: #"{"error":"Chat closed"}"#), Self.comment("ca2", issue: "a"))
        try outbox.add(id: "a1", conversation: chat("a"), body: "first", files: [])
        try outbox.add(id: "a2", conversation: chat("a"), body: "second", files: [])

        await outbox.flush(client: session.client)
        await outbox.flush(client: session.client)

        #expect(outbox.items.map(\.id) == ["a1"])
        #expect(outbox.items.first?.failure == "GSAM said: Chat closed")
        #expect(outbox.waitingCount == 0)
        #expect(postedIds("a") == ["a1", "a2"])
    }

    @Test func persistsAndReloads() async throws {
        let photo = ChatUpload(data: Data("jpg".utf8), filename: "photo.jpg", contentType: "image/jpeg")
        try outbox.add(id: "p1", conversation: chat("a"), body: "📎 photo.jpg", files: [photo])

        let reloaded = Outbox(directory: directory)

        #expect(reloaded.items == outbox.items)
        let file = try #require(reloaded.items.first?.files.first)
        #expect(try Data(contentsOf: directory.appending(path: file.storedName)) == Data("jpg".utf8))
    }

    @Test func aChatShowsItsQueuedMessagesAndSwapsThemOnceSent() async throws {
        transport.on("POST /api/issues/a/comments", Self.comment("ca1", issue: "a"))
        try outbox.add(id: "a1", conversation: chat("a"), body: "first", files: [])
        let model = ChatModel(conversation: chat("a"), session: session, outbox: outbox)

        model.syncOutbox()
        #expect(model.messages.map(\.status) == [.queued])
        await model.sendNow()

        #expect(model.messages.map(\.id) == ["ca1"])
        #expect(model.messages.first?.status == .sent)
    }

    @Test func signOutClearsIt() async throws {
        let defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!
        try outbox.add(id: "a1", conversation: chat("a"), body: "first", files: [
            ChatUpload(data: Data("x".utf8), filename: "x.txt", contentType: "text/plain"),
        ])
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "t"), transport: transport, defaults: defaults, outbox: outbox, sleep: { _ in })

        await store.signOut()

        #expect(outbox.items.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: directory.path()))
        #expect(Outbox(directory: directory).items.isEmpty)
    }
}
