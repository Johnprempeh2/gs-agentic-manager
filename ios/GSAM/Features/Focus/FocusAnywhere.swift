import SwiftUI

// Focus sessions from outside their project: "Pick up where you left off"
// on Today, a new session from Today or Search, and sessions in Search.
// Every one of them opens through `NotificationRouter.openSession`, so a
// session always shows inside Projects, on its project.

extension FocusSession {
    /// The row with `comment` as its last word (a deleted one leaves it as it was).
    func with(latest comment: ChatComment?, me: String) -> FocusSession {
        guard let comment, comment.deletedAt == nil else { return self }
        var row = self
        row.lastMessage = comment.body
        row.lastMessageAt = comment.createdAt
        row.lastMessageFromMe = comment.authorType == "user" && comment.authorUserId == me
        return row
    }
}

extension ProjectFocus {
    /// Each session's newest comment, one call each; a failure leaves it out.
    static func latestComments(_ ids: [String], client: GSAMClient) async -> [String: ChatComment] {
        await withTaskGroup(of: (String, ChatComment?).self) { group in
            for id in ids { group.addTask { (id, try? await client.comments(issueId: id, limit: 1).first) } }
            var out: [String: ChatComment] = [:]
            for await (id, comment) in group { if let comment { out[id] = comment } }
            return out
        }
    }

    /// How far each session's tasks have come, one call each; a failure leaves it out.
    static func progress(_ sessions: [TaskItem], client: GSAMClient) async -> [String: SessionProgress] {
        await withTaskGroup(of: (String, SessionProgress?).self) { group in
            for task in sessions {
                group.addTask { (task.id, (try? await client.tasksUnder(task.id, companyId: task.companyId)).flatMap { SessionProgress($0) }) }
            }
            var out: [String: SessionProgress] = [:]
            for await (id, progress) in group { if let progress { out[id] = progress } }
            return out
        }
    }
}

// MARK: Pick up where you left off

/// John's open sessions across his companies, newest activity first. Per
/// company: one tasks query (open, hand-made, touched by him), then the
/// projects only if any of them is a session; previews and progress for the first three.
@MainActor
@Observable
final class PickUpModel: FreshLoading {
    struct Row: Identifiable, Equatable {
        var session: FocusSession
        let project: WSLink<WSProject>
        var id: String { session.id }
    }

    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    /// Every open session in a live project, newest first; Search looks through these.
    private(set) var all: [Row] = []
    private(set) var loaded = false
    @ObservationIgnored private let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// The card's rows: open ones only, newest first, three at most.
    var shown: [Row] { Self.pickUp(all) }

    /// The card's rows with starred projects' sessions first.
    // ponytail: reorders within the three newest, which have previews; a pinned
    // fourth-newest stays off the card. Widen when previews load for more.
    func shown(pinned: Set<String>) -> [Row] {
        DeskFilter.pinnedFirst(shown, starred: pinned) { $0.project.item.id }
    }

    nonisolated static func pickUp(_ rows: [Row], limit: Int = 3) -> [Row] {
        Array(ordered(rows.filter { !$0.session.isDone }).prefix(limit))
    }

    nonisolated static func ordered(_ rows: [Row]) -> [Row] {
        rows.sorted { a, b in
            a.session.activityAt != b.session.activityAt ? a.session.activityAt > b.session.activityAt : a.id < b.id
        }
    }

    func load() async {
        let client = session.client
        let me = session.account.userId
        var found: [Row] = []
        do {
            try await withThrowingTaskGroup(of: [Row].self) { group in
                for company in session.companies {
                    group.addTask {
                        // A company that cannot answer adds nothing: the card only ever shows what loaded.
                        let tasks: [TaskItem]
                        do { tasks = try await client.sessionCandidates(companyId: company.id) }
                        catch GSAMError.signedOut { throw GSAMError.signedOut }
                        catch { return [] }
                        let sessions = tasks.filter { !$0.isFinished && ProjectFocus.opensAsSession($0, me: me) }
                        guard !sessions.isEmpty, let projects = try? await client.wsProjects(companyId: company.id) else { return [] }
                        let live = Dictionary(projects.filter { $0.archivedAt == nil }.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                        return sessions.compactMap { task in
                            task.projectId.flatMap { live[$0] }.map { Row(session: FocusSession(task: task), project: WSLink(company: company, item: $0)) }
                        }
                    }
                }
                for try await rows in group { found += rows }
            }
        } catch GSAMError.signedOut {
            onSessionEnded()
            return
        } catch {}
        if SavedAnswers.only, found.isEmpty { return }
        var rows = Self.ordered(found)
        let top = Self.pickUp(rows)
        async let comments = ProjectFocus.latestComments(top.map(\.id), client: client)
        async let work = ProjectFocus.progress(top.map(\.session.task), client: client)
        let (latest, progress) = await (comments, work)
        rows = rows.map { row in
            var row = row
            row.session = row.session.with(latest: latest[row.id], me: me)
            row.session.progress = progress[row.id]
            return row
        }
        all = Self.ordered(rows)
        // The Lock Screen never goes back to a saved count.
        for row in shown where row.session.progress != nil && !SavedAnswers.only {
            FollowedPlan.note(row.session.task, progress: row.session.progress, prefix: row.project.company.issuePrefix, opened: false)
        }
        loaded = true
        freshness.mark()
    }

    /// Opening a session reads it.
    func markRead(_ id: String) {
        guard let index = all.firstIndex(where: { $0.id == id }) else { return }
        all[index].session.task.isUnreadForMe = false
    }
}

/// Today's card: John's 1–3 latest open sessions and New session. Hidden
/// (by its caller) when he has none.
struct PickUpCard: View {
    let model: PickUpModel
    /// The lead's name on a session, for "Everest is working…".
    let leadName: (TaskItem) -> String
    /// Starred projects, whose sessions come first.
    var pinned: Set<String> = []
    /// A session shown elsewhere (Today's hero), left off here.
    var excluding: String?
    let open: (PickUpModel.Row) -> Void
    let newSession: () -> Void

    var body: some View {
        let shown = model.shown(pinned: pinned).filter { $0.id != excluding }
        VStack(alignment: .leading, spacing: GS.Space.s) {
            GSSectionHeader("Pick up where you left off", actionTitle: "New session", action: newSession)
                .accessibilityHint("New session starts a focus session with your lead")
            VStack(spacing: 0) {
                ForEach(shown) { row in
                    Button { open(row) } label: {
                        FocusSessionRow(session: row.session, leadName: leadName(row.session.workingTask ?? row.session.task), project: row.project.item)
                            .padding(.horizontal, GS.Space.l)
                            .padding(.vertical, GS.Space.s)
                            .frame(minHeight: GS.Size.row).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    if row.id != shown.last?.id { Divider().overlay(GS.border).padding(.leading, 66) }
                }
            }
            .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).strokeBorder(GS.border))
        }
    }
}

/// A project's name on its colour, small.
struct ProjectChip: View {
    let project: WSProject

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(Color(projectHex: project.color)).frame(width: 7, height: 7)
            Text(project.name)
                .font(GS.font(.caption2, .semibold))
                .foregroundStyle(GS.foreground)
                .lineLimit(1)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(Capsule().fill(GS.background))
        .overlay(Capsule().strokeBorder(GS.border))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Project: \(project.name)")
    }
}

// MARK: New focus session

/// The New focus session sheet: John's words and a project, pinned
/// projects first, then active ones, on the latest session's project.
@MainActor
@Observable
final class NewSessionModel {
    var text = ""
    var projectId: String?
    private(set) var choices: [WSLink<WSProject>] = []
    private(set) var pinned: Set<String> = []
    private(set) var loading = true
    private(set) var creating = false
    var failure: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let preferredProjectId: String?
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, preferredProjectId: String?, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.preferredProjectId = preferredProjectId
        self.onSessionEnded = onSessionEnded
    }

    var project: WSLink<WSProject>? { choices.first { $0.id == projectId } }

    /// What Create still waits on.
    var problem: String? {
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Say what you want to get done." }
        return project == nil ? "Pick a project." : nil
    }

    func load() async {
        let client = session.client
        let perCompany = await withTaskGroup(of: (Int, [WSLink<WSProject>], [String]).self) { group in
            for (index, company) in session.companies.enumerated() {
                group.addTask {
                    async let projects = try? client.wsProjects(companyId: company.id)
                    async let marks = try? client.projectMemberships(companyId: company.id)
                    let (list, stars) = await (projects, marks)
                    return (index, (list ?? []).map { WSLink(company: company, item: $0) }, stars?.starredProjectIds ?? [])
                }
            }
            var out: [(Int, [WSLink<WSProject>], [String])] = []
            for await result in group { out.append(result) }
            return out.sorted { $0.0 < $1.0 }
        }
        pinned = Set(perCompany.flatMap(\.2))
        choices = ProjectFocus.projectChoices(perCompany.flatMap(\.1), pinned: pinned)
        if project == nil { projectId = (choices.first { $0.id == preferredProjectId } ?? choices.first)?.id }
        loading = false
    }

    /// Makes the session in the picked project, handed to that company's lead,
    /// and answers what opens it. A first message that failed goes back in its composer.
    func start() async -> SessionLink? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard problem == nil, let project, !creating else { return nil }
        creating = true
        defer { creating = false }
        let client = session.client
        do {
            let agents = try await client.agents(companyId: project.company.id)
            guard let lead = agents.lead(preferring: project.company.defaultChatAgentId) else {
                failure = "\(project.company.name) has no lead agent to work with yet."
                return nil
            }
            let (task, sent) = try await client.startFocusSession(
                companyId: project.company.id, projectId: project.id, leadId: lead.id, me: session.account.userId, text: words)
            failure = nil
            return SessionLink(task: task, draft: sent ? "" : words)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            failure = "Could not start the session. \(error.localizedDescription)"
        }
        return nil
    }
}

struct NewSessionSheet: View {
    let onStarted: (SessionLink) -> Void
    @State private var model: NewSessionModel
    @FocusState private var focused: Bool

    init(session: Session, preferredProjectId: String?, text: String = "", onSessionEnded: @escaping @MainActor () -> Void = {},
         onStarted: @escaping (SessionLink) -> Void) {
        self.onStarted = onStarted
        let model = NewSessionModel(session: session, preferredProjectId: preferredProjectId, onSessionEnded: onSessionEnded)
        model.text = text
        _model = State(initialValue: model)
    }

    var body: some View {
        CreateSheet(title: "New focus session", problem: model.problem, failure: model.failure, saving: model.creating, unsaved: CancelButton.typed(model.text)) {
            if let link = await model.start() { onStarted(link) }
        } fields: {
            SettingsSection {
                TextField("What do you want to get done?", text: $model.text, axis: .vertical)
                    .font(GS.font(.body, .semibold))
                    .lineLimit(2 ... 6)
                    .focused($focused)
                    .accessibilityLabel("What you want to get done")
            } footer: {
                Text("Your lead starts on it. The thread stays yours, with what it makes.")
            }
            SettingsSection("Project") {
                if model.loading {
                    ProgressView().frame(maxWidth: .infinity, minHeight: 44)
                } else if model.choices.isEmpty {
                    Text("No projects yet. Make one in Projects first.")
                        .foregroundStyle(GS.mutedForeground)
                }
                ForEach(model.choices) { choice in
                    projectRow(choice)
                }
            }
        }
        .task { await model.load() }
        .onAppear { focused = model.text.isEmpty }
    }

    private func projectRow(_ choice: WSLink<WSProject>) -> some View {
        let selected = choice.id == model.projectId
        return Button { model.projectId = choice.id } label: {
            HStack(spacing: 10) {
                Circle().fill(Color(projectHex: choice.item.color)).frame(width: 10, height: 10)
                VStack(alignment: .leading, spacing: 1) {
                    Text(choice.item.name)
                        .font(GS.font(.body, selected ? .semibold : .regular))
                        .foregroundStyle(GS.foreground)
                    if model.session.companies.count > 1 {
                        Text(choice.company.name).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    }
                }
                if model.pinned.contains(choice.id) {
                    Image(systemName: "pin.fill")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(GS.primary)
                        .accessibilityLabel("Pinned")
                }
                Spacer(minLength: 0)
                if selected {
                    Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(GS.primary)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
