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
    var names: [String: String]
    /// The other person in a direct chat.
    var personId: String? = nil
    /// Who else is in a group, agents first: two of them are its picture.
    var faces: [String] = []
    /// The agent's gem (agent chats).
    var avatarPath: String? = nil
    /// The agent is running right now: the live dot.
    var isWorking = false
    /// How the agent is, in words, such as "Paused".
    var status: String? = nil
    /// The company's lead agent chat (Everest): pinned until unpinned.
    var isLead = false
    var isPinned = false
    /// A focus session's project name (`focus:<taskId>` chats, from Projects).
    var projectName: String? = nil
    /// Only cards about these tasks belong in the chat (a focus session and its sub-tasks).
    var scopeTaskIds: Set<String>? = nil

    /// A focus session: John's thread with the lead about one goal in a project.
    var isFocus: Bool { id.hasPrefix("focus:") }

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
    var opensFromSaved: Bool { true }
    private(set) var state: LoadState<[Conversation]> = .loading
    /// Agents that can be messaged, per company, for New message.
    private(set) var agents: [CompanyAgents] = []
    /// People to message, per company, once New message asks for them.
    private(set) var people: [CompanyPeople] = []
    private(set) var pins = ChatPins()
    /// Projects the reader starred (the website's stars, Desk's pins), from the
    /// same memberships call as the agent pins; Today puts their work first.
    private(set) var starredProjects: Set<String> = []
    /// A pin that did not save, for an alert.
    var pinError: String?
    var search = ""
    /// An agent chat to open next, from a widget's `gsam://agent/<id>`
    /// ("lead" for the lead agent), or a team chat's row id (`chat:<issueId>`).
    var pendingAgentId: String?
    /// Set by a link or a shortcut; Messages opens New message and clears it.
    var opensNewMessage = false

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private let defaults: UserDefaults

    init(session: Session, defaults: UserDefaults = .standard, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.defaults = defaults
        self.onSessionEnded = onSessionEnded
        pins.leadUnpinned = ChatPins.loadLeadUnpinned(defaults)
        freshness = Freshness(now: session.client.now)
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
        let companies = session.companies
        let me = session.account.userId
        client.taskTitles.know(companies)
        do {
            // Pins are extra: a server without them still lists every chat.
            async let layout = try? client.sidebarLayout()
            let perCompany = try await withThrowingTaskGroup(of: (Int, [Conversation], [Agent], [String], [String]).self) { group in
                for (index, company) in companies.enumerated() {
                    group.addTask {
                        async let agents = client.agents(companyId: company.id)
                        async let agentChats = client.agentChats(companyId: company.id)
                        async let teamChats = client.teamChats(companyId: company.id)
                        async let stars = (try? client.stars(companyId: company.id)) ?? (agents: [], projects: [])
                        // Chats named after a task ("GRE-4241") show its title: one list call, cached.
                        let refs = Set(try await teamChats.compactMap { ChatName.taskReference($0.title, prefix: company.issuePrefix)?.id })
                        let rows = try await Self.build(
                            company: company,
                            agents: agents,
                            agentChats: agentChats,
                            teamChats: teamChats,
                            me: me,
                            titles: refs.isEmpty ? [:] : client.taskTitles(refs),
                            starred: Set(await stars.agents)
                        )
                        return (index, rows, try await agents, await stars.agents, await stars.projects)
                    }
                }
                var results: [(Int, [Conversation], [Agent], [String], [String])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            agents = perCompany.map { result in
                CompanyAgents(company: companies[result.0], agents: result.2.filter { $0.status != "terminated" })
            }
            pins.starred = perCompany.flatMap { $0.3.map { "agent:\($0)" } }
            starredProjects = Set(perCompany.flatMap(\.4))
            pins.chats = (await layout)?.pinnedChats ?? []
            state = .loaded(pins.arrange(perCompany.flatMap(\.1)))
            freshness.mark()
            Spotlight.replace(.chats, with: Spotlight.chats(perCompany.flatMap(\.1)), client: session.client)
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness.forget()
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

    // MARK: Pins

    var pinnedCount: Int {
        guard case let .loaded(rows) = state else { return 0 }
        return rows.filter(\.isPinned).count
    }

    /// Pin only up to the cap; unpinning is always allowed.
    func canTogglePin(_ conversation: Conversation) -> Bool {
        conversation.isPinned || pinnedCount < ChatPins.cap
    }

    /// Pins or unpins a chat at once, then saves it; a failed save puts it back.
    func togglePin(_ conversation: Conversation) async {
        guard canTogglePin(conversation) else { return }
        let pin = !conversation.isPinned
        let before = pins
        let key = conversation.id
        let company = conversation.company.id
        if conversation.isLead {
            if pin { pins.leadUnpinned.remove(company) } else { pins.leadUnpinned.insert(company) }
            ChatPins.saveLeadUnpinned(pins.leadUnpinned, defaults)
        }
        if !pin || !conversation.isLead {
            if conversation.kind == .agent {
                pins.starred.removeAll { $0 == key }
                if pin { pins.starred.insert(key, at: 0) }
            } else {
                pins.chats.removeAll { $0 == key }
                if pin { pins.chats.append(key) }
            }
        }
        rearrange()
        do {
            let client = session.client
            if conversation.kind == .agent, let agentId = conversation.agentId {
                // The lead is pinned by default, not by a star: only unstar it.
                if !conversation.isLead || before.starred.contains(key) {
                    try await client.setAgentStarred(companyId: company, agentId: agentId, starred: pin)
                }
            } else if conversation.kind != .agent {
                // Read the layout afresh, so a change made on the website meanwhile is kept.
                var layout = try await client.sidebarLayout()
                var chats = layout.pinnedChats.filter { $0 != key }
                if pin { chats.append(key) }
                layout["pinnedChats"] = .array(chats.map(JSONValue.string))
                try await client.saveSidebarLayout(layout)
            }
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            pins = before
            ChatPins.saveLeadUnpinned(pins.leadUnpinned, defaults)
            rearrange()
            pinError = pin ? "Could not pin \(conversation.name). Try again in a moment." : "Could not unpin \(conversation.name). Try again in a moment."
        }
    }

    private func rearrange() {
        guard case let .loaded(rows) = state else { return }
        state = .loaded(pins.arrange(rows))
    }

    // MARK: People

    /// People per company for New message; a company that fails is left out.
    func loadPeople() async {
        let client = session.client
        let me = session.account.userId
        var result: [CompanyPeople] = []
        for company in session.companies {
            if let people = try? await client.people(companyId: company.id, except: me) {
                result.append(CompanyPeople(company: company, people: people))
            }
        }
        people = result
    }

    /// The direct chat with a person, made on first use.
    func startDirect(with person: CompanyPerson, in company: Company) async throws -> Conversation {
        let chat = try await session.client.startDirectChat(companyId: company.id, userId: person.id)
        return added(Self.row(for: chat, company: company, me: session.account.userId))
    }

    func startGroup(title: String, people: [CompanyPerson], agents: [Agent], in company: Company) async throws -> Conversation {
        let chat = try await session.client.createGroupChat(
            companyId: company.id,
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            userIds: people.map(\.id),
            agentIds: agents.map(\.id)
        )
        return added(Self.row(for: chat, company: company, me: session.account.userId))
    }

    /// A new chat shows in the list straight away, before the next load.
    private func added(_ row: Conversation) -> Conversation {
        guard case var .loaded(rows) = state else { return row }
        if let existing = rows.first(where: { $0.id == row.id }) { return existing }
        rows.append(row)
        state = .loaded(pins.arrange(rows))
        return row
    }

    /// The chat `pendingAgentId` asks for, once agents are loaded; clears it.
    func takePendingChat() -> Conversation? {
        guard let id = pendingAgentId, case let .loaded(rows) = state else { return nil }
        pendingAgentId = nil
        // `chat:<issueId>`: a group or direct chat's own id, or an agent's chat by its task (an alert).
        if id.hasPrefix("chat:") { return rows.first { $0.id == id || $0.issueId == String(id.dropFirst(5)) } }
        for group in agents {
            if let agent = id == DeepLink.lead ? group.agents.lead(preferring: group.company.defaultChatAgentId) : group.agents.first(where: { $0.id == id || Self.urlKey($0.name) == id }) {
                return conversation(for: agent, in: group.company)
            }
        }
        return nil
    }

    /// As `takePendingChat`, asking the server once more when the chat is not
    /// in the list: an agent hired, or a group begun, since it was read.
    func findPendingChat() async -> Conversation? {
        let id = pendingAgentId
        if let chat = takePendingChat() { return chat }
        // Still loading: it stays waiting for the list.
        guard let id, pendingAgentId == nil else { return nil }
        // Hired on the website or by the lead, the agent is not in the saved list.
        session.client.agentsStore.clear()
        await load()
        // A newer link that came in meanwhile wins.
        pendingAgentId = pendingAgentId ?? id
        return takePendingChat()
    }

    /// An agent's name as the website writes it in `/chats/<name>`.
    static func urlKey(_ name: String) -> String {
        name.lowercased().split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }.joined(separator: "-")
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
            avatarPath: agent.avatarPath, isWorking: agent.isWorking, status: agent.statusLabel
        )
    }

    nonisolated static func build(
        company: Company,
        agents: [Agent],
        agentChats: [AgentChatSummary],
        teamChats: [TeamChatSummary],
        me: String? = nil,
        titles: [String: TaskTitles.Entry] = [:],
        starred: Set<String> = []
    ) -> [Conversation] {
        let chatsByAgent = Dictionary(agentChats.map { ($0.agentId, $0) }, uniquingKeysWith: { first, _ in first })
        // The lead: the live agent nobody else manages (Everest on Greatstone).
        let live = agents.filter { $0.status != "terminated" }
        let leadId = live.lead(preferring: company.defaultChatAgentId)?.id
        let agentRows = live
            // A starred (pinned) agent is listed before its first message, like the website.
            .filter { chatsByAgent[$0.id] != nil || $0.id == leadId || starred.contains($0.id) }
            .map { agent -> Conversation in
                let chat = chatsByAgent[agent.id]
                return Conversation(
                    id: "agent:\(agent.id)", kind: .agent, company: company, name: agent.name, agentId: agent.id,
                    issueId: chat?.issueId, lastMessageAt: chat?.lastMessageAt,
                    lastMessagePreview: chat?.lastMessagePreview.map(CatchUp.gist), lastMessageFromMe: chat?.lastMessageFromMe ?? false,
                    unreadCount: chat?.unreadCount ?? 0, muted: false, names: [agent.id: agent.name],
                    avatarPath: agent.avatarPath, isWorking: agent.isWorking, status: agent.statusLabel, isLead: agent.id == leadId
                )
            }
        let teamRows = teamChats.map { row(for: $0, company: company, me: me, titles: titles) }
        return agentRows + teamRows
    }

    nonisolated static func row(
        for chat: TeamChatSummary, company: Company, me: String?, titles: [String: TaskTitles.Entry] = [:]
    ) -> Conversation {
        Conversation(
            id: "chat:\(chat.id)", kind: chat.kind == "direct" ? .direct : .group, company: company,
            name: ChatName.team(chat, prefix: company.issuePrefix, me: me, titles: titles), agentId: nil, issueId: chat.id, lastMessageAt: chat.lastMessageAt,
            lastMessagePreview: chat.lastMessagePreview.map(CatchUp.gist), lastMessageFromMe: chat.lastMessageFromMe ?? false,
            unreadCount: chat.unreadCount, muted: chat.muted,
            names: Dictionary(chat.members.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first }),
            personId: chat.kind == "direct" ? chat.members.first { $0.id != me }?.id : nil,
            faces: faces(in: chat, me: me)
        )
    }

    nonisolated static func faces(in chat: TeamChatSummary, me: String?) -> [String] {
        let others = chat.members.filter { $0.id != me }
        return (others.filter { $0.type == "agent" } + others.filter { $0.type != "agent" }).map(\.id)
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
