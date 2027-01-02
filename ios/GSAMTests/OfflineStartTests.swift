import Foundation
import Testing
@testable import GSAM

/// Opening the app with no network: the saved account and saved companies
/// give a session; nothing saved gives the error; a 401 still signs out.
@MainActor
@Suite struct OfflineStartTests {
    let tokens = InMemoryTokenStore()
    let defaults: UserDefaults
    let cache = ResponseCache(directory: FileManager.default.temporaryDirectory.appending(path: "gsam-cache-\(UUID().uuidString)"))
    static let offline = FakeTransport.Reply(error: URLError(.notConnectedToInternet))

    init() throws {
        defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        try tokens.save("saved-token")
    }

    func makeStore(_ transport: FakeTransport) -> SessionStore {
        SessionStore(tokenStore: tokens, transport: transport, defaults: defaults, cache: cache, sleep: { _ in })
    }

    /// One online start, which saves the account and the company list.
    func startOnline() async {
        let online = FakeTransport()
        online.on("GET /api/cli-auth/me", json: Fixtures.account)
        online.on("GET /api/companies", json: Fixtures.companies)
        await makeStore(online).restore()
    }

    func offlineTransport() -> FakeTransport {
        let transport = FakeTransport()
        transport.on("GET /api/", Self.offline)
        return transport
    }

    @Test func aColdStartOfflineUsesTheSavedAccountAndCompanies() async throws {
        await startOnline()
        let store = makeStore(offlineTransport())

        await store.restore()

        guard case let .signedIn(session) = store.state else {
            Issue.record("Expected signed in, got \(store.state)")
            return
        }
        #expect(session.account.user?.name == "John")
        #expect(session.companies.map(\.id) == ["c1", "c2"])
        #expect(session.client.token == "saved-token")
        #expect(store.isOfflineSession)
    }

    /// The second visit opens Home before the server has said a word.
    @Test func homeOpensOnTheSavedVisitWhileTheSignInIsChecked() async throws {
        await startOnline()
        let (hold, release) = AsyncStream.makeStream(of: Void.self)
        let slow = FakeTransport()
        slow.on("GET /api/cli-auth/me", .init(body: Fixtures.account, hold: hold))
        slow.on("GET /api/companies", json: #"[{"id":"c9","name":"New Co","issuePrefix":"NEW"}]"#)
        let store = makeStore(slow)

        let start = Task { await store.restore() }
        while store.state == .restoring { await Task.yield() }

        guard case let .signedIn(saved) = store.state else { Issue.record("Expected signed in, got \(store.state)"); return }
        #expect(saved.companies.map(\.id) == ["c1", "c2"])
        #expect(store.isOfflineSession)

        release.finish()
        await start.value

        // The server's own list takes over, and Home starts again for it.
        guard case let .signedIn(fresh) = store.state else { Issue.record("Expected signed in, got \(store.state)"); return }
        #expect(fresh.companies.map(\.id) == ["c9"])
        #expect(fresh.homeID != saved.homeID)
        // A new logo is no reason to: Home would close the page it was added on.
        var branded = fresh.companies
        branded[0].logoUrl = "/api/assets/a1/content"
        let withLogo = Session(client: fresh.client, account: fresh.account, companies: branded)
        #expect(withLogo != fresh && withLogo.homeID == fresh.homeID)
        #expect(!store.isOfflineSession)
    }

    @Test func aColdStartOfflineWithNoSavedAccountShowsTheError() async throws {
        let store = makeStore(offlineTransport())

        await store.restore()

        #expect(store.state == .unreachable(message: GSAMError.cannotReach.localizedDescription))
        #expect(try tokens.read() == "saved-token")
    }

    @Test func aRevokedTokenAfterAnOfflineStartSignsOutAndForgetsTheAccount() async throws {
        await startOnline()
        let transport = FakeTransport()
        transport.on("GET /api/cli-auth/me", Self.offline, .init(status: 401, body: #"{"error":"Unauthorized"}"#))
        transport.on("GET /api/companies", Self.offline, .init(status: 401, body: #"{"error":"Unauthorized"}"#))
        let store = makeStore(transport)
        await store.restore()
        #expect(store.isOfflineSession)

        await store.revalidate()

        #expect(store.state == .signedOut(message: GSAMError.signedOut.localizedDescription))
        #expect(try tokens.read() == nil)
        #expect(defaults.data(forKey: SessionStore.savedAccountKey) == nil)
        #expect(!store.isOfflineSession)
    }

    @Test func aRevokedTokenAtStartForgetsTheAccount() async throws {
        await startOnline()
        let transport = FakeTransport()
        transport.on("GET /api/", .init(status: 401, body: #"{"error":"Unauthorized"}"#))

        await makeStore(transport).restore()

        #expect(defaults.data(forKey: SessionStore.savedAccountKey) == nil)
        // With nothing saved, the next offline start cannot open Home.
        let next = makeStore(offlineTransport())
        try tokens.save("new-token")
        await next.restore()
        #expect(next.state == .unreachable(message: GSAMError.cannotReach.localizedDescription))
    }

    @Test func theSavedAccountNeverHoldsTheToken() async throws {
        await startOnline()

        let saved = try #require(defaults.data(forKey: SessionStore.savedAccountKey))
        let text = String(decoding: saved, as: UTF8.self)
        #expect(text.contains("u1"))
        #expect(text.contains("john@example.com"))
        #expect(!text.contains("saved-token"))
        #expect(!text.lowercased().contains("token"))
    }

    @Test func signOutForgetsTheSavedAccount() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        transport.on("POST /api/cli-auth/revoke-current", json: "{}")
        transport.on("/push", json: "{}")
        let store = makeStore(transport)
        await store.restore()
        #expect(defaults.data(forKey: SessionStore.savedAccountKey) != nil)

        await store.signOut()

        #expect(defaults.data(forKey: SessionStore.savedAccountKey) == nil)
    }

    @Test func theServerAnsweringAgainEndsTheOfflineSession() async throws {
        await startOnline()
        let transport = FakeTransport()
        transport.on("GET /api/cli-auth/me", Self.offline, .init(body: Fixtures.account))
        transport.on("GET /api/companies", Self.offline, .init(body: Fixtures.companies))
        let store = makeStore(transport)
        await store.restore()

        await store.revalidate()

        #expect(!store.isOfflineSession)
        guard case .signedIn = store.state else {
            Issue.record("Expected signed in, got \(store.state)")
            return
        }
    }
}

@Suite struct TourTests {
    @Test func showsOnceAndSettingsCanReplayIt() {
        let defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!
        #expect(Tour.shouldShow(defaults: defaults))

        Tour.markSeen(defaults: defaults)

        #expect(!Tour.shouldShow(defaults: defaults))
        // Root and Settings read the same key: Settings presents the tour on
        // demand, and finishing a replay keeps it from showing again.
        Tour.markSeen(defaults: defaults)
        #expect(!Tour.shouldShow(defaults: defaults))
    }

    @Test func fiveCardsAndOnlyTheLastAsksForAlerts() throws {
        #expect(Tour.pages.map(\.eyebrow) == ["Today", "Desk", "Messages", "Your colours", "Make it yours"])
        #expect(Tour.pages.map(\.asksForAlerts) == [false, false, false, false, true])
        #expect(Tour.pages.map(\.picksTheme) == [false, false, false, true, false])
        #expect(Tour.pages.map(\.id) == Array(0 ..< 5), "The dots and Next count by id")
        let last = try #require(Tour.pages.last)
        #expect(last.message.contains("Brief me in GSAM"))
        #expect(last.message.contains("Tell an agent in GSAM"))
    }
}
