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
final class AgentsModel {
    private(set) var state: LoadState<[AgentRow]> = .loading
    private(set) var working: Set<String> = []
    var actionError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var workingCount: Int {
        guard case let .loaded(rows) = state else { return 0 }
        return rows.filter { $0.agent.isWorking }.count
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        let me = session.account.userId
        let myName = session.account.user?.name ?? "You"
        do {
            let perCompany = try await withThrowingTaskGroup(of: (Int, Company, [Agent], [TaskItem]).self) { group in
                for (index, company) in session.companies.enumerated() {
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
                let leadId = live.first { $0.reportsTo == nil }?.id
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
            state = .loaded(Self.ordered(rows))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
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
