import Foundation
import Observation

// Focus sessions: John's own threads with the lead, one goal each, inside a
// project. On the server a session is a plain task: made by John at the top
// of the project and assigned to the lead. Its comments are the chat (a board
// comment wakes the assignee), and its sub-tasks' work products, documents
// and files are its deliverables. Everything else in the project is the
// background agents' work, folded away until John asks to see it.

/// One session as its row shows it.
struct FocusSession: Equatable, Identifiable, Sendable {
    var task: TaskItem
    var lastMessage: String? = nil
    var lastMessageFromMe = false
    var lastMessageAt: Date? = nil
    var deliverables = 0
    /// How far the tasks it set off have come; nil when it has none.
    var progress: SessionProgress? = nil

    var id: String { task.id }
    var isUnread: Bool { task.isUnreadForMe ?? false }
    /// The session, or one of its tasks, that an agent is on right now.
    var workingTask: TaskItem? { task.executionRunId != nil ? task : progress?.working }
    var isWorking: Bool { workingTask != nil }
    var isDone: Bool { task.isFinished }
    var activityAt: Date { max(lastMessageAt ?? .distantPast, task.activityAt) }

    /// "You: …" for John's own last word, the reply as it is otherwise.
    var preview: String? {
        guard let text = lastMessage.map({ LockText.oneLine(CatchUp.plainText($0)) }), !text.isEmpty else { return nil }
        return lastMessageFromMe ? "You: \(text)" : text
    }
}

/// How Bring in links a task to the session.
enum BringInLink: String, CaseIterable, Identifiable, Sendable {
    /// The task becomes part of the session (its sub-task).
    case subtask
    /// The session waits on the task (it blocks the session).
    case blocker

    var id: String { rawValue }

    var label: String {
        switch self {
        case .subtask: "Make it part of this session"
        case .blocker: "This session waits on it"
        }
    }

    func note(for task: TaskItem) -> String {
        let name = [task.identifier, "“\(task.title)”"].compactMap { $0 }.joined(separator: " ")
        switch self {
        case .subtask: return "I brought \(name) into this session as a sub-task. Please take it into account here."
        case .blocker: return "I brought \(name) into this session: this session now waits on it. Please take it into account here."
        }
    }
}

enum ProjectFocus {
    /// A session: a top-level task the reader made in the project (not one an
    /// agent, a routine or the system made). The first conversation with a new company's lead is one too.
    static func isSession(_ task: TaskItem, me: String) -> Bool {
        task.parentId == nil && task.createdByUserId == me && ["manual", "onboarding_first_task"].contains(task.originKind ?? "manual")
    }

    /// A link to `task` opens it as a session in its project, not as the task screen.
    static func opensAsSession(_ task: TaskItem, me: String) -> Bool {
        task.projectId != nil && isSession(task, me: me)
    }

    /// The projects a new session can go in: pinned first, then active ones,
    /// each by name. Archived, completed and cancelled projects stay out unless pinned.
    static func projectChoices(_ projects: [WSLink<WSProject>], pinned: Set<String>) -> [WSLink<WSProject>] {
        let live = projects.filter { $0.item.archivedAt == nil }
        func byName(_ list: [WSLink<WSProject>]) -> [WSLink<WSProject>] {
            list.sorted { $0.item.name.localizedCaseInsensitiveCompare($1.item.name) == .orderedAscending }
        }
        let first = byName(live.filter { pinned.contains($0.id) })
        let rest = byName(live.filter { !pinned.contains($0.id) && !["completed", "cancelled"].contains($0.item.status ?? "") })
        return first + rest
    }

    /// Open sessions first, each part newest activity first.
    static func ordered(_ sessions: [FocusSession]) -> [FocusSession] {
        sessions.sorted { a, b in
            if a.isDone != b.isDone { return !a.isDone }
            if a.activityAt != b.activityAt { return a.activityAt > b.activityAt }
            return a.id < b.id
        }
    }

    /// A task's sub-tasks all the way down; a loop in the parents never hangs.
    static func descendants(of id: String, in tasks: [TaskItem]) -> [TaskItem] {
        let kids = Dictionary(grouping: tasks.filter { $0.parentId != nil }, by: { $0.parentId! })
        var seen: Set<String> = [id]
        var out: [TaskItem] = []
        var stack = [id]
        while let current = stack.popLast() {
            for kid in kids[current] ?? [] where seen.insert(kid.id).inserted {
                out.append(kid)
                stack.append(kid.id)
            }
        }
        return out
    }

    /// Each session's deliverable count: its own and its sub-tasks', from the rows loaded.
    static func withDeliverableCounts(_ sessions: [FocusSession], deliverables: [WSDeliverable], tasks: [TaskItem]) -> [FocusSession] {
        let byTask = Dictionary(grouping: deliverables.compactMap(\.issue?.id), by: { $0 }).mapValues(\.count)
        return sessions.map { row in
            var row = row
            row.deliverables = ([row.id] + descendants(of: row.id, in: tasks).map(\.id)).reduce(0) { $0 + (byTask[$1] ?? 0) }
            return row
        }
    }

    /// The agents' own work: every task that is not one of the reader's sessions.
    static func background(_ tasks: [TaskItem], me: String) -> [TaskItem] {
        tasks.filter { !isSession($0, me: me) }
    }

    /// Background tasks still going (the folded section's count).
    static func backgroundCount(_ tasks: [TaskItem], me: String) -> Int {
        background(tasks, me: me).filter { !$0.isFinished }.count
    }

    /// A session's title from what John typed: its first line, at most 80 characters.
    static func title(from text: String) -> String {
        let line = text.split(whereSeparator: \.isNewline).first.map(String.init)?
            .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard line.count > 80 else { return line }
        let cut = line.prefix(79)
        let words = cut.range(of: " ", options: .backwards).map { cut[..<$0.lowerBound] } ?? cut
        return words.trimmingCharacters(in: .whitespaces) + "…"
    }

    /// The card is about one of `ids`: its task, or a question asked on one.
    static func touches(_ decision: CompanyDecision, _ ids: Set<String>) -> Bool {
        if let task = decision.card.task?.id, ids.contains(task) { return true }
        return (decision.card.items ?? []).contains { item in
            item.relatedIssue.map { ids.contains($0.id) } == true || item.subject.metadata?.issueId.map(ids.contains) == true
        }
    }

    /// The cards that need John in this project only.
    static func decisions(_ all: [CompanyDecision], company: String, taskIds: Set<String>) -> [CompanyDecision] {
        all.filter { $0.company.id == company && $0.card.atDesk == nil && touches($0, taskIds) }
    }

    /// The tasks Bring in offers: the project's others, open first, newest first.
    static func bringInCandidates(_ tasks: [TaskItem], session: String) -> [TaskItem] {
        let mine = Set([session] + descendants(of: session, in: tasks).map(\.id))
        return tasks.filter { !mine.contains($0.id) }.sorted { a, b in
            if a.isFinished != b.isFinished { return !a.isFinished }
            return a.activityAt > b.activityAt
        }
    }
}

extension GSAMClient {
    /// A new focus session: the task in the project, handed to the lead and
    /// titled from John's words. The words themselves go as its first message
    /// (`postComment`), which is what wakes the lead.
    func createFocusTask(companyId: String, projectId: String, leadId: String, text: String) async throws -> CreatedIssue {
        try await createTask(companyId: companyId, title: ProjectFocus.title(from: text), description: nil,
                             assigneeAgentId: leadId, projectId: projectId, idempotencyKey: UUID().uuidString)
    }

    /// Starts a session: the task, then John's words as its first message.
    /// Answers the task as far as the app knows it, and whether the words went.
    func startFocusSession(companyId: String, projectId: String, leadId: String, me: String, text: String) async throws -> (task: TaskItem, sent: Bool) {
        let created = try await createFocusTask(companyId: companyId, projectId: projectId, leadId: leadId, text: text)
        var task = TaskItem.stub(id: created.id, companyId: companyId, identifier: created.identifier,
                                 title: created.title, status: "todo", agentId: leadId)
        task.projectId = projectId
        task.createdByUserId = me
        let sent = (try? await postComment(issueId: created.id, body: text, clientRequestId: UUID().uuidString)) != nil
        return (task, sent)
    }

    /// The reader's open hand-made tasks, newest first: their sessions and a
    /// few others for the caller to filter out. The server has no "created by"
    /// filter; "touched by me" covers every task the reader made.
    func sessionCandidates(companyId: String, limit: Int = 50) async throws -> [TaskItem] {
        func open(_ kind: String) async throws -> [TaskItem] {
            try await send("GET", "/api/companies/\(companyId)/issues", query: [
                "view": "compact", "status": TaskItem.openStatuses.joined(separator: ","), "touchedByUserId": "me",
                "originKind": kind, "sortField": "updated", "sortDir": "desc", "limit": String(limit),
            ])
        }
        let mine = try await open("manual")
        // A new company's first conversation is a kind of its own, and the server takes one kind at a time.
        guard mine.count < 3 else { return mine }
        let first = "onboarding_first_task"
        return mine + ((try? await open(first)) ?? []).filter { $0.originKind == first }
    }

    /// The tasks a task waits on now (`blockedBy` on the full task).
    func blockerIds(issueId: String) async throws -> [String] {
        struct Full: Decodable {
            struct Ref: Decodable { let id: String }
            let blockedBy: [Ref]?
        }
        let full: Full = try await send("GET", "/api/issues/\(issueId)")
        return full.blockedBy?.map(\.id) ?? []
    }

    /// Links `task` to the session, then tells the lead in the thread.
    func bringIn(_ task: TaskItem, to sessionId: String, as link: BringInLink) async throws {
        switch link {
        case .subtask:
            try await updateTask(id: task.id, fields: ["parentId": .string(sessionId)])
        case .blocker:
            // The server replaces the whole list: keep what it waits on already.
            let current = try await blockerIds(issueId: sessionId)
            let ids = current.contains(task.id) ? current : current + [task.id]
            try await updateTask(id: sessionId, fields: ["blockedByIssueIds": .array(ids.map(JSONValue.string))])
        }
        _ = try await postComment(issueId: sessionId, body: link.note(for: task), clientRequestId: UUID().uuidString)
    }
}

extension GSAMClient {
    /// Every task under `id`, all the way down.
    func tasksUnder(_ id: String, companyId: String) async throws -> [TaskItem] {
        let found: [TaskItem] = try await send("GET", "/api/companies/\(companyId)/issues", query: ["view": "compact", "descendantOf": id, "sortField": "updated", "sortDir": "desc", "limit": "500"])
        // An older server answers with every task.
        return ProjectFocus.descendants(of: id, in: found)
    }
}

/// How far the tasks a session set off have come, in one line.
struct SessionProgress: Equatable, Sendable {
    let done: Int
    let total: Int
    let now: String
    /// The first of them an agent is on.
    let working: TaskItem?

    init?(_ tasks: [TaskItem], names: (String) -> String? = { _ in nil }) {
        let live = tasks.filter { $0.status != "cancelled" }
        guard !live.isEmpty else { return nil }
        total = live.count
        done = live.count { $0.status == "done" }
        working = live.first { $0.executionRunId != nil && !$0.isFinished }
        if let task = working {
            now = "\(task.assigneeAgentId.flatMap(names) ?? "An agent") is on “\(task.title)”"
        } else if let task = live.first(where: { $0.status == "blocked" }) {
            now = "“\(task.title)” is blocked"
        } else if let task = live.first(where: { $0.status == "in_review" }) {
            now = "“\(task.title)” is in review"
        } else if let task = live.first(where: { !$0.isFinished }) {
            now = "Next: \(task.title)"
        } else {
            now = "All done"
        }
    }

    var isAllDone: Bool { done == total }
    var count: String { "\(done) of \(total) done" }
}

/// A session asked for from outside its project (a push, a link, Today,
/// Search): Projects opens its project, then the session. `draft` goes in
/// the composer (a first message that did not send).
struct SessionLink: Hashable {
    var task: TaskItem
    var draft = ""
}

/// What opens a session: the session's task with its project and what the
/// project page already knows (the lead, the tasks, names), so it loads nothing twice.
struct FocusRoute: Hashable, Identifiable {
    let project: WSLink<WSProject>
    let session: TaskItem
    let leadId: String?
    let leadAvatar: String?
    let names: [String: String]
    /// The project's tasks when it opened: its sub-tasks and what Bring in offers.
    let tasks: [TaskItem]
    /// Goes in the composer (a first message that did not send).
    var draft: String = ""

    var id: String { session.id }
    static func == (lhs: FocusRoute, rhs: FocusRoute) -> Bool { lhs.session.id == rhs.session.id && lhs.draft == rhs.draft }
    func hash(into hasher: inout Hasher) { hasher.combine(session.id) }

    /// The session and every sub-task under it.
    var scope: Set<String> { Set([session.id] + ProjectFocus.descendants(of: session.id, in: tasks).map(\.id)) }

    var conversation: Conversation {
        Conversation(
            id: "focus:\(session.id)", kind: .agent, company: project.company, name: session.title,
            agentId: leadId, issueId: session.id, lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false,
            unreadCount: 0, muted: false, names: names, avatarPath: leadAvatar, isWorking: session.executionRunId != nil,
            projectName: project.item.name, scopeTaskIds: scope
        )
    }
}

/// A session's own screen state beside its chat: status, the tasks it set off, what they made, Bring in.
@MainActor
@Observable
final class FocusSessionModel {
    private(set) var session: TaskItem
    private(set) var deliverables: [UpcomingDeliverable] = []
    private(set) var deliverablesLoading = true
    private(set) var deliverablesProblem: String?
    var actionError: String?
    /// A task just brought in, for the confirmation line.
    private(set) var broughtIn: String?
    /// Every task under the session: what the project knew on opening, then as the server has them.
    private(set) var work: [TaskItem]
    private(set) var agents: [String: Agent] = [:]
    /// Tasks whose deliverables are still to load.
    @ObservationIgnored private var stale: Set<String>
    @ObservationIgnored var refreshInterval: Duration = .seconds(20)

    @ObservationIgnored let route: FocusRoute
    @ObservationIgnored let appSession: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(route: FocusRoute, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.route = route
        self.session = route.session
        work = Self.inOrder(ProjectFocus.descendants(of: route.session.id, in: route.tasks))
        stale = route.scope
        appSession = session
        self.onSessionEnded = onSessionEnded
    }

    var isDone: Bool { session.isFinished }
    /// The session and every task under it.
    var scope: Set<String> { Set([session.id] + work.map(\.id)) }
    var progress: SessionProgress? { SessionProgress(work) { agents[$0]?.name ?? route.names[$0] } }
    var workRows: [TaskRow] {
        work.map { TaskRow(company: route.project.company, task: $0, agent: $0.assigneeAgentId.flatMap { agents[$0] }, names: route.names) }
    }

    /// Open ones first, each part in the order they were made.
    private static func inOrder(_ tasks: [TaskItem]) -> [TaskItem] {
        tasks.sorted { a, b in
            if a.isFinished != b.isFinished { return !a.isFinished }
            return (a.identifier ?? a.id).localizedStandardCompare(b.identifier ?? b.id) == .orderedAscending
        }
    }

    /// Keeps the tasks and what they made up to date while the session is open.
    func watch() async {
        await loadDeliverables()
        while !Task.isCancelled {
            await refreshWork()
            do { try await Task.sleep(for: refreshInterval) } catch { return }
        }
    }

    /// The tasks as they are now, then the deliverables of those that changed.
    /// `heard`: the session has a new message, so it may have a new file too.
    /// A failure keeps what is there; the chat says when the server is out of reach.
    func refreshWork(heard: Bool = false) async {
        guard let fresh = try? await appSession.client.tasksUnder(session.id, companyId: route.project.company.id) else { return }
        let before = Dictionary(work.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        stale.formUnion(fresh.filter { before[$0.id] != $0 }.map(\.id))
        if heard { stale.insert(session.id) }
        work = Self.inOrder(fresh)
        FollowedPlan.note(session, progress: progress, prefix: route.project.company.issuePrefix, opened: true)
        await loadAgents()
        await loadDeliverables()
    }

    /// Who works on them. An agent hired since the saved list was made is asked for once.
    private func loadAgents() async {
        let ids = Set(work.compactMap(\.assigneeAgentId))
        guard !ids.isSubset(of: agents.keys) else { return }
        let client = appSession.client, company = route.project.company.id
        func load() async {
            for agent in (try? await client.agents(companyId: company)) ?? [] { agents[agent.id] = agent }
        }
        await load()
        let unknown = ids.subtracting(agents.keys).subtracting(asked)
        guard !unknown.isEmpty else { return }
        asked.formUnion(unknown)
        client.agentsStore.clear()
        await load()
    }
    @ObservationIgnored private var asked: Set<String> = []
    var candidates: [TaskItem] { ProjectFocus.bringInCandidates(route.tasks, session: session.id) }

    /// The session's deliverables and its sub-tasks', newest first. Only the
    /// tasks that changed load again; one that fails keeps what it had.
    func loadDeliverables() async {
        let scope = self.scope
        let sources = ([session] + work).filter { stale.contains($0.id) }
        guard !sources.isEmpty else { return }
        let ids = Set(sources.map(\.id))
        let result = await ProjectDeliverables.load(sources, session: appSession, onSessionEnded: onSessionEnded)
        guard !Task.isCancelled else { return }
        let fresh = Set(result.entries.map(\.id))
        let kept = deliverables.filter {
            scope.contains($0.task.id) && !fresh.contains($0.id) && (result.problem != nil || !ids.contains($0.task.id))
        }
        deliverables = (kept + result.entries).sorted { ($0.item.date ?? .distantPast) > ($1.item.date ?? .distantPast) }
        deliverablesProblem = result.problem
        if result.problem == nil { stale.subtract(ids) }
        deliverablesLoading = false
    }

    /// Open or Done at once; a refusal puts it back and says why.
    func setDone(_ done: Bool) async {
        guard done != isDone else { return }
        let before = session.status
        let status = done ? "done" : "todo"
        session = session.with(status: status)
        do {
            try await appSession.client.setTaskStatus(id: session.id, status: status)
            if done { FollowedPlan.forget(session.id) }
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            session = session.with(status: before)
            actionError = "Could not mark the session \(done ? "done" : "open"). \(error.localizedDescription)"
        }
    }

    /// True once linked and the lead is told.
    @discardableResult
    func bringIn(_ task: TaskItem, as link: BringInLink) async -> Bool {
        do {
            try await appSession.client.bringIn(task, to: session.id, as: link)
            broughtIn = task.title
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            actionError = "Could not bring in “\(task.title)”. \(error.localizedDescription)"
        }
        return false
    }
}
