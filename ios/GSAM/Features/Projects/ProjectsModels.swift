import CoreGraphics
import Foundation
import Observation

// Projects (APP-25): the list, a project's page and its task map. Pure logic
// here, so tests reach it without views; screens in the files beside it.

// MARK: Server shapes

/// One task in a task tree (`GET /projects/:id/tree`, `GET /issues/:id/tree`).
/// Everything but id, title and status is optional.
struct TaskTreeNodeDTO: Decodable, Equatable, Sendable {
    let id: String
    let identifier: String?
    let title: String
    let status: String
    var assigneeAgentId: String? = nil
    var assigneeUserId: String? = nil
    var parentId: String? = nil
    var blockedByIds: [String]? = nil
    var terminalBlockerId: String? = nil
    var rootBlockerId: String? = nil
    var unblockAction: String? = nil
    /// `"board"`, `{"agentId": …}` or `{"userId": …}`.
    var unblockOwner: JSONValue? = nil
    var isKeyTask: Bool? = nil
}

/// The project tree and the task tree in one shape: the project tree has
/// `keyTaskIds`, the task tree `rootId`.
struct TaskTreePayload: Decodable, Equatable, Sendable {
    var rootId: String? = nil
    var keyTaskIds: [String]? = nil
    var nodes: [TaskTreeNodeDTO]
    var externalBlockers: [TaskTreeNodeDTO]? = nil
    var truncated: Bool? = nil
}

struct ProjectMemberships: Decodable, Equatable, Sendable {
    var starredProjectIds: [String]? = nil
    /// "joined" or "left", for projects the reader chose either way.
    var projectMemberships: [String: String]? = nil
}

extension GSAMClient {
    /// The project's tree with finished work, so Show finished work needs no reload.
    func projectTree(id: String) async throws -> TaskTreePayload {
        try await send("GET", "/api/projects/\(id)/tree", query: ["finished": "1"])
    }

    func taskTree(id: String) async throws -> TaskTreePayload {
        try await send("GET", "/api/issues/\(id)/tree")
    }

    func projectMemberships(companyId: String) async throws -> ProjectMemberships {
        try await send("GET", "/api/companies/\(companyId)/resource-memberships/me")
    }

    /// Stars a project for the reader: the website's starred projects, so pins follow them.
    func setProjectStarred(companyId: String, projectId: String, starred: Bool) async throws {
        let body = try JSONEncoder().encode(["starred": starred])
        let _: Ignored = try await send("PUT", "/api/companies/\(companyId)/resource-memberships/me/projects/\(projectId)", rawBody: body)
    }
}

extension TaskItem {
    static let openStatuses = ["backlog", "todo", "in_progress", "in_review", "blocked"]

    var isFinished: Bool { status == "done" || status == "cancelled" }

    var due: Date? { dueDate.flatMap(WSDay.date) }

    /// A task known only by its tree card; the task screen loads the rest.
    static func stub(id: String, companyId: String, identifier: String?, title: String, status: String,
                     agentId: String? = nil, userId: String? = nil) -> TaskItem {
        TaskItem(id: id, companyId: companyId, identifier: identifier, title: title, description: nil, status: status,
                 priority: nil, assigneeAgentId: agentId, assigneeUserId: userId, executionRunId: nil,
                 updatedAt: Date(), lastActivityAt: nil, isUnreadForMe: nil)
    }
}

extension WSDay {
    /// "15 Jan", or "15 Jan 2028" outside this year.
    static func label(date: Date, now: Date = Date()) -> String {
        Calendar.current.isDate(date, equalTo: now, toGranularity: .year)
            ? date.formatted(.dateTime.day().month(.abbreviated))
            : date.formatted(.dateTime.day().month(.abbreviated).year())
    }
}

// MARK: Health

enum ProjectHealth {
    /// The timeline's rule (late past the date, at risk when little is done
    /// with little time left), and blocked work makes an on-track project at
    /// risk. Nil for a cancelled project.
    static func of(_ project: WSProject, blocked: Int, now: Date = Date()) -> TimelineItem.Status? {
        guard let status = TimelineItem(project: project, now: now)?.status(now: now) else { return nil }
        if status == .onTrack, blocked > 0 { return .atRisk }
        return status
    }
}

// MARK: Projects list

/// A project with what its row shows beyond the server's own fields.
struct ProjectCard: Equatable, Identifiable, Sendable {
    let company: Company
    let project: WSProject
    var blocked = 0
    /// Agents on its tasks now, working first, at most three.
    var working: [Agent] = []
    /// The soonest open task with a due date.
    var next: (title: String, due: Date)?
    var isMine = false
    var isStarred = false
    /// The reader's newest open focus session here, and whether any has news.
    var latestSession: (title: String, at: Date)?
    var hasUnread = false

    var id: String { project.id }
    var link: WSLink<WSProject> { WSLink(company: company, item: project) }
    func health(now: Date = Date()) -> TimelineItem.Status? { ProjectHealth.of(project, blocked: blocked, now: now) }

    static func == (lhs: ProjectCard, rhs: ProjectCard) -> Bool {
        lhs.project == rhs.project && lhs.company == rhs.company && lhs.blocked == rhs.blocked
            && lhs.working == rhs.working && lhs.next?.title == rhs.next?.title && lhs.next?.due == rhs.next?.due
            && lhs.isMine == rhs.isMine && lhs.isStarred == rhs.isStarred
            && lhs.latestSession?.title == rhs.latestSession?.title && lhs.latestSession?.at == rhs.latestSession?.at
            && lhs.hasUnread == rhs.hasUnread
    }

    /// `tasks` are the project's open tasks.
    static func make(company: Company, project: WSProject, tasks: [TaskItem], agents: [Agent], me: String,
                     starred: Bool, joined: Bool) -> ProjectCard {
        let byId = Dictionary(agents.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let active = tasks.filter { $0.status == "in_progress" || $0.executionRunId != nil }
            .sorted { ($0.executionRunId != nil ? 0 : 1, $1.activityAt) < ($1.executionRunId != nil ? 0 : 1, $0.activityAt) }
        var seen = Set<String>()
        let working = active.compactMap { $0.assigneeAgentId.flatMap { byId[$0] } }.filter { seen.insert($0.id).inserted }
        let next = tasks.compactMap { task in task.due.map { (title: task.title, due: $0) } }.min { $0.due < $1.due }
        let sessions = tasks.filter { ProjectFocus.isSession($0, me: me) }
        let latest = sessions.max { $0.activityAt < $1.activityAt }
        return ProjectCard(
            company: company, project: project, blocked: tasks.filter { $0.status == "blocked" }.count,
            working: Array(working.prefix(3)), next: next,
            isMine: starred || joined || !sessions.isEmpty || tasks.contains { $0.assigneeUserId == me },
            isStarred: starred,
            latestSession: latest.map { (title: $0.title, at: $0.activityAt) },
            hasUnread: sessions.contains { $0.isUnreadForMe == true }
        )
    }
}

enum ProjectFilter: String, CaseIterable, Identifiable, Sendable {
    case active, all, mine

    var id: String { rawValue }
    var label: String { rawValue.capitalized }

    func keeps(_ card: ProjectCard) -> Bool {
        switch self {
        case .active: !["completed", "cancelled"].contains(card.project.status ?? "")
        case .all: true
        case .mine: card.isMine
        }
    }
}

/// Every project the reader can see, across companies, with pins (the
/// website's starred projects) first.
@MainActor
@Observable
final class ProjectsListModel {
    private(set) var state: LoadState<[ProjectCard]> = .loading
    var filter: ProjectFilter = .active
    /// Typing looks through every project; without words it is the list as it was.
    var search = "" {
        didSet {
            guard oldValue.isEmpty != search.isEmpty else { return }
            if search.isEmpty { filter = listed } else { (listed, filter) = (filter, .all) }
        }
    }
    @ObservationIgnored private var listed: ProjectFilter = .active
    var actionError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void
    /// Where the Projects widget's snapshot goes; the tests catch it here.
    @ObservationIgnored var publishWidget: @MainActor (ProjectsSnapshot) -> Void = { WidgetBridge.publishProjects($0) }
    /// The widget's snapshot on its way (trees loading), so the tests can wait for it.
    @ObservationIgnored private(set) var widgetJob: Task<Void, Never>?
    /// Every company's agents by id, for who a blocker waits on.
    @ObservationIgnored private var agentNames: [String: String] = [:]

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var cards: [ProjectCard] {
        guard case let .loaded(cards) = state else { return [] }
        return cards
    }

    /// Archived projects, shown only to a search: that is how one is found again.
    private(set) var archived: [ProjectCard] = []

    var visible: [ProjectCard] {
        let query = search.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return cards.filter(filter.keeps) }
        return (cards.filter(filter.keeps) + archived).filter {
            $0.project.name.localizedCaseInsensitiveContains(query) || ($0.project.description ?? "").localizedCaseInsensitiveContains(query)
        }
    }

    var pinned: [ProjectCard] { visible.filter(\.isStarred) }
    var unpinned: [ProjectCard] { visible.filter { !$0.isStarred } }

    func load() async {
        if case .failed = state { state = .loading }
        await SavedAnswers.first(if: state == .loading) { await load() }
        let client = session.client
        let me = session.account.userId
        do {
            let perCompany = try await withThrowingTaskGroup(of: (Int, [ProjectCard], [Agent]).self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        async let projects = client.wsProjects(companyId: company.id, archived: true)
                        // ponytail: one page of open tasks per company; counts on a project past 200 open tasks read low.
                        async let tasks = client.tasks(companyId: company.id, statuses: TaskItem.openStatuses, limit: 200)
                        async let agents = client.agents(companyId: company.id)
                        // Stars and agents only decorate the rows: a failure leaves them off, not the list.
                        async let memberships = try? client.projectMemberships(companyId: company.id)
                        async let unread = client.unreadTaskIds(companyId: company.id)
                        let (list, found) = try await (projects, tasks)
                        let open = found.marked(unread: await unread)
                        let team = (try? await agents) ?? []
                        let marks = await memberships
                        let starred = Set(marks?.starredProjectIds ?? [])
                        let byProject = Dictionary(grouping: open.filter { $0.projectId != nil }, by: { $0.projectId! })
                        let cards = list.map { project in
                            ProjectCard.make(
                                company: company, project: project, tasks: byProject[project.id] ?? [], agents: team, me: me,
                                starred: starred.contains(project.id), joined: marks?.projectMemberships?[project.id] == "joined"
                            )
                        }
                        return (index, cards, team)
                    }
                }
                var results: [(Int, [ProjectCard], [Agent])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            agentNames = Dictionary(perCompany.flatMap(\.2).map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            let all = Self.ordered(perCompany.flatMap(\.1))
            archived = all.filter { $0.project.archivedAt != nil }
            state = .loaded(all.filter { $0.project.archivedAt == nil })
            if !SavedAnswers.only { updateWidget() }
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Live work first (in progress, planned, backlog, done, cancelled), then by name.
    nonisolated static func ordered(_ cards: [ProjectCard]) -> [ProjectCard] {
        let order = ["in_progress", "planned", "backlog", "completed", "cancelled"]
        func rank(_ card: ProjectCard) -> Int { order.firstIndex(of: card.project.status ?? "") ?? 2 }
        return cards.enumerated().sorted { a, b in
            let (ra, rb) = (rank(a.element), rank(b.element))
            if ra != rb { return ra < rb }
            let byName = a.element.project.name.localizedCaseInsensitiveCompare(b.element.project.name)
            return byName == .orderedSame ? a.offset < b.offset : byName == .orderedAscending
        }.map(\.element)
    }

    /// Pins or unpins at once; a refusal puts it back and says why.
    func toggleStar(_ card: ProjectCard) async {
        let starred = !card.isStarred
        set(card.id, starred: starred)
        do {
            try await session.client.setProjectStarred(companyId: card.company.id, projectId: card.id, starred: starred)
            updateWidget()
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            set(card.id, starred: !starred)
            actionError = "Could not \(starred ? "pin" : "unpin") “\(card.project.name)”. \(error.localizedDescription)"
        }
    }

    /// The project a link (the Projects widget) asked for, taken once the list
    /// has loaded. Nil while loading, and for one the list does not have
    /// (archived, or gone): the list stays showing.
    func takeLinkedProject(router: NotificationRouter = .shared) -> WSLink<WSProject>? {
        guard let id = router.openProjectId, case .loaded = state else { return nil }
        router.openProjectId = nil
        return cards.first { $0.id == id }?.link
    }

    /// A focus session a link, Today or Search asked for, with its project,
    /// taken once the list has loaded. Nil while loading. A project the list
    /// does not have may be a moment old, so it looks once more; one that is
    /// archived, or gone, is dropped and the list stays.
    func takeLinkedSession(router: NotificationRouter = .shared) async -> (project: WSLink<WSProject>, session: SessionLink)? {
        guard let link = router.openSession, case .loaded = state else { return nil }
        router.openSession = nil
        if !cards.contains(where: { $0.id == link.task.projectId }) { await load() }
        guard let project = cards.first(where: { $0.id == link.task.projectId })?.link else { return nil }
        return (project, link)
    }

    /// Writes the Projects widget's snapshot: each pick's tree gives its
    /// progress and what holds it up. A tree that fails to load keeps the
    /// list's counts and shows no blocker.
    func updateWidget() {
        let picks = ProjectsSnapshot.picks(cards)
        let (client, names, me) = (session.client, agentNames, session.account.userId)
        widgetJob?.cancel()
        widgetJob = Task {
            var maps: [String: TaskMap] = [:]
            await withTaskGroup(of: (String, TaskMap?).self) { group in
                for card in picks {
                    group.addTask {
                        let tree = try? await client.projectTree(id: card.id)
                        return (card.id, tree.map { TaskMap.build($0, project: (card.id, card.project.name)) })
                    }
                }
                for await (id, map) in group { maps[id] = map }
            }
            guard !Task.isCancelled else { return }
            publishWidget(ProjectsSnapshot(projects: picks.map { .make($0, map: maps[$0.id], agentNames: names, me: me) }))
        }
    }

    private func set(_ id: String, starred: Bool) {
        guard case var .loaded(cards) = state, let index = cards.firstIndex(where: { $0.id == id }) else { return }
        cards[index].isStarred = starred
        if starred { cards[index].isMine = true }
        state = .loaded(cards)
    }
}

// MARK: Projects widget

extension ProjectsSnapshot {
    /// Pins first, then the busiest live projects (most agents on them, then
    /// the latest change), four at most.
    static func picks(_ cards: [ProjectCard]) -> [ProjectCard] {
        let busiest = cards.enumerated()
            .filter { !$0.element.isStarred && ProjectFilter.active.keeps($0.element) }
            .sorted { a, b in
                let (wa, wb) = (a.element.working.count, b.element.working.count)
                if wa != wb { return wa > wb }
                let (ua, ub) = (a.element.project.updatedAt ?? .distantPast, b.element.project.updatedAt ?? .distantPast)
                return ua != ub ? ua > ub : a.offset < b.offset
            }
            .map(\.element)
        return Array((cards.filter(\.isStarred) + busiest).prefix(limit))
    }

    static func health(_ status: TimelineItem.Status?) -> String? {
        switch status {
        case .onTrack: "on_track"
        case .atRisk: "at_risk"
        case .late: "late"
        case .done: "done"
        case nil: nil
        }
    }
}

extension ProjectsSnapshot.Project {
    /// A widget entry from a list card and, when it loaded, the project's tree.
    static func make(_ card: ProjectCard, map: TaskMap?, agentNames: [String: String], me: String, now: Date = Date()) -> Self {
        let progress = map?.progress
        var blocker: ProjectsSnapshot.Blocker?
        if let map, let hold = map.holdUp, let holder = map.node(hold.holderId) {
            blocker = .init(text: LockText.oneLine(holder.title), taskId: holder.id,
                            waitingOn: map.waitingOn(hold.holderId, agentNames: agentNames, me: me))
        }
        return .init(
            id: card.id, name: card.project.name, color: card.project.color,
            done: progress?.done ?? card.project.doneTaskCount ?? 0,
            total: progress?.total ?? card.project.taskCount ?? 0,
            health: ProjectsSnapshot.health(card.health(now: now)),
            due: card.next?.due ?? card.project.targetDate.flatMap(WSDay.date),
            blocker: blocker
        )
    }
}

// MARK: Task pins

/// Pinned tasks, on this phone, per company: the server has no task pins.
@MainActor
@Observable
final class TaskPins {
    static let shared = TaskPins()
    static func key(_ companyId: String) -> String { "GSAM.pinnedTasks.\(companyId)" }

    private var ids: [String: [String]] = [:]
    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// Pinned task ids, newest pin first.
    func pinned(in companyId: String) -> [String] {
        ids[companyId] ?? defaults.stringArray(forKey: Self.key(companyId)) ?? []
    }

    func isPinned(_ taskId: String, in companyId: String) -> Bool { pinned(in: companyId).contains(taskId) }

    func toggle(_ taskId: String, in companyId: String) {
        var list = pinned(in: companyId)
        if let index = list.firstIndex(of: taskId) { list.remove(at: index) } else { list.insert(taskId, at: 0) }
        ids[companyId] = list
        defaults.set(list, forKey: Self.key(companyId))
    }
}

// MARK: Upcoming deliverables

struct UpcomingDeliverable: Equatable, Identifiable, Sendable {
    let task: TaskItem
    let item: TaskDeliverable

    var id: String { "\(task.id)/\(item.id)" }
}

enum ProjectDeliverables {

    /// Soonest due task first (no date last), then newest deliverable.
    static func order(_ entries: [UpcomingDeliverable]) -> [UpcomingDeliverable] {
        entries.sorted { a, b in
            let (da, db) = (a.task.due ?? .distantFuture, b.task.due ?? .distantFuture)
            if da != db { return da < db }
            let (ia, ib) = (a.item.date ?? .distantPast, b.item.date ?? .distantPast)
            if ia != ib { return ia > ib }
            return a.id < b.id
        }
    }

    /// Each source task's deliverables, through the task screen's loader.
    @MainActor
    static func load(_ tasks: [TaskItem], session: Session, onSessionEnded: @escaping @MainActor () -> Void) async
        -> (entries: [UpcomingDeliverable], problem: String?) {
        let models = tasks.map { TaskDeliverablesModel(issueId: $0.id, session: session, onSessionEnded: onSessionEnded) }
        let jobs = models.map { model in Task { await model.load() } }
        for job in jobs { await job.value }
        let entries = zip(tasks, models).flatMap { task, model in model.items.map { UpcomingDeliverable(task: task, item: $0) } }
        return (order(entries), models.compactMap(\.problem).first)
    }
}

// MARK: Task map

/// A task tree as cards: the root (the project, or a task) at the top,
/// sub-tasks below, and the "blocks" links between them. Built so a loop in
/// the server's parents or blockers can never hang or repeat a card.
struct TaskMap: Equatable, Sendable {
    enum Owner: Equatable, Sendable { case board, agent(String), user(String) }

    struct Node: Equatable, Identifiable, Sendable {
        let id: String
        let identifier: String?
        let title: String
        let status: String
        var agentId: String? = nil
        var userId: String? = nil
        var blockedBy: [String] = []
        var terminalBlockerId: String? = nil
        var rootBlockerId: String? = nil
        var unblockAction: String? = nil
        var unblockOwner: Owner? = nil
        var isKey = false

        var isFinished: Bool { status == "done" || status == "cancelled" }
        var isBlocked: Bool { status == "blocked" }

        init(id: String, identifier: String?, title: String, status: String) {
            (self.id, self.identifier, self.title, self.status) = (id, identifier, title, status)
        }

        init(_ dto: TaskTreeNodeDTO) {
            self.init(id: dto.id, identifier: dto.identifier, title: dto.title, status: dto.status)
            agentId = dto.assigneeAgentId
            userId = dto.assigneeUserId
            blockedBy = dto.blockedByIds ?? []
            terminalBlockerId = dto.terminalBlockerId
            rootBlockerId = dto.rootBlockerId
            unblockAction = dto.unblockAction.flatMap { $0.isEmpty ? nil : $0 }
            isKey = dto.isKeyTask ?? false
            switch dto.unblockOwner {
            case .string("board"): unblockOwner = .board
            case let .object(fields):
                if case let .string(id)? = fields["agentId"] { unblockOwner = .agent(id) }
                else if case let .string(id)? = fields["userId"] { unblockOwner = .user(id) }
            default: break
            }
        }
    }

    struct Progress: Equatable, Sendable {
        var done = 0, active = 0, blocked = 0, notStarted = 0
        var total: Int { done + active + blocked + notStarted }
    }

    /// What holds the root up: the first blocked task on the critical path
    /// and the task at the end of its chain (outside the tree, maybe).
    struct HoldUp: Equatable, Sendable {
        let blockedId: String
        let holderId: String
        let isOutside: Bool
    }

    let rootId: String
    /// The root is the project itself, not a task.
    let isProjectRoot: Bool
    private(set) var nodes: [String: Node] = [:]
    /// Each card's sub-tasks, in the server's order: a tree, never a loop.
    private(set) var children: [String: [String]] = [:]
    private(set) var outside: [String: Node] = [:]

    /// `project` names the root when the payload is a project tree.
    static func build(_ payload: TaskTreePayload, project: (id: String, name: String)? = nil) -> TaskMap {
        var byId: [String: Node] = [:]
        var order: [String] = []
        for dto in payload.nodes where byId[dto.id] == nil {
            byId[dto.id] = Node(dto)
            order.append(dto.id)
        }
        let parents = Dictionary(payload.nodes.map { ($0.id, $0.parentId) }, uniquingKeysWith: { first, _ in first })

        let rootId: String
        let isProjectRoot: Bool
        if let id = payload.rootId, byId[id] != nil {
            rootId = id
            isProjectRoot = false
        } else {
            rootId = "project:\(project?.id ?? "root")"
            isProjectRoot = true
            var root = Node(id: rootId, identifier: nil, title: project?.name ?? "Project", status: "in_progress")
            root.isKey = true
            byId[rootId] = root
        }

        // Sub-tasks by parent, in the server's order; tops hang off the root,
        // key tasks first.
        var kids: [String: [String]] = [:]
        var tops: [String] = []
        for id in order where id != rootId {
            if let parent = parents[id] ?? nil, parent != id, byId[parent] != nil {
                kids[parent, default: []].append(id)
            } else {
                tops.append(id)
            }
        }
        let keys = (payload.keyTaskIds ?? []).filter { tops.contains($0) }
        kids[rootId, default: []].insert(contentsOf: keys + tops.filter { !keys.contains($0) }, at: 0)

        // Walk from the root, keeping each card once. Cards a parent loop cut
        // off from the root hang off the root.
        var map = TaskMap(rootId: rootId, isProjectRoot: isProjectRoot)
        var seen: Set<String> = [rootId]
        func walk(_ id: String) {
            var stack = [id]
            while let current = stack.popLast() {
                let fresh = (kids[current] ?? []).filter { seen.insert($0).inserted }
                if !fresh.isEmpty { map.children[current] = fresh }
                stack.append(contentsOf: fresh.reversed())
            }
        }
        walk(rootId)
        for id in order where !seen.contains(id) {
            seen.insert(id)
            map.children[rootId, default: []].append(id)
            walk(id)
        }
        map.nodes = byId
        for dto in payload.externalBlockers ?? [] where byId[dto.id] == nil { map.outside[dto.id] = Node(dto) }
        return map
    }

    func node(_ id: String) -> Node? { nodes[id] ?? outside[id] }

    /// Tasks only (not the project card), cancelled left out.
    var progress: Progress {
        var result = Progress()
        for node in nodes.values where !(isProjectRoot && node.id == rootId) {
            switch node.status {
            case "done": result.done += 1
            case "cancelled": break
            case "blocked": result.blocked += 1
            case "in_progress", "in_review": result.active += 1
            default: result.notStarted += 1
            }
        }
        return result
    }

    /// Every card in tree order (the root first, then depth first).
    var preorder: [String] {
        var out: [String] = []
        var stack = [rootId]
        while let id = stack.popLast() {
            out.append(id)
            stack.append(contentsOf: (children[id] ?? []).reversed())
        }
        return out
    }

    func depth(of id: String) -> Int {
        var depth = 0
        var parents: [String: String] = [:]
        for (parent, kids) in children { for kid in kids { parents[kid] = parent } }
        var current = id
        while let parent = parents[current] { depth += 1; current = parent }
        return depth
    }

    /// Sub-tasks on show: with finished work off, a finished card stays only
    /// while it holds open work. `hidden` counts what each card hides.
    func visibleChildren(showFinished: Bool) -> (children: [String: [String]], hidden: [String: Int]) {
        guard !showFinished else { return (children, [:]) }
        var open: [String: Bool] = [:]
        for id in preorder.reversed() {
            open[id] = !(nodes[id]?.isFinished ?? true) || (children[id] ?? []).contains { open[$0] == true }
        }
        var shown: [String: [String]] = [:]
        var hidden: [String: Int] = [:]
        for (id, kids) in children {
            let keep = kids.filter { open[$0] == true }
            if !keep.isEmpty { shown[id] = keep }
            if keep.count < kids.count { hidden[id] = kids.count - keep.count }
        }
        return (shown, hidden)
    }

    /// The chain that holds up the root: from the root, follow an open
    /// blocker when there is one, else the open sub-task whose branch holds
    /// blocked work, then the deepest. Each card at most once.
    var criticalPath: [String] {
        var score: [String: (blocked: Bool, depth: Int)] = [:]
        for id in preorder.reversed() {
            let open = (children[id] ?? []).filter { !(nodes[$0]?.isFinished ?? true) }
            score[id] = (
                (nodes[id]?.isBlocked ?? false) || open.contains { score[$0]?.blocked == true },
                1 + (open.compactMap { score[$0]?.depth }.max() ?? 0)
            )
        }
        var path = [rootId]
        var seen: Set<String> = [rootId]
        var current = rootId
        while true {
            let node = nodes[current]
            let blocker = node?.blockedBy.first { id in nodes[id].map { !$0.isFinished } == true && !seen.contains(id) }
            var next = blocker
            if next == nil {
                var best: (id: String, blocked: Bool, depth: Int)?
                for id in children[current] ?? [] where !(nodes[id]?.isFinished ?? true) && !seen.contains(id) {
                    let s = score[id] ?? (false, 1)
                    if best == nil || (s.blocked ? 1 : 0, s.depth) > (best!.blocked ? 1 : 0, best!.depth) { best = (id, s.blocked, s.depth) }
                }
                next = best?.id
            }
            guard let next else { break }
            path.append(next)
            seen.insert(next)
            current = next
        }
        return path
    }

    var holdUp: HoldUp? {
        let path = criticalPath
        guard let blocked = path.first(where: { nodes[$0]?.isBlocked == true }), let last = path.last, let end = nodes[last] else { return nil }
        if end.isBlocked, let outsideId = [end.rootBlockerId, end.terminalBlockerId].compactMap({ $0 }).first(where: { outside[$0] != nil })
            ?? end.blockedBy.first(where: { outside[$0] != nil }) {
            return HoldUp(blockedId: blocked, holderId: outsideId, isOutside: true)
        }
        return HoldUp(blockedId: blocked, holderId: last, isOutside: false)
    }

    /// Who the task waits on: whoever must unblock it, else whoever has it.
    func waitingOn(_ id: String, agentNames: [String: String], me: String) -> String? {
        guard let node = node(id) else { return nil }
        func person(_ userId: String) -> String { userId == me ? "you" : "a person" }
        switch node.unblockOwner {
        case .board: return "you"
        case let .agent(agent): return agentNames[agent] ?? "an agent"
        case let .user(user): return person(user)
        case nil: break
        }
        if let agent = node.agentId { return agentNames[agent] ?? "an agent" }
        if let user = node.userId { return person(user) }
        return nil
    }
}

/// Where each card sits: a tidy tree, the root on top and each card's
/// sub-tasks in a row below it. Up to `maxStack` sub-tasks that have none of
/// their own stack in a column instead, so a phone-wide map stays narrow. A row wider than
/// `maxRowWidth` wraps onto more rows, fed by a line down its left, so a
/// project with many tasks grows down instead of into a sliver. Cards keep
/// their size and gaps; no two overlap, and the same tree always lays out
/// the same way.
struct TaskMapLayout: Equatable, Sendable {
    struct Edge: Equatable, Sendable {
        let from: String
        let to: String
        /// The child sits in a stacked column: the line runs down its left.
        let stacked: Bool
        /// A wrapped row's line: the bends between the parent and the child.
        var via: [CGPoint] = []
    }

    static let card = CGSize(width: 200, height: 96)
    static let gapX: CGFloat = 28
    static let gapY: CGFloat = 56
    static let stackGap: CGFloat = 14
    static let stackInset: CGFloat = 28
    /// More sub-tasks than this wrap in rows instead of one tall column.
    static let maxStack = 8
    /// Four cards side by side; a wider row wraps.
    static let maxRowWidth: CGFloat = card.width * 4 + gapX * 3

    var frames: [String: CGRect] = [:]
    /// Each card's branch, itself and everything under it.
    var boxes: [String: CGRect] = [:]
    var edges: [Edge] = []
    var size: CGSize = .zero

    static func make(root: String, children: [String: [String]]) -> TaskMapLayout {
        var layout = TaskMapLayout()
        var sizes: [String: CGSize] = [:]
        var rowsOf: [String: [[String]]] = [:]
        func isStack(_ id: String) -> Bool {
            let kids = children[id] ?? []
            return (2 ... maxStack).contains(kids.count) && kids.allSatisfy { (children[$0] ?? []).isEmpty }
        }
        func rowWidth(_ row: [String]) -> CGFloat {
            row.map { sizes[$0]?.width ?? 0 }.reduce(0, +) + gapX * CGFloat(max(0, row.count - 1))
        }
        func measure(_ id: String) -> CGSize {
            if let known = sizes[id] { return known }
            let kids = children[id] ?? []
            let size: CGSize
            if kids.isEmpty {
                size = card
            } else if isStack(id) {
                let n = CGFloat(kids.count)
                size = CGSize(width: card.width + stackInset, height: card.height + gapY * 0.5 + n * card.height + (n - 1) * stackGap)
            } else {
                // Fill each row up to the limit, at least one branch a row.
                var rows: [[String]] = []
                var width: CGFloat = 0
                for kid in kids {
                    let kidWidth = measure(kid).width
                    if rows.isEmpty || width + gapX + kidWidth > maxRowWidth {
                        rows.append([kid])
                        width = kidWidth
                    } else {
                        rows[rows.count - 1].append(kid)
                        width += gapX + kidWidth
                    }
                }
                rowsOf[id] = rows
                let inset = rows.count > 1 ? stackInset : 0
                let widest = rows.map(rowWidth).max() ?? 0
                let heights = rows.map { row in row.map { measure($0).height }.max() ?? 0 }
                size = CGSize(width: max(card.width, inset + widest),
                              height: card.height + heights.map { gapY + $0 }.reduce(0, +))
            }
            sizes[id] = size
            return size
        }
        func place(_ id: String, at origin: CGPoint) {
            let size = measure(id)
            let kids = children[id] ?? []
            layout.boxes[id] = CGRect(origin: origin, size: size)
            if isStack(id) {
                layout.frames[id] = CGRect(origin: origin, size: card)
                var y = origin.y + card.height + gapY * 0.5
                for kid in kids {
                    place(kid, at: CGPoint(x: origin.x + stackInset, y: y))
                    layout.edges.append(Edge(from: id, to: kid, stacked: true))
                    y += card.height + stackGap
                }
            } else {
                let frame = CGRect(origin: CGPoint(x: origin.x + (size.width - card.width) / 2, y: origin.y), size: card)
                layout.frames[id] = frame
                let rows = rowsOf[id] ?? []
                let inset = rows.count > 1 ? stackInset : 0
                let trunk = origin.x + stackInset / 2
                let firstBus = frame.maxY + gapY / 2
                var y = frame.maxY + gapY
                for (index, row) in rows.enumerated() {
                    var x = origin.x + inset + (size.width - inset - rowWidth(row)) / 2
                    for kid in row {
                        place(kid, at: CGPoint(x: x, y: y))
                        var edge = Edge(from: id, to: kid, stacked: false)
                        if index > 0, let to = layout.frames[kid] {
                            // Down the left, along this row's gap, then down to the card.
                            let bus = y - gapY / 2
                            edge.via = [CGPoint(x: frame.midX, y: firstBus), CGPoint(x: trunk, y: firstBus),
                                        CGPoint(x: trunk, y: bus), CGPoint(x: to.midX, y: bus)]
                        }
                        layout.edges.append(edge)
                        x += measure(kid).width + gapX
                    }
                    y += (row.map { measure($0).height }.max() ?? 0) + gapY
                }
            }
        }
        place(root, at: .zero)
        layout.size = measure(root)
        return layout
    }
}
