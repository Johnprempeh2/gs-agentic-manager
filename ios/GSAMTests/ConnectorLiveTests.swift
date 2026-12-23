import Foundation
import Testing
@testable import GSAM

/// The connector pages' own client code against a real server and a made-up
/// provider. Skipped unless both addresses are given:
/// `TEST_RUNNER_GSAM_TEST_SERVER=http://127.0.0.1:<port>` names a new, empty,
/// throwaway server (authenticated, private, no way out to the internet) and
/// `TEST_RUNNER_GSAM_TEST_PROVIDER` names `ios/scripts/pretend-provider.mjs`.
/// Nothing here signs in to a real provider.
@MainActor
@Suite("Connectors against a real server", .serialized, .enabled(if: ConnectorLab.addresses != nil))
struct ConnectorLiveTests {
    // MARK: Google

    @Test(arguments: ["gmail", "google-drive"])
    func googleSignInCarriesTheCompanysOwnApp(slug: String) async throws {
        let lab = try await ConnectorLab.shared()
        let app = try #require(try await lab.app(slug))
        let method = try #require(app.bestMethod)
        #expect(app.flow(method) == .ownApp)
        let model = lab.setup(app, method)
        model.clientId = "000-made-up-\(slug).apps.googleusercontent.com"
        model.clientSecret = "made-up-secret-\(slug)"
        await model.submit()

        #expect(model.error == nil)
        #expect(model.clientSecret.isEmpty)
        // `page` is only set once `safeSignInURL` let the address through.
        let page = try #require(model.signIn?.page, "\(String(describing: model.signIn?.outcome))")
        let query = Dictionary(uniqueKeysWithValues: (URLComponents(url: page, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(page.host() == "accounts.google.com")
        #expect(query["client_id"] == "000-made-up-\(slug).apps.googleusercontent.com")
        #expect(query["redirect_uri"] == model.redirectAddress)
        #expect(!page.absoluteString.contains("made-up-secret"))

        // Left unfinished: a draft that keeps the client ID, not the secret, on show.
        let left = try #require(try await lab.client.unfinished(slug, personal: false, companyId: lab.company))
        #expect(left.isDraft && left.config?.clientId == "000-made-up-\(slug).apps.googleusercontent.com")
        await model.signIn?.closed()
        #expect(model.signIn?.outcome == .notFinished)
        try await lab.remove(left)
    }

    @Test func googleWithoutAnAppIsRefusedAndTheDraftCanBeFinishedOrRemoved() async throws {
        let lab = try await ConnectorLab.shared()
        let app = try #require(try await lab.app("google-drive"))
        let method = try #require(app.bestMethod)
        #expect(lab.setup(app, method).problem == "Paste the client ID.")

        // The form never sends this; an older app or the website's draft can.
        do {
            _ = try await lab.client.connect(companyId: lab.company, body: [
                "galleryKey": .string(app.slug), "connectionMethodKey": .string(method.key), "name": .string("Drive for the organization"),
                "credentialSource": .string("paperclip_vault"), "grantKind": .string("organization"),
            ])
            Issue.record("the server took Google without a client")
        } catch {
            let words = ConnectorProblem.text(error)
            #expect(words.localizedCaseInsensitiveContains("client"), "\(words)")
        }
        let draft = try #require(try await lab.client.unfinished(app.slug, personal: false, companyId: lab.company))

        let finish = lab.setup(app, method, existing: draft)
        #expect(finish.isDraft)
        finish.clientId = "000-made-up-later.apps.googleusercontent.com"
        finish.clientSecret = "made-up-secret-later"
        await finish.submit()
        #expect(finish.error == nil)
        #expect(finish.signIn?.connector.id == draft.id)
        #expect(finish.signIn?.page?.host() == "accounts.google.com")

        try await lab.remove(draft)
        #expect(try await lab.client.unfinished(app.slug, personal: false, companyId: lab.company) == nil)
    }

    // MARK: The whole sign-in, with a made-up provider

    @Test(arguments: [false, true])
    func signsInSavesPermissionsAndSignsInAgain(personal: Bool) async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let model = lab.setup(app, method)
        model.address = lab.provider.appending(path: "signed-in").absoluteString
        model.personal = personal
        model.name = personal ? "Notes just mine" : "Notes"
        model.access = ConnectorAccess(agentIds: [lab.agents[0]])
        await model.submit()
        #expect(model.error == nil)
        #expect(model.note == nil)
        let signIn = try #require(model.signIn)
        try await lab.browse(signIn, sayingYes: true)
        #expect(signIn.outcome == .connected)
        #expect(signIn.connector.state == .connected)
        #expect(signIn.connector.isPersonal == personal)

        // Its actions arrived, for the chosen agent only.
        let permissions = lab.permissions(signIn.connector)
        await permissions.load()
        #expect(permissions.locked == nil)
        #expect(permissions.all.map(\.toolName).sorted() == ["delete_note", "look_up_note", "write_note"])
        #expect(permissions.state.access == ConnectorAccess(agentIds: [lab.agents[0]]))

        // Every change is read back by a page that knows nothing.
        func action(_ tool: String) throws -> ConnectorAction { try #require(permissions.all.first { $0.toolName == tool }) }
        await permissions.set([try action("look_up_note")], to: .allowed)
        await permissions.set([try action("write_note")], to: .ask)
        await permissions.set([try action("delete_note")], to: .off)
        #expect(permissions.error == nil)
        var saved = lab.permissions(signIn.connector)
        await saved.load()
        #expect(saved.mode(try action("look_up_note")) == .allowed)
        #expect(saved.mode(try action("write_note")) == .ask)
        #expect(saved.mode(try action("delete_note")) == .off)
        #expect(saved.state.access == ConnectorAccess(agentIds: [lab.agents[0]]))

        for access in [ConnectorAccess(agentIds: Set(lab.agents)), ConnectorAccess(agentIds: [lab.agents[1]]), ConnectorAccess(agentIds: []), .everyone] {
            await permissions.setAccess(access)
            #expect(permissions.error == nil)
            saved = lab.permissions(signIn.connector)
            await saved.load()
            #expect(saved.state.access == access)
            #expect(saved.mode(try action("write_note")) == .ask)
        }

        // Signing in again keeps all of it.
        let again = ProviderSignIn(connector: signIn.connector, client: lab.client, companyId: lab.company, pause: .milliseconds(200))
        await again.start()
        try await lab.browse(again, sayingYes: true)
        #expect(again.outcome == .connected)
        saved = lab.permissions(signIn.connector)
        await saved.load()
        #expect(saved.mode(try action("write_note")) == .ask)
        #expect(saved.mode(try action("delete_note")) == .off)

        // No on the provider's page leaves the working connector as it was.
        let refused = ProviderSignIn(connector: again.connector, client: lab.client, companyId: lab.company, pause: .milliseconds(200))
        await refused.start()
        try await lab.browse(refused, sayingYes: false)
        #expect(refused.outcome == .denied)
        #expect(try await lab.client.connector(id: signIn.connector.id).state == .connected)
        try await lab.remove(signIn.connector)
    }

    @Test func sayingNoLeavesADraftThatStillWorks() async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let model = lab.setup(app, method)
        model.address = lab.provider.appending(path: "signed-in").absoluteString
        await model.submit()
        let signIn = try #require(model.signIn)
        try await lab.browse(signIn, sayingYes: false)
        #expect(signIn.outcome == .denied)
        let draft = try #require(try await lab.client.unfinished(app.slug, personal: false, companyId: lab.company))
        #expect(draft.id == signIn.connector.id)

        await signIn.start()
        try await lab.browse(signIn, sayingYes: true)
        #expect(signIn.outcome == .connected)
        try await lab.remove(signIn.connector)
    }

    /// A signed-out browser: the app finishes it where the server hands it back, and nothing is connected elsewhere.
    @Test func aSignedOutBrowserFinishesInTheAppOrNotAtAll() async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let model = lab.setup(app, method)
        model.address = lab.provider.appending(path: "signed-in").absoluteString
        await model.submit()
        let signIn = try #require(model.signIn)
        guard await lab.client.handsSignInsBack() == true else {
            try await lab.browse(signIn, sayingYes: true, signedInToWebsite: false)
            #expect(signIn.outcome == .notFinished && !signIn.comesBack)
            #expect(try await lab.client.connector(id: signIn.connector.id).isDraft)
            return try await lab.remove(signIn.connector)
        }
        // Someone else's state is not passed on, and spends nothing.
        try await lab.browse(signIn, sayingYes: true, signedInToWebsite: false) { $0.replacing(/state=[^&]+/, with: "state=someone-elses") }
        #expect(signIn.outcome == .notFinished && signIn.comesBack)
        #expect(try await lab.client.connector(id: signIn.connector.id).isDraft)
        await signIn.start()
        try await lab.browse(signIn, sayingYes: false, signedInToWebsite: false)
        #expect(signIn.outcome == .denied)
        await signIn.start()
        try await lab.browse(signIn, sayingYes: true, signedInToWebsite: false)
        #expect(signIn.outcome == .connected && signIn.connector.state == .connected)
        try await lab.remove(signIn.connector)
    }

    // MARK: Keys

    @Test func aKeyIsCheckedKeptAndReplaced() async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let model = lab.setup(app, method)
        model.name = "Keyed notes"
        func fill(_ key: String) {
            model.address = lab.provider.appending(path: "keyed").absoluteString
            model.remoteAuth = .bearer
            model.values = ["authorization": key]
        }
        fill("wrong-key-made-up")
        await model.submit()
        let words = try #require(model.error)
        #expect(words.hasPrefix("Executor did not accept this key."), "\(words)")
        #expect(model.connected == nil && model.values.isEmpty)

        fill("good-key")
        await model.submit()
        #expect(model.error == nil)
        let connector = try #require(model.connected)
        #expect(connector.state == .connected)
        // `finish` ran: its actions are on, none waiting for a review.
        let permissions = lab.permissions(connector)
        await permissions.load()
        #expect(permissions.new.isEmpty)
        #expect(permissions.state.enabled.count == permissions.all.count && permissions.all.count >= 3)
        #expect(permissions.state.access == .everyone)

        // The page's own buttons.
        let page = lab.page(connector)
        await page.load()
        #expect(page.canConfigure)
        await page.test()
        #expect(page.error == nil && page.note == "It works.")
        await page.rename("Renamed notes")
        #expect(try await lab.client.connector(id: connector.id).name == "Renamed notes")
        await page.setEnabled(false)
        #expect(try await lab.client.connector(id: connector.id).state == .off)
        await page.setEnabled(true)
        #expect(try await lab.client.connector(id: connector.id).state == .connected)
        #expect(page.error == nil)

        // Where new actions wait for a yes (the server's setting for some apps), the yes is given here.
        struct Whole: Decodable { let config: [String: JSONValue] }
        let whole: Whole = try await lab.client.send("GET", "/api/tool-connections/\(connector.id)")
        let held = whole.config.merging(["quarantineNewEntries": .bool(true)]) { _, new in new }
        let _: Connector = try await lab.client.send("PATCH", "/api/tool-connections/\(connector.id)", rawBody: try JSONEncoder().encode(["config": held]))
        try await lab.addTool()
        await permissions.refresh()
        #expect(permissions.error == nil)
        let new = try #require(permissions.new.first)
        #expect(new.toolName == "share_note")
        await permissions.review(allowing: [new.id])
        #expect(permissions.error == nil && permissions.new.isEmpty)
        #expect(permissions.mode(new) == .allowed)
        try await lab.remove(connector)
    }

    @Test func headersAndNothingAtAllBothConnect() async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let headed = lab.setup(app, method)
        headed.name = "Headed notes"
        headed.address = lab.provider.appending(path: "keyed").absoluteString
        headed.remoteAuth = .headers
        headed.headers = [.init(name: "X-Team-Key", value: "good-key")]
        await headed.submit()
        #expect(headed.error == nil)
        #expect(headed.connected?.state == .connected)

        let open = lab.setup(app, method, others: [try #require(headed.connected)])
        open.name = "Headed notes"
        open.address = lab.provider.appending(path: "open").absoluteString
        await open.submit()
        #expect(open.error == nil)
        #expect(open.connected?.state == .connected)
        #expect(open.connected?.name != headed.connected?.name)
        for connector in [headed.connected, open.connected] { try await lab.remove(try #require(connector)) }
    }

    /// The server is kept offline, so the made-up key reaches nobody: it was
    /// taken in the right field, and what went wrong is said in plain words.
    @Test func aKeyAppTakesTheKeyAndSaysWhatWentWrong() async throws {
        let lab = try await ConnectorLab.shared()
        let app = try #require(try await lab.app("youcom"))
        let method = try #require(app.methods.first { app.flow($0) == .key })
        let model = lab.setup(app, method)
        let field = try #require(method.keyFields.first)
        model.values[field.key] = "made-up-key-for-a-test"
        await model.submit()
        let words = try #require(model.error)
        #expect(words.hasPrefix("The provider did not accept this, or your GSAM server could not reach it."), "\(words)")
        #expect(model.connected == nil)
        if let draft = model.existing { try await lab.remove(draft) }
    }

    @Test func aClaudeTokenConnectsForTheChosenAgents() async throws {
        let lab = try await ConnectorLab.shared()
        let app = try #require(try await lab.app("anthropic"))
        let method = try #require(app.methods.first { app.flow($0) == .aiToken })
        let model = AIConnectModel(app: app, method: method, existing: nil, client: lab.client, companyId: lab.company, canShare: true)
        model.secret = "invented-for-tests-not-a-token"
        await model.submit()
        #expect(model.connected == nil && model.secret.isEmpty)
        #expect(try #require(model.error).contains("does not look like a token"))

        model.secret = "sk-ant-oat01-invented-for-tests-works"
        model.access = ConnectorAccess(agentIds: [lab.agents[0]])
        await model.submit()
        #expect(model.error == nil)
        let login = try #require(model.connected)
        #expect(login.isAI && login.state == .connected)
        let permissions = lab.permissions(login)
        await permissions.load()
        #expect(permissions.state.access == ConnectorAccess(agentIds: [lab.agents[0]]))
        await permissions.setAccess(ConnectorAccess(agentIds: [lab.agents[1]]))
        #expect(permissions.error == nil)
        let saved = lab.permissions(login)
        await saved.load()
        #expect(saved.state.access == ConnectorAccess(agentIds: [lab.agents[1]]))
        try await lab.remove(login)
    }

    // MARK: Who may use it

    @Test func theAudienceIsSavedAndReadBack() async throws {
        let lab = try await ConnectorLab.shared()
        let (app, method) = try await lab.madeUpApp()
        let model = lab.setup(app, method)
        model.name = "Shared notes"
        model.address = lab.provider.appending(path: "keyed").absoluteString
        model.remoteAuth = .bearer
        model.values = ["authorization": "good-key"]
        await model.submit()
        let connector = try #require(model.connected)
        let page = lab.page(connector)
        await page.load()
        let grant = try #require(page.grants?.grants.first)
        let me = try #require(page.grants?.currentUserId)
        #expect(grant.capabilities?.canEditAudience == true)
        #expect(page.grants?.members?.contains { $0.userId == me } == true)
        for audience in [Set([me]), []] {
            await page.setAudience(grant, userIds: audience)
            #expect(page.error == nil)
            let read = try await lab.client.connectorGrants(id: connector.id).grants.first { $0.id == grant.id }
            #expect(Set(read?.members?.map(\.subjectId) ?? []) == audience)
        }
        // The same connector on each agent's own list.
        let rows = try await lab.client.agentAccess(companyId: lab.company).agents
        #expect(rows.first { $0.agentId == lab.agents[0] }?.items.contains { $0.connectionId == connector.id } == true)
        try await lab.remove(connector)
    }
}

/// An invented owner, company and two agents that never run.
@MainActor
final class ConnectorLab {
    /// Loopback only, and never a port a real copy uses.
    nonisolated static let addresses: (server: URL, provider: URL)? = {
        let given = ["GSAM_TEST_SERVER", "GSAM_TEST_PROVIDER"].compactMap { ProcessInfo.processInfo.environment[$0].flatMap(URL.init(string:)) }
        guard given.count == 2, given.allSatisfy({ $0.host() == "127.0.0.1" && ![nil, 3100, 3300, 13300].contains($0.port) }) else { return nil }
        return (given[0], given[1])
    }()
    private static var made: Task<ConnectorLab, Error>?
    static func shared() async throws -> ConnectorLab {
        let task = made ?? Task { try await ConnectorLab() }
        made = task
        return try await task.value
    }

    let provider: URL
    let client: GSAMClient
    let company: String
    let agents: [String]
    /// Signed in to the website, as the browser sheet is by the callback.
    private let web: URLSession

    private init() async throws {
        let (server, provider) = try #require(Self.addresses)
        let web = URLSession(configuration: .ephemeral)
        func post(_ path: String, _ fields: [String: JSONValue]) async throws -> Data {
            var request = URLRequest(url: server.appending(path: path))
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(fields)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(server.absoluteString, forHTTPHeaderField: "Origin")
            let (data, response) = try await web.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard (200 ..< 300).contains(status) else { throw GSAMError.server(status: status, message: "\(path): \(String(decoding: data, as: UTF8.self))") }
            return data
        }
        struct Made: Decodable { let id: String }
        struct Key: Decodable { let token: String }
        _ = try await post("/api/auth/sign-up/email", ["name": .string("Pat Owner"), "email": .string("\(UUID().uuidString.lowercased())@test.example"), "password": .string("made up \(UUID().uuidString)")])
        // The first person on a new server runs it.
        _ = try await post("/api/bootstrap/claim", [:])
        company = try JSONDecoder().decode(Made.self, from: try await post("/api/companies", ["name": .string("Test Connectors")])).id
        var agents: [String] = []
        for name in ["Sage", "Wren"] {
            agents.append(try JSONDecoder().decode(Made.self, from: try await post("/api/companies/\(company)/agents", ["name": .string(name), "adapterType": .string("process")])).id)
        }
        self.agents = agents
        client = GSAMClient(baseURL: server).withToken(try JSONDecoder().decode(Key.self, from: try await post("/api/board-api-keys", ["name": .string("Live test")])).token)
        self.web = web
        self.provider = provider
    }

    func app(_ slug: String) async throws -> ConnectorCatalog.App? {
        try await client.connectorCatalog(companyId: company).apps.first { $0.slug == slug }
    }

    /// Executor takes any server's address, so the made-up provider can stand in for it.
    func madeUpApp() async throws -> (ConnectorCatalog.App, ConnectorCatalog.Method) {
        let app = try #require(try await app("executor"))
        return (app, try #require(app.methods.first { app.flow($0) == .serverURL }))
    }

    func setup(_ app: ConnectorCatalog.App, _ method: ConnectorCatalog.Method, existing: Connector? = nil, others: [Connector] = []) -> ConnectModel {
        ConnectModel(app: app, method: method, client: client, companyId: company, canShare: true, existing: existing, others: others)
    }

    func permissions(_ connector: Connector) -> ConnectorPermissionsModel { ConnectorPermissionsModel(connector: connector, client: client, companyId: company) }

    func page(_ connector: Connector) -> ConnectorDetailModel {
        ConnectorDetailModel(connector: connector, client: client, companyId: company, gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), gallery: ConnectorGallery())
    }

    /// The person in the browser sheet: the provider's page, their answer, and
    /// the way back to the server, while the app watches. Then it closes.
    /// A server that hands the answer back to the app gets it from the app.
    func browse(_ signIn: BrowserSignIn, sayingYes: Bool, signedInToWebsite: Bool = true, changing: @escaping (String) -> String = { $0 }) async throws {
        let page = try #require(signIn.page, "\(String(describing: signIn.outcome))")
        var parts = try #require(URLComponents(url: page, resolvingAgainstBaseURL: false))
        parts.scheme = "http"
        if !sayingYes { parts.queryItems?.append(URLQueryItem(name: "answer", value: "no")) }
        var request = URLRequest(url: try #require(parts.url))
        request.setValue("text/html", forHTTPHeaderField: "Accept")
        let session = signedInToWebsite ? web : URLSession(configuration: .ephemeral), asked = request
        await signIn.present { _ in
            let page = String(decoding: try await session.data(for: asked).0, as: UTF8.self)
            if let link = page.firstMatch(of: /href="(gsam:[^"]+)"/)?.1.replacingOccurrences(of: "&amp;", with: "&"), let url = URL(string: changing(link)) { return url }
            // The website's own page stays until someone closes it.
            try await Task.sleep(for: .seconds(6))
            throw CancellationError()
        }
    }

    func addTool() async throws {
        var request = URLRequest(url: provider.appending(path: "new-tool"))
        request.httpMethod = "POST"
        _ = try await web.data(for: request)
    }

    /// The page's Remove, and that it is gone from the list.
    func remove(_ connector: Connector) async throws {
        let page = page(connector)
        await page.disconnect()
        #expect(page.error == nil && page.disconnected)
        #expect(try await client.connectors(companyId: company).allSatisfy { $0.id != connector.id || $0.status == "archived" })
    }
}
