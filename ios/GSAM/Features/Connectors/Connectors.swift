import Foundation
import Observation

// The company's connectors ("Apps" on the website): what is connected, its
// health, who may use it, and the catalog to add more. Every change goes to
// the same server endpoints the website uses; each writes the activity log.

/// One connected account (`ToolConnection` on the server). Credentials never
/// come back from the server, so none are here.
struct Connector: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    var applicationId: String? = nil
    var transport: String? = nil
    /// `oauth`, `api_key` or `none`.
    var authKind: String? = nil
    /// `tool` or `ai`.
    var connectionPurpose: String? = nil
    /// `shared`, `per_user` or `per_agent`.
    var credentialPolicy: String? = nil
    var credentialSource: String? = nil
    /// `draft`, `active`, `disabled` or `archived`.
    var status: String? = nil
    var healthStatus: String? = nil
    var healthMessage: String? = nil
    var healthCheckedAt: Date? = nil
    var lastError: String? = nil
    var lastUsedAt: Date? = nil
    var enabled: Bool = true
    var requiresReauthorization: Bool? = nil
    /// Set while a company pause holds it off; it comes back one by one.
    var pauseSuspendedAt: Date? = nil
    /// Only `sourceTemplateKey` is read: the gallery slug its logo is found by.
    var config: Source? = nil
    var transportConfig: Source? = nil

    /// Never fails the list: anything odd in the config reads as no key.
    struct Source: Decodable, Hashable, Sendable {
        var sourceTemplateKey: String?

        private enum Keys: String, CodingKey { case sourceTemplateKey }

        init(sourceTemplateKey: String? = nil) { self.sourceTemplateKey = sourceTemplateKey }

        init(from decoder: Decoder) throws {
            sourceTemplateKey = try? decoder.container(keyedBy: Keys.self).decode(String.self, forKey: .sourceTemplateKey)
        }
    }

    /// The website's `appConnectionSourceSlug`.
    var brandKey: String? {
        [config?.sourceTemplateKey, transportConfig?.sourceTemplateKey]
            .compactMap { $0?.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty }
    }

    var logo: ConnectorLogo { logo(in: nil) }

    /// The bundled logo, else its gallery entry's (found by slug, then name).
    func logo(in catalog: ConnectorCatalog?) -> ConnectorLogo {
        let app = catalog?.app(for: self)
        return .resolve(name: name, brandKey: brandKey, logoUrl: app?.branding?.logoUrl ?? app?.logoUrl, darkLogoUrl: app?.branding?.darkLogoUrl)
    }

    enum State: String, Equatable, Sendable {
        case connected, needsAttention, off

        var label: String {
            switch self {
            case .connected: "Connected"
            case .needsAttention: "Needs attention"
            case .off: "Off"
            }
        }

        var symbol: String {
            switch self {
            case .connected: "checkmark.circle.fill"
            case .needsAttention: "exclamationmark.triangle.fill"
            case .off: "pause.circle.fill"
            }
        }
    }

    /// The website's rule (`connectionHealthBadge`): a bad or missing key, a
    /// failed check or a token to renew needs you; turned off is Off.
    static let attentionHealth: Set<String> = ["degraded", "failed", "error", "missing_secret"]

    var state: State {
        if !enabled || status == "disabled" || pauseSuspendedAt != nil { return .off }
        if requiresReauthorization == true || status == "draft" || Self.attentionHealth.contains(healthStatus ?? "") {
            return .needsAttention
        }
        return .connected
    }

    /// One plain line under the name.
    var detail: String {
        switch state {
        case .off:
            return pauseSuspendedAt != nil ? "Paused with the company" : "Paused. Agents cannot use it."
        case .needsAttention:
            if requiresReauthorization == true { return "Sign in again" }
            if status == "draft" { return "Setup not finished" }
            if healthStatus == "missing_secret" { return "The key is missing" }
            return healthMessage ?? lastError ?? "The last check failed"
        case .connected:
            if let lastUsedAt { return "Used \(lastUsedAt.formatted(.relative(presentation: .named)))" }
            if let healthCheckedAt { return "Checked \(healthCheckedAt.formatted(.relative(presentation: .named)))" }
            return healthStatus == "ok" || healthStatus == "healthy" ? "Works" : "Not tested yet"
        }
    }

    var isOAuth: Bool { authKind == "oauth" }
}

struct ConnectorList: Decodable, Sendable {
    let connections: [Connector]
}

/// Who may use a connector: whose sign-in it is (`grants`) and which agents
/// have it (`installs`).
struct ConnectorGrants: Decodable, Equatable, Sendable {
    struct Grant: Decodable, Equatable, Identifiable, Sendable {
        struct Tenant: Decodable, Equatable, Sendable { var name: String? = nil }
        struct Can: Decodable, Equatable, Sendable { var canRevoke: Bool? = nil }
        let id: String
        /// `organization`, `user` or `agent`.
        let kind: String
        var subjectUserId: String? = nil
        var subjectAgentId: String? = nil
        var providerTenant: Tenant? = nil
        var capabilities: Can? = nil
    }

    struct Can: Decodable, Equatable, Sendable {
        var canConfigure: Bool? = nil
        var canManageAgentInstalls: Bool? = nil
    }

    var grants: [Grant] = []
    /// The server's answer for this person and this connector.
    var capabilities: Can? = nil
    var currentUserId: String? = nil
}

struct ConnectorInstalls: Decodable, Equatable, Sendable {
    struct Install: Decodable, Equatable, Sendable {
        /// `company` (every agent) or `agent`.
        let targetType: String
        let targetId: String
    }
    var installs: [Install] = []
}

/// The catalog the website offers (`GET …/tools/gallery`).
struct ConnectorCatalog: Decodable, Sendable {
    struct App: Decodable, Identifiable, Equatable, Sendable {
        struct Branding: Decodable, Equatable, Sendable {
            var logoUrl: String? = nil
            var darkLogoUrl: String? = nil
            var accentColor: String? = nil
            var backgroundColor: String? = nil
        }
        struct Availability: Decodable, Equatable, Sendable {
            var available: Bool = true
            var reason: String? = nil
        }
        let slug: String
        let name: String
        var description: String = ""
        var categories: [String] = []
        var featured: Bool? = nil
        var branding: Branding? = nil
        /// Older gallery entries put the logo here.
        var logoUrl: String? = nil
        var methods: [Method] = []
        var availability: Availability? = nil

        var id: String { slug }
        var available: Bool { availability?.available ?? true }
        var logo: ConnectorLogo {
            .resolve(name: name, brandKey: slug, logoUrl: branding?.logoUrl ?? logoUrl, darkLogoUrl: branding?.darkLogoUrl)
        }
    }

    struct Method: Decodable, Equatable, Sendable {
        let key: String
        var label: String? = nil
        /// `oauth`, `api_key` or `none`.
        let auth: String
        var purpose: String? = nil
        /// Chat and email providers have their own setup on the website.
        var provider: String? = nil
        var whenToUse: String = ""
        var credentialFields: [Field]? = nil
        var tenantFields: [Field]? = nil
        var extensionFields: [Field]? = nil
    }

    struct Field: Decodable, Equatable, Sendable {
        let key: String
        let label: String
        var type: String = "text"
        var required: Bool? = nil
        var placeholder: String? = nil
        var secret: Bool? = nil
        var hidden: Bool? = nil
        var advanced: Bool? = nil

        /// Key fields always type into a secure field.
        var isSecret: Bool { secret == true || type == "password" }
    }

    var apps: [App] = []
}

extension ConnectorCatalog.Method {
    /// The phone sets up plain sign-ins and plain keys. Anything with extra
    /// fields, a chat provider or an AI login opens the website's setup.
    var connectsNatively: Bool {
        guard purpose != "ai", provider == nil else { return false }
        let needsMore = (tenantFields ?? []).contains { $0.required == true }
            || (extensionFields ?? []).contains { $0.required == true }
        guard !needsMore else { return false }
        switch auth {
        case "oauth": return true
        case "api_key": return !(credentialFields ?? []).isEmpty && (credentialFields ?? []).allSatisfy { ["text", "password"].contains($0.type) }
        default: return false
        }
    }

    /// The fields the phone shows: required ones and plain optional ones.
    var visibleFields: [ConnectorCatalog.Field] {
        (credentialFields ?? []).filter { $0.hidden != true && ($0.advanced != true || $0.required == true) }
    }
}

extension ConnectorCatalog {
    /// The gallery entry a connection came from: its template slug, then its name.
    func app(for connector: Connector) -> App? {
        let slug = connector.brandKey.map(ConnectorLogo.key), name = ConnectorLogo.key(connector.name)
        return apps.first { slug != nil && ConnectorLogo.key($0.slug) == slug }
            ?? apps.first { !name.isEmpty && ConnectorLogo.key($0.name) == name }
    }

    static let categoryNames: [String: String] = [
        "ai": "AI", "analytics": "Analytics", "commerce": "Commerce", "communication": "Communication",
        "content": "Content", "crm": "CRM", "data": "Data", "developer": "Developer",
        "productivity": "Productivity", "other": "Other",
    ]

    /// Search by name, description or category; `category` nil means all.
    func filtered(_ query: String, category: String?) -> [App] {
        let words = query.lowercased().split(separator: " ").map(String.init)
        return apps.filter { app in
            (category == nil || app.categories.contains(category!))
                && words.allSatisfy { word in
                    app.name.lowercased().contains(word) || app.description.lowercased().contains(word)
                        || app.categories.contains { (Self.categoryNames[$0] ?? $0).lowercased().contains(word) }
                }
        }
        .sorted { ($0.featured == true ? 0 : 1, $0.name) < ($1.featured == true ? 0 : 1, $1.name) }
    }

    var categories: [String] {
        Array(Set(apps.flatMap(\.categories))).sorted { (Self.categoryNames[$0] ?? $0) < (Self.categoryNames[$1] ?? $1) }
    }
}

/// Which picture a connector tile shows, in the website's order (`AppLogo`):
/// the bundled brand set first, then the gallery's `branding.logoUrl`, then
/// its top-level `logoUrl`, with `branding.darkLogoUrl` at night. Initials
/// when there is none, while a remote one loads, or if it fails.
enum ConnectorLogo: Equatable, Sendable {
    case bundled(asset: String)
    case remote(light: String, dark: String?)
    case initials

    /// `normalizedProviderKey` in ui/src/lib/app-brand-assets.ts.
    static func key(_ value: String) -> String {
        value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            .replacingOccurrences(of: "&", with: "and")
            .replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }

    static func bundledAsset(_ value: String?) -> String? {
        guard let value else { return nil }
        let key = key(value)
        return key.isEmpty ? nil : BrandLogos.assets[key]
    }

    static func resolve(name: String, brandKey: String? = nil, logoUrl: String? = nil, darkLogoUrl: String? = nil) -> ConnectorLogo {
        if let asset = bundledAsset(brandKey) ?? bundledAsset(name) { return .bundled(asset: asset) }
        let light = raster(logoUrl), dark = raster(darkLogoUrl)
        guard let first = light ?? dark else { return .initials }
        return .remote(light: first, dark: dark)
    }

    /// The phone cannot draw a remote SVG; those keep the initials.
    private static func raster(_ text: String?) -> String? {
        guard let text = text?.trimmingCharacters(in: .whitespaces), !text.isEmpty,
              let url = URL(string: text), !url.path.lowercased().hasSuffix(".svg"),
              url.scheme == nil || url.scheme == "https" || url.scheme == "http"
        else { return nil }
        return text
    }

    /// Brands with no dark variant whose mark is too dark to see at night:
    /// they sit on a white plate in both modes. `ConnectorsTests` checks
    /// every bundled logo against its plate, so a new one that vanishes fails.
    static let whitePlate: Set<String> = ["brand-kernel"]
}

/// The gallery, kept in memory per server and company once fetched (by Add
/// a connector or here), so connected apps outside the bundled set find
/// their logos. Fetched only when one needs it; a failure keeps initials
/// and the next load tries again. Never written to disk.
@MainActor
final class ConnectorGallery {
    static let shared = ConnectorGallery()
    private var kept: [String: ConnectorCatalog] = [:]
    private var asking: [String: Task<ConnectorCatalog?, Never>] = [:]

    private static func key(_ client: GSAMClient, _ companyId: String) -> String { "\(client.baseURL.absoluteString) \(companyId)" }

    func keep(_ catalog: ConnectorCatalog, client: GSAMClient, companyId: String) {
        kept[Self.key(client, companyId)] = catalog
    }

    /// Gallery logos for the connectors the bundle lacks, by connector id.
    func logos(for connectors: [Connector], client: GSAMClient, companyId: String) async -> [String: ConnectorLogo] {
        let missing = connectors.filter { $0.logo == .initials }
        guard !missing.isEmpty, let catalog = await catalog(client: client, companyId: companyId) else { return [:] }
        return Dictionary(missing.map { ($0.id, $0.logo(in: catalog)) }, uniquingKeysWith: { first, _ in first })
    }

    private func catalog(client: GSAMClient, companyId: String) async -> ConnectorCatalog? {
        let key = Self.key(client, companyId)
        if let catalog = kept[key] { return catalog }
        if let task = asking[key] { return await task.value }
        let task = Task { try? await client.connectorCatalog(companyId: companyId) }
        asking[key] = task
        let catalog = await task.value
        asking[key] = nil
        if let catalog { kept[key] = catalog }
        return catalog
    }
}

/// What connecting answered: an OAuth sign-in to open, or nothing more.
struct ConnectResult: Decodable, Sendable {
    struct Auth: Decodable, Sendable {
        let kind: String
        var startUrl: String? = nil
        var handoff: JSONValue? = nil
        var manualClientRequired: Bool? = nil
    }
    let connectionId: String
    var auth: Auth? = nil
}

struct OAuthStart: Decodable, Sendable {
    let authorizationUrl: String
    var handoff: JSONValue? = nil
}

extension GSAMClient {
    func connectors(companyId: String) async throws -> [Connector] {
        let list: ConnectorList = try await send("GET", "/api/companies/\(companyId)/tools/connections")
        return list.connections.filter { $0.status != "archived" }
    }

    func connector(id: String) async throws -> Connector {
        try await send("GET", "/api/tool-connections/\(id)")
    }

    func connectorGrants(id: String) async throws -> ConnectorGrants {
        try await send("GET", "/api/tool-connections/\(id)/grants")
    }

    func connectorInstalls(id: String) async throws -> ConnectorInstalls {
        try await send("GET", "/api/tool-connections/\(id)/installs")
    }

    func connectorCatalog(companyId: String) async throws -> ConnectorCatalog {
        try await send("GET", "/api/companies/\(companyId)/tools/gallery")
    }

    /// Runs the server's health check, then reads the connector again.
    func testConnector(id: String) async throws -> Connector {
        let _: Ignored = try await send("POST", "/api/tool-connections/\(id)/health-check")
        return try await connector(id: id)
    }

    /// Pause (agents cannot use it) or resume. One a company pause turned
    /// off comes back through its own endpoint, which checks it first.
    func setConnectorEnabled(_ connector: Connector, _ enabled: Bool) async throws -> Connector {
        if enabled, connector.pauseSuspendedAt != nil {
            return try await send("POST", "/api/tool-connections/\(connector.id)/reenable-after-pause")
        }
        return try await send("PATCH", "/api/tool-connections/\(connector.id)", rawBody: try JSONEncoder().encode(["enabled": enabled]))
    }

    func disconnect(connectorId: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/tool-connections/\(connectorId)")
    }

    func revokeGrant(connectorId: String, grantId: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/tool-connections/\(connectorId)/grants/\(grantId)")
    }

    /// Starts a new connection. Keys go in the body of this one request to
    /// the signed-in server and nowhere else.
    func connect(companyId: String, app: String, method: String, credentials: [String: String]?, personal: Bool) async throws -> ConnectResult {
        var body: [String: JSONValue] = [
            "galleryKey": .string(app),
            "connectionMethodKey": .string(method),
            "grantKind": .string(personal ? "user" : "organization"),
        ]
        if let credentials, !credentials.isEmpty { body["credentialValues"] = .object(credentials.mapValues(JSONValue.string)) }
        return try await send("POST", "/api/companies/\(companyId)/tools/apps/connect", rawBody: try JSONEncoder().encode(body))
    }

    /// A fresh provider sign-in for an OAuth connector (reconnect).
    func startOAuth(_ connector: Connector) async throws -> OAuthStart {
        let body: [String: JSONValue] = connector.credentialPolicy == "per_user" ? ["asCurrentUser": .bool(true)] : [:]
        return try await send("POST", "/api/tools/oauth/\(connector.id)/start", rawBody: try JSONEncoder().encode(body))
    }
}

/// The provider sign-in the phone may open itself. It must be HTTPS, need no
/// cloud hand-off, and send the provider back to this same GSAM server's
/// callback, so the account lands on the server the app is signed in to.
/// Anything else opens on the website instead. The app's token is never
/// attached: the system browser session carries only the provider's page.
enum ConnectorOAuth {
    static let callbackPath = "/api/tools/oauth/callback"

    static func safeSignInURL(_ text: String?, handoff: JSONValue? = nil, server: URL) -> URL? {
        guard handoff == nil || handoff == .null,
              let text, let url = URL(string: text), url.scheme?.lowercased() == "https", url.host() != nil,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        guard let redirect = components.queryItems?.first(where: { $0.name == "redirect_uri" })?.value else {
            // No redirect named: only the server's own start page may hand on.
            return SameServer.url(url.absoluteString, server: server)
        }
        guard let back = SameServer.url(redirect, server: server), back.path() == callbackPath else { return nil }
        return url
    }
}

/// The list: every connector, newest health first, with search.
@MainActor
@Observable
final class ConnectorsModel {
    var connectors: LoadState<[Connector]> = .loading
    var query = ""
    /// Gallery logos for connectors outside the bundled set, by id.
    var logos: [String: ConnectorLogo] = [:]
    let client: GSAMClient
    let companyId: String
    let gallery: ConnectorGallery

    init(client: GSAMClient, companyId: String, gallery: ConnectorGallery = .shared) {
        self.client = client
        self.companyId = companyId
        self.gallery = gallery
    }

    func load() async {
        do {
            let all = try await client.connectors(companyId: companyId)
            connectors = .loaded(all)
            // The list shows first; logos follow.
            logos = await gallery.logos(for: all, client: client, companyId: companyId)
        } catch {
            connectors = .failed(message: error.localizedDescription)
        }
    }

    func logo(_ connector: Connector) -> ConnectorLogo { logos[connector.id] ?? connector.logo }

    /// Needs attention first, then connected, then off; by name inside each.
    var shown: [Connector] {
        guard case let .loaded(all) = connectors else { return [] }
        let order: [Connector.State: Int] = [.needsAttention: 0, .connected: 1, .off: 2]
        let words = query.lowercased().split(separator: " ").map(String.init)
        return all
            .filter { item in words.allSatisfy { item.name.lowercased().contains($0) || item.state.label.lowercased().contains($0) } }
            .sorted { (order[$0.state]!, $0.name.lowercased()) < (order[$1.state]!, $1.name.lowercased()) }
    }
}

/// One connector's screen: test, pause, who may use it, disconnect.
@MainActor
@Observable
final class ConnectorDetailModel {
    var connector: Connector
    var grants: ConnectorGrants?
    var installs: ConnectorInstalls?
    var working = false
    var note: String?
    var error: String?
    /// Set once it is gone; the screen closes.
    var disconnected = false
    /// Its gallery logo when the bundle has none.
    var galleryLogo: ConnectorLogo?
    let client: GSAMClient
    let gate: SensitiveGate
    let companyId: String?
    let gallery: ConnectorGallery

    init(connector: Connector, client: GSAMClient, companyId: String? = nil, gate: SensitiveGate = SensitiveGate(), gallery: ConnectorGallery = .shared) {
        self.connector = connector
        self.client = client
        self.companyId = companyId
        self.gate = gate
        self.gallery = gallery
    }

    var logo: ConnectorLogo { galleryLogo ?? connector.logo }

    /// Only what the server says this person may change.
    var canConfigure: Bool { grants?.capabilities?.canConfigure == true }

    func load() async {
        async let fresh = try? client.connector(id: connector.id)
        async let grants = try? client.connectorGrants(id: connector.id)
        async let installs = try? client.connectorInstalls(id: connector.id)
        if let fresh = await fresh { connector = fresh }
        self.grants = await grants
        self.installs = await installs
        if let companyId {
            galleryLogo = await gallery.logos(for: [connector], client: client, companyId: companyId)[connector.id]
        }
    }

    func test() async {
        await run { [self] in
            connector = try await client.testConnector(id: connector.id)
            note = connector.state == .connected ? "It works." : connector.detail
        }
    }

    func setEnabled(_ enabled: Bool) async {
        await run { [self] in connector = try await client.setConnectorEnabled(connector, enabled) }
    }

    /// After "are you sure": Face ID, then the server removes it.
    func disconnect() async {
        guard await gate.allow("Disconnect \(connector.name)") else { return }
        await run { [self] in
            try await client.disconnect(connectorId: connector.id)
            disconnected = true
        }
    }

    func revoke(_ grant: ConnectorGrants.Grant) async {
        guard await gate.allow("Remove access to \(connector.name)") else { return }
        await run { [self] in
            try await client.revokeGrant(connectorId: connector.id, grantId: grant.id)
            grants = try? await client.connectorGrants(id: connector.id)
        }
    }

    private func run(_ body: () async throws -> Void) async {
        working = true
        error = nil
        defer { working = false }
        do { try await body() } catch { self.error = error.localizedDescription }
    }
}

/// Adding one app. Key values live here only until they are sent, then are
/// cleared; they are never saved, cached or logged.
@MainActor
@Observable
final class ConnectModel {
    let app: ConnectorCatalog.App
    let method: ConnectorCatalog.Method
    var values: [String: String] = [:]
    /// "Just me" instead of the whole company.
    var personal: Bool
    var sending = false
    var error: String?
    /// The provider sign-in to open, once the server made the connection.
    var signInURL: URL?
    /// No native way on: the website's setup page.
    var needsWeb = false
    var connectedId: String?
    let client: GSAMClient
    let companyId: String

    init(app: ConnectorCatalog.App, method: ConnectorCatalog.Method, client: GSAMClient, companyId: String, canShare: Bool) {
        self.app = app
        self.method = method
        self.client = client
        self.companyId = companyId
        personal = !canShare
    }

    var ready: Bool {
        method.visibleFields.filter { $0.required == true }.allSatisfy { !(values[$0.key] ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
    }

    func submit() async {
        guard ready, !sending else { return }
        // Out of the form before the request goes; never kept after.
        let credentials = method.auth == "api_key" ? values.filter { !$0.value.isEmpty } : nil
        values = [:]
        sending = true
        error = nil
        defer { sending = false }
        do {
            let result = try await client.connect(companyId: companyId, app: app.slug, method: method.key, credentials: credentials, personal: personal)
            connectedId = result.connectionId
            if let auth = result.auth, auth.kind == "oauth" {
                signInURL = ConnectorOAuth.safeSignInURL(auth.startUrl, handoff: auth.handoff, server: client.baseURL)
                needsWeb = signInURL == nil
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}
