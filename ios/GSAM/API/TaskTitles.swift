import Foundation

/// Task titles by id and by identifier ("GRE-4241"), so chats and link cards
/// name a task by its title (APP-18). Every task list the client loads fills
/// it. A miss asks for the company's open tasks once (the GET Team live sends,
/// shared while in flight), then each task the list missed, once a
/// `Freshness.window`.
final class TaskTitles: @unchecked Sendable {
    struct Entry: Equatable, Sendable {
        let title: String
        let identifier: String?
    }

    static let openStatuses = ["todo", "in_progress", "in_review", "blocked"]

    private let lock = NSLock()
    private var entries: [String: Entry] = [:]
    /// Issue prefix ("GRE") to company id, for the list call.
    private var companies: [String: String] = [:]
    /// Lists by company id and single tasks by ref: the fetch and when it started.
    private var asked: [String: (task: Task<Void, Never>, at: Date)] = [:]
    private let now: @Sendable () -> Date

    init(now: @escaping @Sendable () -> Date = { .now }) {
        self.now = now
    }

    func entry(_ ref: String) -> Entry? {
        lock.withLock { entries[ref] }
    }

    func keep(_ tasks: [TaskItem]) {
        lock.withLock {
            for task in tasks {
                let entry = Entry(title: task.title, identifier: task.identifier)
                entries[task.id] = entry
                if let identifier = task.identifier { entries[identifier] = entry }
            }
        }
    }

    func know(_ companies: [Company]) {
        lock.withLock {
            for company in companies { if let prefix = company.issuePrefix { self.companies[prefix] = company.id } }
        }
    }

    /// The titles of `refs` (ids or identifiers) this store has or can get.
    func resolve(_ refs: Set<String>, client: GSAMClient) async -> [String: Entry] {
        // Asking now would count as asked, and the real load would not ask again.
        if SavedAnswers.only { return lock.withLock { entries.filter { refs.contains($0.key) } } }
        let prefixes = Set(missing(refs).compactMap { ref in ref.range(of: #"^[A-Z][A-Z0-9]*(?=-\d+$)"#, options: .regularExpression).map { String(ref[$0]) } })
        let companyIds = lock.withLock { prefixes.compactMap { companies[$0] } }
        for companyId in companyIds {
            await ask("list:\(companyId)") { _ = try? await client.tasks(companyId: companyId, statuses: Self.openStatuses, limit: 200) }
        }
        for ref in missing(refs) {
            await ask("task:\(ref)") { _ = try? await client.task(id: ref) }
        }
        return lock.withLock { entries.filter { refs.contains($0.key) } }
    }

    private func missing(_ refs: Set<String>) -> Set<String> {
        lock.withLock { refs.filter { entries[$0] == nil } }
    }

    /// Runs `fetch` unless the same one ran in the last `Freshness.window` or is on its way (then waits for it).
    private func ask(_ key: String, _ fetch: @escaping @Sendable () async -> Void) async {
        let task: Task<Void, Never> = lock.withLock {
            if let earlier = asked[key], now().timeIntervalSince(earlier.at) < Freshness.window { return earlier.task }
            let task = Task { await fetch() }
            asked[key] = (task, now())
            return task
        }
        await task.value
    }
}

extension GSAMClient {
    /// The titles of the tasks `refs` name (ids or "GRE-4241"), from the session's cache.
    func taskTitles(_ refs: Set<String>) async -> [String: TaskTitles.Entry] {
        await taskTitles.resolve(refs, client: self)
    }
}
