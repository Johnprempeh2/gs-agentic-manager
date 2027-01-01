import Foundation

/// Pinned chats, the same pins as the website (APP-19): an agent chat pins
/// with the agent's star, a team chat with `pinnedChats` in the saved sidebar
/// layout, so both follow the reader across devices. The lead chat starts
/// pinned; the website always keeps it on top, so unpinning it is kept on this
/// phone only, per company.
struct ChatPins: Equatable, Sendable {
    static let cap = 5
    /// Companies whose lead chat was unpinned here.
    static let leadUnpinnedKey = "GSAM.leadUnpinned"

    /// `agent:<id>` keys of starred agents, newest star first (the server's order).
    var starred: [String] = []
    /// `chat:<id>` keys, in the order they were pinned.
    var chats: [String] = []
    var leadUnpinned: Set<String> = []

    /// Pinned keys in order: each lead, then starred agents, then team chats.
    func order(_ rows: [Conversation]) -> [String] {
        let leads = rows.filter { $0.isLead && !leadUnpinned.contains($0.company.id) }.map(\.id)
        var seen = Set<String>()
        return (leads + starred + chats).filter { seen.insert($0).inserted }
    }

    /// Pinned rows first in pin order, then the newest message first.
    func arrange(_ rows: [Conversation]) -> [Conversation] {
        let order = order(rows)
        let rank = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: { first, _ in first })
        let marked = rows.map { row in
            var row = row
            row.isPinned = rank[row.id] != nil
            return row
        }
        let pinned = marked.filter(\.isPinned).sorted { rank[$0.id]! < rank[$1.id]! }
        return pinned + ConversationsModel.ordered(marked.filter { !$0.isPinned })
    }

    static func loadLeadUnpinned(_ defaults: UserDefaults) -> Set<String> {
        Set(defaults.stringArray(forKey: leadUnpinnedKey) ?? [])
    }

    static func saveLeadUnpinned(_ companies: Set<String>, _ defaults: UserDefaults) {
        defaults.set(companies.sorted(), forKey: leadUnpinnedKey)
    }
}

/// A person in a company, for New message (`GET /companies/:id/user-directory`).
struct CompanyPerson: Equatable, Identifiable, Sendable {
    let id: String
    let name: String
}

struct CompanyPeople: Equatable, Identifiable, Sendable {
    let company: Company
    let people: [CompanyPerson]

    var id: String { company.id }
}

private struct ResourceMemberships: Decodable {
    var starredAgentIds: [String]?
    var starredProjectIds: [String]?
}

private struct SidebarLayoutPreference: Codable {
    var layout: [String: JSONValue]?
}

private struct UserDirectory: Decodable {
    struct Entry: Decodable {
        struct User: Decodable {
            let name: String?
            let email: String?
            var image: String? = nil
        }
        let principalId: String
        let status: String
        let user: User?
    }
    let users: [Entry]
}

extension GSAMClient {
    /// The agents (newest first) and projects the reader starred in one
    /// company: one call, so Today's pinned projects cost no extra request.
    func stars(companyId: String) async throws -> (agents: [String], projects: [String]) {
        let memberships: ResourceMemberships = try await send("GET", "/api/companies/\(companyId)/resource-memberships/me")
        return (memberships.starredAgentIds ?? [], memberships.starredProjectIds ?? [])
    }

    func setAgentStarred(companyId: String, agentId: String, starred: Bool) async throws {
        let body = try JSONEncoder().encode(["starred": starred])
        let _: Ignored = try await send("PUT", "/api/companies/\(companyId)/resource-memberships/me/agents/\(agentId)", rawBody: body)
    }

    /// The reader's whole saved sidebar layout (it is not per company).
    func sidebarLayout() async throws -> [String: JSONValue] {
        let saved: SidebarLayoutPreference = try await send("GET", "/api/sidebar-preferences/me/layout")
        return saved.layout ?? [:]
    }

    /// Saves the layout back whole: the server replaces it, so keep what the website put there.
    func saveSidebarLayout(_ layout: [String: JSONValue]) async throws {
        let body = try JSONEncoder().encode(SidebarLayoutPreference(layout: layout))
        let _: Ignored = try await send("PUT", "/api/sidebar-preferences/me/layout", rawBody: body)
    }

    /// Active people in a company, without the reader, by name.
    func people(companyId: String, except me: String?) async throws -> [CompanyPerson] {
        let directory: UserDirectory = try await send("GET", "/api/companies/\(companyId)/user-directory")
        await Faces.shared.keep(directory.users.map { ($0.principalId, $0.user?.name, $0.user?.image) })
        return directory.users
            .filter { $0.status == "active" && $0.principalId != me }
            .map { entry in
                let name = [entry.user?.name, entry.user?.email]
                    .compactMap { $0?.trimmingCharacters(in: .whitespaces) }
                    .first { !$0.isEmpty }
                return CompanyPerson(id: entry.principalId, name: name ?? "Someone")
            }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    /// The direct chat with one person, made on first use.
    func startDirectChat(companyId: String, userId: String) async throws -> TeamChatSummary {
        try await send("POST", "/api/companies/\(companyId)/team-chats/direct", body: ["userId": userId])
    }

    func createGroupChat(companyId: String, title: String, userIds: [String], agentIds: [String]) async throws -> TeamChatSummary {
        let body = try JSONEncoder().encode(GroupBody(title: title, userIds: userIds, agentIds: agentIds))
        return try await send("POST", "/api/companies/\(companyId)/team-chats", rawBody: body)
    }

    private struct GroupBody: Encodable {
        let title: String
        let userIds: [String]
        let agentIds: [String]
    }
}

extension [String: JSONValue] {
    /// `pinnedChats` from a saved layout.
    var pinnedChats: [String] {
        guard case let .array(values)? = self["pinnedChats"] else { return [] }
        return values.compactMap { if case let .string(key) = $0 { key } else { nil } }
    }
}
