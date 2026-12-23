import Foundation
import SwiftUI
import Testing
import UIKit
@testable import GSAM

/// Setting up every connector in the app, over the website's own catalog
/// (`APP_STORE_DEFINITIONS`, saved as `connector-gallery.json`).
@MainActor
struct ConnectorSetupTests {
    private final class Here {}
    static let catalog: ConnectorCatalog = {
        let url = Bundle(for: Here.self).url(forResource: "connector-gallery", withExtension: "json")!
        return try! GSAMClient.decoder.decode(ConnectorCatalog.self, from: Data(contentsOf: url))
    }()
    static let back = "https%3A%2F%2Fgsam.example.ts.net%3A3100%2Fapi%2Ftools%2Foauth%2Fcallback"
    static let page = "https://accounts.google.com/o/oauth2/auth?redirect_uri=\(back)"
    static let draft = #"{"id":"n1","name":"Gmail","status":"draft","enabled":false,"authKind":"oauth","credentialPolicy":"shared","config":{"sourceTemplateKey":"gmail","connectionMethodKey":"customer-read-oauth","oauth":{"clientId":"old.apps","clientRegistrationSource":"manual"}}}"#
    static let active = #"{"id":"n1","name":"Gmail","status":"active","enabled":true,"authKind":"oauth","credentialPolicy":"shared","config":{"sourceTemplateKey":"gmail","connectionMethodKey":"customer-read-oauth","oauth":{"connectedAt":"2026-12-22T10:00:00Z"}}}"#

    static func client(_ transport: FakeTransport) -> GSAMClient {
        GSAMClient(baseURL: Fixtures.baseURL, token: "secret-board-token", transport: transport)
    }

    static func model(_ slug: String, _ key: String, _ transport: FakeTransport, canShare: Bool = true, existing: Connector? = nil, others: [Connector] = []) throws -> ConnectModel {
        let app = try #require(catalog.apps.first { $0.slug == slug })
        let method = try #require(app.methods.first { $0.key == key })
        return ConnectModel(app: app, method: method, client: client(transport), companyId: "c1", canShare: canShare, existing: existing, others: others, catalog: catalog)
    }

    static func connector(_ json: String) throws -> Connector { try GSAMClient.decoder.decode(Connector.self, from: Data(json.utf8)) }

    static func body(_ transport: FakeTransport, _ match: String) throws -> [String: Any] {
        let request = try #require(transport.sent.last { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")".hasSuffix(match) }, "\(match) was not sent")
        return try #require(try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any])
    }

    /// A server with no connections yet, whose connect starts a sign-in.
    static func oauthServer(list: String = "[]") -> FakeTransport {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":\#(list)}"#)
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"connectionId":"n1","auth":{"kind":"oauth","startUrl":"\#(page)"}}"#)
        transport.on("PUT /api/tool-connections/n1/installs", json: "{}")
        return transport
    }

    // MARK: Every app

    @Test func everyWayToConnectIsInTheAppOrSaysWhyNot() {
        #expect(Self.catalog.apps.count == 58)
        for app in Self.catalog.apps {
            for method in app.methods {
                let flow = app.flow(method), name = "\(app.slug)/\(method.key)"
                switch flow {
                case .website: #expect(method.purpose == "channel", "\(name) goes to the website")
                case let .unavailable(why):
                    #expect(why.count > 40, "\(name)")
                    #expect(method.oauthStrategy != nil || name == "google-sheets/local" || (method.ai?.method == "subscription" && method.ai?.provider != "anthropic"), "\(name) has no way in")
                default: break
                }
            }
            // An app whose only ways are chat aside, there is always one that works.
            #expect(app.bestMethod.map { !app.flow($0).isUnavailable } == true, "\(app.slug)")
        }
    }

    @Test func appsThatNeedYourOwnSignInAppAskForIt() {
        let own = Set(Self.catalog.apps.filter { app in app.methods.contains { app.flow($0) == .ownApp } }.map(\.slug))
        #expect(own == ["slack", "linear", "asana", "box", "gmail", "google-drive", "google-docs", "google-sheets", "google-slides", "google-calendar",
                        "google-chat", "google-people", "google-workspace-search"])
    }

    /// Every form can be filled in and sent: no required field is missing from the screen.
    @Test func everyFormBecomesReadyAndSendsOnlyKnownSettings() async throws {
        for app in Self.catalog.apps {
            for method in app.methods {
                switch app.flow(method) {
                case .signIn, .ownApp, .key, .open, .serverURL: break
                default: continue
                }
                let transport = Self.oauthServer(), name = "\(app.slug)/\(method.key)"
                let model = try Self.model(app.slug, method.key, transport)
                for field in method.keyFields { model.values[field.key] = field.key == "COGNEE_BASE_URL" ? "https://fernway.aws.cognee.ai" : "key-value" }
                for field in method.settingFields where field.required == true && (model.settings[field.key] ?? "").isEmpty {
                    model.settings[field.key] = field.options?.first?.value ?? (field.key == "storeDomain" ? "fernway.myshopify.com" : "abcdefghijklmnopqrst")
                }
                model.clientId = "id"
                model.clientSecret = "client-secret"
                if app.flow(method) == .serverURL { model.address = "https://mcp.example.com/x" }
                #expect(model.ready, "\(name): \(model.problem ?? "")")
                await model.submit()
                let body = try Self.body(transport, "tools/apps/connect")
                let sent = Set((body["credentialValues"] as? [String: Any] ?? [:]).keys)
                let prefix = app.slug == "cognee" ? "env." : "credentials."
                #expect(sent == Set(method.keyFields.map { prefix + $0.key }), "\(name)")
                #expect(Set((body["configValues"] as? [String: Any] ?? [:]).keys).isSubset(of: method.settingFields.map(\.key)), "\(name)")
                #expect(model.values.isEmpty && model.clientSecret.isEmpty, "\(name) kept a secret")
            }
        }
    }

    /// The setup sheet once showed only its header: the form was never made.
    /// This puts the real sheet on a screen and waits for its fields.
    @Test(arguments: [("gmail", "Client ID"), ("stripe", nil), ("zapier", nil)] as [(String, String?)])
    func theSetupFormAppears(slug: String, field: String?) async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[]}"#)
        transport.on("GET /api/companies/c1/agents", json: "[]")
        let app = try #require(Self.catalog.apps.first { $0.slug == slug })
        let client = Self.client(transport)
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        window.rootViewController = UIHostingController(rootView: ConnectSheet(app: app, client: client, companyId: "c1", context: SettingsContext(client: client)))
        // Tall, so a lazy page makes all of it.
        window.frame = CGRect(x: 0, y: 0, width: 402, height: 4000)
        window.isHidden = false
        defer { window.isHidden = true }
        func fields(_ view: UIView) -> [UITextField] { (view as? UITextField).map { [$0] } ?? view.subviews.flatMap(fields) }
        var shown: [UITextField] = []
        for _ in 0 ..< 100 {
            shown = fields(window).filter { field == nil || $0.placeholder == field }
            if !shown.isEmpty { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        #expect(!shown.isEmpty, "\(app.name)'s form has no fields")
    }

    /// What the server really answers when a provider turns a key away.
    @Test(arguments: [(502, "Internal server error", "The provider did not accept this"), (422, "This app needs you to sign in.", "Stripe did not accept this key")])
    func aRefusedKeyIsSaidPlainly(status: Int, server: String, words: String) async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[]}"#)
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"error":"\#(server)"}"#, status: status)
        let model = try Self.model("stripe", "mcp-api-key", transport)
        model.values["authorization"] = "rk_made_up"
        await model.submit()
        #expect(model.error?.hasPrefix(words) == true, "\(model.error ?? "")")
    }

    /// The server's own shape of who may use a sign-in, from a real answer.
    @Test func aNamedAudienceIsRead() throws {
        let grants = try GSAMClient.decoder.decode(ConnectorGrants.self, from: Data(#"{"grants":[{"id":"g1","kind":"organization","members":[{"id":"m1","companyId":"c1","grantId":"g1","subjectType":"user","subjectId":"u2","source":"direct","createdAt":"2026-12-23T01:00:00.000Z"}]}],"capabilities":{"canConfigure":true},"members":[{"userId":"u2","name":"Ama Fern"}]}"#.utf8))
        #expect(grants.grants.first?.members?.map(\.subjectId) == ["u2"])
        #expect(grants.capabilities?.canConfigure == true)
    }

    // MARK: Google

    @Test func googleSendsTheCompanysOwnSignInAppAndOpensGoogle() async throws {
        let transport = Self.oauthServer()
        transport.on("GET /api/tool-connections/n1", json: Self.draft)
        transport.on("GET /api/companies/c1/activity", json: "[]")
        let model = try Self.model("gmail", "customer-read-oauth", transport)
        #expect(model.flow == .ownApp)
        #expect(model.redirectAddress == "https://gsam.example.ts.net:3100/api/tools/oauth/callback")
        #expect(model.problem == "Paste the client ID.")
        model.clientId = " 123.apps.googleusercontent.com "
        #expect(model.problem == "Paste the client secret.")
        model.clientSecret = "GOCSPX-secret"
        await model.submit()

        let body = try Self.body(transport, "tools/apps/connect")
        #expect(body["oauthClient"] as? [String: String] == ["clientId": "123.apps.googleusercontent.com", "clientSecret": "GOCSPX-secret"])
        #expect(body["galleryKey"] as? String == "gmail")
        #expect(body["connectionMethodKey"] as? String == "customer-read-oauth")
        #expect(body["grantKind"] as? String == "organization")
        #expect(body["name"] as? String == "Gmail for the organization")
        #expect(body["resumeConnectionId"] == nil)
        #expect(model.clientSecret.isEmpty)
        #expect(model.signIn?.page?.host() == "accounts.google.com")
        // The agents are saved before the sign-in, which turns it on for them.
        let installs = try Self.body(transport, "tool-connections/n1/installs")["installs"] as? [[String: String]]
        #expect(installs == [["targetType": "company", "targetId": "c1"]])
        // Only the one request ever carried the secret.
        #expect(transport.sent.count { String(data: $0.httpBody ?? Data(), encoding: .utf8)?.contains("GOCSPX") == true } == 1)
    }

    @Test func startingAgainContinuesTheDraftInsteadOfMakingAnother() async throws {
        let transport = Self.oauthServer(list: "[\(Self.draft)]")
        let model = try Self.model("gmail", "customer-read-oauth", transport)
        model.clientId = "id"
        model.clientSecret = "s3cret"
        await model.submit()
        #expect(try Self.body(transport, "tools/apps/connect")["resumeConnectionId"] as? String == "n1")
    }

    @Test func aDraftRemembersItsClientAndAsksOnlyForWhatChanged() throws {
        let model = try Self.model("gmail", "customer-read-oauth", FakeTransport(), existing: Self.connector(Self.draft))
        #expect(model.isDraft)
        #expect(model.clientId == "old.apps")
        #expect(model.ready)
        model.clientId = "new.apps"
        #expect(model.problem == "Paste the client secret.")
    }

    /// The server keeps the draft's owner, so "only mine" must not reuse the company's.
    @Test func onlyMineNeverContinuesTheCompanysDraft() async throws {
        let transport = Self.oauthServer(list: "[\(Self.draft)]")
        let model = try Self.model("gmail", "customer-read-oauth", transport, existing: Self.connector(Self.draft))
        model.personal = true
        model.clientId = "id"
        model.clientSecret = "s3cret"
        await model.submit()
        let body = try Self.body(transport, "tools/apps/connect")
        #expect(body["resumeConnectionId"] == nil)
        #expect(body["grantKind"] as? String == "user")
    }

    @Test func aTeammatesOwnDraftIsNeverContinued() async throws {
        let transport = FakeTransport()
        let theirs = Self.draft.replacingOccurrences(of: #""shared""#, with: #""per_user","createdByUserId":"u2""#)
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[\#(theirs)]}"#)
        transport.on("GET /api/tool-connections/n1/grants", json: #"{"grants":[],"currentUserId":"u1"}"#)
        #expect(try await Self.client(transport).unfinished("gmail", personal: true, companyId: "c1") == nil)
    }

    @Test func aGoogleClientFromAnotherConnectorIsFilledIn() throws {
        let drive = try Self.connector(Self.active.replacingOccurrences(of: #""connectedAt""#, with: #""clientId":"123.apps","clientRegistrationSource":"manual","connectedAt""#))
        let model = try Self.model("google-drive", "customer-read-oauth", FakeTransport(), others: [drive])
        #expect(model.clientId == "123.apps")
        #expect(model.problem == "Paste the client secret.")
    }

    @Test func aProviderThatNeedsYourOwnAppAsksForItWithTheReason() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[]}"#)
        transport.on("POST /api/companies/c1/tools/apps/connect", json: #"{"connectionId":"n1","auth":{"kind":"oauth","manualClientRequired":true,"manualClientReason":"Register an app first."}}"#)
        transport.on("GET /api/tool-connections/n1", json: Self.draft)
        let model = try Self.model("notion", "mcp-oauth", transport)
        await model.submit()
        #expect(model.showsClient)
        #expect(model.error == "Register an app first.")
        #expect(model.signIn == nil)
    }

    // MARK: The sign-in's result

    private func signIn(_ answers: [String], failures: String..., from first: String? = nil) async throws -> ProviderSignIn {
        let before = try Self.connector(first ?? Self.draft)
        let setup = FakeTransport()
        setup.on("GET /api/tool-connections/n1", ([first ?? Self.draft] + answers).map { .init(body: $0) })
        setup.on("GET /api/companies/c1/activity", failures.map { .init(body: $0) })
        let model = ProviderSignIn(connector: before, client: Self.client(setup), companyId: "c1", pause: .milliseconds(1))
        await model.open(Self.page, handoff: nil)
        #expect(model.page != nil)
        return model
    }

    @Test func theSignInClosesItselfOnceTheServerHasIt() async throws {
        let model = try await signIn([Self.draft, Self.active], failures: "[]")
        await model.watch()
        #expect(model.outcome == .connected)
        #expect(model.connector.status == "active")
    }

    @Test func aDeniedSignInSaysSo() async throws {
        let model = try await signIn([Self.draft], failures: "[]", #"[{"id":"f1","details":{"code":"oauth_authorization_denied"}}]"#)
        await model.watch()
        #expect(model.outcome == .denied)
    }

    @Test func aFailedSignInGivesTheServersReason() async throws {
        let model = try await signIn([Self.draft], failures: "[]", #"[{"id":"f1","details":{"code":"x","message":"The client secret is wrong."}}]"#)
        await model.watch()
        #expect(model.outcome == .failed("The client secret is wrong."))
    }

    @Test func closingThePageEarlyIsNotFinishedAndNeverConnected() async throws {
        // An old failure is not this sign-in's.
        let model = try await signIn([Self.draft], failures: #"[{"id":"old","details":{"code":"oauth_authorization_denied"}}]"#)
        model.page = nil
        await model.closed()
        #expect(model.outcome == .notFinished)
        #expect(!model.checking)
    }

    @Test func signingInAgainNeedsANewSignInNotTheOldOne() async throws {
        let later = Self.active.replacingOccurrences(of: "2026-12-22", with: "2026-12-23")
        let same = try await signIn([Self.active], failures: "[]", from: Self.active)
        same.page = nil
        await same.closed()
        #expect(same.outcome == .notFinished)
        let fresh = try await signIn([later], failures: "[]", from: Self.active)
        await fresh.watch()
        #expect(fresh.outcome == .connected)
    }

    // MARK: The answer comes back to the app

    private static let statePage = URL(string: page + "&state=s1")!

    @Test func onlyTheAnswerToTheOpenedPageIsTaken() throws {
        func answer(_ link: String, to page: URL = Self.statePage) -> [String: String]? {
            ConnectorOAuth.answer(URL(string: link)!, to: page).map { Dictionary(uniqueKeysWithValues: $0.map { ($0.name, $0.value ?? "") }) }
        }
        #expect(answer("gsam://oauth?state=s1&code=4%2F0A%2Bb&iss=https%3A%2F%2Fa.example&next=/x&companyId=c9") == ["state": "s1", "code": "4/0A+b", "iss": "https://a.example"])
        #expect(answer("gsam://oauth?state=s1&error=access_denied") == ["state": "s1", "error": "access_denied"])
        for wrong in ["gsam://oauth?state=s2&code=c", "gsam://oauth?code=c", "gsam://oauth?state=s1", "gsam://oauth?state=s1&state=s2&code=c", "gsam://oauth?state=s2&state=s1&code=c",
                      "gsam://open?state=s1&code=c", "https://oauth/?state=s1&code=c", "gsam://oauth"] {
            #expect(answer(wrong) == nil, "\(wrong)")
        }
        // A page without a state has nothing to compare.
        #expect(answer("gsam://oauth?state=&code=c", to: URL(string: Self.page)!) == nil)
    }

    private func opened(_ transport: FakeTransport) async throws -> ProviderSignIn {
        transport.on("GET /api/tool-connections/n1", .init(body: Self.draft), .init(body: Self.active))
        transport.on("GET /api/companies/c1/activity", json: "[]")
        let model = ProviderSignIn(connector: try Self.connector(Self.draft), client: Self.client(transport), companyId: "c1", pause: .milliseconds(200))
        await model.open(Self.statePage.absoluteString, handoff: nil)
        return model
    }

    @Test func theAppPassesTheAnswerOnWithItsOwnLogin() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/tools/oauth/callback", .init(status: 303, headers: ["Location": "/GRE/apps/n1?success=1"]))
        let model = try await opened(transport)
        await model.present { _ in URL(string: "gsam://oauth?state=s1&code=a%2Bb&path=/api/other")! }
        #expect(model.outcome == .connected && model.page == nil && !model.checking)
        let sent = try #require(transport.sent.first { $0.url?.path().contains("callback") == true })
        #expect(sent.url?.absoluteString == "https://gsam.example.ts.net:3100/api/tools/oauth/callback?code=a%2Bb&state=s1")
        #expect(sent.value(forHTTPHeaderField: "Authorization") == "Bearer secret-board-token")
        #expect(sent.value(forHTTPHeaderField: "Accept") == "text/html")
    }

    @Test func aWrongStateIsNeverPassedOn() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/tool-connections/n1", json: Self.draft)
        transport.on("GET /api/mailbox-oauth/callback", json: #"<a href="gsam://oauth?state=gsam-app-check">"#)
        let model = try await opened(transport)
        await model.present { _ in URL(string: "gsam://oauth?state=other&code=c")! }
        #expect(model.outcome == .notFinished && model.comesBack && model.page == nil)
        #expect(!transport.sent.contains { $0.url?.path().contains("tools/oauth/callback") == true })
        // The question whether it comes back carries no login.
        let asked = try #require(transport.sent.first { $0.url?.path().contains("mailbox-oauth/callback") == true })
        #expect(asked.value(forHTTPHeaderField: "Authorization") == nil)
        #expect(SignInProgress.words(.notFinished, appName: "Gmail", comesBack: true)?.next.contains("GSAM") == false)
    }

    @Test func aRefusedAnswerSaysWhyWithoutTheCode() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/tools/oauth/callback", json: #"{"error":"Invalid or expired OAuth state for made-up-code"}"#, status: 400)
        let model = try await opened(transport)
        await model.present { _ in URL(string: "gsam://oauth?state=s1&code=made-up-code")! }
        #expect(model.outcome == .failed("Invalid or expired OAuth state for (hidden)"))
    }

    /// Older servers: the session closes by itself once the server has it.
    @Test func theServersAnswerClosesTheBrowser() async throws {
        let model = try await opened(FakeTransport())
        var closed = false
        await model.present { _ in
            defer { closed = true }
            try await Task.sleep(for: .seconds(60))
            return URL(string: "gsam://oauth")!
        }
        #expect(closed && model.outcome == .connected && model.page == nil)
    }

    @Test func aSignInLinkFromOutsideDoesNothing() {
        let router = NotificationRouter.shared, before = router.pendingLink
        defer { router.pendingLink = before }
        router.pendingLink = nil
        for link in ["gsam://oauth?state=s1&code=c", "gsam://OAuth?state=s1&code=c", "gsam://oauth"] {
            QuickActionSceneDelegate.open(URL(string: link)!)
            #expect(router.pendingLink == nil, "\(link)")
        }
    }

    @Test func aSignInThatWouldLeaveThisServerIsNotOpened() async throws {
        let model = ProviderSignIn(connector: try Self.connector(Self.draft), client: Self.client(FakeTransport()), companyId: "c1")
        await model.open("https://provider.example/auth?redirect_uri=https%3A%2F%2Fother.example%2Fapi%2Ftools%2Foauth%2Fcallback", handoff: nil)
        #expect(model.page == nil)
        #expect(model.outcome == .blocked(server: "https://other.example"))
        for outcome in [ProviderSignIn.Outcome.denied, .failed("x"), .notFinished, .unknown, .blocked(server: nil), .blocked(server: "https://a.example")] {
            #expect(SignInProgress.words(outcome, appName: "Gmail") != nil)
        }
    }

    // MARK: Keys, addresses, repairs

    @Test func aKeyAppIsTurnedOnWithTheSuggestedRules() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[]}"#)
        transport.on("POST /api/companies/c1/tools/apps/connect", json: """
        {"connectionId":"n1","auth":null,"actions":{"readOnly":[{"catalogEntryId":"r","riskLevel":"read"}],"canMakeChanges":[{"catalogEntryId":"w","riskLevel":"write"}]},
         "suggestedDefaults":{"askFirstRiskLevels":["write"]}}
        """)
        transport.on("POST /api/companies/c1/tools/apps/n1/finish", json: "{}")
        transport.on("PUT /api/tool-connections/n1/installs", json: "{}")
        transport.on("GET /api/tool-connections/n1", json: Self.active)
        let model = try Self.model("mem0", "mcp-api-key", transport)
        for field in model.method.keyFields { model.values[field.key] = "k" }
        model.access = ConnectorAccess(agentIds: ["a1"])
        await model.submit()
        let body = try Self.body(transport, "apps/n1/finish")
        #expect(body["enabledCatalogEntryIds"] as? [String] == ["r", "w"])
        #expect(body["askFirstCatalogEntryIds"] as? [String] == ["w"])
        #expect((body["access"] as? [String: [String]]) == ["agentIds": ["a1"]])
        #expect(model.connected?.id == "n1")
    }

    @Test func aNewKeyKeepsThePermissions() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/tool-connections/n1/reconnect", json: "{}")
        transport.on("GET /api/tool-connections/n1", json: Self.active)
        var broken = try Self.connector(Self.active)
        broken.authKind = "api_key"
        let model = try Self.model("mem0", "mcp-api-key", transport, existing: broken)
        for field in model.method.keyFields { model.values[field.key] = "new" }
        await model.submit()
        #expect(model.connected != nil)
        #expect(!transport.sent.contains { $0.url?.path().hasSuffix("/finish") == true || $0.url?.path().hasSuffix("/installs") == true })
    }

    @Test func aServerAddressIsSentWithItsToken() async throws {
        let transport = Self.oauthServer()
        let model = try Self.model("zapier", "generated-url", transport)
        #expect(!model.ready)
        model.address = "https://mcp.zapier.com/api/v1/connect"
        model.remoteAuth = .bearer
        #expect(model.problem == "Paste the token.")
        model.values["authorization"] = "zap-token"
        await model.submit()
        let body = try Self.body(transport, "tools/apps/connect")
        #expect(body["link"] as? String == "https://mcp.zapier.com/api/v1/connect")
        #expect(body["authMode"] as? String == "bearer")
        #expect(body["credentialValues"] as? [String: String] == ["credentials.authorization": "zap-token"])
        #expect(model.address.isEmpty)
    }

    @Test func fieldsAreCheckedAsTheServerChecksThem() throws {
        let model = try Self.model("shopify", "storefront-mcp", FakeTransport())
        #expect(!model.ready)
        model.settings["storeDomain"] = "fernway.example.com"
        #expect(model.problem?.contains("should look like") == true)
        model.settings["storeDomain"] = "fernway.myshopify.com"
        #expect(model.ready)
        #expect(SheetLinks.parse("https://docs.google.com/spreadsheets/d/abc/edit#gid=0, x").ids == ["abc"])
        #expect(SheetLinks.parse("x").bad == 1)
    }

    @Test func aMemberCannotConnectForTheCompany() throws {
        #expect(try Self.model("gmail", "customer-read-oauth", FakeTransport(), canShare: false).grantKinds == ["user"])
        #expect(try Self.model("pipedrive", "api-token", FakeTransport(), canShare: false).problem?.contains("Ask an owner") == true)
    }

    @Test func anAILoginSendsItsKeyOnceAndForgetsIt() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/ai-connections", json: #"{"connectionId":"n1","grantId":"g"}"#)
        transport.on("GET /api/tool-connections/n1", json: Self.active)
        let app = try #require(Self.catalog.apps.first { $0.slug == "anthropic" })
        let model = AIConnectModel(app: app, method: app.methods[0], existing: nil, client: Self.client(transport), companyId: "c1", canShare: true)
        model.secret = "sk-ant-oat-x"
        await model.submit()
        let body = try Self.body(transport, "ai-connections")
        #expect(body["setupToken"] as? String == "sk-ant-oat-x")
        #expect(body["apiKey"] == nil)
        #expect(body["method"] as? String == "subscription")
        #expect(body["allAgents"] as? Bool == true)
        #expect(model.secret.isEmpty)
        #expect(model.connected != nil)
    }

    // MARK: Permissions

    private func permissions(canConfigure: Bool = true, status: String = "active", profileBindings: String = #"[{"targetType":"agent","targetId":"a1"}]"#) async -> (ConnectorPermissionsModel, FakeTransport) {
        let transport = FakeTransport()
        transport.on("GET /api/tool-connections/n1/grants", json: #"{"grants":[],"capabilities":{"canConfigure":\#(canConfigure)},"currentUserId":"u1"}"#)
        transport.on("GET /api/tool-connections/n1/installs", json: #"{"installs":[{"targetType":"agent","targetId":"a1"}]}"#)
        transport.on("GET /api/tool-connections/n1/catalog", json: #"{"catalog":[{"id":"r","toolName":"read_mail","isReadOnly":true,"status":"active"},{"id":"w","toolName":"send_mail","status":"active"},{"id":"q","toolName":"new_one","status":"quarantined"}]}"#)
        transport.on("GET /api/tool-connections/n1", json: Self.active.replacingOccurrences(of: #""status":"active""#, with: #""status":"\#(status)""#))
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"a1","name":"Ada","status":"idle"},{"id":"a2","name":"Bo","status":"idle"}]"#)
        transport.on("GET /api/companies/c1/tools/profiles", json: #"{"profiles":[{"profileKey":"app:other","entries":[]},{"profileKey":"app:n1","entries":[{"effect":"include","catalogEntryId":"r"},{"effect":"include","catalogEntryId":"w"}],"bindings":\#(profileBindings)}]}"#)
        transport.on("GET /api/companies/c1/tools/policies", json: #"{"policies":[{"policyType":"require_approval","enabled":true,"config":{"source":"app_gallery_finish","connectionId":"n1","catalogEntryId":"w"}},{"policyType":"rate_limit","config":[]}]}"#)
        transport.on("POST /api/companies/c1/tools/apps/n1/finish", json: "{}")
        transport.on("PUT /api/tool-connections/n1/installs", json: "{}")
        let model = ConnectorPermissionsModel(connector: Connector(id: "n1", name: "Gmail"), client: Self.client(transport), companyId: "c1")
        await model.load()
        return (model, transport)
    }

    @Test func permissionsReadAndSaveTheWholeSet() async throws {
        let (model, transport) = await permissions()
        #expect(model.actions != .loading)
        let read = try #require(model.reading.first), send = try #require(model.changing.first)
        #expect(model.mode(read) == .allowed)
        #expect(model.mode(send) == .ask)
        #expect(model.state.access == ConnectorAccess(agentIds: ["a1"]))
        await model.set([read], to: .off)
        let body = try Self.body(transport, "apps/n1/finish")
        #expect(body["enabledCatalogEntryIds"] as? [String] == ["w"])
        #expect(body["askFirstCatalogEntryIds"] as? [String] == ["w"])
        #expect(body["access"] as? [String: [String]] == ["agentIds": ["a1"]])
        // Allowing a new action records that all of them were looked at.
        await model.review(allowing: ["q"])
        #expect(try Self.body(transport, "apps/n1/finish")["reviewedCatalogEntryIds"] as? [String] == ["q"])
    }

    @Test func anAgentTakenOffLosesItsInstallToo() async throws {
        let (model, transport) = await permissions()
        await model.setAccess(ConnectorAccess(agentIds: ["a2"]))
        #expect((try Self.body(transport, "n1/installs")["installs"] as? [Any])?.isEmpty == true)
        #expect(try Self.body(transport, "apps/n1/finish")["access"] as? [String: [String]] == ["agentIds": ["a2"]])
    }

    @Test func nothingIsSavedWithoutTheRightOrBehindAPause() async throws {
        for (can, status) in [(false, "active"), (true, "disabled"), (true, "draft")] {
            let (model, transport) = await permissions(canConfigure: can, status: status)
            #expect(model.locked != nil)
            await model.set(model.all, to: .allowed)
            await model.setAccess(.everyone)
            #expect(!transport.sent.contains { $0.httpMethod != "GET" }, "\(can) \(status)")
        }
        // No agents named is not "every agent".
        let (model, _) = await permissions(profileBindings: "[]")
        #expect(model.state.access == ConnectorAccess(agentIds: ["a1"]))
    }
}
