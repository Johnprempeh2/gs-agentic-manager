import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ConnectorsTests {
    static let list = """
    {"connections":[
      {"id":"a","companyId":"c1","name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"lastUsedAt":"2026-12-19T08:00:00.000Z"},
      {"id":"b","companyId":"c1","name":"Microsoft 365","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"requiresReauthorization":true},
      {"id":"c","companyId":"c1","name":"AgentMail","authKind":"api_key","status":"active","healthStatus":"missing_secret","enabled":true},
      {"id":"d","companyId":"c1","name":"Netlify","authKind":"api_key","status":"disabled","healthStatus":"ok","enabled":false},
      {"id":"e","companyId":"c1","name":"Slack","authKind":"oauth","status":"active","healthStatus":"degraded","enabled":true,"healthMessage":"Slow answers"},
      {"id":"f","companyId":"c1","name":"Notion","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"pauseSuspendedAt":"2026-12-18T08:00:00.000Z"},
      {"id":"g","companyId":"c1","name":"Linear","authKind":"oauth","status":"draft","healthStatus":"unknown","enabled":true},
      {"id":"h","companyId":"c1","name":"Old","authKind":"none","status":"archived","healthStatus":"ok","enabled":false},
      {"id":"i","companyId":"c1","name":"GitHub","authKind":"oauth","status":"active","healthStatus":"unchecked","enabled":true,"credentialPolicy":"per_user","healthCheckedAt":null}
    ]}
    """

    static func client(_ transport: FakeTransport, cache: ResponseCache? = nil) -> GSAMClient {
        GSAMClient(baseURL: Fixtures.baseURL, token: "secret-board-token", transport: transport, cache: cache)
    }

    // MARK: List and states

    @Test func decodesTheListAndItsStates() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: Self.list)
        let connectors = try await Self.client(transport).connectors(companyId: "c1")

        let states = Dictionary(uniqueKeysWithValues: connectors.map { ($0.name, $0.state) })
        #expect(states["Old"] == nil)
        #expect(states["Gmail"] == .connected)
        #expect(states["GitHub"] == .connected)
        #expect(states["Microsoft 365"] == .needsAttention)
        #expect(states["AgentMail"] == .needsAttention)
        #expect(states["Slack"] == .needsAttention)
        #expect(states["Linear"] == .needsAttention)
        #expect(states["Netlify"] == .off)
        #expect(states["Notion"] == .off)

        let byName = Dictionary(uniqueKeysWithValues: connectors.map { ($0.name, $0) })
        #expect(byName["Microsoft 365"]?.detail == "Sign in again")
        #expect(byName["AgentMail"]?.detail == "The key is missing")
        #expect(byName["Notion"]?.detail == "Paused with the company")
        #expect(byName["GitHub"]?.detail == "Not tested yet")
    }

    @Test func theListPutsWhatNeedsYouFirstAndSearches() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: Self.list)
        let model = ConnectorsModel(client: Self.client(transport), companyId: "c1")
        await model.load()
        #expect(model.shown.first?.state == .needsAttention)
        #expect(model.shown.last?.state == .off)
        model.query = "mail"
        #expect(Set(model.shown.map(\.name)) == ["Gmail", "AgentMail"])
        model.query = "off"
        #expect(Set(model.shown.map(\.name)) == ["Netlify", "Notion"])
    }

    @Test func catalogSearchAndCategories() throws {
        let json = """
        {"apps":[
          {"slug":"gmail","name":"Gmail","description":"Email","categories":["communication"],"featured":true,"methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":""}]},
          {"slug":"stripe","name":"Stripe","description":"Payments","categories":["commerce"],"methods":[{"key":"k","auth":"api_key","transport":"remote_mcp","whenToUse":"","credentialFields":[{"key":"apiKey","label":"Key","type":"password","required":true}]}]},
          {"slug":"slack","name":"Slack","description":"Chat","categories":["communication"],"methods":[{"key":"bot","auth":"oauth","provider":"slack","transport":"channel","whenToUse":""}]}
        ]}
        """
        let catalog = try GSAMClient.decoder.decode(ConnectorCatalog.self, from: Data(json.utf8))
        #expect(catalog.filtered("", category: "communication").map(\.slug) == ["gmail", "slack"])
        #expect(catalog.filtered("pay", category: nil).map(\.slug) == ["stripe"])
        #expect(catalog.filtered("commerce", category: nil).map(\.slug) == ["stripe"])
        #expect(catalog.categories == ["commerce", "communication"])
        #expect(catalog.apps[0].methods[0].connectsNatively)
        #expect(catalog.apps[1].methods[0].connectsNatively)
        // Chat providers have their own setup on the website.
        #expect(!catalog.apps[2].methods[0].connectsNatively)
    }

    // MARK: OAuth stays on the same server

    @Test func theSignInMustComeBackToThisServer() {
        let server = Fixtures.baseURL
        let back = "https://gsam.example.ts.net:3100/api/tools/oauth/callback"
        let good = "https://accounts.google.com/o/oauth2/auth?client_id=x&redirect_uri=\(back.addingPercentEncoding(withAllowedCharacters: .alphanumerics)!)&state=s"
        #expect(ConnectorOAuth.safeSignInURL(good, server: server)?.host() == "accounts.google.com")

        let elsewhere = "https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fevil.example%2Fapi%2Ftools%2Foauth%2Fcallback"
        #expect(ConnectorOAuth.safeSignInURL(elsewhere, server: server) == nil)
        let otherPath = "https://accounts.google.com/auth?redirect_uri=https%3A%2F%2Fgsam.example.ts.net%3A3100%2Fsteal"
        #expect(ConnectorOAuth.safeSignInURL(otherPath, server: server) == nil)
        #expect(ConnectorOAuth.safeSignInURL("http://accounts.google.com/auth?redirect_uri=\(back)", server: server) == nil)
        #expect(ConnectorOAuth.safeSignInURL(good, handoff: .object(["session": .string("x")]), server: server) == nil)
        #expect(ConnectorOAuth.safeSignInURL(nil, server: server) == nil)
        // No redirect named: only a page on this same server.
        #expect(ConnectorOAuth.safeSignInURL("https://gsam.example.ts.net:3100/api/tools/oauth/start/1", server: server) != nil)
        #expect(ConnectorOAuth.safeSignInURL("https://provider.example/consent", server: server) == nil)
    }

    @Test func connectingWithOAuthAsksThisServerAndOpensTheProvider() async throws {
        let transport = FakeTransport()
        let start = "https://login.microsoftonline.com/authorize?redirect_uri=https%3A%2F%2Fgsam.example.ts.net%3A3100%2Fapi%2Ftools%2Foauth%2Fcallback"
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"connectionId":"n1","auth":{"kind":"oauth","startUrl":"\#(start)"}}"#)
        let method = ConnectorCatalog.Method(key: "oauth", auth: "oauth")
        let app = ConnectorCatalog.App(slug: "m365", name: "Microsoft 365", methods: [method])
        let model = ConnectModel(app: app, method: method, client: Self.client(transport), companyId: "c1", canShare: true)
        await model.submit()

        #expect(model.signInURL?.host() == "login.microsoftonline.com")
        #expect(!model.needsWeb)
        #expect(model.connectedId == "n1")
        let sent = try #require(transport.sent.first)
        #expect(sent.url?.host() == Fixtures.baseURL.host())
        #expect(sent.url?.port == Fixtures.baseURL.port)
        #expect(sent.value(forHTTPHeaderField: "Authorization") == "Bearer secret-board-token")
        let body = try JSONSerialization.jsonObject(with: sent.httpBody ?? Data()) as? [String: Any]
        #expect(body?["galleryKey"] as? String == "m365")
        #expect(body?["grantKind"] as? String == "organization")
        #expect(body?["credentialValues"] == nil)
    }

    @Test func aSignInThatLeavesTheServerOpensTheWebsiteInstead() async {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"connectionId":"n1","auth":{"kind":"oauth","startUrl":"https://provider.example/auth?redirect_uri=https%3A%2F%2Fother.example%2Fapi%2Ftools%2Foauth%2Fcallback"}}"#)
        let method = ConnectorCatalog.Method(key: "oauth", auth: "oauth")
        let model = ConnectModel(app: .init(slug: "x", name: "X", methods: [method]), method: method, client: Self.client(transport), companyId: "c1", canShare: false)
        await model.submit()
        #expect(model.signInURL == nil)
        #expect(model.needsWeb)
        // A member who may not share connects just for themselves.
        let body = try? JSONSerialization.jsonObject(with: transport.sent.first?.httpBody ?? Data()) as? [String: Any]
        #expect(body?["grantKind"] as? String == "user")
    }

    @Test func reconnectAsksThisServerForAFreshSignIn() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/tools/oauth/b/start", json: #"{"connectionId":"b","authorizationUrl":"https://x.example/a"}"#)
        let connector = Connector(id: "b", name: "Microsoft 365", authKind: "oauth", credentialPolicy: "per_user")
        _ = try await Self.client(transport).startOAuth(connector)
        let sent = try #require(transport.sent.first)
        #expect(sent.url?.absoluteString == "https://gsam.example.ts.net:3100/api/tools/oauth/b/start")
        let body = try JSONSerialization.jsonObject(with: sent.httpBody ?? Data()) as? [String: Bool]
        #expect(body == ["asCurrentUser": true])
    }

    // MARK: Keys go to the server once and are never kept

    @Test func anAPIKeyGoesToTheConnectEndpointAndIsNeverKept() async throws {
        let secret = "am_live_TOP-SECRET-\(UUID().uuidString)"
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"connectionId":"n2","auth":null}"#)
        let cacheDir = FileManager.default.temporaryDirectory.appending(path: "connector-cache-\(UUID().uuidString)")
        let client = Self.client(transport, cache: ResponseCache(directory: cacheDir))
        let field = ConnectorCatalog.Field(key: "apiKey", label: "API key", type: "password", required: true, secret: true)
        let method = ConnectorCatalog.Method(key: "api_key", auth: "api_key", credentialFields: [field])
        let model = ConnectModel(app: .init(slug: "agentmail", name: "AgentMail", methods: [method]), method: method, client: client, companyId: "c1", canShare: true)
        #expect(!model.ready)
        model.values["apiKey"] = secret
        #expect(model.ready)
        await model.submit()

        // The right endpoint, once, on this server.
        #expect(transport.sent.count == 1)
        let sent = try #require(transport.sent.first)
        #expect(sent.httpMethod == "POST")
        #expect(sent.url?.absoluteString == "https://gsam.example.ts.net:3100/api/companies/c1/tools/apps/connect")
        let body = try JSONSerialization.jsonObject(with: sent.httpBody ?? Data()) as? [String: Any]
        #expect((body?["credentialValues"] as? [String: String])?["apiKey"] == secret)
        #expect(body?["connectionMethodKey"] as? String == "api_key")
        #expect(model.connectedId == "n2")

        // Gone from the form, and saved nowhere on the device.
        #expect(model.values.isEmpty)
        let saved = (try? FileManager.default.contentsOfDirectory(at: cacheDir, includingPropertiesForKeys: nil)) ?? []
        for file in saved {
            #expect(!(String(data: (try? Data(contentsOf: file)) ?? Data(), encoding: .utf8) ?? "").contains(secret))
        }
        let defaults = UserDefaults.standard.dictionaryRepresentation().description
        #expect(!defaults.contains(secret))
        #expect(!(sent.url?.absoluteString.contains(secret) ?? true))
    }

    @Test func aFailedConnectStillForgetsTheKey() async {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"error":"That key was refused"}"#, status: 422)
        let field = ConnectorCatalog.Field(key: "apiKey", label: "Key", type: "password", required: true)
        let method = ConnectorCatalog.Method(key: "k", auth: "api_key", credentialFields: [field])
        let model = ConnectModel(app: .init(slug: "s", name: "S", methods: [method]), method: method, client: Self.client(transport), companyId: "c1", canShare: true)
        model.values["apiKey"] = "sk_live_x"
        await model.submit()
        #expect(model.values.isEmpty)
        #expect(model.error?.contains("That key was refused") == true)
        #expect(model.connectedId == nil)
    }

    // MARK: Face ID before disconnecting

    static func detail(_ result: DeviceAuthResult, transport: FakeTransport) -> ConnectorDetailModel {
        ConnectorDetailModel(connector: Connector(id: "a", name: "Gmail"), client: client(transport),
                             gate: SensitiveGate(authenticator: FakeAuthenticator(result)))
    }

    @Test func disconnectNeedsFaceID() async {
        for result in [DeviceAuthResult.failed, .cancelled] {
            let transport = FakeTransport()
            transport.on("DELETE /api/tool-connections/a", json: "{}")
            let model = Self.detail(result, transport: transport)
            await model.disconnect()
            #expect(transport.sent.isEmpty, "\(result)")
            #expect(!model.disconnected)
        }

        let transport = FakeTransport()
        transport.on("DELETE /api/tool-connections/a", json: "{}")
        let authenticator = FakeAuthenticator(.approved)
        let model = ConnectorDetailModel(connector: Connector(id: "a", name: "Gmail"), client: Self.client(transport), gate: SensitiveGate(authenticator: authenticator))
        await model.disconnect()
        #expect(authenticator.reasons == ["Disconnect Gmail"])
        #expect(transport.sent.map { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")" } == ["DELETE /api/tool-connections/a"])
        #expect(model.disconnected)
    }

    @Test func removingASignInNeedsFaceIDToo() async {
        let transport = FakeTransport()
        transport.on("DELETE /api/tool-connections/a/grants/g1", json: "{}")
        transport.on("GET /api/tool-connections/a/grants", json: #"{"grants":[],"capabilities":{"canConfigure":true}}"#)
        let grant = ConnectorGrants.Grant(id: "g1", kind: "organization")

        let refused = Self.detail(.failed, transport: transport)
        await refused.revoke(grant)
        #expect(transport.sent.isEmpty)

        let allowed = Self.detail(.approved, transport: transport)
        await allowed.revoke(grant)
        #expect(transport.sent.first?.httpMethod == "DELETE")
        #expect(transport.sent.first?.url?.path() == "/api/tool-connections/a/grants/g1")
    }

    @Test func onlyTheServerSaysWhoMayConfigure() async {
        let transport = FakeTransport()
        transport.on("GET /api/tool-connections/a/grants", json: #"{"grants":[{"id":"g1","kind":"user","subjectUserId":"u1","capabilities":{"canRevoke":true}}],"capabilities":{"canConfigure":false},"currentUserId":"u1"}"#)
        transport.on("GET /api/tool-connections/a/installs", json: #"{"installs":[{"targetType":"company","targetId":"c1"}]}"#)
        transport.on("GET /api/tool-connections/a", json: #"{"id":"a","name":"Gmail","enabled":true}"#)
        let model = Self.detail(.approved, transport: transport)
        #expect(!model.canConfigure)
        await model.load()
        #expect(!model.canConfigure)
        #expect(model.grants?.grants.first?.capabilities?.canRevoke == true)
        #expect(model.installs?.installs.first?.targetType == "company")
    }

    @Test func pauseAndResume() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/tool-connections/a/reenable-after-pause", json: #"{"id":"a","name":"Gmail","enabled":true}"#)
        transport.on("PATCH /api/tool-connections/a", json: #"{"id":"a","name":"Gmail","enabled":false}"#)
        let client = Self.client(transport)

        let paused = try await client.setConnectorEnabled(Connector(id: "a", name: "Gmail"), false)
        #expect(paused.state == .off)
        let patch = try #require(transport.sent.last)
        #expect(String(data: patch.httpBody ?? Data(), encoding: .utf8) == #"{"enabled":false}"#)

        // Off because the company paused: it comes back through its own check.
        var held = Connector(id: "a", name: "Gmail")
        held.pauseSuspendedAt = .now
        _ = try await client.setConnectorEnabled(held, true)
        #expect(transport.sent.last?.url?.path() == "/api/tool-connections/a/reenable-after-pause")
    }
}
