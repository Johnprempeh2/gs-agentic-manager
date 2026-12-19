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
            case .mine: "Mine"
            case .unread: "Unread"
            case .recent: "Recent"
            }
        }
    }

    private(set) var state: LoadState<[TaskRow]> = .loading
    var filter: Filter = .mine
    var actionError: String?
    /// The last archived row, for Undo.
    private(set) var lastArchived: TaskRow?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private var loadedFilter: Filter?
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var freshnessKey: String { "\(filter)" }

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var unreadCount: Int { unreadRows.count }

    /// Unread rows, newest first: what Catch me up reads.
    var unreadRows: [TaskRow] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.filter { $0.task.isUnreadForMe == true }
    }

    /// Rows grouped by day, newest first: Today, Yesterday, then dates.
    var sections: [(title: String, rows: [TaskRow])] {
        guard case let .loaded(rows) = state else { return [] }
        return Self.grouped(rows)
    }

    nonisolated static func sectionSymbol(_ title: String) -> String {
        switch title {
        case "Today": "sun.max"
        case "Yesterday": "moon"
        case "This week": "calendar"
        default: "clock.arrow.circlepath"
        }
    }

    nonisolated static func grouped(_ rows: [TaskRow], now: Date = Date(), calendar: Calendar = .current) -> [(title: String, rows: [TaskRow])] {
        var order: [String] = []
        var buckets: [String: [TaskRow]] = [:]
        for row in rows {
            let date = row.task.activityAt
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
                        return (index, company, try await agents, try await items)
                    }
                }
                var results: [(Int, Company, [Agent], [TaskItem])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            guard filter == self.filter else { return }
            var rows: [TaskRow] = []
            for (_, company, agents, items) in perCompany {
                var names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
                names[me] = myName
                let byId = Dictionary(agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                rows += items
                    .filter { filter != .unread || $0.isUnreadForMe == true }
                    .map { TaskRow(company: company, task: $0, agent: $0.assigneeAgentId.flatMap { byId[$0] }, names: names) }
            }
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
            loadedFilter = filter
            freshness.mark("\(filter)")
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness = Freshness()
            state = .failed(message: error.localizedDescription)
        }
    }

    func setRead(_ read: Bool, _ row: TaskRow) async {
        update(row.id) { $0.task = $0.task.with(unread: !read) }
        do {
            if read { try await session.client.markRead(issueId: row.id) } else { try await session.client.markUnread(issueId: row.id) }
            if read, filter == .unread { remove(row.id) }
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            update(row.id) { $0.task = $0.task.with(unread: read) }
            actionError = "Could not mark it \(read ? "read" : "unread"). \(error.localizedDescription)"
        }
    }

    func archive(_ row: TaskRow) async {
        remove(row.id)
        lastArchived = row
        do {
            try await session.client.archiveFromInbox(issueId: row.id)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            lastArchived = nil
            await load()
            actionError = "Could not archive it. \(error.localizedDescription)"
        }
    }

    func undoArchive() async {
        guard let row = lastArchived else { return }
        lastArchived = nil
        if case var .loaded(rows) = state {
            rows.append(row)
            state = .loaded(rows.sorted { $0.task.activityAt > $1.task.activityAt })
        }
        try? await session.client.unarchiveFromInbox(issueId: row.id)
    }

    func clearUndo() { lastArchived = nil }

    /// Marks everything shown as read.
    func markAllRead() async {
        guard case let .loaded(rows) = state else { return }
        for row in rows where row.task.isUnreadForMe == true {
            await setRead(true, row)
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

extension TaskItem {
    func with(unread: Bool) -> TaskItem {
        TaskItem(
            id: id, companyId: companyId, identifier: identifier, title: title, description: description,
            status: status, priority: priority, assigneeAgentId: assigneeAgentId, assigneeUserId: assigneeUserId,
            executionRunId: executionRunId, updatedAt: updatedAt, lastActivityAt: lastActivityAt, isUnreadForMe: unread
        )
    }
}
