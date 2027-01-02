import Foundation
import Observation

extension GSAMClient {
    /// Tasks John touched, newest activity first: the website's Inbox.
    /// `unreadOnly` asks the server; `includeArchived` is Recent.
    func inbox(companyId: String, unreadOnly: Bool, includeArchived: Bool) async throws -> [TaskItem] {
        var query = [
            "view": "compact",
            "touchedByUserId": "me",
            "status": "backlog,todo,in_progress,in_review,blocked,done",
            "sortField": "updated",
            "sortDir": "desc",
            "limit": "200",
        ]
        if !includeArchived { query["inboxArchivedByUserId"] = "me" }
        if unreadOnly { query["unreadForUserId"] = "me" }
        return try await send("GET", "/api/companies/\(companyId)/issues", query: query)
    }

    func markUnread(issueId: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/issues/\(issueId)/read")
    }

    func archiveFromInbox(issueId: String) async throws {
        let _: Ignored = try await send("POST", "/api/issues/\(issueId)/inbox-archive")
    }

    func unarchiveFromInbox(issueId: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/issues/\(issueId)/inbox-archive")
    }
}

/// The website's Inbox: tasks John is part of, with what changed since he looked.
@MainActor
@Observable
final class InboxModel: FreshLoading {
    enum Filter: String, CaseIterable, Identifiable, Sendable {
        case mine, unread, recent
        var id: String { rawValue }
        var label: String {
            switch self {
            case .mine: "All"
            case .unread: "Unread"
            case .recent: "With archived"
            }
        }
    }

    private(set) var state: LoadState<[TaskRow]> = .loading
    /// What others did, by task, newest first. Nil when no server could say
    /// (an older one): the page then shows where each task stands.
    private(set) var updates: [String: [TaskUpdate]]?
    /// False until the first answer, so rows never change shape as it lands.
    private(set) var updatesTried = false
    /// Every agent by id, for the picture beside what it did.
    private(set) var agents: [String: Agent] = [:]
    var filter: Filter = .mine
    var actionError: String?
    /// The last archived row, for Undo.
    private(set) var lastArchived: TaskRow?
    /// Everything that archive took: the row and its folded sub-tasks.
    @ObservationIgnored private var lastArchivedThread: [TaskRow] = []
    /// The archive being sent: an Undo waits for it, or it would be overtaken and lose.
    @ObservationIgnored private var archiving: Task<Void, Never>?
    /// Off: a sub-task's update shows on its main task. Tasks' "Show sub-tasks"
    /// sets it; Updates has no menu of its own.
    var showsSubtasks: Bool

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private var loadedFilter: Filter?
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    var freshnessKey: String { "\(filter)" }

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}, defaults: UserDefaults = .standard) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        // Read only: Tasks owns the setting.
        showsSubtasks = defaults.bool(forKey: TasksModel.showsSubtasksKey)
        freshness = Freshness(now: session.client.now)
    }

    var unreadCount: Int { unreadRows.count }

    /// Unread rows, newest first: what Catch me up reads.
    var unreadRows: [TaskRow] {
        threads.rows.filter { $0.task.isUnreadForMe == true }
    }

    /// Rows grouped by day, newest first: Today, Yesterday, then dates.
    var sections: [(title: String, rows: [TaskRow])] {
        Self.grouped(threads.rows)
    }

    /// The rows on screen, newest first. Unless "Show sub-tasks" is on, a
    /// sub-task's update shows on its main task (the nearest loaded ancestor):
    /// that row takes the newest activity and is unread if any of them is.
    /// `folded` holds the sub-tasks behind each main row, by its id.
    var threads: (rows: [TaskRow], folded: [String: [TaskRow]]) {
        guard case let .loaded(loaded) = state else { return ([], [:]) }
        var rows = loaded
        var folded: [String: [TaskRow]] = [:]
        if !showsSubtasks {
            (rows, folded) = loaded.threads()
            for index in rows.indices {
                guard let subtasks = folded[rows[index].id] else { continue }
                let thread = [rows[index]] + subtasks
                let newest = thread.map(\.task.activityAt).max()
                rows[index].task.lastActivityAt = newest
                rows[index].task.isUnreadForMe = thread.contains { $0.task.isUnreadForMe == true }
            }
        }
        // Unread also loads the rest, so a main task can carry its sub-tasks' news.
        if filter == .unread { rows = rows.filter { $0.task.isUnreadForMe == true } }
        return (rows.sorted { $0.task.activityAt > $1.task.activityAt }, folded)
    }

    /// Asked for by the Updates page only: Today and the badge need the tasks alone.
    func loadUpdates() async {
        await SavedAnswers.first(if: !updatesTried) { await loadUpdates() }
        let client = session.client
        let answers = await withTaskGroup(of: [TaskUpdate]?.self) { group in
            for company in session.companies {
                // Any failure falls back to the plain rows; a sign-out shows on the task list.
                group.addTask { try? await client.taskUpdates(companyId: company.id).map(\.readable) }
            }
            return await group.reduce(into: [[TaskUpdate]?]()) { $0.append($1) }
        }
        guard !Task.isCancelled else { return }
        let found = answers.compactMap { $0 }
        if SavedAnswers.only, found.isEmpty { return }
        if !found.isEmpty {
            updates = Dictionary(grouping: found.joined(), by: \.issueId)
                .mapValues { TaskUpdate.merged($0) }
        }
        updatesTried = true
    }

    /// The newest activity on screen: when it moves, there is news to fetch.
    var newestActivity: Date? {
        guard case let .loaded(rows) = state else { return nil }
        return rows.map(\.task.activityAt).max() ?? .distantPast
    }

    /// The page's cards, newest first: each task with what happened on it. With
    /// updates to show, a task nobody else touched is left out unless unread.
    func stacks(_ group: TaskUpdate.Group? = nil) -> [UpdateStack] {
        let threads = threads
        return threads.rows.compactMap { row -> UpdateStack? in
            let tasks = [row] + (threads.folded[row.id] ?? [])
            var events: [UpdateStack.Event] = []
            for task in tasks {
                for update in updates?[task.id] ?? [] where group == nil || update.kind.group == group {
                    events.append(.init(update: update, row: task))
                }
            }
            events.sort { $0.update.createdAt > $1.update.createdAt }
            let unread = row.task.isUnreadForMe == true
            guard !events.isEmpty || (group == nil && (updates == nil || unread || filter == .recent)) else { return nil }
            return UpdateStack(row: row, events: events, subtasks: tasks.count - 1)
        }
        .sorted { $0.date > $1.date }
    }

    /// "Updates in 2 sub-tasks".
    nonisolated static func summary(_ count: Int) -> String {
        count == 1 ? "Updates in 1 sub-task" : "Updates in \(count) sub-tasks"
    }

    nonisolated static func sectionSymbol(_ title: String) -> String {
        switch title {
        case "New": "sparkles"
        case "Today": "sun.max"
        case "Yesterday": "moon"
        case "This week": "calendar"
        default: "clock.arrow.circlepath"
        }
    }

    nonisolated static func grouped(_ rows: [TaskRow], now: Date = Date(), calendar: Calendar = .current) -> [(title: String, rows: [TaskRow])] {
        grouped(rows, date: \.task.activityAt, now: now, calendar: calendar)
    }

    nonisolated static func grouped<Item>(_ rows: [Item], date dateOf: (Item) -> Date, now: Date = Date(), calendar: Calendar = .current) -> [(title: String, rows: [Item])] {
        var order: [String] = []
        var buckets: [String: [Item]] = [:]
        for row in rows {
            let date = dateOf(row)
            let title: String
            if calendar.isDate(date, inSameDayAs: now) {
                title = "Today"
            } else if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
                title = "Yesterday"
            } else if let week = calendar.date(byAdding: .day, value: -7, to: now), date > week {
                title = "This week"
            } else {
                title = "Earlier"
            }
            if buckets[title] == nil { order.append(title) }
            buckets[title, default: []].append(row)
        }
        return order.map { ($0, buckets[$0] ?? []) }
    }

    func load() async {
        let filter = filter
        if loadedFilter != filter { state = .loading }
        let client = session.client
        let me = session.account.userId
        let myName = session.account.user?.name ?? "You"
        do {
            let perCompany = try await withThrowingTaskGroup(of: (Int, Company, [Agent], [TaskItem]).self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        async let agents = client.agents(companyId: company.id)
                        async let items = client.inbox(companyId: company.id, unreadOnly: filter == .unread, includeArchived: filter == .recent)
                        // Unread also needs the main tasks it folds sub-tasks into, read or not.
                        async let rest = filter == .unread
                            ? client.inbox(companyId: company.id, unreadOnly: false, includeArchived: false) : []
                        let unread = try await items
                        let ids = Set(unread.map(\.id))
                        return (index, company, try await agents, try await unread + rest.filter { !ids.contains($0.id) })
                    }
                }
                var results: [(Int, Company, [Agent], [TaskItem])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            guard filter == self.filter else { return }
            var rows: [TaskRow] = []
            self.agents = Dictionary(perCompany.flatMap(\.2).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            for (_, company, agents, items) in perCompany {
                var names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
                names[me] = myName
                let byId = Dictionary(agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                rows += items.map { TaskRow(company: company, task: $0, agent: $0.assigneeAgentId.flatMap { byId[$0] }, names: names) }
            }
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
            loadedFilter = filter
            freshness.mark("\(filter)")
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness.forget()
            state = .failed(message: error.localizedDescription)
        }
    }

    /// A main row reads as one: reading it also reads the unread sub-tasks
    /// folded into it. Marking it unread marks only the main task. The Unread
    /// filter drops it once nothing in it is unread.
    func setRead(_ read: Bool, _ row: TaskRow) async {
        let subtasks = read ? (threads.folded[row.id] ?? []).filter { $0.task.isUnreadForMe == true } : []
        for id in [row.id] + subtasks.map(\.id) {
            guard await setRead(read, id: id) else { return }
        }
    }

    private func setRead(_ read: Bool, id: String) async -> Bool {
        update(id) { $0.task.isUnreadForMe = !read }
        do {
            if read { try await session.client.markRead(issueId: id) } else { try await session.client.markUnread(issueId: id) }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            update(id) { $0.task.isUnreadForMe = read }
            actionError = "Could not mark it \(read ? "read" : "unread"). \(error.localizedDescription)"
            return false
        }
    }

    /// Archives the row's whole thread: the task and the sub-tasks folded
    /// into it, so none of them pops up as a row of its own. Undo brings
    /// them all back.
    func archive(_ row: TaskRow) async {
        // The rows as loaded, not as threaded, so Undo puts back what was there.
        guard case let .loaded(rows) = state, let row = rows.first(where: { $0.id == row.id }) else { return }
        let thread = [row] + (threads.folded[row.id] ?? [])
        let ids = Set(thread.map(\.id))
        state = .loaded(rows.filter { !ids.contains($0.id) })
        lastArchived = row
        lastArchivedThread = thread
        let sending = Task {
            do {
                for task in thread { try await session.client.archiveFromInbox(issueId: task.id) }
            } catch GSAMError.signedOut {
                onSessionEnded()
            } catch {
                clearUndo()
                await load()
                actionError = "Could not archive it. \(error.localizedDescription)"
            }
        }
        archiving = sending
        await sending.value
    }

    func undoArchive() async {
        let thread = lastArchivedThread
        guard !thread.isEmpty else { return }
        clearUndo()
        if case var .loaded(rows) = state {
            let ids = Set(rows.map(\.id))
            rows += thread.filter { !ids.contains($0.id) }
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
        }
        await archiving?.value
        do {
            for task in thread { try await session.client.unarchiveFromInbox(issueId: task.id) }
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            await load()
            actionError = "Could not bring it back. \(error.localizedDescription)"
        }
    }

    func clearUndo() {
        lastArchived = nil
        lastArchivedThread = []
    }

    /// Marks everything loaded as read.
    func markAllRead() async {
        guard case let .loaded(rows) = state else { return }
        for row in rows where row.task.isUnreadForMe == true {
            guard await setRead(true, id: row.id) else { return }
        }
    }

    private func remove(_ id: String) {
        guard case var .loaded(rows) = state else { return }
        rows.removeAll { $0.id == id }
        state = .loaded(rows)
    }

    private func update(_ id: String, _ change: (inout TaskRow) -> Void) {
        guard case var .loaded(rows) = state, let index = rows.firstIndex(where: { $0.id == id }) else { return }
        change(&rows[index])
        state = .loaded(rows)
    }
}
