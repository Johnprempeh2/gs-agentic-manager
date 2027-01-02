import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct OfflineCacheTests {
    let transport = FakeTransport()
    let cache = ResponseCache(directory: FileManager.default.temporaryDirectory.appending(path: "gsam-cache-\(UUID().uuidString)"))

    var client: GSAMClient {
        GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport, cache: cache)
    }

    static let offline = FakeTransport.Reply(error: URLError(.notConnectedToInternet))

    @Test func servesTheLastAnswerOnlyWhenTheServerCannotBeReached() async throws {
        transport.on("GET /api/companies/c1/attention", .init(body: Fixtures.attention), Self.offline)

        let online = try await client.attention(companyId: "c1")
        let offline = try await client.attention(companyId: "c1")

        #expect(offline == online)
        #expect(offline.items.count == 1)
    }

    @Test(arguments: [(401, GSAMError.signedOut), (403, GSAMError.forbidden), (404, GSAMError.server(status: 404, message: nil))])
    func errorsFromTheServerAreNotHidden(status: Int, expected: GSAMError) async throws {
        transport.on("GET /api/companies/c1/attention", .init(body: Fixtures.attention), .init(status: status, body: "{}"))

        _ = try await client.attention(companyId: "c1")
        await #expect(throws: expected) { try await client.attention(companyId: "c1") }
    }

    /// While GSAM starts again after an update the pages stay, and the banner says why.
    @Test(arguments: [502, 503, 504]) func aServerThatIsAwayIsLikeNoSignal(status: Int) async throws {
        transport.on("GET /api/companies/c1/attention", .init(body: Fixtures.attention), .init(status: status, body: "<html>"))
        transport.on("GET /api/companies/c1/agents", .init(status: status, body: "<html>"))

        let before = try await client.attention(companyId: "c1")
        #expect(try await client.attention(companyId: "c1") == before)

        let error = await #expect(throws: GSAMError.self) { try await client.agents(companyId: "c1") }
        #expect(error?.localizedDescription.hasPrefix("GSAM is not answering.") == true)
    }

    @Test func anErrorInsideTheServerIsShown() async throws {
        transport.on("GET /api/companies/c1/attention", .init(body: Fixtures.attention), .init(status: 500, body: "{}"))
        _ = try await client.attention(companyId: "c1")
        await #expect(throws: GSAMError.server(status: 500, message: nil)) { try await client.attention(companyId: "c1") }
    }

    @Test(arguments: ["/api/cases/d1", "/api/cases/d1/events", "/api/goals/g1", "/api/projects/pr1/tree", "/api/companies/c1/email/tasks/t1", "/api/issues/t1", "/api/issues/t1/documents", "/api/companies/c1/organisations/o1/history",
                      "/api/companies/c1/search/recent-client-activity", "/api/companies/c1/weekly-report"])
    func aPageOpenedFromAListIsKeptToo(path: String) {
        #expect(ResponseCache.caches(method: "GET", path: path))
        #expect(!ResponseCache.caches(method: "GET", path: path, query: ["q": "fern"]))
    }

    @Test(arguments: ["/api/issues/t1/live-runs", "/api/issues/t1/queued-comments", "/api/companies/c1/heartbeat-runs", "/api/companies/c1/secrets", "/api/agents/a1/instructions-bundle"])
    func whatIsAskedEveryFewSecondsOrPrivateIsNot(path: String) {
        #expect(!ResponseCache.caches(method: "GET", path: path))
    }

    @Test func nothingSavedStillSaysCannotReach() async {
        transport.on("GET /api/companies/c1/attention", Self.offline)
        await #expect(throws: GSAMError.cannotReach) { try await client.attention(companyId: "c1") }
    }

    /// The open pages load again once GSAM was away and answers, and only then.
    @Test func pagesLoadAgainOnceGSAMIsBack() async throws {
        let status = OfflineStatus()
        let answers = FakeTransport()
        answers.on("GET /api/health", .init(status: 502), Self.offline, .init())
        @Sendable func asks() async -> Bool {
            guard let (_, response) = try? await answers.send(URLRequest(url: Fixtures.baseURL.appending(path: "api/health"))) else { return false }
            return (response as? HTTPURLResponse)?.statusCode == 200
        }
        status.servedSaved(from: .now)
        status.noAnswer(every: .milliseconds(5), answers: asks)
        status.noAnswer(every: .milliseconds(5), answers: asks) // one watch, however many pages failed
        for _ in 0 ..< 400 where status.returns == 0 { try await Task.sleep(for: .milliseconds(5)) }
        #expect(status.returns == 1)
        #expect(status.updatedAt == nil)
        #expect(answers.sent.count == 3)

        // It answers at once: one page failed, GSAM was not away.
        status.noAnswer(every: .milliseconds(5), answers: asks)
        for _ in 0 ..< 400 where answers.sent.count == 3 { try await Task.sleep(for: .milliseconds(5)) }
        try await Task.sleep(for: .milliseconds(50))
        #expect(answers.sent.count == 4)
        #expect(status.returns == 1)
    }

    @Test func signInAndChatPollsAreNotSaved() async throws {
        transport.on("GET /api/cli-auth/me", .init(body: Fixtures.account), Self.offline)
        transport.on("GET /api/issues/chat1/typing", .init(body: #"{"typing":[]}"#), Self.offline)

        _ = try await client.account()
        _ = try await client.typing(issueId: "chat1")

        await #expect(throws: GSAMError.cannotReach) { try await client.account() }
        await #expect(throws: GSAMError.cannotReach) { try await client.typing(issueId: "chat1") }
        #expect(!ResponseCache.caches(method: "GET", path: "/api/cli-auth/me"))
        #expect(!ResponseCache.caches(method: "POST", path: "/api/companies/c1/issues"))
        #expect(ResponseCache.caches(method: "GET", path: "/api/companies/c1/decisions-feed"))
        // A chat's newest page is kept; its polls, older pages and searches are not.
        #expect(ResponseCache.caches(method: "GET", path: "/api/issues/chat1/comments", query: ["limit": "50"]))
        #expect(!ResponseCache.caches(method: "GET", path: "/api/issues/chat1/comments", query: ["limit": "50", "after": "m1"]))
        #expect(!ResponseCache.caches(method: "GET", path: "/api/companies/c1/organisations", query: ["q": "fern"]))
    }

    /// A list this login may no longer see does not come back from its saved copy.
    @Test func aRefusalForgetsTheSavedAnswer() async throws {
        transport.on("GET /api/companies/c1/attention", .init(body: Fixtures.attention), .init(status: 403, body: "{}"), Self.offline)

        _ = try await client.attention(companyId: "c1")
        _ = try await SavedAnswers.read { try await client.attention(companyId: "c1") }
        await #expect(throws: GSAMError.forbidden) { try await client.attention(companyId: "c1") }

        await #expect(throws: CancellationError.self) { try await SavedAnswers.read { try await client.attention(companyId: "c1") } }
        await #expect(throws: GSAMError.cannotReach) { try await client.attention(companyId: "c1") }
    }

    /// The first load of a list shows the last visit's answer, then the server's.
    @Test func aListOpensOnItsSavedAnswerThenUpdates() async throws {
        let agent = #"[{"id":"a1","name":"Ada","role":"ceo","status":"idle"}]"#
        let companies = [try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        let account = try GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8))
        transport.on("GET /api/companies/c1/agents", json: agent)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        await AgentsModel(session: Session(client: client, account: account, companies: companies)).loadIfStale()

        let (hold, release) = AsyncStream.makeStream(of: Void.self)
        let slow = FakeTransport()
        slow.on("GET /api/companies/c1/agents", .init(body: agent.replacingOccurrences(of: "Ada", with: "Noah"), hold: hold))
        slow.on("GET /api/companies/c1/issues", json: "[]")
        let next = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: slow, cache: cache)
        let model = AgentsModel(session: Session(client: next, account: account, companies: companies))

        let load = Task { await model.loadIfStale() }
        while slow.sent.filter({ $0.url?.path().hasSuffix("/agents") == true }).isEmpty { await Task.yield() }
        #expect(model.rowNames == ["Ada"])
        release.finish()
        await load.value
        #expect(model.rowNames == ["Noah"])

        // Still fresh: neither the saved copy nor the server is read again.
        let asked = slow.sent.count
        await model.loadIfStale()
        #expect(slow.sent.count == asked)
        #expect(model.rowNames == ["Noah"])
    }

    /// A chat opens on the last visit's messages, and one sent meanwhile stays when the server's land.
    @Test func aChatOpensOnItsSavedMessages() async throws {
        func said(_ id: String, _ minute: Int) -> String {
            SiriAskTests.comment(id: id, author: "agent", body: id, at: "2026-12-25T10:0\(minute):00.000Z")
        }
        func chat(_ transport: FakeTransport) -> ChatModel {
            let old = TaskThreadsTests.session(transport)
            let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport, cache: cache)
            return ChatModel(conversation: ChatActionsTests.conversation(), session: Session(client: client, account: old.account, companies: old.companies), outbox: .fresh)
        }
        transport.on("GET /api/issues/chat1/comments", json: "[\(said("m1", 1))]")
        await chat(transport).loadLatest()

        let (hold, release) = AsyncStream.makeStream(of: Void.self)
        let slow = FakeTransport()
        slow.on("GET /api/issues/chat1/comments", .init(body: "[\(said("m2", 2)),\(said("m1", 1))]", hold: hold))
        slow.on("POST /api/issues/chat1/comments", json: "{}", status: 500)
        let model = chat(slow)
        let load = Task { await model.loadLatest() }
        while model.messages.isEmpty { await Task.yield() }
        #expect(model.messages.map(\.id) == ["m1"])
        #expect(model.isLoading)

        await model.post("Hello")
        release.finish()
        await load.value
        #expect(model.messages.map(\.body) == ["m1", "m2", "Hello"])
        #expect(!model.isLoading)
        #expect(model.replacements == 0)

        // None of the last visit's are left: the list starts afresh, or it could draw nothing.
        let busy = FakeTransport()
        busy.on("GET /api/issues/chat1/comments", json: "[\(said("m9", 9)),\(said("m8", 8))]")
        let later = chat(busy)
        await later.loadLatest()
        #expect(later.messages.map(\.id) == ["m8", "m9"])
        #expect(later.replacements == 1)

        // No signal: the saved messages, not an error page.
        let away = FakeTransport()
        away.on("GET /api/issues/chat1/comments", Self.offline)
        let offline = chat(away)
        await offline.loadLatest()
        #expect(offline.messages.map(\.id) == ["m1", "m2"])
        #expect(offline.loadError == nil)
    }

    /// With nothing saved, a read from the saved copies asks nobody and changes nothing.
    @Test func readingOnlySavedAnswersSendsNothing() async {
        await #expect(throws: CancellationError.self) {
            try await SavedAnswers.read { try await client.agents(companyId: "c1") }
        }
        await #expect(throws: CancellationError.self) {
            try await SavedAnswers.read { try await client.setTaskStatus(id: "t1", status: "done") }
        }
        #expect(transport.sent.isEmpty)
    }

    @Test func changesOfflineStillFail() async throws {
        transport.on("GET /api/companies/c1/issues", .init(body: "[]"), Self.offline)
        transport.on("POST /api/companies/c1/issues", Self.offline)

        _ = try await client.tasks(companyId: "c1", statuses: ["todo"])
        await #expect(throws: GSAMError.cannotReach) { try await client.createTask(companyId: "c1", title: "Hi", description: nil, assigneeAgentId: nil) }
    }

    @Test func signingOutClearsTheSavedAnswers() async throws {
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        transport.on("POST /api/cli-auth/revoke-current", json: "{}")
        transport.on("/push", json: "{}")
        let defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "saved-token"), transport: transport, defaults: defaults, cache: cache)
        let companiesURL = try #require(URL(string: "https://gsam.example.ts.net:3100/api/companies?scope=accessible"))

        await store.restore()
        #expect(cache.answer(for: companiesURL) != nil)

        await store.signOut()
        #expect(cache.answer(for: companiesURL) == nil)
    }
}

private extension AgentsModel {
    var rowNames: [String] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.map(\.agent.name)
    }
}
