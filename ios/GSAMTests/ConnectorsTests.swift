import Foundation
import Testing
import UIKit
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

    // MARK: Logos

    @Test func decodesTheGalleryLogos() throws {
        let json = """
        {"apps":[
          {"slug":"acme","name":"Acme","description":"","categories":[],"methods":[],"branding":{"logoUrl":"https://cdn.example/acme.png","darkLogoUrl":"https://cdn.example/acme-dark.png","accentColor":"#000"}},
          {"slug":"old","name":"Old Co","description":"","categories":[],"methods":[],"logoUrl":"https://cdn.example/old.png"},
          {"slug":"both","name":"Both Co","description":"","categories":[],"methods":[],"logoUrl":"https://cdn.example/top.png","branding":{"logoUrl":"https://cdn.example/branding.png"}}
        ]}
        """
        let apps = try GSAMClient.decoder.decode(ConnectorCatalog.self, from: Data(json.utf8)).apps
        #expect(apps[0].branding?.logoUrl == "https://cdn.example/acme.png")
        #expect(apps[0].branding?.darkLogoUrl == "https://cdn.example/acme-dark.png")
        #expect(apps[1].logoUrl == "https://cdn.example/old.png")
        #expect(apps[0].logo == .remote(light: "https://cdn.example/acme.png", dark: "https://cdn.example/acme-dark.png"))
        #expect(apps[1].logo == .remote(light: "https://cdn.example/old.png", dark: nil))
        // branding.logoUrl before the top-level one, as on the website.
        #expect(apps[2].logo == .remote(light: "https://cdn.example/branding.png", dark: nil))
    }

    @Test func bundledComesFirstThenBrandingThenTopLevel() {
        // A bundled brand ignores the server's URLs.
        #expect(ConnectorLogo.resolve(name: "Gmail", brandKey: "gmail", logoUrl: "https://cdn.example/g.png") == .bundled(asset: "brand-gmail"))
        // The brand key wins over the display name, the name is tried next.
        #expect(ConnectorLogo.resolve(name: "Mail (John)", brandKey: "gmail") == .bundled(asset: "brand-gmail"))
        #expect(ConnectorLogo.resolve(name: "Notion", brandKey: "unknown-key") == .bundled(asset: "brand-notion"))
        let branded = ConnectorCatalog.App(slug: "acme", name: "Acme", branding: .init(logoUrl: "/api/assets/1/content"), logoUrl: "https://cdn.example/top.png")
        #expect(branded.logo == .remote(light: "/api/assets/1/content", dark: nil))
        let topLevel = ConnectorCatalog.App(slug: "acme", name: "Acme", logoUrl: "https://cdn.example/top.png")
        #expect(topLevel.logo == .remote(light: "https://cdn.example/top.png", dark: nil))
        // The phone cannot draw a remote SVG, so it keeps the initials.
        #expect(ConnectorLogo.resolve(name: "Acme", logoUrl: "https://cdn.example/acme.svg") == .initials)
        #expect(ConnectorLogo.resolve(name: "Acme", logoUrl: "https://cdn.example/acme.svg", darkLogoUrl: "https://cdn.example/dark.png")
            == .remote(light: "https://cdn.example/dark.png", dark: "https://cdn.example/dark.png"))
    }

    @Test func namesAndAliasesMatchTheWebsite() {
        #expect(ConnectorLogo.key("  Google Calendar ") == "google-calendar")
        #expect(ConnectorLogo.key("O'Reilly") == "o-reilly")
        #expect(ConnectorLogo.key("AT&T") == "atandt")
        #expect(ConnectorLogo.key("--You.com--") == "you-com")
        let cases: [(String, String)] = [
            ("Google Calendar", "brand-google-calendar"), ("gcal", "brand-google-calendar"), ("GCal", "brand-google-calendar"),
            ("Google Contacts", "brand-google-people"), ("huggingface", "brand-hugging-face"), ("Hugging Face", "brand-hugging-face"),
            ("Teams", "brand-microsoft-teams"), ("O'Reilly", "brand-oreilly"), ("You.com", "brand-youcom"),
            ("Jam", "brand-jam-dev"), ("Grok", "brand-xai"), ("xai", "brand-xai"), ("GitHub", "brand-github"),
        ]
        for (name, asset) in cases {
            #expect(ConnectorLogo.resolve(name: name) == .bundled(asset: asset), "\(name)")
        }
    }

    @Test func noLogoMeansInitials() {
        #expect(ConnectorLogo.resolve(name: "Microsoft 365") == .initials)
        #expect(ConnectorLogo.resolve(name: "") == .initials)
        #expect(ConnectorLogo.resolve(name: "Acme", logoUrl: "  ", darkLogoUrl: nil) == .initials)
        #expect(ConnectorLogo.resolve(name: "Acme", logoUrl: "ftp://example.com/a.png") == .initials)
    }

    // MARK: Gallery logos for connected apps outside the bundle

    static let galleryWithAcme = """
    {"apps":[
      {"slug":"acme-crm","name":"Acme CRM","description":"","categories":[],"methods":[],"branding":{"logoUrl":"https://cdn.example/acme.png","darkLogoUrl":"https://cdn.example/acme-dark.png"}},
      {"slug":"other","name":"Fernway","description":"","categories":[],"methods":[],"logoUrl":"https://cdn.example/fernway.png"}
    ]}
    """

    @Test func aConnectedAppOutsideTheBundleGetsItsGalleryLogo() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: """
        {"connections":[
          {"id":"a","name":"Gmail","enabled":true,"config":{"sourceTemplateKey":"gmail"}},
          {"id":"b","name":"Sales","enabled":true,"config":{"sourceTemplateKey":"acme-crm"}},
          {"id":"c","name":"Fernway","enabled":true},
          {"id":"d","name":"Homemade","enabled":true}
        ]}
        """)
        transport.on("GET /api/companies/c1/tools/gallery", json: Self.galleryWithAcme)
        let model = ConnectorsModel(client: Self.client(transport), companyId: "c1", gallery: ConnectorGallery())
        await model.load()
        let byName = Dictionary(uniqueKeysWithValues: model.shown.map { ($0.name, model.logo($0)) })
        #expect(byName["Gmail"] == .bundled(asset: "brand-gmail"))
        // By template slug, then by name.
        #expect(byName["Sales"] == .remote(light: "https://cdn.example/acme.png", dark: "https://cdn.example/acme-dark.png"))
        #expect(byName["Fernway"] == .remote(light: "https://cdn.example/fernway.png", dark: nil))
        #expect(byName["Homemade"] == .initials)

        // The detail screen finds it too, from the same kept gallery.
        let gallery = ConnectorGallery()
        let detail = ConnectorDetailModel(connector: Connector(id: "b", name: "Sales", config: .init(sourceTemplateKey: "acme-crm")),
                                          client: Self.client(transport), companyId: "c1", gallery: gallery)
        #expect(detail.logo == .initials)
        await detail.load()
        #expect(detail.logo == .remote(light: "https://cdn.example/acme.png", dark: "https://cdn.example/acme-dark.png"))
    }

    static func galleryRequests(_ transport: FakeTransport) -> Int {
        transport.sent.filter { $0.url?.path().hasSuffix("/tools/gallery") == true }.count
    }

    @Test func theGalleryIsFetchedAtMostOnceAndOnlyWhenNeeded() async throws {
        let bundledOnly = FakeTransport()
        bundledOnly.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[{"id":"a","name":"Gmail","enabled":true},{"id":"b","name":"Slack","enabled":true}]}"#)
        bundledOnly.on("GET /api/companies/c1/tools/gallery", json: Self.galleryWithAcme)
        let quiet = ConnectorsModel(client: Self.client(bundledOnly), companyId: "c1", gallery: ConnectorGallery())
        await quiet.load()
        await quiet.load()
        #expect(Self.galleryRequests(bundledOnly) == 0)

        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[{"id":"b","name":"Sales","enabled":true,"config":{"sourceTemplateKey":"acme-crm"}}]}"#)
        transport.on("GET /api/companies/c1/tools/gallery", json: Self.galleryWithAcme)
        let gallery = ConnectorGallery()
        let model = ConnectorsModel(client: Self.client(transport), companyId: "c1", gallery: gallery)
        await model.load()
        await model.load()
        let detail = ConnectorDetailModel(connector: Connector(id: "b", name: "Sales"), client: Self.client(transport), companyId: "c1", gallery: gallery)
        await detail.load()
        #expect(Self.galleryRequests(transport) == 1)

        // What Add a connector already loaded is reused: no fetch at all.
        let reused = FakeTransport()
        reused.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[{"id":"b","name":"Sales","enabled":true,"config":{"sourceTemplateKey":"acme-crm"}}]}"#)
        let kept = ConnectorGallery()
        let client = Self.client(reused)
        kept.keep(try GSAMClient.decoder.decode(ConnectorCatalog.self, from: Data(Self.galleryWithAcme.utf8)), client: client, companyId: "c1")
        let fromCatalog = ConnectorsModel(client: client, companyId: "c1", gallery: kept)
        await fromCatalog.load()
        #expect(Self.galleryRequests(reused) == 0)
        #expect(fromCatalog.logo(fromCatalog.shown[0]) == .remote(light: "https://cdn.example/acme.png", dark: "https://cdn.example/acme-dark.png"))
    }

    @Test func aFailedGalleryFetchKeepsTheInitialsWithNoError() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[{"id":"b","name":"Sales","enabled":true,"config":{"sourceTemplateKey":"acme-crm"}}]}"#)
        transport.on("GET /api/companies/c1/tools/gallery", json: #"{"error":"boom"}"#, status: 500)
        let model = ConnectorsModel(client: Self.client(transport), companyId: "c1", gallery: ConnectorGallery())
        await model.load()
        guard case let .loaded(all) = model.connectors else { Issue.record("The list should still load"); return }
        #expect(all.count == 1)
        #expect(model.logo(all[0]) == .initials)
    }

    @Test func aConnectorFindsItsLogoByItsGallerySlug() throws {
        let json = """
        {"connections":[
          {"id":"a","name":"Work mail","enabled":true,"config":{"sourceTemplateKey":"gmail"}},
          {"id":"b","name":"Docs","enabled":true,"transportConfig":{"url":"https://x","sourceTemplateKey":"notion"}},
          {"id":"c","name":"Slack","enabled":true,"config":{"sourceTemplateKey":42},"transportConfig":"odd"},
          {"id":"d","name":"Something custom","enabled":true,"config":null}
        ]}
        """
        let list = try GSAMClient.decoder.decode(ConnectorList.self, from: Data(json.utf8)).connections
        #expect(list.map(\.brandKey) == ["gmail", "notion", nil, nil])
        #expect(list.map(\.logo) == [.bundled(asset: "brand-gmail"), .bundled(asset: "brand-notion"), .bundled(asset: "brand-slack"), .initials])
    }

    /// Every bundled logo draws, by day and at night, and stands out from the
    /// plate it sits on. A new brand whose mark vanishes fails here; give it
    /// a dark variant on the website or add it to `ConnectorLogo.whitePlate`.
    @Test func everyBundledLogoDrawsAndCanBeSeen() throws {
        let assets = Set(BrandLogos.assets.values)
        #expect(assets.count == BrandLogos.count)
        for asset in assets.sorted() {
            for style in [UIUserInterfaceStyle.light, .dark] {
                let traits = UITraitCollection(userInterfaceStyle: style)
                let image = try #require(UIImage(named: asset, in: .main, compatibleWith: traits), "\(asset) \(style.rawValue)")
                let plate = ConnectorTile.plate(white: ConnectorLogo.whitePlate.contains(asset)).resolvedColor(with: traits)
                let visible = Self.visibleShare(image, on: plate)
                #expect(visible > 0.04, "\(asset) in \(style == .dark ? "dark" : "light") mode: \(visible)")
            }
        }
    }

    /// iOS draws every SVG logo as a browser does. The references are WebKit
    /// drawings from `ios/scripts/brand-logos.py`; a mask or gradient iOS gets
    /// wrong fails here. Google Drive drawn by iOS scored 41, Docs 23, Sheets 15
    /// and the Google G 69; logos iOS draws correctly score under 5 (sizes and
    /// anti-aliasing differ a little). Fix: add the file to `RASTERISE` in the
    /// script and run it again.
    @Test func everySVGLogoLooksAsItDoesOnTheWebsite() throws {
        let bundle = Bundle(for: ReferenceToken.self)
        var checked = 0
        for asset in Set(BrandLogos.assets.values).sorted() {
            for style in [UIUserInterfaceStyle.light, .dark] {
                let suffix = style == .dark ? "-dark" : ""
                guard let url = bundle.url(forResource: asset + suffix, withExtension: "png"),
                      let reference = UIImage(contentsOfFile: url.path) else { continue }
                let traits = UITraitCollection(userInterfaceStyle: style)
                let image = try #require(UIImage(named: asset, in: .main, compatibleWith: traits))
                let difference = Self.difference(image, reference)
                #expect(difference < 8, "\(asset)\(suffix) differs from the website by \(difference)")
                checked += 1
            }
        }
        #expect(checked > 80)
    }

    /// Mean difference per colour channel (0–255) of two images drawn to fit
    /// a 96-pixel square, then averaged in 6-pixel blocks so a sub-pixel
    /// shift of a thin line does not count; on white and on black, the worse.
    static func difference(_ a: UIImage, _ b: UIImage) -> Double {
        let pa = pixels(a), pb = pixels(b)
        var worst = 0.0
        for background in [0.0, 255.0] {
            var sum = 0.0
            for by in 0..<16 {
                for bx in 0..<16 {
                    for c in 0..<3 {
                        var ca = 0.0, cb = 0.0
                        for y in by * 6..<by * 6 + 6 {
                            for x in bx * 6..<bx * 6 + 6 {
                                let i = (y * 96 + x) * 4
                                ca += Double(pa[i + c]) + background * (1 - Double(pa[i + 3]) / 255)
                                cb += Double(pb[i + c]) + background * (1 - Double(pb[i + 3]) / 255)
                            }
                        }
                        sum += abs(ca - cb) / 36
                    }
                }
            }
            worst = max(worst, sum / (16 * 16 * 3))
        }
        return worst
    }

    /// Premultiplied RGBA, 96 by 96, the image fitted and centred.
    static func pixels(_ image: UIImage) -> [UInt8] {
        let side = 96
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let drawn = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            let fit = min(CGFloat(side) / image.size.width, CGFloat(side) / image.size.height)
            let size = CGSize(width: image.size.width * fit, height: image.size.height * fit)
            image.draw(in: CGRect(x: (CGFloat(side) - size.width) / 2, y: (CGFloat(side) - size.height) / 2, width: size.width, height: size.height))
        }
        var bytes = [UInt8](repeating: 0, count: side * side * 4)
        bytes.withUnsafeMutableBytes { buffer in
            let context = CGContext(data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                    space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            context.draw(drawn.cgImage!, in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        return bytes
    }

    /// The share of a 48-point tile whose colour differs clearly from the plate.
    static func visibleShare(_ image: UIImage, on plate: UIColor) -> Double {
        let side = 48
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let drawn = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            plate.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            let fit = min(Double(side) / image.size.width, Double(side) / image.size.height)
            let size = CGSize(width: image.size.width * fit, height: image.size.height * fit)
            image.draw(in: CGRect(x: (Double(side) - size.width) / 2, y: (Double(side) - size.height) / 2, width: size.width, height: size.height))
        }
        guard let cg = drawn.cgImage, let data = cg.dataProvider?.data, let bytes = CFDataGetBytePtr(data) else { return 0 }
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        plate.getRed(&r, green: &g, blue: &b, alpha: &a)
        let base = (r * 255, g * 255, b * 255)
        let info = cg.bitmapInfo.rawValue & CGBitmapInfo.alphaInfoMask.rawValue
        let alphaFirst = info == CGImageAlphaInfo.premultipliedFirst.rawValue || info == CGImageAlphaInfo.first.rawValue || info == CGImageAlphaInfo.noneSkipFirst.rawValue
        let bgr = cg.bitmapInfo.contains(.byteOrder32Little)
        var differing = 0
        for y in 0..<cg.height {
            for x in 0..<cg.width {
                let p = bytes + y * cg.bytesPerRow + x * 4
                var px = alphaFirst ? (Double(p[1]), Double(p[2]), Double(p[3])) : (Double(p[0]), Double(p[1]), Double(p[2]))
                if bgr { px = alphaFirst ? (Double(p[2]), Double(p[1]), Double(p[0])) : (Double(p[2]), Double(p[1]), Double(p[0])) }
                let distance = abs(px.0 - base.0) + abs(px.1 - base.1) + abs(px.2 - base.2)
                if distance > 90 { differing += 1 }
            }
        }
        return Double(differing) / Double(cg.width * cg.height)
    }
}

private final class ReferenceToken {}
