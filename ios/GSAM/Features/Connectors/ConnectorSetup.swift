import Foundation
import Observation

// Setting up a connector on the phone: which steps an app's method takes,
// what is sent, and whether the provider's sign-in really landed. The
// endpoints and bodies are the website's own (`ConnectionSetupFlow`).

/// The native steps for one method of one app. A chat app this version does not know goes to the website.
enum ConnectorFlow: Equatable, Sendable {
    /// The provider's sign-in, with nothing to register first.
    case signIn
    /// The provider's sign-in through an app the company registered itself.
    case ownApp
    case key
    /// Nothing secret to give: it connects as it is.
    case open
    /// A server address copied from the provider (Zapier, Arcade, …).
    case serverURL
    /// Google Sheets shared one by one with the server's own account.
    case sharedSheets(robotEmail: String)
    /// An agent people talk to in a chat app.
    case chatBot(provider: String)
    /// An email address for an agent, through AgentMail.
    case agentMail
    case aiKey
    /// A Claude subscription, by the token `claude setup-token` prints.
    case aiToken
    /// Cannot work from here; the reason is shown instead of a button.
    case unavailable(String)

    var isUnavailable: Bool {
        if case .unavailable = self { return true }
        return false
    }
}

extension ConnectorCatalog.App {
    func flow(_ method: ConnectorCatalog.Method) -> ConnectorFlow {
        if !available { return .unavailable(availability?.reason ?? "\(name) is not set up on this GSAM server.") }
        if let ai = method.ai {
            guard ai.method == "subscription" else { return .aiKey }
            // The server takes these only from its own computer (`assertLocalOperator`).
            return ai.provider == "anthropic" ? .aiToken
                : .unavailable("A \(name) subscription is signed in on the computer that runs GSAM, with a command in its Terminal. From here, connect \(name) with an API key instead.")
        }
        if method.purpose == "channel" || method.transport == "chat_sdk" {
            if method.provider == "agentmail" { return .agentMail }
            return method.provider.flatMap { ChatBot.providers.contains($0) ? .chatBot(provider: $0) : nil }
                ?? .unavailable("This version of the app does not know this chat app. Update the app.")
        }
        if RemoteMCP.guide(app: slug, method: method.key) != nil { return .serverURL }
        switch method.auth {
        case "oauth":
            if method.oauthStrategy != nil {
                return .unavailable("This sign-in runs through GSAM's cloud service, which asks for your website login partway. The app only opens sign-in pages that come straight back to your own server. Choose another way to connect \(name).")
            }
            return method.needsOwnApp ? .ownApp : .signIn
        case "api_key":
            return .key
        case "none":
            guard method.transport == "local_stdio" else { return .open }
            guard slug == "google-sheets", let email = availability?.robotEmail else {
                return .unavailable("This needs a program and an account set up on the computer that runs GSAM. Whoever looks after that computer can add it; then it shows here.")
            }
            return .sharedSheets(robotEmail: email)
        default:
            return .unavailable("This version of the app does not know this way to connect. Update the app.")
        }
    }

    /// Methods the phone can finish come first, and of those the one that
    /// can also write, as on the website.
    var bestMethod: ConnectorCatalog.Method? {
        let usable = methods.filter { !flow($0).isUnavailable }
        return usable.first { $0.capabilityProfile.map { ["write", "draft"].contains($0.key) } == true && $0.auth == "oauth" }
            ?? usable.first ?? methods.first
    }

    func methodName(_ method: ConnectorCatalog.Method) -> String {
        let base = method.label ?? (method.auth == "oauth" ? "Sign in with \(name)" : method.auth == "api_key" ? "Use a key" : "Connect")
        return method.capabilityProfile.map { "\(base): \($0.label)" } ?? base
    }
}

extension ConnectorCatalog.Method {
    private var owners: [String] { ownershipModes ?? [] }

    /// The provider hands out no client by itself, so the company registers one.
    var needsOwnApp: Bool { auth == "oauth" && owners.contains("customer") && !owners.contains("dcr") }
    /// It may use one, but need not.
    var takesOwnApp: Bool { auth == "oauth" && oauthStrategy == nil && owners.contains("customer") }

    /// Where the server keeps a credential field (`credentialConfigPath`).
    func configPath(_ field: ConnectorCatalog.Field) -> String {
        transport == "local_stdio" && keyPlacement?.location == "env" ? "env.\(field.key)" : "credentials.\(field.key)"
    }

    var keyFields: [ConnectorCatalog.Field] { (credentialFields ?? []).filter { $0.hidden != true } }
    var settingFields: [ConnectorCatalog.Field] { (tenantFields ?? []) + (extensionFields ?? []) }
}

extension ConnectorCatalog.Field {
    /// What is wrong with this answer, in words; nil when it is fine.
    func problem(_ text: String) -> String? {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty { return required == true ? "\(label) is needed." : nil }
        if let most = validation?.maxLength, text.count > most { return "\(label) can be at most \(most) characters." }
        if let pattern = validation?.pattern, text.range(of: pattern, options: .regularExpression) == nil {
            return "\(label) should look like \(placeholder ?? "the provider's example")."
        }
        return nil
    }

    /// The answer as the server takes it; nil sends nothing.
    func json(_ text: String?) -> JSONValue? {
        let text = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if type == "checkbox" { return .bool(text == "true") }
        return text.isEmpty ? nil : .string(text)
    }
}

/// The website's words for the four providers that give you a server
/// address (`remote-mcp/providers.ts`).
struct RemoteMCP: Sendable {
    let steps: [String]
    let dashboard: String
    var defaultURL = ""
    let placeholder: String
    let help: String
    let keyHelp: String
    /// Zapier signs in with the address or a token, never a browser.
    var signsIn = true

    enum Auth: String, CaseIterable, Sendable {
        case auto, bearer, headers = "custom_headers", none
        var label: String {
            switch self {
            case .auto: "Find out for me"
            case .bearer: "A token or key"
            case .headers: "Custom headers"
            case .none: "Nothing more"
            }
        }
    }

    static func guide(app: String, method: String) -> RemoteMCP? {
        guard method == (app == "zapier" ? "generated-url" : "mcp") else { return nil }
        return guides[app]
    }

    private static let guides: [String: RemoteMCP] = [
        "zapier": RemoteMCP(
            steps: ["Create an MCP server in Zapier and choose Other as the client.", "Connect your apps and select the actions to expose.", "Open Connect, generate a token and copy the full server address."],
            dashboard: "https://mcp.zapier.com", placeholder: "Paste the full address from Zapier",
            help: "The address can contain a secret token. Paste it exactly as Zapier shows it.",
            keyHelp: "For a separate token, use https://mcp.zapier.com/api/v1/connect as the address.", signsIn: false),
        "arcade": RemoteMCP(
            steps: ["Create a gateway in Arcade and select its tools.", "Choose its User Source and copy the gateway address.", "Paste it here, then sign in when asked."],
            dashboard: "https://app.arcade.dev", placeholder: "https://api.arcade.dev/mcp/your-gateway",
            help: "Apps inside Arcade may ask for permission the first time an agent uses them.",
            keyHelp: "For Arcade Headers, use an API key as the token and add the Arcade-User-ID header for the person acting."),
        "composio": RemoteMCP(
            steps: ["Connect to Composio and sign in with your account.", "Connect the apps inside Composio when asked."],
            dashboard: "https://dashboard.composio.dev", defaultURL: "https://connect.composio.dev/mcp", placeholder: "https://connect.composio.dev/mcp",
            help: "Composio Connect is filled in. For a session you set up yourself, use its address and headers instead.",
            keyHelp: "Session addresses and headers come from your own Composio setup."),
        "executor": RemoteMCP(
            steps: ["Connect your apps and set their rules in Executor.", "Open Integrations and copy the address under “Connect an agent”.", "Paste it here and sign in when asked."],
            dashboard: "https://executor.sh", placeholder: "Paste your Executor workspace address",
            help: "Use the hosted workspace address, or your own one if your GSAM server can reach it.",
            keyHelp: "Use a user key. Workspace and organization keys cannot open a session."),
    ]
}

/// Sheet links to spreadsheet ids (the website's `parseGoogleSheetIds`).
enum SheetLinks {
    static func parse(_ text: String) -> (ids: [String], bad: Int) {
        var ids: [String] = [], bad = 0
        for word in text.split(whereSeparator: { $0.isWhitespace || $0 == "," }) {
            let parts = URL(string: String(word))?.pathComponents ?? []
            if let at = parts.firstIndex(of: "spreadsheets"), parts.count > at + 2, parts[at + 1] == "d" {
                if !ids.contains(parts[at + 2]) { ids.append(parts[at + 2]) }
            } else {
                bad += 1
            }
        }
        return (ids, bad)
    }
}

/// What went wrong, and what to do about it.
enum ConnectorProblem {
    static func text(_ error: Error, hiding secrets: [String] = []) -> String {
        var text = switch error as? GSAMError {
        case .forbidden: "Your login may not change this connector. Ask an owner or admin of the company."
        // The server keeps a provider's own words to itself where secrets were sent.
        case .server(502, _): "The provider did not accept this, or your GSAM server could not reach it. Check what you entered, then try again."
        case let .server(_, message?): message
        default: error.localizedDescription
        }
        // A provider can echo a key back in its error.
        for secret in secrets.sorted(by: { $0.count > $1.count }) where secret.count > 3 {
            text = text.replacingOccurrences(of: secret, with: "(hidden)")
        }
        return String(text.prefix(500))
    }
}

/// A provider's sign-in page and what came of it. The page opens in a browser
/// session of the app's own. A server that can hand the answer back does so
/// through `gsam://oauth`, and the app passes it on with its own login; with
/// any other server the website finishes in its page, which tells the app
/// nothing. So the app also asks the server: while the page is open, and once
/// more when it closes.
@MainActor
@Observable
class BrowserSignIn {
    enum Outcome: Equatable, Sendable {
        case connected
        /// The person said no on the provider's page.
        case denied
        case failed(String)
        /// Closed before the provider sent anything back.
        case notFinished
        /// The server could not be asked; it may have worked.
        case unknown
        /// The address did not pass `ConnectorOAuth.safeSignInURL`; the
        /// server's own address, when that is where the sign-in would go back.
        case blocked(server: String?)
    }

    /// The page to show; nil closes it.
    var page: URL?
    private(set) var outcome: Outcome?
    private(set) var checking = false
    /// The server hands a signed-out browser's answer back to the app. Known once a sign-in was not finished.
    private(set) var comesBack = false
    let client: GSAMClient
    let companyId: String
    let pause: Duration
    @ObservationIgnored private var presenting = false

    init(client: GSAMClient, companyId: String, pause: Duration) {
        self.client = client
        self.companyId = companyId
        self.pause = pause
    }

    // MARK: What each kind of sign-in does its own way

    /// The one path this flow's provider answers to. Never read from a link.
    var callbackPath: String { ConnectorOAuth.callbackPath }
    /// Asks the server for a fresh sign-in.
    func freshPage() async throws -> OAuthStart { throw GSAMError.unreadableResponse }
    /// What it looked like before, so an old success or failure is not read as this one's.
    func remember() async throws {}
    /// The server's answer, or nil while there is none.
    func ask() async throws -> Outcome? { nil }
    /// What the server's reply to the passed-on answer already says.
    func read(_ reply: URLComponents, denied: Bool) -> Outcome? { nil }

    // MARK: The same for all

    func start() async {
        checking = true
        defer { checking = false }
        do {
            let start = try await freshPage()
            await open(start.authorizationUrl, handoff: start.handoff)
        } catch {
            outcome = .failed(ConnectorProblem.text(error))
        }
    }

    func open(_ address: String?, handoff: JSONValue?) async {
        outcome = nil
        guard let url = ConnectorOAuth.safeSignInURL(address, handoff: handoff, server: client.baseURL, callback: callbackPath) else {
            outcome = .blocked(server: ConnectorOAuth.returnOrigin(address, callback: callbackPath))
            return
        }
        do { try await remember() } catch {
            outcome = .failed(ConnectorProblem.text(error))
            return
        }
        page = url
    }

    /// Shows the page in `browser` until it hands an answer back, the server
    /// has one, or the person closes it. Must not run in a task tied to
    /// `page`: closing the page would cancel the questions asked after it.
    func present(_ browser: @escaping @MainActor (URL) async throws -> URL) async {
        guard let page, !presenting else { return }
        presenting = true
        defer { presenting = false }
        let back: URL? = await withTaskGroup(of: URL?.self) { group in
            group.addTask { @MainActor in try? await browser(page) }
            group.addTask { @MainActor in await self.watch(); return nil }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
        if outcome == nil, let back, let answer = ConnectorOAuth.answer(back, to: page) { await passOn(answer) }
        await closed()
        self.page = nil
    }

    /// Runs while the page is open, until the server has an answer.
    func watch() async {
        while page != nil, !Task.isCancelled {
            try? await Task.sleep(for: pause)
            guard page != nil, !Task.isCancelled else { return }
            if let answer = try? await ask(), !Task.isCancelled {
                outcome = answer
                return
            }
        }
    }

    /// Gives the server the provider's answer as the person signed in here. The code is used once and kept nowhere.
    private func passOn(_ answer: [URLQueryItem]) async {
        checking = true
        defer { checking = false }
        do {
            let reply = try await client.passOnSignIn(callbackPath, answer)
            outcome = reply.flatMap { read($0, denied: answer.contains { $0.name == "error" && $0.value == "access_denied" }) }
        } catch let error as GSAMError where error != .cannotReach {
            outcome = .failed(ConnectorProblem.text(error, hiding: answer.filter { $0.name == "code" }.compactMap(\.value)))
        } catch {
            // The server may have it all the same; `closed` asks.
        }
    }

    /// The page is gone. The server may still be finishing.
    func closed() async {
        guard outcome == nil else { return }
        checking = true
        defer { checking = false }
        var last: Outcome = .notFinished
        for attempt in 0 ..< 3 {
            if attempt > 0 { try? await Task.sleep(for: pause) }
            do {
                if let answer = try await ask() {
                    outcome = answer
                    return
                }
                last = .notFinished
            } catch {
                last = .unknown
            }
        }
        if last == .notFinished { comesBack = await client.handsSignInsBack() == true }
        outcome = last
    }

    func checkAgain() async {
        outcome = nil
        await closed()
    }
}

/// A connector's sign-in.
@MainActor
@Observable
final class ProviderSignIn: BrowserSignIn {
    private(set) var connector: Connector
    @ObservationIgnored private var before: Connector?
    @ObservationIgnored private var knownFailure: String?

    init(connector: Connector, client: GSAMClient, companyId: String, pause: Duration = .seconds(2)) {
        self.connector = connector
        super.init(client: client, companyId: companyId, pause: pause)
    }

    override func freshPage() async throws -> OAuthStart { try await client.startOAuth(connector) }

    override func remember() async throws {
        let now = try await client.connector(id: connector.id)
        before = now
        connector = now
        knownFailure = try await client.lastSignInFailure(companyId: companyId, connectorId: connector.id)?.id
    }

    override func ask() async throws -> Outcome? {
        let now = try await client.connector(id: connector.id)
        let landed = before?.isDraft == true || now.config?.connectedAt != before?.config?.connectedAt
        if now.status == "active", landed {
            connector = now
            return .connected
        }
        guard let failure = try await client.lastSignInFailure(companyId: companyId, connectorId: connector.id),
              failure.id != knownFailure else { return nil }
        return failure.details?.code == "oauth_authorization_denied" ? .denied
            : .failed(failure.details?.message ?? "The provider's sign-in did not work.")
    }
}

extension GSAMClient {
    /// Calls the callback the provider's answer was meant for, with this login.
    /// Gives where the server would send a browser next; that page is not opened.
    func passOnSignIn(_ path: String, _ answer: [URLQueryItem]) async throws -> URLComponents? {
        // "text/html" as a browser asks: only then does the server record why it failed.
        let request = try callback(path, answer, timeout: 60)
        let data: Data, response: URLResponse
        do { (data, response) = try await transport.sendOnce(request) } catch { throw GSAMError.cannotReach }
        guard let http = response as? HTTPURLResponse else { throw GSAMError.unreadableResponse }
        if !(300 ..< 400).contains(http.statusCode) { try Self.check(http, data: data) }
        guard var reply = http.value(forHTTPHeaderField: "Location").flatMap({ URLComponents(string: $0) }) else { return nil }
        // The server writes a space as "+", which Foundation leaves alone.
        reply.percentEncodedQuery = reply.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        return reply
    }

    /// Whether this server gives a sign-in from a signed-out browser back to
    /// the app; nil when it did not answer. Asks as that browser would, with a
    /// state no sign-in has.
    func handsSignInsBack() async -> Bool? {
        guard var request = try? callback(ConnectorOAuth.mailboxCallbackPath, [URLQueryItem(name: "state", value: "gsam-app-check")], timeout: 20) else { return nil }
        request.setValue(nil, forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await transport.sendOnce(request), let http = response as? HTTPURLResponse, http.statusCode < 500 else { return nil }
        let start = "gsam://oauth?"
        return http.value(forHTTPHeaderField: "Location")?.hasPrefix(start) == true || (http.statusCode == 200 && String(decoding: data, as: UTF8.self).contains(start))
    }

    private func callback(_ path: String, _ query: [URLQueryItem], timeout: TimeInterval) throws -> URLRequest {
        var request = try makeRequest("GET", path, query: Dictionary(query.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first }))
        request.setValue("text/html", forHTTPHeaderField: "Accept")
        request.timeoutInterval = timeout
        request.cachePolicy = .reloadIgnoringLocalCacheData
        // Only the login in the header counts, never a leftover cookie.
        request.httpShouldHandleCookies = false
        return request
    }
}

/// Setting up one app by one method, from new, from a draft, or again for a
/// connector that stopped working. Secrets live here only until they are
/// sent, then are cleared; they are never saved, cached or logged.
@MainActor
@Observable
final class ConnectModel {
    let app: ConnectorCatalog.App
    let method: ConnectorCatalog.Method
    let flow: ConnectorFlow
    let client: GSAMClient
    let companyId: String
    /// Whose sign-ins this person may set up here.
    let grantKinds: [String]
    let mayShareWithAll: Bool

    // Secrets.
    var values: [String: String] = [:]
    var clientSecret = ""
    var address: String
    var headers: [Header] = [Header()]
    struct Header: Identifiable, Equatable {
        let id = UUID()
        var name = ""
        var value = ""
    }

    // The rest of the form.
    var settings: [String: String]
    var clientId = ""
    var sheetLinks = ""
    var remoteAuth: RemoteMCP.Auth
    /// Only for the person signed in, not the company.
    var personal: Bool
    var access: ConnectorAccess
    var name: String

    private(set) var sending = false
    var error: String?
    /// The server said this provider needs the company's own app after all.
    private(set) var asksForClient = false
    /// The provider's sign-in, once the server made the connection.
    private(set) var signIn: ProviderSignIn?
    /// Connected without a browser sign-in.
    private(set) var connected: Connector?
    /// Connected, but something after it needs a look.
    private(set) var note: String?
    /// The draft this continues, or the connector this repairs.
    private(set) var existing: Connector?
    /// Clients registered with this provider for other apps.
    private(set) var knownClient: String?
    private let others: [Connector]

    init(app: ConnectorCatalog.App, method: ConnectorCatalog.Method, client: GSAMClient, companyId: String, canShare: Bool,
         mayShareWithAll: Bool? = nil, existing: Connector? = nil, others: [Connector] = [], catalog: ConnectorCatalog? = nil) {
        self.app = app
        self.method = method
        self.client = client
        self.companyId = companyId
        self.existing = existing
        self.others = others
        flow = app.flow(method)
        self.mayShareWithAll = mayShareWithAll ?? canShare
        grantKinds = (method.grantKinds ?? ["organization", "user"]).filter { $0 == "user" || ($0 == "organization" && canShare) }
        personal = existing.map(\.isPersonal) ?? !grantKinds.contains("organization")
        access = self.mayShareWithAll ? .everyone : ConnectorAccess(agentIds: [])
        remoteAuth = app.slug == "zapier" ? .none : .auto
        address = RemoteMCP.guide(app: app.slug, method: method.key)?.defaultURL ?? ""
        var settings = Dictionary(method.settingFields.compactMap { field in field.defaultValue?.fieldText.map { (field.key, $0) } }, uniquingKeysWith: { first, _ in first })
        if existing?.config?.connectionMethodKey == method.key { settings.merge(existing?.config?.methodConfig ?? [:]) { _, saved in saved } }
        self.settings = settings
        name = existing?.name ?? app.name
        clientId = existing?.config?.connectionMethodKey == method.key ? existing?.config?.clientId ?? "" : ""
        if clientId.isEmpty, let console = method.consoleLinks?.register {
            // The same console registers one client for all of a provider's apps.
            knownClient = others.first { other in
                other.config?.clientId != nil && catalog?.app(for: other)?.methods.contains { $0.consoleLinks?.register == console } == true
            }?.config?.clientId
        }
        if let knownClient { clientId = knownClient }
    }

    var isDraft: Bool { existing?.isDraft == true }
    var isRepair: Bool { existing != nil && !isDraft }
    /// The address the provider must send people back to, registered exactly.
    var redirectAddress: String { ConnectorOAuth.redirectAddress(server: client.baseURL) }

    /// A secret already on the server for this same setup may be left blank.
    var keepsSecrets: Bool { existing != nil && existing?.config?.connectionMethodKey == method.key && existing?.isPersonal == personal }
    private var keepsClientSecret: Bool { keepsSecrets && existing?.config?.clientId == clientId.tidy }

    var showsClient: Bool { flow == .ownApp || asksForClient }

    /// The first thing still missing or wrong; nil when it can be sent.
    var problem: String? {
        if grantKinds.isEmpty { return "\(app.name) can only be connected for the company. Ask an owner or admin." }
        if name.tidy.isEmpty { return "Give it a name." }
        for field in method.settingFields where field.hidden != true {
            if let problem = field.problem(settings[field.key] ?? "") { return problem }
        }
        switch flow {
        case .unavailable: return "This cannot be set up on a phone."
        case .key:
            for field in method.keyFields {
                let value = values[field.key] ?? ""
                if value.tidy.isEmpty, keepsSecrets { continue }
                if let problem = field.problem(value) { return problem }
            }
        case .serverURL:
            guard let url = URL(string: address.tidy), ["https", "http"].contains(url.scheme ?? ""), url.host() != nil else { return "Paste the full address, starting with https://." }
            if remoteAuth == .bearer, (values["authorization"] ?? "").tidy.isEmpty { return "Paste the token." }
            if remoteAuth == .headers, !headers.contains(where: { !$0.name.tidy.isEmpty && !$0.value.tidy.isEmpty }) { return "Add a header and its value." }
        case .sharedSheets:
            let links = SheetLinks.parse(sheetLinks)
            if links.bad > 0 { return "Use links to Google Sheets, one per line." }
            if links.ids.isEmpty { return "Paste at least one sheet's link." }
        default: break
        }
        if showsClient {
            if clientId.tidy.isEmpty { return "Paste the client ID." }
            if clientSecret.tidy.isEmpty, !keepsClientSecret, flow == .ownApp { return "Paste the client secret." }
        }
        return nil
    }

    var ready: Bool { problem == nil && !sending }

    func submit() async {
        guard ready else { return }
        sending = true
        error = nil
        note = nil
        defer { sending = false }
        // Built, then out of the form before the request goes; never kept after.
        let credentials = credentialValues, secrets = secretTexts
        var body = body(credentials: credentials)
        let oauthClient = clientBody
        clear()
        do {
            if isRepair, flow == .key, let existing {
                try await client.replaceKey(connectorId: existing.id, credentials: credentials)
                connected = try await client.connector(id: existing.id)
                return
            }
            // The server keeps a draft's owner whatever is asked, so "only
            // mine" on the company's draft would sign in the whole company.
            if isDraft, existing?.isPersonal != personal { existing = nil }
            if existing == nil { existing = try await draft() }
            if let existing { body[existing.isDraft ? "resumeConnectionId" : "reconnectConnectionId"] = .string(existing.id) }
            if let oauthClient { body["oauthClient"] = oauthClient }
            let wasRepair = isRepair
            let result = try await client.connect(companyId: companyId, body: body)
            let connection = try await client.connector(id: result.connectionId)
            existing = connection
            if let auth = result.auth, auth.kind == "oauth" {
                guard auth.manualClientRequired != true else {
                    asksForClient = true
                    error = auth.manualClientReason ?? "\(app.name) only takes a sign-in app you registered yourself. Add its client ID and secret, then try again."
                    return
                }
                // Before the sign-in, so the server turns it on for the right agents.
                if !wasRepair { await share(result.connectionId) }
                let signIn = ProviderSignIn(connector: connection, client: client, companyId: companyId)
                self.signIn = signIn
                await signIn.open(auth.startUrl, handoff: auth.handoff)
                return
            }
            // A repair keeps the actions and agents it had.
            if !wasRepair {
                let actions = result.actions?.all ?? [], ask = Set(result.suggestedDefaults?.askFirstRiskLevels ?? [])
                try await client.finishConnector(companyId: companyId, id: result.connectionId, enabled: actions.map(\.catalogEntryId),
                                                 askFirst: actions.filter { ask.contains($0.riskLevel ?? "") }.map(\.catalogEntryId), access: access)
                await share(result.connectionId)
            }
            connected = try await client.connector(id: result.connectionId)
        } catch {
            // A provider that also has a sign-in answers a wrong key by asking for one.
            let keyRefused = !credentials.isEmpty && error as? GSAMError == .server(status: 422, message: "This app needs you to sign in.")
            self.error = keyRefused ? "\(app.name) did not accept this key. Check it and what it is allowed to do, then try again." : ConnectorProblem.text(error, hiding: secrets)
            // The server keeps what it could as a draft; the next try continues it.
            if existing == nil { existing = try? await draft() }
        }
    }

    private func share(_ id: String) async {
        do { try await client.setInstalls(id: id, companyId: companyId, access: access) } catch {
            note = "Connected, but your choice of agents was not saved. Set it under Agents and actions."
        }
    }

    /// An unfinished setup of the same app for the same person or company.
    private func draft() async throws -> Connector? {
        try await client.unfinished(app.slug, personal: personal, companyId: companyId)
    }

    private var credentialValues: [String: JSONValue] {
        switch flow {
        case .key:
            return Dictionary(uniqueKeysWithValues: method.keyFields.compactMap { field in
                field.json(values[field.key]).map { (method.configPath(field), $0) }
            })
        case .serverURL:
            if remoteAuth == .bearer { return ["credentials.authorization": .string((values["authorization"] ?? "").tidy)] }
            guard remoteAuth == .headers else { return [:] }
            return Dictionary(headers.filter { !$0.name.tidy.isEmpty && !$0.value.tidy.isEmpty }
                .map { ("headers.\($0.name.tidy)", .string($0.value.tidy)) }, uniquingKeysWith: { _, last in last })
        default:
            return [:]
        }
    }

    private var clientBody: JSONValue? {
        guard showsClient || (method.takesOwnApp && !clientId.tidy.isEmpty) else { return nil }
        var client = ["clientId": JSONValue.string(clientId.tidy)]
        if !clientSecret.tidy.isEmpty { client["clientSecret"] = .string(clientSecret.tidy) }
        return .object(client)
    }

    private var secretTexts: [String] {
        (Array(values.values) + [clientSecret] + headers.map(\.value) + (flow == .serverURL ? [address] : [])).map(\.tidy).filter { !$0.isEmpty }
    }

    private func body(credentials: [String: JSONValue]) -> [String: JSONValue] {
        var body: [String: JSONValue] = [
            "galleryKey": .string(app.slug),
            "connectionMethodKey": .string(method.key),
            "name": .string(connectionName),
            "credentialSource": .string("paperclip_vault"),
            "grantKind": .string(personal ? "user" : "organization"),
        ]
        if !credentials.isEmpty { body["credentialValues"] = .object(credentials) }
        var config: [String: JSONValue] = [:]
        for field in method.settingFields { config[field.key] = field.json(settings[field.key]) }
        if case .sharedSheets = flow { config["allowedSpreadsheetIds"] = .strings(SheetLinks.parse(sheetLinks).ids) }
        if !config.isEmpty { body["configValues"] = .object(config) }
        if flow == .serverURL {
            body["link"] = .string(address.tidy)
            body["authMode"] = .string(remoteAuth.rawValue)
        }
        return body
    }

    /// The website's names: a shared one says so. A second account needs its own.
    private var connectionName: String {
        if let existing { return existing.name }
        let base = name.tidy, suffix = " for the organization"
        let full = personal || base.lowercased().hasSuffix(suffix) ? base : base + suffix
        let taken = Set(others.filter { !$0.isDraft }.map { $0.name.lowercased() })
        guard taken.contains(full.lowercased()) else { return full }
        return (2 ... 99).lazy.map { "\(full) \($0)" }.first { !taken.contains($0.lowercased()) } ?? full
    }

    private func clear() {
        values = [:]
        clientSecret = ""
        headers = [Header()]
        if flow == .serverURL { address = RemoteMCP.guide(app: app.slug, method: method.key)?.defaultURL ?? "" }
    }
}

extension ConnectorOAuth {
    /// Where a refused sign-in would have come back to, when that is a GSAM
    /// callback at another address: the usual cause is signing in to the app
    /// at a different address than the server calls its own. Only for words.
    static func returnOrigin(_ address: String?, callback: String = callbackPath) -> String? {
        guard let address, let back = URLComponents(string: address)?.queryItems?.first(where: { $0.name == "redirect_uri" })?.value,
              let url = URL(string: back), url.path() == callback, let host = url.host() else { return nil }
        return "\(url.scheme ?? "https")://\(host)\(url.port.map { ":\($0)" } ?? "")"
    }

    /// What `gsam://oauth` brought back, when it answers the page the app
    /// opened: the same `state`, once. Only the four values the callback reads.
    static func answer(_ link: URL, to page: URL) -> [URLQueryItem]? {
        guard link.scheme?.lowercased() == "gsam", link.host()?.lowercased() == "oauth",
              var parts = URLComponents(url: link, resolvingAgainstBaseURL: false),
              let asked = URLComponents(url: page, resolvingAgainstBaseURL: false)?.queryItems?.filter({ $0.name == "state" }).map(\.value),
              asked.count == 1, let state = asked[0], !state.isEmpty
        else { return nil }
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%20")
        let items = (parts.queryItems ?? []).filter { ["state", "code", "error", "iss"].contains($0.name) }
        guard Set(items.map(\.name)).count == items.count, items.first(where: { $0.name == "state" })?.value == state,
              items.contains(where: { $0.name == "code" || $0.name == "error" }) else { return nil }
        return items
    }

    /// What to register with the provider: a server people sign in to keeps its own address as it is.
    static func redirectAddress(server: URL) -> String {
        var parts = URLComponents()
        parts.scheme = server.scheme
        parts.host = server.host()
        parts.port = server.port
        parts.path = callbackPath
        return parts.string ?? ""
    }
}

extension String {
    /// Without the spaces a paste brings along.
    var tidy: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
