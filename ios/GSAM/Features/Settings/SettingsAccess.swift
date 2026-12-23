import Foundation
import Observation

/// What the signed-in person may change, from the server's own answer
/// (`GET /api/cli-auth/me`), never guessed from a name. The server checks
/// every write again; this only hides rows that would answer 403.
struct SettingsAccess: Decodable, Equatable, Sendable {
    struct Membership: Decodable, Equatable, Sendable {
        let companyId: String
        let membershipRole: String?
        let status: String?
    }

    struct User: Decodable, Equatable, Sendable {
        let id: String
        let name: String?
        let email: String?
        var twoFactorEnabled: Bool? = nil
    }

    var user: User? = nil
    var userId: String? = nil
    var isInstanceAdmin: Bool? = nil
    var memberships: [Membership]? = nil
    /// `session`, `board_key` (this app), `local_implicit` or `none`.
    var source: String? = nil
    /// This app's own key, when signed in with one: never offered for revoking here.
    var keyId: String? = nil

    /// Nobody: what the app assumes until the server answers.
    static let none = SettingsAccess()

    var instanceAdmin: Bool { isInstanceAdmin == true || source == "local_implicit" }

    /// owner, admin, operator or viewer ("member" is the old name for operator).
    func role(in companyId: String) -> String? {
        guard let role = memberships?.first(where: { $0.companyId == companyId && ($0.status ?? "active") == "active" })?.membershipRole
        else { return nil }
        return role == "member" ? "operator" : role
    }

    /// Company settings, budgets and shared connectors: owners, admins and
    /// the instance's operators (the server's `assertCompanyOwnerOrAdmin`).
    func canManageCompany(_ companyId: String) -> Bool {
        instanceAdmin || ["owner", "admin"].contains(role(in: companyId) ?? "")
    }

    /// Deleting the company: its owners and the instance's operators (`assertCompanyOwner`).
    func owns(_ companyId: String) -> Bool { instanceAdmin || role(in: companyId) == "owner" }

    /// Viewers only read: the server refuses every write they send.
    func canWrite(_ companyId: String) -> Bool {
        instanceAdmin || (role(in: companyId).map { $0 != "viewer" } ?? false)
    }
}

/// The settings the hosting operator hid (`GET /api/health` → `hiddenSettings`).
struct ServerHealth: Decodable, Sendable {
    var hiddenSettings: [String]? = nil
    var deploymentMode: String? = nil
    var deploymentExposure: String? = nil
    var features: [String: JSONValue]? = nil
    /// Set on a server the hosting company runs, which refuses imports.
    var cloud: JSONValue? = nil

    var hides: Set<String> {
        var hidden = Set(hiddenSettings ?? [])
        if cloud != nil, cloud != .null { hidden.insert("company.import") }
        if features?["companyDeletionEnabled"]?.bool != true { hidden.insert("feature.companyDeletion") }
        return hidden
    }
}

extension GSAMClient {
    func settingsAccess() async throws -> SettingsAccess {
        try await send("GET", "/api/cli-auth/me")
    }

    func hiddenSettings() async -> Set<String> {
        async let health: ServerHealth? = try? await send("GET", "/api/health")
        async let pipelines = pipelinesAreOn()
        return await (health ?? ServerHealth()).hides.union(pipelines ? [] : ["feature.pipelines"])
    }

    /// Pipelines are part of the server's plan; every page of theirs is refused without it.
    func pipelinesAreOn() async -> Bool {
        let features: JSONValue? = try? await send("GET", "/api/instance/settings/experimental")
        return features?["enablePipelines"]?.bool ?? false
    }

    /// A website page on the signed-in server, for the settings the app opens
    /// on the web. Nil for anything that would leave that server.
    func settingsWebURL(_ path: String) -> URL? {
        guard path.hasPrefix("/"), !path.hasPrefix("//") else { return nil }
        return SameServer.url(path, server: baseURL)
    }
}

/// Face ID (or the passcode) before a change that is hard to undo:
/// disconnecting an app, revoking a grant or a key. The caller has already
/// asked "are you sure", so an iPhone with no passcode goes ahead.
struct SensitiveGate: Sendable {
    var authenticator: any DeviceAuthenticator = SystemAuthenticator()

    func allow(_ reason: String) async -> Bool {
        switch await authenticator.authenticate(reason: reason) {
        case .approved, .unavailable: true
        case .cancelled, .failed: false
        }
    }
}
