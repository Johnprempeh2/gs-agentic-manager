import Foundation
import Observation

/// One row in Messages: a chat with an agent, or a group or direct chat with
/// people (and agents). Mirrors ui/src/lib/conversations.ts.
struct Conversation: Equatable, Identifiable, Sendable {
    enum Kind: Equatable, Sendable {
        case agent
        case direct
        case group
    }

    /// `agent:<agentId>` or `chat:<issueId>`, the same keys as the website.
    let id: String
    let kind: Kind
    let company: Company
    let name: String
    /// The agent behind an agent chat.
    let agentId: String?
    /// The chat's task, once there is one (an agent chat starts on first send).
    var issueId: String?
    var lastMessageAt: Date?
    var lastMessagePreview: String?
    var lastMessageFromMe: Bool
    var unreadCount: Int
    var muted: Bool
    /// Who wrote what: agent and user ids to names, for group messages.
    let names: [String: String]
    /// The agent's gem (agent chats).
    var avatarPath: String? = nil
    /// The agent is running right now: the live dot.
    var isWorking = false

    var subtitle: String {
        guard let preview = lastMessagePreview, !preview.isEmpty else {
            return kind == .agent ? "Start a chat" : "No messages yet"
        }
        return lastMessageFromMe ? "You: \(preview)" : preview
    }
}

/// The agents of one company that can be messaged.
struct CompanyAgents: Equatable, Identifiable, Sendable {
    let company: Company
    let agents: [Agent]

    var id: String { company.id }
}

/// Loads Messages for every company the login can see: agent chats and team
/// chats, newest first. The lead agent is always listed, like on the website.
@MainActor
@Observable
final class ConversationsModel: FreshLoading {
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    private(set) var state: LoadState<[Conversation]> = .loading
    /// Agents that can be messaged, per company, for New message.
    private(set) var agents: [CompanyAgents] = []
    var search = ""
    /// An agent chat to open next, from a widget's `gsam://agent/<id>`
    /// ("lead" for the lead agent), or a team chat's row id (`chat:<issueId>`).
    var pendingAgentId: String?

    @ObservationIgnored let session: Session
    /// The session's companies, with any lead changed here since sign-in.
    @ObservationIgnored private var companies: [Company]
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        companies = session.companies
        self.onSessionEnded = onSessionEnded
    }

    /// A company changed here (its lead); reloads so chats and Ask follow it.
    func apply(_ company: Company) async {
        guard let index = companies.firstIndex(where: { $0.id == company.id }) else { return }
        companies[index] = company
        await load()
    }

    var unreadCount: Int {
        guard case let .loaded(rows) = state else { return 0 }
        return rows.filter { !$0.muted }.reduce(0) { $0 + $1.unreadCount }
    }

    var visible: [Conversation] {
        guard case let .loaded(rows) = state else { return [] }
        let query = search.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return rows }
        return rows.filter {
            $0.name.localizedCaseInsensitiveContains(query)
                || ($0.lastMessagePreview?.localizedCaseInsensitiveContains(query) ?? false)
        }
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        let companies = companies
        let me = session.account.userId
        client.taskTitles.know(companies)
        do {
            let perCompany = try await withThrowingTaskGroup(of: (Int, [Conversation], [Agent]).self) { group in
                for (index, company) in companies.enumerated() {
                    group.addTask {
                        async let agents = client.agents(companyId: company.id)
                        async let agentChats = client.agentChats(companyId: company.id)
                        async let teamChats = client.teamChats(companyId: company.id)
                        // Chats named after a task ("GRE-4241") show its title: one list call, cached.
                        let refs = Set(try await teamChats.compactMap { ChatName.taskReference($0.title, prefix: company.issuePrefix)?.id })
                        let rows = try await Self.build(
                            company: company,
                            agents: agents,
                            agentChats: agentChats,
                            teamChats: teamChats,
                            me: me,
                            titles: refs.isEmpty ? [:] : client.taskTitles(refs)
                        )
                        return (index, rows, try await agents)
                    }
                }
                var results: [(Int, [Conversation], [Agent])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            agents = perCompany.map { result in
                CompanyAgents(company: companies[result.0], agents: result.2.filter { $0.status != "terminated" })
            }
            state = .loaded(Self.ordered(perCompany.flatMap(\.1)))
            freshness.mark()
            Spotlight.replace(.chats, with: Spotlight.chats(perCompany.flatMap(\.1)))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness = Freshness()
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Clears a chat's unread count once it is opened.
    /// Marks a chat read from the list (swipe), without opening it.
    func markRead(_ conversation: Conversation) async {
        guard let issueId = conversation.issueId, conversation.unreadCount > 0 else { return }
        markOpened(conversation.id)
        try? await session.client.markRead(issueId: issueId)
    }

    func markOpened(_ id: Conversation.ID) {
        guard case var .loaded(rows) = state, let index = rows.firstIndex(where: { $0.id == id }) else { return }
        rows[index].unreadCount = 0
        state = .loaded(rows)
    }

    /// The chat `pendingAgentId` asks for, once agents are loaded; clears it.
    func takePendingChat() -> Conversation? {
        guard let id = pendingAgentId, case let .loaded(rows) = state else { return nil }
        pendingAgentId = nil
        // A group or direct chat from search: `chat:<issueId>`, the row's own id.
        if id.hasPrefix("chat:") { return rows.first { $0.id == id } }
        for group in agents {
            if let agent = id == DeepLink.lead ? group.agents.lead(preferring: group.company.defaultChatAgentId) : group.agents.first(where: { $0.id == id }) {
                return conversation(for: agent, in: group.company)
            }
        }
        return nil
    }

    /// The row for an agent, made locally when the chat does not exist yet.
    func conversation(for agent: Agent, in company: Company) -> Conversation {
        if case let .loaded(rows) = state, let row = rows.first(where: { $0.id == "agent:\(agent.id)" }) {
            return row
        }
        return Conversation(
            id: "agent:\(agent.id)", kind: .agent, company: company, name: agent.name, agentId: agent.id,
            issueId: nil, lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false,
            unreadCount: 0, muted: false, names: [agent.id: agent.name],
            avatarPath: agent.avatarPath, isWorking: agent.isWorking
        )
    }

    nonisolated static func build(
        company: Company,
        agents: [Agent],
        agentChats: [AgentChatSummary],
        teamChats: [TeamChatSummary],
        me: String? = nil,
        titles: [String: TaskTitles.Entry] = [:]
    ) -> [Conversation] {
        let chatsByAgent = Dictionary(agentChats.map { ($0.agentId, $0) }, uniquingKeysWith: { first, _ in first })
        // The lead: the live agent nobody else manages (Everest on Greatstone).
        let live = agents.filter { $0.status != "terminated" }
        let leadId = live.lead(preferring: company.defaultChatAgentId)?.id
        let agentRows = live
            .filter { chatsByAgent[$0.id] != nil || $0.id == leadId }
            .map { agent -> Conversation in
                let chat = chatsByAgent[agent.id]
                return Conversation(
                    id: "agent:\(agent.id)", kind: .agent, company: company, name: agent.name, agentId: agent.id,
                    issueId: chat?.issueId, lastMessageAt: chat?.lastMessageAt,
                    lastMessagePreview: chat?.lastMessagePreview, lastMessageFromMe: chat?.lastMessageFromMe ?? false,
                    unreadCount: chat?.unreadCount ?? 0, muted: false, names: [agent.id: agent.name],
                    avatarPath: agent.avatarPath, isWorking: agent.isWorking
                )
            }
        let teamRows = teamChats.map { chat -> Conversation in
            Conversation(
                id: "chat:\(chat.id)", kind: chat.kind == "direct" ? .direct : .group, company: company,
                name: ChatName.team(chat, prefix: company.issuePrefix, me: me, titles: titles), agentId: nil, issueId: chat.id, lastMessageAt: chat.lastMessageAt,
                lastMessagePreview: chat.lastMessagePreview, lastMessageFromMe: chat.lastMessageFromMe ?? false,
                unreadCount: chat.unreadCount, muted: chat.muted,
                names: Dictionary(chat.members.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
            )
        }
        return agentRows + teamRows
    }

    /// Newest message first; chats with no message yet at the end, by name.
    nonisolated static func ordered(_ rows: [Conversation]) -> [Conversation] {
        rows.sorted { lhs, rhs in
            switch (lhs.lastMessageAt, rhs.lastMessageAt) {
            case let (l?, r?): l > r
            case (.some, nil): true
            case (nil, .some): false
            case (nil, nil): lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
            }
        }
    }
}

/// What a chat is called in Messages, its header and search: a person's or
/// agent's name, or what it is about, never a bare task id (APP-18).
enum ChatName {
    /// A chat titled after a task: "GRE-4241", or "GRE-4241: Fix the header".
    static func taskReference(_ title: String, prefix: String?) -> (id: String, rest: String)? {
        guard let prefix, !prefix.isEmpty,
              let match = title.range(of: "^\\s*\(NSRegularExpression.escapedPattern(for: prefix))-\\d+(?![\\w-])", options: .regularExpression)
        else { return nil }
        let id = title[match].trimmingCharacters(in: .whitespaces)
        let rest = title[match.upperBound...].trimmingCharacters(in: CharacterSet(charactersIn: " :·-–—|").union(.whitespacesAndNewlines))
        return (id, rest)
    }

    /// A direct message is the other person; a chat about a task is the
    /// task's title (else what follows the id, else "Task chat"); a group is its title.
    static func team(_ chat: TeamChatSummary, prefix: String?, me: String?, titles: [String: TaskTitles.Entry]) -> String {
        if chat.kind == "direct" {
            return chat.members.first { $0.type == "user" && $0.id != me }?.name ?? chat.title
        }
        guard let reference = taskReference(chat.title, prefix: prefix) else { return chat.title }
        if let title = titles[reference.id]?.title, !title.isEmpty { return title }
        return reference.rest.isEmpty ? "Task chat" : reference.rest
    }
}
