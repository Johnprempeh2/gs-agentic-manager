import SwiftUI

/// A project led by John's own work: his focus sessions, what they have made,
/// what needs him, and, folded away, the agents' background tasks.
@MainActor
@Observable
final class ProjectModel {
    private(set) var state: LoadState<[TaskRow]> = .loading
    private(set) var agents: [Agent] = []
    /// Every task of the project, as loaded.
    private(set) var tasks: [TaskItem] = []
    private(set) var sessions: [FocusSession] = []
    /// Every deliverable of the project, finished work included, newest first.
    let deliverables: DeliverablesFeed
    /// This project's cards, through the chat's decision path (Undo, Face ID, sheets).
    private(set) var needsYou: ChatActionsModel?
    private(set) var creating = false
    var actionError: String?

    @ObservationIgnored let link: WSLink<WSProject>
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(link: WSLink<WSProject>, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
        deliverables = DeliverablesFeed(session: session, companies: [link.company], projectId: link.item.id, onSessionEnded: onSessionEnded)
    }

    private var me: String { session.account.userId }

    var rows: [TaskRow] {
        guard case let .loaded(rows) = state else { return [] }
        return rows
    }

    /// The agents' tasks: everything but John's sessions.
    var backgroundRows: [TaskRow] { rows.filter { !ProjectFocus.isSession($0.task, me: me) } }
    var backgroundCount: Int { ProjectFocus.backgroundCount(tasks, me: me) }

    var names: [String: String] {
        var names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        names[session.account.userId] = session.account.user?.name ?? "You"
        return names
    }

    /// Who sessions start with: the company's lead, found by role.
    var lead: Agent? { agents.lead(preferring: link.company.defaultChatAgentId) }

    /// Done over total from the tasks once loaded, else the list's counts.
    var progress: TaskMap.Progress {
        guard case .loaded = state else {
            let total = link.item.taskCount ?? 0
            let done = link.item.doneTaskCount ?? 0
            return TaskMap.Progress(done: done, active: 0, blocked: 0, notStarted: max(0, total - done))
        }
        var result = TaskMap.Progress()
        for row in rows {
            switch row.task.status {
            case "done": result.done += 1
            case "cancelled": break
            case "blocked": result.blocked += 1
            case "in_progress", "in_review": result.active += 1
            default: result.notStarted += 1
            }
        }
        return result
    }

    static let statusOrder = ["in_progress", "in_review", "blocked", "todo", "backlog", "done", "cancelled"]

    /// Background tasks by status, in working order.
    var groups: [(status: String, rows: [TaskRow])] {
        let byStatus = Dictionary(grouping: backgroundRows, by: \.task.status)
        return Self.statusOrder.compactMap { status in byStatus[status].map { (status, $0) } }
    }

    func hasSubtasks(_ row: TaskRow) -> Bool { rows.contains { $0.task.parentId == row.id } }

    func load() async {
        if case .failed = state { state = .loading }
        await SavedAnswers.first(if: state == .loading) { await load() }
        let client = session.client
        let company = link.company
        do {
            async let items = client.wsProjectTasks(companyId: company.id, projectId: link.item.id)
            async let team = client.agents(companyId: company.id)
            async let unread = client.unreadTaskIds(companyId: company.id)
            let (found, loadedAgents) = try await (items, team)
            let loaded = found.marked(unread: await unread)
            agents = loadedAgents
            tasks = loaded
            let rows = loaded
                .map { TaskRow(company: company, task: $0, agents: loadedAgents, account: session.account) }
                .sorted { $0.task.activityAt > $1.task.activityAt }
            state = .loaded(rows)
            let known = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            sessions = ProjectFocus.ordered(loaded.filter { ProjectFocus.isSession($0, me: me) }.map { task in
                var row = known[task.id] ?? FocusSession(task: task)
                row.task = task
                row.progress = SessionProgress(ProjectFocus.descendants(of: task.id, in: loaded))
                return row
            })
            async let previews: Void = loadPreviews()
            async let made: Void = loadDeliverables()
            async let cards: Void = loadDecisions()
            _ = await (previews, made, cards)
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Each session's last message, for its row. A failure leaves the row without one.
    private func loadPreviews() async {
        // ponytail: one comments call per session, newest 12 only; a project with more shows the rest without a preview.
        let latest = await ProjectFocus.latestComments(sessions.prefix(12).map(\.id), client: session.client)
        sessions = ProjectFocus.ordered(sessions.map { $0.with(latest: latest[$0.id], me: me) })
    }

    /// The project's deliverables from the server's list (finished tasks'
    /// too), then each session's count from the rows loaded.
    private func loadDeliverables() async {
        await deliverables.load()
        sessions = ProjectFocus.withDeliverableCounts(sessions, deliverables: deliverables.all.map(\.item), tasks: tasks)
    }

    private func loadDecisions() async {
        let scope = Set(tasks.map(\.id))
        if needsYou == nil {
            let project = Conversation(
                id: "project:\(link.item.id)", kind: .group, company: link.company, name: link.item.name, agentId: nil,
                issueId: nil, lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false,
                names: names, scopeTaskIds: scope
            )
            needsYou = ChatActionsModel(session: session, conversation: project, onSessionEnded: onSessionEnded)
        }
        needsYou?.conversation.scopeTaskIds = scope
        await needsYou?.decisions.load()
    }

    /// What opens a session.
    func route(for task: TaskItem, draft: String = "") -> FocusRoute {
        let leadId = task.assigneeAgentId ?? lead?.id
        return FocusRoute(project: link, session: task, leadId: leadId,
                          leadAvatar: agents.first { $0.id == leadId }?.avatarPath,
                          names: names, tasks: tasks, draft: draft)
    }

    /// Makes the session (the task, handed to the lead) and sends John's words
    /// as its first message. If only the message fails, the session opens with
    /// the words back in the composer.
    func startSession(_ text: String) async -> FocusRoute? {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, !creating else { return nil }
        guard let lead else {
            actionError = "This company has no lead agent to work with yet."
            return nil
        }
        creating = true
        defer { creating = false }
        do {
            let (task, sent) = try await session.client.startFocusSession(
                companyId: link.company.id, projectId: link.item.id, leadId: lead.id, me: me, text: words)
            var row = FocusSession(task: task)
            if sent { (row.lastMessage, row.lastMessageAt, row.lastMessageFromMe) = (words, Date(), true) }
            if !tasks.contains(where: { $0.id == task.id }) {
                tasks.insert(task, at: 0)
                sessions = ProjectFocus.ordered([row] + sessions)
            }
            return route(for: task, draft: sent ? "" : words)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            actionError = "Could not start the session. \(error.localizedDescription)"
        }
        return nil
    }

    /// Opening a session reads it.
    func markRead(_ id: String) {
        guard let index = sessions.firstIndex(where: { $0.id == id }) else { return }
        sessions[index].task.isUnreadForMe = false
    }

    /// Changes at once; a refusal puts it back and says why.
    func setStatus(_ status: String, for row: TaskRow) async {
        let before = row.task.status
        guard before != status else { return }
        update(row.id, status)
        do {
            try await session.client.setTaskStatus(id: row.id, status: status)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            update(row.id, before)
            actionError = "Could not move “\(row.task.title)”. \(error.localizedDescription)"
        }
    }

    private func update(_ id: String, _ status: String) {
        guard case var .loaded(rows) = state, let index = rows.firstIndex(where: { $0.id == id }) else { return }
        rows[index].task = rows[index].task.with(status: status)
        state = .loaded(rows)
    }
}

/// A project: a slim header, then John's focus sessions and a field to start
/// one, what they have made, what needs him, and, folded, the agents'
/// background tasks with the Task map and pins.
struct ProjectView: View {
    let link: WSLink<WSProject>
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: ProjectModel
    @State private var showsDone = false
    @State private var showsBackground = false
    @State private var newSession = ""
    @FocusState private var newSessionFocused: Bool
    /// A task whose own map is open.
    @State private var mapTask: TaskRow?
    /// The session open now.
    @State private var opened: FocusRoute?
    @State private var link_: AppLink?
    /// A session a link asked for, opened once the project loads.
    @State private var opening: SessionLink?
    /// A deliverable open on the review screen.
    @State private var reviewing: WSLink<WSDeliverable>?
    @State private var showsAllDeliverables = false
    /// The project as just edited; the link has it as the list did.
    @State private var saved: WSProject?
    @State private var editing: WSLink<WSProject>?
    private let pins = TaskPins.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(link: WSLink<WSProject>, session: Session, onSessionEnded: @escaping @MainActor () -> Void, opening: SessionLink? = nil) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: ProjectModel(link: link, session: session, onSessionEnded: onSessionEnded))
        _opening = State(initialValue: opening)
    }

    private var project: WSProject { saved ?? link.item }
    static let backgroundAnchor = "project-background"
    static let deliverablesAnchor = "project-deliverables"

    var body: some View {
        ScrollViewReader { proxy in
        List {
            header.listRowBackground(Color.clear).listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: GS.Space.s, leading: GS.Space.margin, bottom: GS.Space.xs, trailing: GS.Space.margin))
            if project.archivedAt != nil {
                ArchivedCard(title: project.name) { saved = try await session.client.archiveProject(project.id, false) }
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: GS.Space.xs, leading: GS.Space.margin, bottom: GS.Space.xs, trailing: GS.Space.margin))
            }
            sessionsSection
            newSessionSection
            deliverablesSection
            needsYouSection
            backgroundSection
        }
        #if DEBUG
        .task {
            if DemoProjects.opensDeliverables {
                DemoProjects.opensDeliverables = false
                try? await Task.sleep(for: .seconds(1))
                showsAllDeliverables = true
            }
            if DemoProjects.scrollsToDeliverables {
                DemoProjects.scrollsToDeliverables = false
                try? await Task.sleep(for: .seconds(2))
                proxy.scrollTo(Self.deliverablesAnchor, anchor: .top)
            }
            if DemoProjects.opensBackground {
                DemoProjects.opensBackground = false
                showsBackground = true
                try? await Task.sleep(for: .seconds(4))
                proxy.scrollTo(Self.backgroundAnchor, anchor: .top)
            }
        }
        #endif
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .gsScrollEdgeFade()
        .gsTopGlow(height: 420)
        .gsTitleAfterScroll(project.name, past: 60)
        .pageLink(project.name, "projects/\(project.urlKey ?? project.id)", company: link.company)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Edit") { editing = WSLink(company: link.company, item: project) } }
        }
        .sheet(item: $editing) { link in
            EditProjectSheet(link: link, session: session) {
                saved = $0
                editing = nil
            }
        }
        .onChange(of: saved) { NotificationCenter.default.post(name: .gsamProjectEdited, object: nil) }
        .navigationBarTitleDisplayMode(.inline)
        .gsRefreshable { await model.load() }
        .task {
            await model.load()
            openLinkedSession()
        }
        // A linked session opens as soon as the tasks are in, not after the deliverables.
        .onChange(of: model.tasks.map(\.id)) { openLinkedSession() }
        .task {
            #if DEBUG
            if let draft = DemoProjects.newSessionDraft { DemoProjects.newSessionDraft = nil; newSession = draft; newSessionFocused = true }
            #endif
        }
        .navigationDestination(item: $mapTask) { row in
            TaskTreeView(source: .task(company: row.company, id: row.id, title: row.task.title), session: session, onSessionEnded: onSessionEnded)
        }
        .navigationDestination(item: $opened) { route in
            FocusSessionView(route: route, session: session, onSessionEnded: onSessionEnded)
        }
        .navigationDestination(isPresented: $showsAllDeliverables) {
            ProjectDeliverablesView(project: link, session: session, onSessionEnded: onSessionEnded)
        }
        .fullScreenCover(item: $reviewing) { target in
            ReviewView(model: ReviewModel(company: target.company, deliverable: target.item, session: session, onSessionEnded: onSessionEnded)) { _ in
                Task { await model.deliverables.load() }
            }
        }
        .chatActions(model.needsYou) { link_ = $0 }
        .appLink($link_, session: session, onSessionEnded: onSessionEnded)
        .animation(reduceMotion ? nil : .snappy, value: model.sessions.map(\.id))
        .animation(reduceMotion ? nil : .snappy, value: showsBackground)
        .alert("Something went wrong", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
    }

    /// The linked session, as the project knows it now (its sub-tasks, lead);
    /// the link's own copy when the list has not caught up with a new one.
    private func openLinkedSession() {
        guard let link = opening, link.task.projectId == project.id, case .loaded = model.state else { return }
        opening = nil
        let task = model.tasks.first { $0.id == link.task.id } ?? link.task
        model.markRead(task.id)
        opened = model.route(for: task, draft: link.draft)
    }

    // MARK: Header

    /// Name, health and progress; the rest lives further down.
    private var header: some View {
        let progress = model.progress
        return HStack(alignment: .center, spacing: 12) {
            ProjectTile(project: project, size: 40)
            VStack(alignment: .leading, spacing: 6) {
                // The health pill goes under the name at the largest sizes, so the name never breaks mid-word.
                GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: 8) {
                    Text(project.name)
                        .font(GS.font(.title3, .bold))
                        .foregroundStyle(GS.foreground)
                        .gsLineLimit(2)
                        // The list's header row offers too little height for a second line.
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityAddTraits(.isHeader)
                    if let health = ProjectHealth.of(project, blocked: progress.blocked) { health.pill }
                }
                ProjectProgressBar(fraction: progress.total == 0 ? nil : Double(progress.done) / Double(progress.total),
                                   tint: Color(projectHex: project.color))
                Text(caption(progress))
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .gsLineLimit(2)
            }
        }
        .padding(GS.Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: GS.Radius.card, tint: Color(projectHex: project.color).opacity(0.06))
        .accessibilityElement(children: .combine)
    }

    private func caption(_ progress: TaskMap.Progress) -> String {
        var parts = [progress.total == 0 ? "No tasks yet" : "\(progress.done) of \(progress.total) done"]
        if let due = WSDay.label(project.targetDate) { parts.append("due \(due)") }
        if let lead = model.agents.first(where: { $0.id == project.leadAgentId }) { parts.append("Lead \(lead.name)") }
        return parts.joined(separator: " · ")
    }

    // MARK: Focus sessions

    @ViewBuilder
    private var sessionsSection: some View {
        Section {
            switch model.state {
            case .loading:
                ForEach(0 ..< 2, id: \.self) { _ in FocusSessionRow.skeleton.wsCardRow() }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Loading sessions")
            case let .failed(message):
                GSEmptyState(title: "Could not load this project", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            case .loaded:
                if model.sessions.isEmpty {
                    Text("Start a session below: one goal, one thread with \(model.lead?.name ?? "your lead"). Its deliverables collect here.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .wsCardRow()
                }
                ForEach(model.sessions) { row in
                    Button {
                        model.markRead(row.id)
                        opened = model.route(for: row.task)
                    } label: {
                        FocusSessionRow(session: row, leadName: (row.workingTask ?? row.task).assigneeAgentId.flatMap { model.names[$0] } ?? "The lead")
                            .wsCard()
                    }
                    .buttonStyle(.plain)
                    .wsCardPlace()
                    .gsTransition(.opacity.combined(with: .move(edge: .top)))
                }
            }
        } header: { WSSectionHeader(title: "Focus sessions") }
    }

    private var newSessionSection: some View {
        Section {
            HStack(alignment: .bottom, spacing: 10) {
                TextField("What do you want to get done?", text: $newSession, axis: .vertical)
                    .font(GS.font(.body))
                    .lineLimit(1 ... 5)
                    .focused($newSessionFocused)
                    .submitLabel(.send)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(GS.card))
                    .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(newSessionFocused ? GS.primary : GS.border))
                    .accessibilityLabel("New session")
                    .accessibilityHint("Say what you want to get done. Your lead starts on it.")
                Button { start() } label: {
                    Group {
                        if model.creating { ProgressView().tint(GS.primaryForeground) } else { Image(systemName: "arrow.up").font(.body.weight(.bold)) }
                    }
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(canStart ? GS.primary : GS.muted))
                    .foregroundStyle(GS.primaryForeground)
                }
                .buttonStyle(.plain)
                .disabled(!canStart)
                .accessibilityLabel("Start session")
            }
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 10, trailing: 16))
            .onSubmit { start() }
        } header: { WSSectionHeader(title: "New session") }
    }

    private var canStart: Bool {
        !model.creating && !newSession.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func start() {
        guard canStart else { return }
        let text = newSession
        Task {
            if let route = await model.startSession(text) {
                newSession = ""
                newSessionFocused = false
                opened = route
            }
        }
    }

    // MARK: Deliverables

    /// How many rows the project shows before See all.
    static let deliverablesShown = 4

    /// The project's deliverables, finished work's too: the newest few, the
    /// total, and See all for the rest.
    @ViewBuilder
    private var deliverablesSection: some View {
        let feed = model.deliverables
        Section {
            switch feed.state {
            case .loading:
                ForEach(0 ..< 2, id: \.self) { _ in TaskDeliverableButton.skeleton.wsCardRow() }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Loading deliverables")
            case let .failed(message):
                VStack(alignment: .leading, spacing: 8) {
                    Label("Could not load deliverables. \(message)", systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.destructive)
                    TryAgainButton { await feed.load() }
                        .font(GS.font(.subheadline, .semibold))
                }
                .wsCardRow()
            case .loaded:
                if feed.isOff {
                    Text("Deliverables are switched off for this company.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .wsCardRow()
                } else if feed.all.isEmpty {
                    Text("No deliverables yet. They appear here when the team finishes work in this project.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .wsCardRow()
                } else {
                    ForEach(feed.all.prefix(Self.deliverablesShown)) { item in
                        Button { open(item) } label: { DeskDeliverableRow(deliverable: item.item, project: nil) }
                            .buttonStyle(.plain)
                            .disabled(!item.item.canOpen)
                            .contextMenu { AskAboutButton(AskAbout.deliverable(item)) }
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
                            .gsTransition(.opacity)
                    }
                    if feed.total > Self.deliverablesShown {
                        Button { showsAllDeliverables = true } label: {
                            HStack {
                                Text("See all \(feed.total) deliverables")
                                Spacer(minLength: 0)
                                Image(systemName: "chevron.right").accessibilityHidden(true)
                            }
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.primary)
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .wsRow()
                    }
                }
            }
        } header: {
            WSSectionHeader(title: feed.pages.isEmpty ? "Deliverables" : "Deliverables · \(feed.total)")
                .id(Self.deliverablesAnchor)
        }
    }

    /// A file or a live site opens on the review screen; anything else as its task.
    private func open(_ target: WSLink<WSDeliverable>) {
        if target.item.opensOnReview {
            reviewing = target
        } else if let task = target.taskLink(client: session.client) {
            link_ = task
        }
    }

    // MARK: Needs you

    @ViewBuilder
    private var needsYouSection: some View {
        if let actions = model.needsYou, !actions.shown.isEmpty {
            Section {
                ForEach(actions.shown) { decision in
                    ChatDecisionCardView(decision: decision, model: actions)
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                }
            } header: { WSSectionHeader(title: "Needs you · \(actions.shown.count)") }
        }
    }

    // MARK: Background

    @ViewBuilder
    private var backgroundSection: some View {
        if case .loaded = model.state {
            Section {
                Button {
                    withAnimation(reduceMotion ? nil : .snappy) { showsBackground.toggle() }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "gearshape.2")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(GS.mutedForeground)
                            .frame(width: 32)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Agents working in the background (\(model.backgroundCount))")
                                .font(GS.font(.subheadline, .semibold))
                                .foregroundStyle(GS.foreground)
                            Text("Their tasks, pins and the Task map")
                                .font(GS.font(.caption))
                                .foregroundStyle(GS.mutedForeground)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.down")
                            .font(.footnote.weight(.bold))
                            .foregroundStyle(GS.mutedForeground)
                            .rotationEffect(.degrees(showsBackground ? 0 : -90))
                            .accessibilityHidden(true)
                    }
                    .wsCard()
                }
                .buttonStyle(.plain)
                .accessibilityValue(showsBackground ? "Shown" : "Hidden")
                .accessibilityHint(showsBackground ? "Hides the agents' tasks" : "Shows the agents' tasks")
                .wsCardPlace()
                .id(Self.backgroundAnchor)
            }
            if showsBackground {
                NavigationLink(value: ProjectRoute.map(.project(link))) { mapButton }
                    .gsHidesDisclosure()
                    .listRowBackground(Color.clear).listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 12, trailing: 16))
                backgroundTasks
            }
        }
    }

    private var mapButton: some View {
        HStack(spacing: 14) {
            Image(systemName: "point.3.connected.trianglepath.dotted")
                .font(.system(size: 22, weight: .semibold))
                .frame(width: 44, height: 44)
                .background(Circle().fill(GS.primaryForeground.opacity(0.14)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("Task map").font(GS.font(.headline, .bold))
                Text("How every task leads to the finish, and what holds it up")
                    .font(GS.font(.caption))
                    .opacity(0.85)
                    .gsLineLimit(2)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.bold)).accessibilityHidden(true)
        }
        .foregroundStyle(GS.primaryForeground)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(GS.primary))
        .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the project's task tree")
    }

    @ViewBuilder
    private var backgroundTasks: some View {
        let pinnedIds = pins.pinned(in: link.company.id)
        let pinned = pinnedIds.compactMap { id in model.backgroundRows.first { $0.id == id } }
        if !pinned.isEmpty {
            Section {
                ForEach(pinned) { taskRow($0, pinned: true) }
            } header: { WSSectionHeader(title: "Pinned") }
        }
        ForEach(model.groups, id: \.status) { group in
            let isDone = group.status == "done" || group.status == "cancelled"
            Section {
                if !isDone || showsDone {
                    ForEach(group.rows) { taskRow($0, pinned: pinnedIds.contains($0.id)) }
                }
            } header: {
                if isDone {
                    Button {
                        withAnimation(reduceMotion ? nil : .snappy) { showsDone.toggle() }
                    } label: {
                        HStack {
                            WSSectionHeader(title: "\(TaskItem.statusLabel(group.status)) · \(group.rows.count)")
                            Spacer()
                            Text(showsDone ? "Hide" : "Show").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(TaskItem.statusLabel(group.status)), \(Spoken.count(group.rows.count, "task"))")
                    .accessibilityValue(showsDone ? "Shown" : "Hidden")
                    .accessibilityHint(showsDone ? "Hides them" : "Shows them")
                    .accessibilityAddTraits([.isHeader, .isButton])
                } else {
                    WSSectionHeader(title: "\(TaskItem.statusLabel(group.status)) · \(group.rows.count)")
                }
            }
        }
    }

    private func taskRow(_ row: TaskRow, pinned: Bool) -> some View {
        NavigationLink(value: ProjectRoute.task(row)) {
            HStack(spacing: 6) {
                TaskRowView(row: row)
                if pinned {
                    Image(systemName: "pin.fill")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(GS.primary)
                        .accessibilityLabel("Pinned")
                }
            }
        }
        .gsHidesDisclosure()
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            Button { pins.toggle(row.id, in: row.company.id) } label: {
                Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin")
            }
            .tint(GS.primary)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            if row.task.status != "done" {
                Button { Task { await model.setStatus("done", for: row) } } label: { Label("Done", systemImage: "checkmark") }
                    .tint(GS.status("done"))
            }
        }
        .contextMenu {
            Button { pins.toggle(row.id, in: row.company.id) } label: {
                Label(pinned ? "Unpin" : "Pin to top", systemImage: pinned ? "pin.slash" : "pin")
            }
            Menu {
                ForEach(TaskItem.statusOrder.filter { $0 != row.task.status }, id: \.self) { status in
                    Button { Task { await model.setStatus(status, for: row) } } label: {
                        Label(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status))
                    }
                }
            } label: {
                Label("Move to", systemImage: "arrow.right.circle")
            }
            if model.hasSubtasks(row) {
                Button { mapTask = row } label: { Label("Task map", systemImage: "point.3.connected.trianglepath.dotted") }
            }
        }
        .sensoryFeedback(.selection, trigger: pinned)
        .wsCardRow()
        .gsTransition(.opacity.combined(with: .move(edge: .top)))
    }
}

/// One focus session: its goal, the last word, unread, deliverables, and
/// "Everest is working…" while the lead's run is live.
struct FocusSessionRow: View {
    let session: FocusSession
    let leadName: String
    /// Its project, shown as a chip where the row stands outside it (Today).
    var project: WSProject? = nil

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            ZStack(alignment: .topTrailing) {
                Image(systemName: session.isDone ? "checkmark.bubble" : "bubble.left.and.text.bubble.right")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(session.isDone ? GS.mutedForeground : GS.primary)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill((session.isDone ? GS.mutedForeground : GS.primary).opacity(0.12)))
                if session.isUnread {
                    Circle().fill(GS.primary).frame(width: 11, height: 11)
                        .overlay(Circle().strokeBorder(GS.background, lineWidth: 2))
                        .offset(x: 2, y: -2)
                }
            }
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                // The time goes under the title at the largest sizes, so a word never breaks.
                GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: 6) {
                    Text(session.task.title)
                        .font(GS.font(.subheadline, session.isUnread ? .bold : .semibold))
                        .foregroundStyle(session.isDone ? GS.mutedForeground : GS.foreground)
                        .gsLineLimit(2)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(session.activityAt.formatted(.relative(presentation: .named, unitsStyle: .abbreviated)))
                        .font(GS.font(.caption2))
                        .foregroundStyle(session.isUnread ? GS.primary : GS.mutedForeground)
                }
                if let preview = session.preview {
                    Text(preview)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .gsLineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                if project != nil || session.isWorking || session.deliverables > 0 || session.isDone || session.progress != nil {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { whoIsOnIt; counts }
                        VStack(alignment: .leading, spacing: 4) {
                            HStack(spacing: 10) { whoIsOnIt }
                            HStack(spacing: 10) { counts }
                        }
                    }
                    .font(GS.font(.caption, .semibold))
                }
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityHint("Opens the session")
    }

    @ViewBuilder private var whoIsOnIt: some View {
        if let project { ProjectChip(project: project) }
        if session.isWorking {
            HStack(spacing: 4) {
                Circle().fill(GS.live).frame(width: 6, height: 6)
                Text("\(leadName) is working…").lineLimit(1)
            }
            .foregroundStyle(GS.live)
        }
    }

    @ViewBuilder private var counts: some View {
        if let progress = session.progress, !session.isDone {
            HStack(spacing: 3) {
                Image(systemName: progress.isAllDone ? "checkmark.circle" : "checklist")
                Text(progress.count).lineLimit(1)
            }
            .foregroundStyle(progress.isAllDone ? GS.status("done") : GS.mutedForeground)
        }
        if session.deliverables > 0 {
            HStack(spacing: 3) {
                Image(systemName: "shippingbox")
                Text("\(session.deliverables)")
            }
            .foregroundStyle(GS.mutedForeground)
        }
        if session.isDone {
            HStack(spacing: 3) {
                Image(systemName: "checkmark")
                Text("Done")
            }
            .foregroundStyle(GS.status("done"))
        }
    }

    private var spoken: String {
        var parts = [session.task.title]
        if let project { parts.append("in \(project.name)") }
        if session.isUnread { parts.append("unread") }
        if let preview = session.preview { parts.append(preview) }
        if session.isWorking { parts.append("\(leadName) is working") }
        if let progress = session.progress, !session.isDone { parts.append("\(progress.done) of \(progress.total) tasks done") }
        if session.deliverables > 0 { parts.append(Spoken.count(session.deliverables, "deliverable")) }
        if session.isDone { parts.append("done") }
        return parts.joined(separator: ", ")
    }

    static var skeleton: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle().fill(GS.muted).frame(width: 40, height: 40)
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(GS.muted).frame(width: 200, height: 12)
                Capsule().fill(GS.muted).frame(width: 150, height: 10)
            }
        }
        .redacted(reason: .placeholder)
    }
}

/// "7 of 17 done", a bar in four parts (done, in progress, blocked, not
/// started) and its key. The project page and the task map share it.
struct TaskProgressSummary: View {
    let progress: TaskMap.Progress

    private var parts: [(label: String, count: Int, color: Color)] {
        [
            ("Done", progress.done, GS.status("done")),
            ("In progress", progress.active, GS.status("in_progress")),
            ("Blocked", progress.blocked, GS.status("blocked")),
            ("Not started", progress.notStarted, GS.mutedForeground.opacity(0.35)),
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(progress.total == 0 ? "No tasks yet" : "\(progress.done) of \(progress.total) done")
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.foreground)
                .contentTransition(.numericText())
            GeometryReader { geo in
                HStack(spacing: 2) {
                    ForEach(parts.filter { $0.count > 0 }, id: \.label) { part in
                        Rectangle().fill(part.color)
                            .frame(width: max(4, (geo.size.width - 6) * CGFloat(part.count) / CGFloat(max(1, progress.total))))
                    }
                }
                .clipShape(Capsule())
            }
            .frame(height: 8)
            .background(Capsule().fill(GS.mutedForeground.opacity(0.15)))
            .animation(.smooth, value: progress)
            GSAdaptiveStack(spacing: 12) {
                ForEach(parts.filter { $0.count > 0 }, id: \.label) { part in
                    HStack(spacing: 4) {
                        Circle().fill(part.color).frame(width: 7, height: 7)
                        Text("\(part.count) \(part.label.lowercased())")
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                    }
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Spoken.progress(progress))
    }
}
