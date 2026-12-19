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

    @Test func nothingSavedStillSaysCannotReach() async {
        transport.on("GET /api/companies/c1/attention", Self.offline)
        await #expect(throws: GSAMError.cannotReach) { try await client.attention(companyId: "c1") }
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
