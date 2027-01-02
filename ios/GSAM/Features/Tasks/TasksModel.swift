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

/// One change to a task, which its card, a swipe, the board and Select tasks all make.
enum TaskChange: Equatable, Sendable {
    case status(String)
    case priority(String)
    /// One holder: an agent, a person or nobody, so the other side is cleared.
    case assignee(agent: Agent?, userId: String?)
    /// Until that day, or until a person brings it back. The task waits in Backlog.
    case pause(until: Date?)
    /// Where it was before the pause, which only the server knows.
    case bringBack
    /// "2027-01-15", or none.
    case due(String?)

    /// Finished work has nothing to pause, and Backlog is paused already.
    static func canPause(_ row: TaskRow) -> Bool { !["done", "cancelled", "backlog"].contains(row.task.status) }

    func applied(to row: TaskRow) -> TaskRow {
        var row = row
        switch self {
        case let .status(status):
            if row.task.status != status { (row.task.status, row.task.tabledAt, row.task.tabledUntil) = (status, nil, nil) }
        case let .priority(priority): row.task.priority = priority
        case let .assignee(agent, userId): row = row.assigned(agent: agent, userId: userId)
        case let .due(day): row.task.dueDate = day
        case let .pause(day):
            // Paused again, only the day moves.
            if Self.canPause(row) || row.task.isPaused { (row.task.status, row.task.executionRunId, row.task.tabledAt, row.task.tabledUntil) = ("backlog", nil, row.task.tabledAt ?? .now, day) }
        case .bringBack:
            if row.task.isPaused { (row.task.status, row.task.tabledAt, row.task.tabledUntil) = ("todo", nil, nil) }
        }
        return row
    }

    /// The change of the same kind that puts back what `row` has.
    func reversed(by row: TaskRow) -> TaskChange {
        switch self {
        case .pause, .bringBack: row.task.isPaused ? .pause(until: row.task.tabledUntil) : .status(row.task.status)
        case .status: .status(row.task.status)
        case .priority: .priority(row.task.priority ?? "medium")
        case .assignee: .assignee(agent: row.agent, userId: row.task.assigneeUserId)
        case .due: .due(row.task.dueDate)
        }
    }

    var fields: [String: JSONValue] {
        switch self {
        case let .status(status): ["status": .string(status)]
        case let .priority(priority): ["priority": .string(priority)]
        case let .assignee(agent, userId): [
            "assigneeAgentId": agent.map { .string($0.id) } ?? .null,
            "assigneeUserId": userId.map { .string($0) } ?? .null,
        ]
        case let .due(day): ["dueDate": day.map { .string($0) } ?? .null]
        case .pause, .bringBack: [:] // Each has a request of its own.
        }
    }

    var failure: String {
        switch self {
        case .status: "Could not change the status."
        case .priority: "Could not change the priority."
        case .assignee: "Could not change who has it."
        case .pause: "The pause was not saved."
        case .bringBack: "The task did not come back."
        case .due: "Could not change the due date."
        }
    }

    /// What was done, for the Undo bar.
    var label: String {
        switch self {
        case let .status(status): TaskItem.statusLabel(status)
        case let .priority(priority): "\(priority.capitalized) priority"
        case let .assignee(agent, userId): agent.map { "Given to \($0.name)" } ?? (userId == nil ? "Given to nobody" : "Given to you")
        case let .pause(day): PutOff.done(until: day)
        case .bringBack: "Brought back"
        case let .due(day): day.map { "Now due \(WSDay.label($0) ?? $0)" } ?? "No due date"
        }
    }
}

/// The website's Tasks on the phone: one list across companies, filtered by
/// what John usually looks for, newest activity first.
@MainActor
@Observable
final class TasksModel: FreshLoading {
    enum Filter: String, CaseIterable, Identifiable, Sendable {
        case active, mine, due, blocked, done, paused

        var id: String { rawValue }
        var label: String {
            switch self {
            case .active: "Active"
            case .mine: "Mine"
            case .due: "Due"
            case .blocked: "Blocked"
            case .paused: "Paused"
            case .done: "Done"
            }
        }

        var statuses: [String] {
            switch self {
            case .active: ["todo", "in_progress", "in_review", "blocked"]
            case .mine, .due: ["backlog", "todo", "in_progress", "in_review", "blocked"]
            case .blocked: ["blocked"]
            case .paused: ["backlog"]
            case .done: ["done"]
            }
        }
    }

    /// List or Board; remembered between launches.
    enum Layout: String, Sendable { case list, board }

    /// A change that can be undone, with each task as it was before.
    struct Move: Equatable, Sendable {
        let rows: [TaskRow]
        let change: TaskChange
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
    private func shows(_ row: TaskRow) -> Bool {
        guard layout == .list else { return TaskBoard.statuses.contains(row.task.status) }
        return filter.statuses.contains(row.task.status) && (filter != .due || row.task.dueDate != nil)
    }

    var visible: [TaskRow] { threads.rows }

    /// What each shown main task stands for, by its id; empty when nothing is hidden.
    var subtasks: [String: Subtasks] { threads.subtasks }

    /// The rows on screen. A search looks through every row, sub-tasks too;
    /// otherwise the list keeps the main tasks (no parent, or a parent not
    /// loaded) and counts each sub-task under its nearest shown ancestor.
    /// The board, Due and "Show sub-tasks" keep every row.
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
        guard layout == .list, !showsSubtasks, filter != .due else { return (rows, [:]) }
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
                            : filter == .paused ? client.putOffTasks(companyId: company.id)
                            : client.tasks(companyId: company.id, statuses: filter.statuses, mine: filter == .mine, due: filter == .due)
                        // The list does not say what is paused, nor until when.
                        async let paused = !board && [.mine, .due].contains(filter) ? (try? await client.putOffTasks(companyId: company.id)) ?? [] : []
                        // The board's Done column: only the recent ones.
                        async let done = board ? client.tasks(companyId: company.id, statuses: ["done"], limit: TaskBoard.recentDone) : []
                        async let unread = client.unreadTaskIds(companyId: company.id)
                        let live = try await agents.filter { $0.status != "terminated" }
                        // A task finished between the two calls comes once.
                        var active = try await tasks
                        for task in await paused {
                            guard let index = active.firstIndex(where: { $0.id == task.id }) else { continue }
                            (active[index].tabledAt, active[index].tabledUntil) = (task.tabledAt, task.tabledUntil)
                        }
                        let recent = try await done.filter { task in !active.contains { $0.id == task.id } }
                        return (index, CompanyAgents(company: company, agents: live), (active + recent).marked(unread: await unread))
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
            state = .loaded(ordered(rows))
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

    /// Makes one change to every task given that does not have it yet, and
    /// keeps what changed for Undo.
    @discardableResult
    func change(_ change: TaskChange, for rows: [TaskRow]) async -> Bool {
        let rows = rows.filter { change.applied(to: $0) != $0 }
        let changed = await send(rows.map { ($0, change) })
        if !changed.isEmpty { lastMove = Move(rows: changed, change: change) }
        return !changed.isEmpty && changed.count == rows.count
    }

    /// Puts the last change back.
    func undoMove() async {
        guard let move = lastMove else { return }
        lastMove = nil
        let now = move.rows.map(move.change.applied)
        // A row may have left the list (done from Active); put it back first.
        if case var .loaded(rows) = state {
            let shown = Set(rows.map(\.id))
            rows += now.filter { !shown.contains($0.id) && belongs($0) }
            state = .loaded(ordered(rows))
        }
        await send(zip(now, move.rows).map { ($0, move.change.reversed(by: $1)) })
    }

    /// Every row changes at once, then the server is told one task at a time:
    /// it has no call for several. A row it refuses goes back, with the reason.
    /// Answers with the rows that changed, as they were given.
    @discardableResult
    private func send(_ edits: [(row: TaskRow, change: TaskChange)]) async -> [TaskRow] {
        for (row, change) in edits { update(row.id) { $0 = change.applied(to: $0) } }
        var changed: [TaskRow] = []
        var reason: String?
        var stops = false
        for (row, change) in edits {
            do {
                if stops { throw CancellationError() }
                switch change {
                case let .pause(day): _ = try await session.client.putOff(taskId: row.id, until: day)
                case .bringBack:
                    let status = try await session.client.bringBack(taskId: row.id).status
                    update(row.id) { $0.task.status = status }
                default: try await session.client.updateTask(id: row.id, fields: change.fields)
                }
                changed.append(row)
            } catch {
                update(row.id) { $0 = change.reversed(by: row).applied(to: $0) }
                if case .pause = change { update(row.id) { $0.task.executionRunId = row.task.executionRunId } }
                // With no sign-in or no connection, the rest would fail as well.
                switch error {
                case GSAMError.signedOut: stops = true; onSessionEnded()
                case let error as GSAMError where error.isNoAnswer: stops = true; reason = error.localizedDescription
                case is CancellationError: break
                default: reason = error.localizedDescription
                }
            }
            // A task outside this filter (say, done from Active) leaves the list.
            if let now = self.row(id: row.id), !shows(now), case var .loaded(rows) = state {
                rows.removeAll { $0.id == row.id }
                state = .loaded(rows)
            }
        }
        if [.paused, .due].contains(filter), case let .loaded(rows) = state { state = .loaded(ordered(rows)) }
        if let reason, let first = edits.first {
            actionError = (edits.count == 1 ? first.change.failure : "\(edits.count - changed.count) of \(edits.count) tasks did not change.") + " " + reason
        }
        return changed
    }

    /// Moves a task to another status, with no Undo.
    @discardableResult
    func setStatus(_ status: String, for row: TaskRow) async -> Bool {
        await !send([(row, .status(status))]).isEmpty
    }

    /// The live agents of a company, loaded once when this model has not
    /// listed tasks yet (a task opened from a link).
    func agents(for company: Company) -> [Agent] {
        agents.first { $0.company.id == company.id }?.agents ?? []
    }

    /// False when they did not arrive.
    @discardableResult
    func loadAgents(for company: Company) async -> Bool {
        guard !agents.contains(where: { $0.company.id == company.id }) else { return true }
        guard let list = await choices({ try await session.client.agents(companyId: company.id) }) else { return false }
        // Another form may have asked meanwhile; a cancelled one has nothing to keep.
        guard !Task.isCancelled, !agents.contains(where: { $0.company.id == company.id }) else { return true }
        agents.append(CompanyAgents(company: company, agents: list.filter { $0.status != "terminated" }))
        return true
    }

    @discardableResult
    func setPriority(_ priority: String, for row: TaskRow) async -> Bool {
        await !send([(row, .priority(priority))]).isEmpty
    }

    @discardableResult
    func setDue(_ day: String?, for row: TaskRow) async -> Bool {
        await !send([(row, .due(day))]).isEmpty
    }

    @discardableResult
    func assign(_ row: TaskRow, agent: Agent?, userId: String?) async -> Bool {
        await !send([(row, .assignee(agent: agent, userId: userId))]).isEmpty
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
            if case var .loaded(rows) = state, shows(row) {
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
        guard case var .loaded(rows) = state else { return }
        let wasHere = rows.contains { $0.id == row.id }
        rows.removeAll { $0.id == row.id }
        // Paused from Active it leaves the list, and brought back it returns.
        if shows(row), wasHere || belongs(row) { rows.append(row) }
        state = .loaded(ordered(rows))
    }

    /// Mine takes no one else's task, such as one undone from another list.
    private func belongs(_ row: TaskRow) -> Bool {
        layout == .board || filter != .mine || row.task.assigneeUserId == session.account.userId
    }

    /// Newest activity first; what is paused, the soonest back first; what is due, the latest first.
    private func ordered(_ rows: [TaskRow]) -> [TaskRow] {
        guard layout == .list, [.paused, .due].contains(filter) else { return rows.sorted { $0.task.activityAt > $1.task.activityAt } }
        if filter == .due { return rows.sorted { ($0.task.dueDate ?? "", $1.task.activityAt) < ($1.task.dueDate ?? "", $0.task.activityAt) } }
        return rows.sorted { ($0.task.tabledUntil ?? .distantFuture) < ($1.task.tabledUntil ?? .distantFuture) }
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
    /// "Was due 30 Dec, 3 days ago"; nil with no date, and once the work is over.
    func dueWords(now: Date = .now, calendar: Calendar = .current) -> (text: String, isLate: Bool)? {
        guard let dueDate, !["done", "cancelled"].contains(status), let days = WSDay.days(to: dueDate, from: now, calendar: calendar) else { return nil }
        return (WSDay.due(dueDate, late: days < 0, now: now, calendar: calendar), days < 0)
    }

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
