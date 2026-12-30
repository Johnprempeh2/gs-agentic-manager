import Foundation
import Observation

/// One agent and what it is doing.
struct AgentRow: Equatable, Hashable, Identifiable, Sendable {
    let company: Company
    var agent: Agent
    /// Its open tasks, newest activity first; the first in progress is "now".
    let tasks: [TaskRow]
    let isLead: Bool

    var id: String { agent.id }
    var current: TaskRow? { tasks.first { $0.task.status == "in_progress" } ?? tasks.first { $0.isWorking } }
    var isPaused: Bool { agent.status == "paused" }

    /// Spend this month as a share of budget, when there is a budget.
    var budgetShare: Double? {
        guard let budget = agent.budgetMonthlyCents, budget > 0 else { return nil }
        return Double(agent.spentMonthlyCents ?? 0) / Double(budget)
    }

    static func == (lhs: AgentRow, rhs: AgentRow) -> Bool {
        lhs.agent == rhs.agent && lhs.company == rhs.company && lhs.tasks == rhs.tasks
    }

    func hash(into hasher: inout Hasher) { hasher.combine(agent.id) }
}

/// The team: every live agent across companies, the lead first, then who is
/// working, then the rest by name.
@MainActor
@Observable
final class AgentsModel: FreshLoading {
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    private(set) var state: LoadState<[AgentRow]> = .loading
    private(set) var working: Set<String> = []
    var actionError: String?

    @ObservationIgnored let session: Session
    /// The session's companies, with any lead changed here since sign-in.
    @ObservationIgnored private var companies: [Company]
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        companies = session.companies
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// Loaded, and nobody is there: a brand-new company.
    var noneYet: Bool {
        if case let .loaded(rows) = state { rows.isEmpty } else { false }
    }

    var workingCount: Int {
        guard case let .loaded(rows) = state else { return 0 }
        return rows.filter { $0.agent.isWorking }.count
    }

    /// Nil when the team is not loaded.
    var knownWorking: Int? {
        if case .loaded = state { workingCount } else { nil }
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        let me = session.account.userId
        let myName = session.account.user?.name ?? "You"
        let companies = companies
        do {
            let rows = try await Self.rows(client: client, companies: companies, me: me, myName: myName)
            state = .loaded(rows)
            freshness.mark()
            QuickAction.update(lead: rows.first(where: \.isLead)?.agent.name)
            Spotlight.replace(.agents, with: Spotlight.agents(rows))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness.forget()
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Every live agent of `companies` with its open tasks, in `ordered` order.
    /// The background refresh loads the team with this too.
    nonisolated static func rows(client: GSAMClient, companies: [Company], me: String, myName: String) async throws -> [AgentRow] {
        let perCompany = try await withThrowingTaskGroup(of: (Int, Company, [Agent], [TaskItem]).self) { group in
            for (index, company) in companies.enumerated() {
                group.addTask {
                    async let agents = client.agents(companyId: company.id)
                    async let tasks = client.tasks(companyId: company.id, statuses: ["todo", "in_progress", "in_review", "blocked"], limit: 200)
                    return (index, company, try await agents, try await tasks)
                }
            }
            var results: [(Int, Company, [Agent], [TaskItem])] = []
            for try await result in group { results.append(result) }
            return results.sorted { $0.0 < $1.0 }
        }
        var rows: [AgentRow] = []
        for (_, company, agents, tasks) in perCompany {
            let live = agents.filter { $0.status != "terminated" }
            var names = Dictionary(live.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            names[me] = myName
            let leadId = live.lead(preferring: company.defaultChatAgentId)?.id
            let byAgent = Dictionary(grouping: tasks.filter { $0.assigneeAgentId != nil }, by: { $0.assigneeAgentId! })
            rows += live.map { agent in
                AgentRow(
                    company: company,
                    agent: agent,
                    tasks: (byAgent[agent.id] ?? [])
                        .sorted { $0.activityAt > $1.activityAt }
                        .map { TaskRow(company: company, task: $0, agent: agent, names: names) },
                    isLead: agent.id == leadId
                )
            }
        }
        return ordered(rows)
    }

    /// Pauses or resumes an agent and shows its new status.
    @discardableResult
    func setPaused(_ paused: Bool, _ row: AgentRow) async -> Bool {
        guard !working.contains(row.id) else { return false }
        working.insert(row.id)
        defer { working.remove(row.id) }
        do {
            let updated = paused
                ? try await session.client.pauseAgent(id: row.id)
                : try await session.client.resumeAgent(id: row.id)
            if case var .loaded(rows) = state, let index = rows.firstIndex(where: { $0.id == row.id }) {
                var agent = updated
                if agent.avatarUrl == nil { agent.avatarUrl = row.agent.avatarUrl }
                rows[index].agent = agent
                state = .loaded(Self.ordered(rows))
            }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            actionError = "\(row.agent.name) was not \(paused ? "paused" : "resumed"). \(error.localizedDescription)"
            return false
        }
    }

    /// Makes `row` its company's lead: who new chats, Ask, the widget and
    /// Siri go to. Answers the changed company, for Messages to follow.
    /// Nothing changes here when the server refuses or is too old.
    func makeLead(_ row: AgentRow) async throws -> Company {
        let client = session.client
        do {
            // Servers before the setting (PR 1524) have no such route.
            try await client.defaultChatAgent(companyId: row.company.id)
            try await client.setDefaultChatAgent(companyId: row.company.id, agentId: row.id)
        } catch GSAMError.server(status: 404, _) {
            throw LeadChangeError.serverTooOld
        } catch GSAMError.signedOut {
            onSessionEnded()
            throw GSAMError.signedOut
        }
        var company = companies.first { $0.id == row.company.id } ?? row.company
        company.defaultChatAgentId = row.id
        if let index = companies.firstIndex(where: { $0.id == company.id }) { companies[index] = company }
        await load()
        return company
    }

    func row(id: String) -> AgentRow? {
        guard case let .loaded(rows) = state else { return nil }
        return rows.first { $0.id == id }
    }

    nonisolated static func ordered(_ rows: [AgentRow]) -> [AgentRow] {
        func rank(_ row: AgentRow) -> Int {
            if row.isLead { return 0 }
            switch row.agent.status {
            case "error": return 1
            case "running": return 2
            case "paused": return 4
            default: return 3
            }
        }
        return rows.sorted { lhs, rhs in
            let l = rank(lhs), r = rank(rhs)
            return l != r ? l < r : lhs.agent.name.localizedCaseInsensitiveCompare(rhs.agent.name) == .orderedAscending
        }
    }
}

enum LeadChangeError: LocalizedError {
    case serverTooOld

    var errorDescription: String? { "Your server needs an update to change the lead." }
}

extension Agent {
    var statusLabel: String {
        switch status {
        case "running": "Working"
        case "idle", "active": "Idle"
        case "paused": "Paused"
        case "error": "Error"
        case "pending_approval": "Waiting for approval"
        default: (status ?? "Unknown").replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}
