import SwiftUI

/// A project's tasks, deliverables and pins.
@MainActor
@Observable
final class ProjectModel {
    private(set) var state: LoadState<[TaskRow]> = .loading
    private(set) var agents: [Agent] = []
    private(set) var deliverables: [UpcomingDeliverable] = []
    private(set) var deliverablesLoading = true
    private(set) var deliverablesProblem: String?
    var actionError: String?

    @ObservationIgnored let link: WSLink<WSProject>
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(link: WSLink<WSProject>, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var rows: [TaskRow] {
        guard case let .loaded(rows) = state else { return [] }
        return rows
    }

    var names: [String: String] {
        var names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        names[session.account.userId] = session.account.user?.name ?? "You"
        return names
    }

    var lead: Agent? { agents.first { $0.id == link.item.leadAgentId } }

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

    /// Tasks by status, in working order.
    var groups: [(status: String, rows: [TaskRow])] {
        let byStatus = Dictionary(grouping: rows, by: \.task.status)
        return Self.statusOrder.compactMap { status in byStatus[status].map { (status, $0) } }
    }

    func hasSubtasks(_ row: TaskRow) -> Bool { rows.contains { $0.task.parentId == row.id } }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        let company = link.company
        do {
            async let items = client.wsProjectTasks(companyId: company.id, projectId: link.item.id)
            async let team = client.agents(companyId: company.id)
            let (tasks, loadedAgents) = try await (items, team)
            agents = loadedAgents
            let rows = tasks
                .map { TaskRow(company: company, task: $0, agents: loadedAgents, account: session.account) }
                .sorted { $0.task.activityAt > $1.task.activityAt }
            state = .loaded(rows)
            await loadDeliverables(tasks)
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    private func loadDeliverables(_ tasks: [TaskItem]) async {
        let result = await ProjectDeliverables.load(ProjectDeliverables.sources(tasks), session: session, onSessionEnded: onSessionEnded)
        deliverables = result.entries
        deliverablesProblem = result.problem
        deliverablesLoading = false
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

/// A project: its header, what is due, pinned tasks, then every task by
/// status. The Task map button opens the tree.
struct ProjectView: View {
    let link: WSLink<WSProject>
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: ProjectModel
    @State private var showsDone = false
    /// A task whose own map is open.
    @State private var mapTask: TaskRow?
    private let pins = TaskPins.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(link: WSLink<WSProject>, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: ProjectModel(link: link, session: session, onSessionEnded: onSessionEnded))
    }

    private var project: WSProject { link.item }

    var body: some View {
        List {
            header.listRowBackground(GS.background).listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 4, trailing: 16))
            NavigationLink(value: ProjectRoute.map(.project(link))) { mapButton }
                .gsHidesDisclosure()
                .listRowBackground(GS.background).listRowSeparator(.hidden)
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 12, trailing: 16))
            deliverablesSection
            tasksSections
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(GS.background)
        .navigationTitle(project.name)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await model.load() }
        .task { await model.load() }
        .navigationDestination(item: $mapTask) { row in
            TaskTreeView(source: .task(company: row.company, id: row.id, title: row.task.title), session: session, onSessionEnded: onSessionEnded)
        }
        .animation(reduceMotion ? nil : .snappy, value: model.rows.map(\.task.status))
        .alert("Something went wrong", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
    }

    // MARK: Header

    private var header: some View {
        let progress = model.progress
        return VStack(alignment: .leading, spacing: 14) {
            GSAdaptiveStack(horizontal: .top, spacing: 12) {
                ProjectTile(project: project, size: 52)
                VStack(alignment: .leading, spacing: 6) {
                    Text(project.name)
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                    GSAdaptiveStack(spacing: 6) {
                        if let health = ProjectHealth.of(project, blocked: progress.blocked) { health.pill }
                        WSPill(text: project.statusParts.label, symbol: project.statusParts.symbol, color: project.statusParts.color)
                    }
                }
            }
            if let description = project.description?.trimmingCharacters(in: .whitespacesAndNewlines), !description.isEmpty {
                Text(description)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .gsLineLimit(5)
                    .fixedSize(horizontal: false, vertical: true)
            }
            TaskProgressSummary(progress: progress)
            GSAdaptiveStack(spacing: 16) {
                if let lead = model.lead {
                    HStack(spacing: 8) {
                        Avatar(name: lead.name, imagePath: lead.avatarPath, size: 28)
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Lead").font(GS.font(.caption2)).foregroundStyle(GS.mutedForeground)
                            Text(lead.name).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                if let due = WSDay.label(project.targetDate) {
                    HStack(spacing: 8) {
                        Image(systemName: "calendar")
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(GS.primary)
                            .frame(width: 28, height: 28)
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Due").font(GS.font(.caption2)).foregroundStyle(GS.mutedForeground)
                            Text(due).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                Spacer(minLength: 0)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: 24, tint: Color(projectHex: project.color).opacity(0.06))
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

    // MARK: Deliverables

    @ViewBuilder
    private var deliverablesSection: some View {
        let loaded: Bool = if case .loaded = model.state { true } else { false }
        if !loaded || model.deliverablesLoading {
            Section {
                ForEach(0 ..< 2, id: \.self) { _ in TaskDeliverableButton.skeleton.wsRow() }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Loading deliverables")
            } header: { WSSectionHeader(title: "Coming up") }
        } else if !model.deliverables.isEmpty || model.deliverablesProblem != nil {
            Section {
                ForEach(model.deliverables.prefix(6)) { entry in
                    TaskDeliverableButton(
                        item: entry.item, issueId: entry.task.id, company: link.company, names: model.names,
                        session: session, onSessionEnded: onSessionEnded,
                        context: [entry.task.identifier, entry.task.due.map { "due \(WSDay.label(date: $0))" }].compactMap { $0 }.joined(separator: " · ")
                    )
                    .wsRow()
                    .gsTransition(.opacity)
                }
                if let problem = model.deliverablesProblem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.destructive)
                        .wsRow()
                }
            } header: { WSSectionHeader(title: "Coming up") }
        }
    }

    // MARK: Tasks

    @ViewBuilder
    private var tasksSections: some View {
        switch model.state {
        case .loading:
            Section {
                ForEach(0 ..< 4, id: \.self) { _ in taskSkeleton.wsRow() }
            } header: { WSSectionHeader(title: "Tasks") }
        case let .failed(message):
            GSEmptyState(title: "Could not load tasks", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 24)
            .listRowBackground(GS.background)
            .listRowSeparator(.hidden)
        case .loaded:
            if model.rows.isEmpty {
                GSEmptyState(title: "No tasks in this project", symbol: "checklist", message: "Ask the project lead to plan the work and the tasks show here.")
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                    .listRowBackground(GS.background)
                    .listRowSeparator(.hidden)
            } else {
                let pinnedIds = pins.pinned(in: link.company.id)
                let pinned = pinnedIds.compactMap { id in model.rows.first { $0.id == id } }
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
        .wsRow()
        .gsTransition(.opacity.combined(with: .move(edge: .top)))
    }

    private var taskSkeleton: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle().fill(GS.muted).frame(width: 16, height: 16)
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(GS.muted).frame(width: 210, height: 12)
                Capsule().fill(GS.muted).frame(width: 130, height: 10)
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
