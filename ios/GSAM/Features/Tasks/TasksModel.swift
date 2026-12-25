import Foundation
import Observation

/// One task row with what the phone needs to draw it.
struct TaskRow: Equatable, Hashable, Identifiable, Sendable {
    let company: Company
    var task: TaskItem
    /// The agent holding it, for the gem and name.
    var agent: Agent?
    /// Ids to names (agents and the signed-in user), for comment authors.
    let names: [String: String]

    var id: String { task.id }
    var isWorking: Bool { task.executionRunId != nil }

    var assigneeName: String? {
        if let agent { return agent.name }
        if task.assigneeUserId != nil { return names[task.assigneeUserId!] ?? "A person" }
        return nil
    }

    static func == (lhs: TaskRow, rhs: TaskRow) -> Bool { lhs.task == rhs.task && lhs.company == rhs.company }
    func hash(into hasher: inout Hasher) { hasher.combine(task.id) }
}

/// The website's Tasks on the phone: one list across companies, filtered by
/// what John usually looks for, newest activity first.
@MainActor
@Observable
final class TasksModel: FreshLoading {
    enum Filter: String, CaseIterable, Identifiable, Sendable {
        case active, mine, blocked, done

        var id: String { rawValue }
        var label: String {
            switch self {
            case .active: "Active"
            case .mine: "Mine"
            case .blocked: "Blocked"
            case .done: "Done"
            }
        }

        var statuses: [String] {
            switch self {
            case .active: ["todo", "in_progress", "in_review", "blocked"]
            case .mine: ["backlog", "todo", "in_progress", "in_review", "blocked"]
            case .blocked: ["blocked"]
            case .done: ["done"]
            }
        }
    }

    /// List or Board; remembered between launches.
    enum Layout: String, Sendable { case list, board }

    /// A status change that can be undone, with the status it had before.
    struct Move: Equatable, Sendable {
        let row: TaskRow
        let previous: String
        let status: String
    }

    /// Hidden sub-tasks under a main task: how many, and how many an agent is on now.
    struct Subtasks: Equatable, Sendable {
        var count = 0
        var working = 0
    }

    static let layoutKey = "tasks.layout"
    static let showsSubtasksKey = "tasks.showsSubtasks"

    private(set) var state: LoadState<[TaskRow]> = .loading
    private(set) var agents: [CompanyAgents] = []
    var filter: Filter = .active
    var search = ""
    var actionError: String?
    /// Set by gsam://new-task; TasksView opens New task and clears it.
    var opensNewTask = false
    var layout: Layout {
        // Only a real change: this also runs in init (see CalendarModel.mode).
        didSet { if defaults.string(forKey: Self.layoutKey) != layout.rawValue { defaults.set(layout.rawValue, forKey: Self.layoutKey) } }
    }
    /// Off: the list shows the main tasks, each summing up the sub-tasks agents made for it.
    var showsSubtasks: Bool {
        // Only a real change: this also runs in init (see layout).
        didSet { if defaults.bool(forKey: Self.showsSubtasksKey) != showsSubtasks { defaults.set(showsSubtasks, forKey: Self.showsSubtasksKey) } }
    }
    /// The last move, while Undo shows.
    var lastMove: Move?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var loadedKey: String?
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    var freshnessKey: String { loadKey }

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}, defaults: UserDefaults = .standard) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        self.defaults = defaults
        layout = defaults.string(forKey: Self.layoutKey).flatMap(Layout.init) ?? .list
        showsSubtasks = defaults.bool(forKey: Self.showsSubtasksKey)
        freshness = Freshness(now: session.client.now)
    }

    /// What is loaded: the board shows its columns whatever the filter.
    var loadKey: String { layout == .board ? "board" : filter.rawValue }

    /// The statuses on screen; a task moved outside them leaves.
    private var shownStatuses: [String] { layout == .board ? TaskBoard.statuses : filter.statuses }

    var visible: [TaskRow] { threads.rows }

    /// What each shown main task stands for, by its id; empty when nothing is hidden.
    var subtasks: [String: Subtasks] { threads.subtasks }

    /// The rows on screen. A search looks through every row, sub-tasks too;
    /// otherwise the list keeps the main tasks (no parent, or a parent not
    /// loaded) and counts each sub-task under its nearest shown ancestor.
    /// The board and "Show sub-tasks" keep every row.
    var threads: (rows: [TaskRow], subtasks: [String: Subtasks]) {
        guard case let .loaded(rows) = state else { return ([], [:]) }
        let query = search.trimmingCharacters(in: .whitespaces)
        guard query.isEmpty else {
            return (rows.filter {
                $0.task.title.localizedCaseInsensitiveContains(query)
                    || ($0.task.identifier?.localizedCaseInsensitiveContains(query) ?? false)
                    || ($0.assigneeName?.localizedCaseInsensitiveContains(query) ?? false)
            }, [:])
        }
        guard layout == .list, !showsSubtasks else { return (rows, [:]) }
        // Your own work is never background.
        let keepsMine = filter == .mine
        let me = session.account.userId
        let threads = rows.threads { keepsMine && $0.task.assigneeUserId == me }
        return (threads.main, threads.folded.mapValues { Subtasks(count: $0.count, working: $0.count(where: \.isWorking)) })
    }

    /// Loads the current filter. A filter change shows the spinner; a pull
    /// to refresh keeps the rows on screen.
    func load() async {
        let filter = filter
        let key = loadKey
        let board = layout == .board
        if loadedKey != key || hasFailed {
            state = .loading
        }
        let client = session.client
        let me = session.account.userId
        let myName = session.account.user?.name ?? "You"
        do {
            let perCompany = try await withThrowingTaskGroup(of: (Int, CompanyAgents, [TaskItem]).self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        async let agents = client.agents(companyId: company.id)
                        async let tasks = board
                            ? client.tasks(companyId: company.id, statuses: TasksModel.Filter.active.statuses)
                            : client.tasks(companyId: company.id, statuses: filter.statuses, mine: filter == .mine)
                        // The board's Done column: only the recent ones.
                        async let done = board ? client.tasks(companyId: company.id, statuses: ["done"], limit: TaskBoard.recentDone) : []
                        let live = try await agents.filter { $0.status != "terminated" }
                        // A task finished between the two calls comes once.
                        let active = try await tasks
                        let recent = try await done.filter { task in !active.contains { $0.id == task.id } }
                        return (index, CompanyAgents(company: company, agents: live), active + recent)
                    }
                }
                var results: [(Int, CompanyAgents, [TaskItem])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            guard key == loadKey else { return }
            agents = perCompany.map(\.1)
            var rows: [TaskRow] = []
            for (_, companyAgents, tasks) in perCompany {
                var names = Dictionary(companyAgents.agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
                names[me] = myName
                let byId = Dictionary(companyAgents.agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                rows += tasks.map {
                    TaskRow(company: companyAgents.company, task: $0, agent: $0.assigneeAgentId.flatMap { byId[$0] }, names: names)
                }
            }
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
            loadedKey = key
            freshness.mark(key)
            if !board, filter == .active { Spotlight.replace(.tasks, with: Spotlight.tasks(rows)) }
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness.forget()
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Moves a task to another status. The row changes at once; a failure
    /// puts it back with the reason.
    @discardableResult
    func setStatus(_ status: String, for row: TaskRow) async -> Bool {
        let before = row.task.status
        update(row.id) { $0.task = $0.task.with(status: status) }
        do {
            try await session.client.setTaskStatus(id: row.id, status: status)
            // A task moved out of this filter (say, done from Active) leaves the list.
            if !shownStatuses.contains(status), case var .loaded(rows) = state {
                rows.removeAll { $0.id == row.id }
                state = .loaded(rows)
            }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            update(row.id) { $0.task = $0.task.with(status: before) }
            actionError = "Could not change the status. \(error.localizedDescription)"
            return false
        }
    }

    /// Moves a task and keeps the move for Undo.
    @discardableResult
    func move(_ row: TaskRow, to status: String) async -> Bool {
        let previous = row.task.status
        guard previous != status else { return false }
        guard await setStatus(status, for: row) else { return false }
        lastMove = Move(row: row, previous: previous, status: status)
        return true
    }

    /// Puts the last move back.
    func undoMove() async {
        guard let move = lastMove else { return }
        lastMove = nil
        var moved = move.row
        moved.task.status = move.status
        // The row may have left the list (done from Active); put it back first.
        if case var .loaded(rows) = state, !rows.contains(where: { $0.id == moved.id }) {
            rows.append(moved)
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
        }
        if await !setStatus(move.previous, for: moved), !shownStatuses.contains(move.status), case var .loaded(rows) = state {
            rows.removeAll { $0.id == moved.id }
            state = .loaded(rows)
        }
    }

    /// The live agents of a company, loaded once when this model has not
    /// listed tasks yet (a task opened from a link).
    func agents(for company: Company) -> [Agent] {
        agents.first { $0.company.id == company.id }?.agents ?? []
    }

    func loadAgents(for company: Company) async {
        guard !agents.contains(where: { $0.company.id == company.id }) else { return }
        guard let list = try? await session.client.agents(companyId: company.id) else { return }
        agents.append(CompanyAgents(company: company, agents: list.filter { $0.status != "terminated" }))
    }

    @discardableResult
    func setPriority(_ priority: String, for row: TaskRow) async -> Bool {
        var edited = row
        edited.task.priority = priority
        return await edit(row, to: edited, fields: ["priority": .string(priority)], failure: "Could not change the priority.")
    }

    /// Gives a task to an agent, or to a person (`userId`); one assignee, so the other side is cleared.
    @discardableResult
    func assign(_ row: TaskRow, agent: Agent?, userId: String?) async -> Bool {
        let edited = row.assigned(agent: agent, userId: userId)
        return await edit(row, to: edited, fields: [
            "assigneeAgentId": agent.map { .string($0.id) } ?? .null,
            "assigneeUserId": userId.map { .string($0) } ?? .null,
        ], failure: "Could not change who has it.")
    }

    /// The row changes at once; a failure puts it back with the reason.
    private func edit(_ row: TaskRow, to edited: TaskRow, fields: [String: JSONValue], failure: String) async -> Bool {
        update(row.id) { $0 = edited }
        do {
            try await session.client.updateTask(id: row.id, fields: fields)
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            update(row.id) { $0 = row }
            actionError = "\(failure) \(error.localizedDescription)"
            return false
        }
    }

    /// Creates a task and puts it at the top of the list.
    func create(
        title: String, description: String, company: Company, agentId: String?,
        priority: String? = nil, projectId: String? = nil
    ) async -> TaskRow? {
        do {
            let created = try await session.client.createTask(
                companyId: company.id, title: title, description: description, assigneeAgentId: agentId,
                priority: priority, projectId: projectId
            )
            let task = try await session.client.task(id: created.id)
            let companyAgents = agents.first { $0.company.id == company.id }?.agents ?? []
            let names = Dictionary(companyAgents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            let row = TaskRow(company: company, task: task, agent: companyAgents.first { $0.id == task.assigneeAgentId }, names: names)
            if case var .loaded(rows) = state, shownStatuses.contains(task.status) {
                rows.removeAll { $0.id == row.id }
                rows.insert(row, at: 0)
                state = .loaded(rows)
            }
            return row
        } catch GSAMError.signedOut {
            onSessionEnded()
            return nil
        } catch {
            actionError = "Could not create the task. \(error.localizedDescription)"
            return nil
        }
    }

    private var hasFailed: Bool {
        if case .failed = state { return true }
        return false
    }

    /// Puts a task edited elsewhere (the Edit sheet) into the list.
    func replace(_ row: TaskRow) {
        update(row.id) { $0 = row }
    }

    func row(id: String) -> TaskRow? {
        guard case let .loaded(rows) = state else { return nil }
        return rows.first { $0.id == id }
    }

    private func update(_ id: String, _ change: (inout TaskRow) -> Void) {
        guard case var .loaded(rows) = state, let index = rows.firstIndex(where: { $0.id == id }) else { return }
        change(&rows[index])
        state = .loaded(rows)
    }
}

extension [TaskRow] {
    /// Main tasks in their order, and the sub-tasks folded into each, by its id.
    /// A row is main with no parent, a parent not loaded, or when `keeps` says
    /// so; any other row folds into its nearest main ancestor. Tasks and
    /// Updates both thread their lists through this.
    func threads(keeping keeps: (TaskRow) -> Bool = { _ in false }) -> (main: [TaskRow], folded: [String: [TaskRow]]) {
        let byId = Dictionary(map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        func isMain(_ row: TaskRow) -> Bool {
            guard let parent = row.task.parentId, byId[parent] != nil else { return true }
            return keeps(row)
        }
        var folded: [String: [TaskRow]] = [:]
        var stranded = Set<String>()
        for row in self where !isMain(row) {
            var ancestor = row
            var reached = false
            // Bounded, so a parent loop in bad data can't spin.
            for _ in 0 ..< count {
                guard let parent = ancestor.task.parentId.flatMap({ byId[$0] }) else { break }
                ancestor = parent
                if isMain(ancestor) { reached = true; break }
            }
            // A loop with no main task in it keeps its rows, so nothing vanishes.
            if reached { folded[ancestor.id, default: []].append(row) } else { stranded.insert(row.id) }
        }
        return (filter { isMain($0) || stranded.contains($0.id) }, folded)
    }
}

extension TaskRow {
    func assigned(agent: Agent?, userId: String?) -> TaskRow {
        var row = self
        row.agent = agent
        row.task.assigneeAgentId = agent?.id
        row.task.assigneeUserId = userId
        return row
    }

    /// An agent holds it but is not on it right now: worth a nudge.
    var canNudge: Bool {
        agent != nil && !isWorking && !["done", "cancelled"].contains(task.status)
    }

    /// The comment that wakes the agent holding the task (a GSAM @mention).
    var nudgeText: String? {
        agent.map { "[@\($0.name)](agent://\($0.id)) any update on this?" }
    }
}

extension TaskItem {
    func with(status: String) -> TaskItem {
        var task = self
        task.status = status
        return task
    }

    static let priorityOrder = ["critical", "high", "medium", "low"]

    static func prioritySymbol(_ priority: String?) -> String {
        switch priority {
        case "critical": "exclamationmark.3"
        case "high": "exclamationmark.2"
        case "low": "arrow.down"
        default: "minus"
        }
    }

    static let statusOrder = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]

    static func statusLabel(_ status: String) -> String {
        switch status {
        case "backlog": "Backlog"
        case "todo": "To do"
        case "in_progress": "In progress"
        case "in_review": "In review"
        case "blocked": "Blocked"
        case "done": "Done"
        case "cancelled": "Cancelled"
        default: status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    static func statusSymbol(_ status: String) -> String {
        switch status {
        case "backlog": "circle.dashed"
        case "todo": "circle"
        case "in_progress": "circle.lefthalf.filled"
        case "in_review": "circle.inset.filled"
        case "blocked": "minus.circle"
        case "done": "checkmark.circle"
        case "cancelled": "nosign"
        default: "circle"
        }
    }
}
