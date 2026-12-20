import Foundation
import Testing
@testable import GSAM

/// Deleting the app clears its settings but not the Keychain. The first start
/// after a reinstall removes the old token; no other start does.
@MainActor
@Suite struct StaleSignInTests {
    let tokens = InMemoryTokenStore()
    let transport = FakeTransport()
    let defaults = UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)")!

    init() throws {
        try tokens.save("old-token")
    }

    func makeStore(unlocked: Bool = true) -> SessionStore {
        SessionStore(tokenStore: tokens, transport: transport, defaults: defaults, sleep: { _ in }, protectedDataAvailable: { unlocked })
    }

    @Test func aReinstallForgetsTheTokenAnEarlierInstallLeft() async throws {
        let store = makeStore()

        await store.restore()

        #expect(store.state == .signedOut(message: nil))
        #expect(try tokens.read() == nil)
        #expect(transport.sent.isEmpty)
    }

    @Test func aSavedAddressKeepsTheTokenAndSignsIn() async throws {
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        let store = makeStore()

        await store.restore()

        guard case let .signedIn(session) = store.state else {
            Issue.record("Expected signed in, got \(store.state)")
            return
        }
        #expect(session.client.token == "old-token")
        #expect(try tokens.read() == "old-token")
    }

    @Test func aLockedPhoneKeepsTheToken() async throws {
        let store = makeStore(unlocked: false)

        await store.restore()

        #expect(try tokens.read() == "old-token")
    }

    @Test func restoringAgainAfterASignInKeepsTheNewToken() async throws {
        transport.on("POST /api/cli-auth/challenges", json: Fixtures.challenge, status: 201)
        transport.on("GET /api/cli-auth/challenges/", .init(body: #"{"status":"approved"}"#))
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies", json: Fixtures.companies)
        let store = makeStore()
        await store.restore()
        #expect(try tokens.read() == nil)

        store.serverAddress = Fixtures.baseURL.absoluteString
        await store.startSignIn()
        let signedIn = try tokens.read()
        #expect(signedIn != nil)

        await store.restore()

        #expect(try tokens.read() == signedIn)
        if case .signedIn = store.state {} else { Issue.record("Expected signed in, got \(store.state)") }
    }
}
