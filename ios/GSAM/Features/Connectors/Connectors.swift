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
    /// The parts of the config setup needs; it never holds a secret.
    var config: Source? = nil
    var createdByUserId: String? = nil
    var transportConfig: Source? = nil
    /// A chat bot's own state, which the connection does not tell: it reads
    /// as active while the bot still waits for its first test.
    var chatStatus: String? = nil

    /// Never fails the list: anything odd in the config reads as missing.
    struct Source: Decodable, Hashable, Sendable {
        /// The gallery slug.
        var sourceTemplateKey: String?
        var connectionMethodKey: String?
        /// Tenant field answers as text ("true" for a ticked box).
        var methodConfig: [String: String] = [:]
        /// The company's own sign-in app, when it registered one.
        var clientId: String?
        /// Set by the server each time a provider sign-in lands.
        var connectedAt: String?
        /// The agent a `per_agent` sign-in belongs to.
        var subjectAgentId: String?
        /// A chat or email connection's provider.
        var provider: String?
        /// The AgentMail key an address was made with.
        var credentialConnectionId: String?

        private enum Keys: String, CodingKey { case sourceTemplateKey, connectionMethodKey, methodConfig, oauth, provider, credentialConnectionId }
        private struct OAuth: Decodable {
            var clientId: String?
            var clientRegistrationSource: String?
            var connectedAt: String?
            var connectorSubjectAgentId: String?
        }

        init(sourceTemplateKey: String? = nil) { self.sourceTemplateKey = sourceTemplateKey }

        init(from decoder: Decoder) throws {
            guard let values = try? decoder.container(keyedBy: Keys.self) else { return }
            sourceTemplateKey = try? values.decode(String.self, forKey: .sourceTemplateKey)
            connectionMethodKey = try? values.decode(String.self, forKey: .connectionMethodKey)
            methodConfig = ((try? values.decode([String: JSONValue].self, forKey: .methodConfig)) ?? [:]).compactMapValues(\.fieldText)
            provider = try? values.decode(String.self, forKey: .provider)
            credentialConnectionId = try? values.decode(String.self, forKey: .credentialConnectionId)
            let oauth = try? values.decode(OAuth.self, forKey: .oauth)
            // Only a client someone typed; one the server registered itself is not theirs to reuse.
            clientId = oauth?.clientRegistrationSource == "manual" ? oauth?.clientId : nil
            connectedAt = oauth?.connectedAt
            subjectAgentId = oauth?.connectorSubjectAgentId
        }
    }

    /// The website's `appConnectionSourceSlug`.
    var brandKey: String? {
        [config?.sourceTemplateKey, transportConfig?.sourceTemplateKey, isChannel || isMailAccount ? config?.provider : nil]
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
        // A draft is off on the server too, but it is waiting for you, not paused.
        if isDraft { return .needsAttention }
        if !enabled || status == "disabled" || pauseSuspendedAt != nil { return .off }
        if chatStatus == "paused" { return .off }
        if requiresReauthorization == true || ["attention", "revoked"].contains(chatStatus) || Self.attentionHealth.contains(healthStatus ?? "") {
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
            if isDraft { return "Setup not finished" }
            if requiresReauthorization == true { return "Sign in again" }
            if healthStatus == "missing_secret" { return "The key is missing" }
            return healthMessage ?? lastError ?? "The last check failed"
        case .connected:
            if let lastUsedAt { return "Used \(lastUsedAt.formatted(.relative(presentation: .named)))" }
            if let healthCheckedAt { return "Checked \(healthCheckedAt.formatted(.relative(presentation: .named)))" }
            return healthStatus == "ok" || healthStatus == "healthy" ? "Works" : "Not tested yet"
        }
    }

    var isOAuth: Bool { authKind == "oauth" }
    var isDraft: Bool { status == "draft" || chatStatus == "draft" || chatStatus == "verifying" }
    var isPersonal: Bool { credentialPolicy == "per_user" }
    var isAI: Bool { connectionPurpose == "ai" }
    /// A chat bot or an agent's inbox: it has its own setup and settings.
    var isChannel: Bool { connectionPurpose == "channel" || transport == "chat_sdk" }
    var isChatBot: Bool { transport == "chat_sdk" }
    /// The AgentMail key that agents' addresses are made with.
    var isMailAccount: Bool { config?.provider == "agentmail" && !isChannel }
    /// One agent's own email address.
    var isMailInbox: Bool { config?.provider == "agentmail" && isChannel }
}

struct ConnectorList: Decodable, Sendable {
    let connections: [Connector]
}

/// Who may use a connector: whose sign-in it is (`grants`) and which agents
/// have it (`installs`).
struct ConnectorGrants: Decodable, Equatable, Sendable {
    struct Grant: Decodable, Equatable, Identifiable, Sendable {
        struct Tenant: Decodable, Equatable, Sendable { var name: String? = nil }
        struct Can: Decodable, Equatable, Sendable {
            var canRevoke: Bool? = nil
            var canEditAudience: Bool? = nil
        }
        struct Member: Decodable, Equatable, Sendable {
            /// The person; the server names only people here.
            let subjectId: String
            /// `team` when they come with a team rather than by name.
            var source: String? = nil
        }
        let id: String
        /// `organization`, `user` or `agent`.
        let kind: String
        var subjectUserId: String? = nil
        var subjectAgentId: String? = nil
        var providerTenant: Tenant? = nil
        var capabilities: Can? = nil
        /// Who may use a shared sign-in; empty means everyone.
        var members: [Member]? = nil
        var teamIds: [String]? = nil
    }

    struct Can: Decodable, Equatable, Sendable {
        var canConfigure: Bool? = nil
        var canManageAgentInstalls: Bool? = nil
        var canConnectAsCurrentUser: Bool? = nil
        var canSetCompanyInstall: Bool? = nil
        var editableAgentIds: [String]? = nil
    }

    struct Person: Decodable, Equatable, Identifiable, Sendable {
        let userId: String
        var name: String? = nil
        var email: String? = nil
        var id: String { userId }
        var label: String { name ?? email ?? "A teammate" }
    }

    var grants: [Grant] = []
    /// The server's answer for this person and this connector.
    var capabilities: Can? = nil
    var currentUserId: String? = nil
    /// Everyone a shared sign-in could be limited to.
    var members: [Person]? = nil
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
            /// The account Google Sheets are shared with, when the server has one.
            var robotEmail: String? = nil
        }
        /// What to arrange with the provider before connecting.
        struct Prerequisite: Decodable, Equatable, Sendable {
            let title: String
            let description: String
            var steps: [String]? = nil
            let actionLabel: String
            let actionUrl: String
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
        var setupPrerequisite: Prerequisite? = nil
        var docsUrl: String? = nil

        var id: String { slug }
        var available: Bool { availability?.available ?? true }
        var logo: ConnectorLogo {
            .resolve(name: name, brandKey: slug, logoUrl: branding?.logoUrl ?? logoUrl, darkLogoUrl: branding?.darkLogoUrl)
        }
    }

    struct Method: Decodable, Equatable, Sendable {
        struct Placement: Decodable, Equatable, Sendable { var location: String? = nil }
        struct Links: Decodable, Equatable, Sendable {
            var register: String? = nil
            var keys: String? = nil
            var settings: String? = nil
            var docs: String? = nil
        }
        struct Profile: Decodable, Equatable, Sendable {
            let key: String
            let label: String
            var description: String? = nil
        }
        struct Login: Decodable, Equatable, Sendable {
            let provider: String
            let method: String
        }

        let key: String
        var label: String? = nil
        /// `oauth`, `api_key` or `none`.
        let auth: String
        /// `tool`, `channel` or `ai`.
        var purpose: String? = nil
        /// A chat or email provider.
        var provider: String? = nil
        var transport: String? = nil
        var whenToUse: String = ""
        var guidanceMd: String? = nil
        var warnings: [String]? = nil
        var consoleLinks: Links? = nil
        var capabilityProfile: Profile? = nil
        /// Whose sign-in it can be; missing means the company's or one person's.
        var grantKinds: [String]? = nil
        /// `customer` (own app), `dcr` (the server registers itself), …
        var ownershipModes: [String]? = nil
        /// Set when the sign-in goes through GSAM's cloud service.
        var oauthStrategy: String? = nil
        var keyPlacement: Placement? = nil
        var ai: Login? = nil
        var credentialFields: [Field]? = nil
        var tenantFields: [Field]? = nil
        var extensionFields: [Field]? = nil
    }

    struct Field: Decodable, Equatable, Sendable {
        struct Option: Decodable, Equatable, Sendable {
            let value: String
            var label: String? = nil
        }
        struct Validation: Decodable, Equatable, Sendable {
            var pattern: String? = nil
            var maxLength: Int? = nil
        }
        let key: String
        let label: String
        /// `text`, `password`, `textarea`, `datetime`, `select` or `checkbox`.
        var type: String = "text"
        var required: Bool? = nil
        var placeholder: String? = nil
        var secret: Bool? = nil
        var hidden: Bool? = nil
        var advanced: Bool? = nil
        var helperMd: String? = nil
        var options: [Option]? = nil
        var defaultValue: JSONValue? = nil
        var validation: Validation? = nil

        /// Key fields always type into a secure field.
        var isSecret: Bool { secret == true || type == "password" }
    }

    /// What this person may set up, from the server.
    struct Can: Decodable, Equatable, Sendable {
        var canCreateOrganizationGrant: Bool? = nil
        var canSetCompanyInstall: Bool? = nil
    }
    var capabilities: Can? = nil
    var apps: [App] = []
}

extension JSONValue {
    /// A form field's text for a stored answer; nil for anything a field cannot hold.
    var fieldText: String? {
        switch self {
        case let .string(text): text
        case let .bool(on): on ? "true" : "false"
        case let .number(number): number.rounded() == number && abs(number) < 1e15 ? String(Int64(number)) : String(number)
        default: nil
        }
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

    func catalog(client: GSAMClient, companyId: String) async -> ConnectorCatalog? {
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

/// What connecting answered: an OAuth sign-in to open, or the actions to turn on.
struct ConnectResult: Decodable, Sendable {
    struct Auth: Decodable, Sendable {
        let kind: String
        var startUrl: String? = nil
        var handoff: JSONValue? = nil
        /// The provider only takes an app the company registered itself.
        var manualClientRequired: Bool? = nil
        var manualClientReason: String? = nil
    }
    struct Action: Decodable, Sendable {
        let catalogEntryId: String
        var riskLevel: String? = nil
    }
    struct Actions: Decodable, Sendable {
        var readOnly: [Action]? = nil
        var canMakeChanges: [Action]? = nil
        var all: [Action] { (readOnly ?? []) + (canMakeChanges ?? []) }
    }
    struct Defaults: Decodable, Sendable { var askFirstRiskLevels: [String]? = nil }
    let connectionId: String
    var auth: Auth? = nil
    var actions: Actions? = nil
    var suggestedDefaults: Defaults? = nil
}

struct OAuthStart: Decodable, Sendable {
    let authorizationUrl: String
    var handoff: JSONValue? = nil
}

extension GSAMClient {
    func connectors(companyId: String) async throws -> [Connector] {
        let list: ConnectorList = try await send("GET", "/api/companies/\(companyId)/tools/connections")
        let connectors = list.connections.filter { $0.status != "archived" }
        guard connectors.contains(where: \.isChatBot), let bots = try? await chatBots(companyId: companyId) else { return connectors }
        let states = Dictionary(bots.compactMap { bot in bot.connectionId.map { ($0, bot.listStatus) } }, uniquingKeysWith: { first, _ in first })
        return connectors.map { connector in
            var connector = connector
            connector.chatStatus = states[connector.id]
            return connector
        }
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

    /// Starts, resumes or reconnects a connection. Keys go in the body of
    /// this one request to the signed-in server and nowhere else.
    func connect(companyId: String, body: [String: JSONValue]) async throws -> ConnectResult {
        try await send("POST", "/api/companies/\(companyId)/tools/apps/connect", rawBody: try JSONEncoder().encode(body))
    }

    /// This app's unfinished setup, for the company or for the person signed
    /// in. Never a teammate's own: its sign-in would land on the wrong person.
    func unfinished(_ slug: String, personal: Bool, companyId: String) async throws -> Connector? {
        for draft in try await connectors(companyId: companyId)
        where draft.isDraft && !draft.isChannel && !draft.isAI && draft.brandKey == slug && draft.isPersonal == personal && draft.credentialPolicy != "per_agent" {
            if !personal { return draft }
            if let creator = draft.createdByUserId, try await connectorGrants(id: draft.id).currentUserId == creator { return draft }
        }
        return nil
    }

    /// Turns a connected app on for its agents, with these actions. Every
    /// save replaces the whole set, so callers always send all of it.
    func finishConnector(companyId: String, id: String, enabled: [String], askFirst: [String], reviewed: [String]? = nil, access: ConnectorAccess) async throws {
        var body: [String: JSONValue] = [
            "enabledCatalogEntryIds": .strings(enabled),
            "askFirstCatalogEntryIds": .strings(askFirst),
            "access": access.agentIds.map { .object(["agentIds": .strings($0.sorted())]) } ?? .string("all_agents"),
        ]
        if let reviewed { body["reviewedCatalogEntryIds"] = .strings(reviewed) }
        let _: Ignored = try await send("POST", "/api/companies/\(companyId)/tools/apps/\(id)/finish", rawBody: try JSONEncoder().encode(body))
    }

    func setInstalls(id: String, companyId: String, access: ConnectorAccess) async throws {
        try await setInstalls(id: id, access.agentIds.map { ids in ids.sorted().map { .init(targetType: "agent", targetId: $0) } }
            ?? [.init(targetType: "company", targetId: companyId)])
    }

    func setInstalls(id: String, _ installs: [ConnectorInstalls.Install]) async throws {
        let rows = installs.map { JSONValue.object(["targetType": .string($0.targetType), "targetId": .string($0.targetId)]) }
        let _: Ignored = try await send("PUT", "/api/tool-connections/\(id)/installs", rawBody: try JSONEncoder().encode(["installs": JSONValue.array(rows)]))
    }

    /// Replaces the key of a connector that stays as it is otherwise.
    func replaceKey(connectorId: String, credentials: [String: JSONValue]) async throws {
        let _: Ignored = try await send("POST", "/api/tool-connections/\(connectorId)/reconnect", rawBody: try JSONEncoder().encode(["credentialValues": credentials]))
    }

    func renameConnector(id: String, name: String) async throws -> Connector {
        try await send("PATCH", "/api/tool-connections/\(id)", body: ["name": name])
    }

    /// Who may use a shared sign-in; nobody named means everyone. Teams stay as they are.
    func setAudience(connectorId: String, grantId: String, userIds: [String]) async throws {
        let _: Ignored = try await send("PUT", "/api/tool-connections/\(connectorId)/grants/\(grantId)/members",
                                        rawBody: try JSONEncoder().encode(["memberUserIds": userIds]))
    }

    /// A fresh provider sign-in for an OAuth connector (reconnect).
    func startOAuth(_ connector: Connector) async throws -> OAuthStart {
        let body: [String: JSONValue] = switch connector.credentialPolicy {
        case "per_user": ["asCurrentUser": .bool(true)]
        case "per_agent": connector.config?.subjectAgentId.map { ["asAgentId": .string($0)] } ?? [:]
        default: [:]
        }
        return try await send("POST", "/api/tools/oauth/\(connector.id)/start", rawBody: try JSONEncoder().encode(body))
    }

    /// The last sign-in the server refused for this connector, newest first.
    func lastSignInFailure(companyId: String, connectorId: String) async throws -> SignInFailure? {
        let rows: [SignInFailure] = try await send("GET", "/api/companies/\(companyId)/activity", query: [
            "action": "tool_app.oauth_failed", "entityType": "tool_connection", "entityId": connectorId, "limit": "1",
        ])
        return rows.first
    }
}

/// One `tool_app.oauth_failed` row of the activity log. The server writes the message itself.
struct SignInFailure: Decodable, Sendable {
    struct Details: Decodable, Sendable {
        var code: String? = nil
        var message: String? = nil
    }
    let id: String
    var details: Details? = nil
}

/// Which agents: `agentIds` nil means every agent, now and later.
struct ConnectorAccess: Equatable, Sendable {
    var agentIds: Set<String>?
    static let everyone = ConnectorAccess(agentIds: nil)
}

extension JSONValue {
    static func strings(_ values: [String]) -> JSONValue { .array(values.map(JSONValue.string)) }
}

/// The provider sign-in the phone may open itself. It must be HTTPS, need no
/// cloud hand-off, and send the provider back to this same GSAM server's
/// callback, so the account lands on the server the app is signed in to.
/// Anything else is not opened at all. The app's token is never
/// attached: the browser sheet carries only the provider's page.
enum ConnectorOAuth {
    static let callbackPath = "/api/tools/oauth/callback"
    static let mailboxCallbackPath = "/api/mailbox-oauth/callback"

    /// `callback` is the one path this flow comes back to.
    static func safeSignInURL(_ text: String?, handoff: JSONValue? = nil, server: URL, callback: String = callbackPath) -> URL? {
        guard handoff == nil || handoff == .null,
              let text, let url = URL(string: text), url.scheme?.lowercased() == "https", url.host() != nil,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
        else { return nil }
        guard let redirect = components.queryItems?.first(where: { $0.name == "redirect_uri" })?.value else {
            // No redirect named: only the server's own start page may hand on.
            return callback == callbackPath ? SameServer.url(url.absoluteString, server: server) : nil
        }
        guard let back = SameServer.url(redirect, server: server), back.path() == callback else { return nil }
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
    /// Until then, what the app can do itself is not known.
    private(set) var loaded = false
    var working = false
    var note: String?
    var error: String?
    /// Set once it is gone; the screen closes.
    var disconnected = false
    /// Its gallery logo when the bundle has none.
    var galleryLogo: ConnectorLogo?
    /// Its gallery entry: how it was connected and what that takes.
    var app: ConnectorCatalog.App?
    /// The chat bot behind it, when it is one.
    var bot: ChatBot?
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

    /// Signing in again: your own sign-in is yours to renew, a shared one a manager's.
    var canReconnect: Bool {
        connector.isPersonal ? grants != nil && grants?.capabilities?.canConnectAsCurrentUser != false : canConfigure
    }

    var method: ConnectorCatalog.Method? {
        app?.methods.first { $0.key == connector.config?.connectionMethodKey }
    }

    func load() async {
        async let fresh = try? client.connector(id: connector.id)
        async let grants = try? client.connectorGrants(id: connector.id)
        async let installs = try? client.connectorInstalls(id: connector.id)
        if let fresh = await fresh {
            let chatStatus = connector.chatStatus
            connector = fresh
            connector.chatStatus = chatStatus
        }
        if connector.isChatBot, let companyId, let bots = try? await client.chatBots(companyId: companyId) {
            bot = bots.first { $0.connectionId == connector.id }
            connector.chatStatus = bot?.listStatus
        }
        self.grants = await grants
        self.installs = await installs
        if let companyId {
            let catalog = await gallery.catalog(client: client, companyId: companyId)
            app = catalog?.app(for: connector)
            if connector.logo == .initials { galleryLogo = connector.logo(in: catalog) }
        }
        loaded = true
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
            // A bot is told goodbye at its provider and its keys are cleared.
            if connector.isChatBot, let companyId, let bot = try await client.chatBots(companyId: companyId).first(where: { $0.connectionId == connector.id }) {
                _ = try await client.chatBotAction(id: bot.id, "remove")
            } else {
                // An address stops first. What AgentMail would not clear is said; asking again goes on without it.
                if connector.isMailInbox, let companyId, let inbox = try await client.agentInboxes(companyId: companyId).first(where: { $0.connectionId == connector.id }), inbox.status != "archived",
                   let left = try await client.inboxAction(id: inbox.id, "remove").lastError {
                    throw GSAMError.server(status: 409, message: left)
                }
                try await client.disconnect(connectorId: connector.id)
            }
            disconnected = true
        }
    }

    func rename(_ name: String) async {
        let name = name.trimmingCharacters(in: .whitespaces)
        guard !name.isEmpty, name != connector.name else { return }
        await run { [self] in connector = try await client.renameConnector(id: connector.id, name: name) }
    }

    /// Everyone when `userIds` is empty.
    func setAudience(_ grant: ConnectorGrants.Grant, userIds: Set<String>) async {
        await run { [self] in
            try await client.setAudience(connectorId: connector.id, grantId: grant.id, userIds: userIds.sorted())
            grants = try await client.connectorGrants(id: connector.id)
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
        do { try await body() } catch { self.error = ConnectorProblem.text(error) }
    }
}
