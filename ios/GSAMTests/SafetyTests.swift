import AppIntents
import Foundation
import Testing
@testable import GSAM

/// The safety review's findings, each with the test that would have caught it.
@MainActor
@Suite struct SafetyTests {
    let transport = FakeTransport()

    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }
    var posts: [URLRequest] { transport.sent.filter { $0.httpMethod != "GET" } }

    // MARK: Siri never skips Face ID

    @Test(arguments: ["high", "critical"])
    func siriNeverApprovesAHighStakesCard(severity: String) async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            DecisionsTests.card(id: "k1", severity: severity, at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]"),
        ]))
        transport.on("POST", json: "{}")
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"One","issuePrefix":"ONE"}]"#)
        let commands = SiriCommands(client: client)

        let top = try #require(try await commands.topApprovable())
        #expect(try await commands.approve(top) == "T k1. \(SiriCommands.faceIDRefusal)")
        #expect(posts.isEmpty)
    }

    @Test func intentsThatChangeDataNeedAnUnlockedPhone() {
        #expect(ApproveTopIntent.authenticationPolicy == .requiresAuthentication)
        #expect(TellAgentIntent.authenticationPolicy == .requiresAuthentication)
        #expect(AskAgentIntent.authenticationPolicy == .requiresAuthentication)
        #expect(AddTaskIntent.authenticationPolicy == .requiresAuthentication)
    }

    // MARK: The token stays on the GSAM server

    @Test func serverDataNeverSendsTheTokenElsewhere() async {
        let server = Fixtures.baseURL
        #expect(SameServer.url("/api/agent-avatars/a1.png", server: server)?.absoluteString
            == "https://gsam.example.ts.net:3100/api/agent-avatars/a1.png")
        for hostile in ["https://evil.example/a.png", "//evil.example/a.png", "http://gsam.example.ts.net:3100/a.png",
                        "https://gsam.example.ts.net:9999/a.png", "https://gsam.example.ts.net.evil.example:3100/a.png"] {
            #expect(SameServer.url(hostile, server: server) == nil, "\(hostile)")
        }
        // The app's image loader and the notification's avatar both refuse it.
        await #expect(throws: GSAMError.cannotReach) { try await client.imageData(path: "//evil.example/a.png") }
        #expect(transport.sent.isEmpty)
        let sender = try? #require(AgentMessageSender(
            userInfo: ["senderName": "Everest", "senderAgentId": "ag1", "issueId": "i1", "senderAvatarUrl": "/api/agent-avatars/a1.png"],
            category: AgentMessageSender.category
        ))
        #expect(sender?.pictures.first.flatMap { AgentMessageSender.request($0, server: server, token: "t") }?.url?.host() == "gsam.example.ts.net")
    }

    // MARK: Sign-out and a 401 leave nothing behind

    @Test func aRevokedSignInClearsEverythingItLeftOnThePhone() async throws {
        let defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        let folder = FileManager.default.temporaryDirectory.appending(path: "safety-\(UUID().uuidString)")
        let outbox = Outbox(directory: folder.appending(path: "outbox"))
        let cache = ResponseCache(directory: folder.appending(path: "cache"))
        let tokens = InMemoryTokenStore(token: "saved-token")
        let store = SessionStore(tokenStore: tokens, transport: transport, defaults: defaults, cache: cache, outbox: outbox, sleep: { _ in })
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        await store.restore()
        let chat = Conversation(
            id: "agent:ag1", kind: .agent, company: Company(id: "c1", name: "One", issuePrefix: nil), name: "Everest", agentId: "ag1",
            issueId: "i1", lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false,
            names: [:], avatarPath: nil, isWorking: false
        )
        try outbox.add(id: "r1", conversation: chat, body: "Hi", files: [])
        cache.store(Data("{}".utf8), for: Fixtures.baseURL)
        RecentSearches(defaults: defaults).add("payroll")
        defaults.set(["card1"], forKey: DecisionAlerts.seenKey)
        defaults.set(Data("[]".utf8), forKey: SavedStory.key)
        DailyRhythm.save(.init(decisions: 3, at: .now), defaults: defaults)
        WidgetBridge.publishProjects(.sample)
        #expect(ProjectsSnapshot.read() == .sample)

        store.sessionEnded()

        #expect(try tokens.read() == nil)
        #expect(defaults.data(forKey: SessionStore.savedAccountKey) == nil)
        #expect(outbox.items.isEmpty)
        #expect(cache.answer(for: Fixtures.baseURL) == nil)
        #expect(RecentSearches(defaults: defaults).items.isEmpty)
        #expect(defaults.object(forKey: DecisionAlerts.seenKey) == nil)
        #expect(defaults.object(forKey: DailyRhythm.countsKey) == nil)
        #expect(defaults.object(forKey: SavedStory.key) == nil)
        #expect(WidgetCredential.read() == nil)
        #expect(ProjectsSnapshot.read() == nil)
    }

    // MARK: Nothing fires twice

    @Test func shareSendAgainAfterALostAnswerPostsTheSameMessage() async throws {
        transport.on("POST /api/companies/c1/chats/ag1", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", .init(error: URLError(.networkConnectionLost)), .init(body: #"{"id":"m1"}"#))
        let api = ShareAPI(server: Fixtures.baseURL, token: "tok") { try await transport.send($0) }
        let model = ShareModel(api: api)
        let agent = WAgent(id: "ag1", name: "Everest", title: nil, status: "idle", reportsTo: nil, avatarUrl: nil)
        model.targets = [ShareTarget(company: ShareCompany(id: "c1", name: "One"), agent: agent, isLead: true)]
        model.selectedId = model.targets[0].id
        model.note = "See this"
        model.phase = .ready

        #expect(await model.send() == false)
        #expect(await model.send())

        let ids = try transport.sent.filter { $0.url?.path() == "/api/issues/chat1/comments" }.map {
            try JSONDecoder().decode([String: String].self, from: try #require($0.httpBody))["clientRequestId"]
        }
        #expect(ids.count == 2)
        #expect(ids[0] == ids[1])
    }

    @Test func aTapOnAHeldCardSendsNothingAndTheHoldSendsOnce() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            DecisionsTests.card(id: "a", severity: "low", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]"),
        ]))
        transport.on("POST /api/approvals/ap1/approve", json: "{}")
        let session = Session(
            client: client,
            account: try GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "One", issuePrefix: nil)]
        )
        let model = DecisionsModel(session: session)
        model.holdDelay = .seconds(60)
        await model.load()
        let decision = try #require(model.phoneCards.first)

        model.hold(decision.card.actions[0], on: decision)
        #expect(await model.run(decision.card.actions[0], on: decision) == false)
        #expect(posts.isEmpty)
        await model.flush()?.value
        #expect(posts.count == 1)
    }

    @Test func theSameCardFromAWidgetAndANotificationSendsOnce() async throws {
        let card = DecisionsTests.card(id: "k1", severity: "low", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]")
        // Decided by the first tap: the feed no longer has it.
        transport.on("GET /api/companies/c1/decisions-feed", .init(body: DecisionsTests.feed([card])), .init(body: DecisionsTests.feed([])))
        transport.on("POST", json: "{}")

        let widget = await WidgetActionRunner.run(actionId: "approve", cardId: "k1", companyId: "c1", server: Fixtures.baseURL, token: "t") {
            try await transport.send($0)
        }
        let notification = await DecisionAlerts.approve(cardId: "k1", companyId: "c1", client: client)

        #expect(widget)
        #expect(notification == nil)
        #expect(posts.count == 1)
    }

    @Test func aFileNameFromTheServerStaysInItsFolder() throws {
        let item = try GSAMClient.decoder.decode(WSDeliverable.self, from: Data(
            #"{"id":"../w1","title":"T","kind":"report","openPath":"/api/x","originalFilename":"../../Library/Application Support/gsam-outbox/outbox.json"}"#.utf8
        ))
        let folder = PreviewFiles.folder.standardizedFileURL.path()
        #expect(item.localFile.standardizedFileURL.path().hasPrefix(folder))
        #expect(item.localFile.lastPathComponent == "..-..-Library-Application Support-gsam-outbox-outbox.json")
    }

    // MARK: Links only navigate

    @Test func aDeepLinkOnlyNavigates() {
        let cases: [(String, DeepLink)] = [
            ("gsam://decision/k1?action=approve", .decision("k1")),
            ("gsam://decision/k1/approve", .decision("k1")),
            ("gsam://approve/k1", .today),
            ("gsam://briefing?send=1", .briefing),
            ("gsam://new-task?title=Wire%20money", .newTask),
            ("gsam://week", .week),
            ("gsam://open?href=/api/approvals/a/approve", .open("/api/approvals/a/approve")),
        ]
        for (text, expected) in cases {
            #expect(DeepLink(url: URL(string: text)!) == expected, "\(text)")
        }
        // An API path in `open` opens a screen, never the request itself.
        #expect(AppLink(href: "/api/approvals/a/approve", server: Fixtures.baseURL) == .approval("a"))
        #expect(!AppLink.approval("a").isScreen)
    }

    // MARK: Low findings, fixed in build 60

    var session: Session {
        Session(
            client: client,
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "One", issuePrefix: nil)]
        )
    }

    func requestIds(_ path: String) -> [String?] {
        transport.sent.filter { $0.httpMethod == "POST" && $0.url?.path() == path }.map {
            (try? JSONSerialization.jsonObject(with: $0.httpBody ?? Data()) as? [String: Any])?["clientRequestId"] as? String
        }
    }

    /// L5: Try again after a failed send posts the same message, so the server keeps one.
    @Test func tryingAgainAfterAFailureReusesTheRequestId() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            DecisionsTests.card(id: "a", severity: "low", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.reject)]"),
        ]))
        transport.on("POST /api/issues/i1/comments", .init(status: 502), .init(body: "{}"))
        let model = DecisionsModel(session: session)
        await model.load()
        let decision = try #require(model.phoneCards.first)

        #expect(await model.run(decision.card.actions[0], on: decision, value: "Not this week") == false)
        #expect(await model.run(decision.card.actions[0], on: decision, value: "Not this week"))

        let ids = requestIds("/api/issues/i1/comments")
        #expect(ids.count == 2)
        #expect(ids[0] != nil && ids[0] == ids[1])

        // A chat message's Try again keeps its id too.
        transport.on("POST /api/issues/chat9/comments", .init(status: 500), .init(body: """
        {"id":"m9","issueId":"chat9","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Hi","createdAt":"2026-12-15T12:00:00.000Z"}
        """))
        let chat = ChatModel(conversation: Conversation(
            id: "chat:chat9", kind: .group, company: session.companies[0], name: "Ops", agentId: nil, issueId: "chat9",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
        ), session: session, outbox: .fresh)
        chat.draft = "Hi"
        await chat.send()
        await chat.retry(try #require(chat.messages.first))
        let chatIds = requestIds("/api/issues/chat9/comments")
        #expect(chatIds.count == 2)
        #expect(chatIds[0] != nil && chatIds[0] == chatIds[1])
    }

    /// L7: a Face ID answer that comes back after the deck moved does not skip the card now on top.
    @Test func triageMovesOnOnlyPastTheCardItDecided() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            DecisionsTests.card(id: "a", severity: "high", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]"),
            DecisionsTests.card(id: "b", severity: "low", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]"),
        ]))
        let model = DecisionsModel(session: session)
        await model.load()
        let cards = model.phoneCards
        try #require(cards.count == 2)
        var deck = TriageDeck(cards)

        deck.decide(cards[0].id)
        deck.pass(cards[0].id)
        #expect(deck.current?.id == cards[1].id)
        // Face ID began on "a"; the deck is on "b" when it answers: "b" stays.
        deck.pass(cards[0].id)
        #expect(deck.current?.id == cards[1].id)
    }

    /// L10: sign-out deletes the files saved for Quick Look and the review screen.
    @Test func signOutDeletesPreviewFiles() throws {
        let item = try GSAMClient.decoder.decode(WSDeliverable.self, from: Data(
            #"{"id":"w1","title":"Brief","kind":"report","openPath":"/api/x","originalFilename":"brief.pdf"}"#.utf8
        ))
        let chatFile = PreviewFiles.folder.appending(path: "chat-files/f1/photo.jpg")
        for file in [item.localFile, chatFile] {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data("x".utf8).write(to: file)
        }
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "t"), transport: transport, defaults: .fresh, outbox: .fresh, sleep: { _ in })

        store.sessionEnded()

        #expect(!FileManager.default.fileExists(atPath: item.localFile.path()))
        #expect(!FileManager.default.fileExists(atPath: chatFile.path()))
    }

    /// L9: a flush in flight at sign-out sends nothing after the request it is on.
    @Test func anOutboxFlushStopsAtSignOut() async throws {
        let outbox = Outbox.fresh
        let signsOut = SignsOutOnFirstPost(outbox: outbox)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: signsOut)
        for (id, issue) in [("r1", "a"), ("r2", "b"), ("r3", "a")] {
            try outbox.add(id: id, conversation: Conversation(
                id: "chat:\(issue)", kind: .group, company: session.companies[0], name: "Ops", agentId: nil, issueId: issue,
                lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
            ), body: "Hi", files: [])
        }

        await outbox.flush(client: client)

        #expect(signsOut.posted == ["r1"])
        #expect(outbox.items.isEmpty)
        #expect(outbox.sent.isEmpty)
        #expect(!FileManager.default.fileExists(atPath: outbox.directory.path()))
    }
}

/// Posts the comment, but signs out (clears the outbox) while doing it.
private final class SignsOutOnFirstPost: HTTPTransport, @unchecked Sendable {
    let outbox: Outbox
    private let lock = NSLock()
    private var ids: [String] = []
    var posted: [String] { lock.withLock { ids } }

    init(outbox: Outbox) { self.outbox = outbox }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let body = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any]) ?? [:]
        lock.withLock { ids.append(body["clientRequestId"] as? String ?? "?") }
        await outbox.clear()
        let comment = #"{"id":"c1","issueId":"a","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Hi","createdAt":"2026-12-15T12:00:00.000Z"}"#
        return (Data(comment.utf8), HTTPURLResponse(url: request.url!, statusCode: 201, httpVersion: nil, headerFields: nil)!)
    }
}
