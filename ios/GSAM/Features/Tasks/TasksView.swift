import SwiftUI

/// Tasks: what the agents are doing, across companies. Built for one hand:
/// filter and search at the top of the list, New task by the thumb, and a
/// task opens to its card and its comments.
struct TasksView: View {
    @Bindable var model: TasksModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Updates (what was the Inbox tab), as a second segment; nil hides it.
    var inbox: InboxModel? = nil
    @Binding var section: TasksSection
    /// The Projects tab's segment: when set, the screen is that tab's root,
    /// titled Projects, with its Projects | Tasks | Updates picker.
    var segment: Binding<ProjectsHome.Segment>? = nil
    @State private var path: [TaskRow] = []
    @State private var showingNewTask = false
    @FocusState private var searchFocused: Bool
    @State private var statusChanges = 0
    /// The ids ticked with Select tasks; nil when not choosing.
    @State private var picked: Set<String>?

    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The open task when the list and the task sit side by side (iPad, and
    /// large iPhones in landscape). On a narrow screen the task is pushed instead.
    @State private var selection: TaskRow?

    /// The list beside its task on a wide screen. The board always takes the
    /// full width, so its columns sit side by side, and a card pushes its task.
    private var split: Bool { sizeClass == .regular && model.layout == .list && section == .tasks }

    var body: some View {
        Group {
            if split {
                NavigationSplitView {
                    decorated(list(selection: $selection))
                } detail: {
                    NavigationStack {
                        if let selection {
                            detail(selection).id(selection.id)
                        } else {
                            GSEmptyState(
                                title: "Pick a task",
                                symbol: "checklist",
                                message: "Choose a task on the left to see its card and comments."
                            )
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .gsTopGlow(height: 320)
                        }
                    }
                }
                // Up behind the tab bar, which was left white.
                .ignoresSafeArea(.container, edges: .top)
            } else {
                NavigationStack(path: $path) {
                    decorated(main)
                        .navigationDestination(for: TaskRow.self) { detail($0) }
                }
            }
        }
        // Keep the open task open when a window is resized across the
        // breakpoint, or the list is switched to the board.
        .onChange(of: split) { _, newValue in
            if newValue {
                if let open = path.last { selection = open }
                path = []
            } else if section == .tasks, let open = selection {
                path = [open]
                selection = nil
            }
        }
        .task(id: model.loadKey) { await model.loadIfStale() }
        // New task from a quick action (gsam://new-task).
        .onChange(of: model.opensNewTask, initial: true) { _, opens in
            if opens { model.opensNewTask = false; showingNewTask = true }
        }
        // One switch for both lists: Updates has no menu of its own.
        .onChange(of: model.showsSubtasks) { _, shows in inbox?.showsSubtasks = shows }
        .sensoryFeedback(.success, trigger: statusChanges)
        #if DEBUG
        .onChange(of: model.visible.map(\.id)) { _, ids in
            if let id = DemoMode.opensTask, ids.contains(id), let row = model.row(id: id) {
                DemoMode.opensTask = nil
                open(row)
            }
        }
        #endif
    }

    @ViewBuilder
    private var main: some View {
        if section == .updates, let inbox {
            InboxList(model: inbox, session: session) { path.append($0) }
        } else if model.layout == .board {
            TaskBoardView(model: model, showsCompany: session.companies.count > 1, search: $searchFocused, onMove: { change($0, .status($1)) })
        } else {
            list(selection: nil)
        }
    }

    private func open(_ row: TaskRow) {
        if split {
            selection = row
        } else {
            path.append(row)
        }
    }

    private func detail(_ row: TaskRow) -> some View {
        TaskDetailView(row: row, model: model, session: session, onSessionEnded: onSessionEnded)
    }

    /// Title, toolbar, Undo, the New task button, its sheet and errors: the same in every layout.
    private func decorated(_ content: some View) -> some View {
        content
            .safeAreaInset(edge: .bottom) {
                if picked != nil { TaskPickBar(model: model, picked: $picked) } else { undoBar }
            }
            .animation(.snappy, value: picked == nil)
            .onChange(of: "\(section)\(model.layout)") { picked = nil }
            .animation(.snappy, value: model.lastMove)
            .task(id: model.lastMove) {
                guard let move = model.lastMove else { return }
                try? await Task.sleep(for: .seconds(max(GSUndoBar.seconds, move.rows.count > 1 ? 10 : 0)))
                if !Task.isCancelled { model.lastMove = nil }
            }
            .gsScreen(segment == nil ? "Tasks" : "Projects", trailing: {
                // New task is the button by the thumb; no second one up here.
                if section == .tasks {
                    layoutMenu
                        #if DEBUG
                        .onAppear {
                            if DemoMode.opensNewTask { DemoMode.opensNewTask = false; showingNewTask = true }
                        }
                        #endif
                }
            }, controls: {
                if let segment, inbox != nil {
                    ProjectsPicker(segment: segment, section: $section)
                }
            })
            .overlay(alignment: .bottomTrailing) {
                if section == .tasks, model.search.isEmpty, !searchFocused, model.lastMove == nil, picked == nil { newTaskButton }
            }
            .sheet(isPresented: $showingNewTask) {
                NewTaskSheet(model: model, session: session) { row in
                    showingNewTask = false
                    open(row)
                }
            }
            .sensoryFeedback(.warning, trigger: model.actionError) { _, new in new != nil }
            .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model.actionError ?? "")
            }
    }

    /// With a selection, tapping a row selects it (side by side); without,
    /// the row pushes its task.
    @ViewBuilder
    private func list(selection: Binding<TaskRow?>?) -> some View {
        if let selection {
            styled(List(selection: selection) { rows })
        } else {
            styled(List { rows })
        }
    }

    @ViewBuilder
    private var rows: some View {
        // Worked out once per render, not once per row.
        let threads = model.threads
        // Search, then the status filter as chips: one tap, and the
        // chosen one always in sight (a menu would hide it).
        VStack(spacing: GS.Space.s) {
            SearchField(text: $model.search, prompt: "Search tasks", focused: $searchFocused)
                .padding(.horizontal, GS.Space.margin)
            WSChips(chips: TasksModel.Filter.allCases.map { WSChips.Chip(id: $0.rawValue, label: $0.label) },
                    selection: Binding(get: { model.filter.rawValue }, set: { model.filter = TasksModel.Filter(rawValue: $0) ?? .active }))
                .sensoryFeedback(.selection, trigger: model.filter)
        }
        .wsHeaderRow()

        if case .loaded = model.state, model.visible.isEmpty, !model.search.isEmpty {
            GSNoMatch(title: "No tasks match", message: "Try a task number, a word from the title or an agent, or another filter.")
        }
        ForEach(threads.rows) { row in
            let label = TaskRowView(row: row, showsCompany: session.companies.count > 1, subtasks: threads.subtasks[row.id].map(TaskRowView.summary))
            Group {
                if let ids = picked {
                    TaskPickRow(isPicked: ids.contains(row.id), label: label) { picked?.formSymmetricDifference([row.id]) }
                } else {
                    NavigationLink(value: row) { label.wsCard(selected: split && selection?.id == row.id) }
                        .gsHidesDisclosure()
                        .contextMenu {
                            AskAboutButton(AskAbout.task(row))
                            dateItems(row)
                            pauseItems(row)
                            Button("Select", systemImage: "checkmark.circle") { picked = [row.id] }
                        }
                        .swipeActions(edge: .leading, allowsFullSwipe: true) { pauseSwipe(row) }
                        // One thumb: swipe left to finish a task without opening it.
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            if row.task.status != "done" {
                                Button {
                                    change(row, .status("done"))
                                } label: {
                                    Label("Done", systemImage: "checkmark")
                                }
                                .tint(GS.primary)
                            }
                        }
                }
            }
            .wsCardPlace()
        }
        GSNewButton.Room()
    }

    private func styled(_ list: some View) -> some View {
        list
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .gsScrollEdgeFade()
            .gsRefreshable { await model.load() }
            .overlay { stateOverlay }
    }

    @ViewBuilder
    private func dateItems(_ row: TaskRow) -> some View {
        if !["done", "cancelled"].contains(row.task.status) {
            Menu(row.task.dueDate == nil ? "Due date" : "New due date", systemImage: "calendar.badge.clock") {
                ForEach(WSDay.near(now: session.client.now(), due: row.task.dueDate, soon: true), id: \.day) { choice in
                    Button { change(row, .due(choice.day)) } label: {
                        Text(choice.label)
                        Text(WSDay.label(choice.day) ?? choice.day)
                    }
                }
                if row.task.dueDate != nil { Button("No due date", systemImage: "calendar.badge.minus", role: .destructive) { change(row, .due(nil)) } }
            }
        }
    }

    @ViewBuilder
    private func pauseItems(_ row: TaskRow) -> some View {
        if row.task.isPaused { Button("Bring back", systemImage: "play.circle") { change(row, .bringBack) } }
        if row.task.isPaused || TaskChange.canPause(row) {
            Menu(row.task.isPaused ? "Change the day" : "Pause", systemImage: row.task.isPaused ? "calendar" : "pause.circle") {
                ForEach(PutOff.allCases) { choice in Button(choice.title) { change(row, .pause(until: choice.day())) } }
            }
        }
    }

    /// The other way: not today, and it comes back in the morning. Paused, it comes back now.
    @ViewBuilder
    private func pauseSwipe(_ row: TaskRow) -> some View {
        if row.task.isPaused {
            Button("Bring back", systemImage: "play.fill") { change(row, .bringBack) }.tint(GS.primary)
        } else if TaskChange.canPause(row) {
            Button("Tomorrow", systemImage: "pause.fill") { change(row, .pause(until: PutOff.tomorrow.day())) }.tint(SwipeContainer.slate)
        }
    }

    /// Changes a task from a swipe, its menu or the board, with Undo.
    private func change(_ row: TaskRow, _ change: TaskChange) {
        statusChanges += 1
        Task { await model.change(change, for: [row]) }
    }

    /// The last change, with Undo: a swipe to Done, a card moved on the board or tasks changed together.
    @ViewBuilder
    private var undoBar: some View {
        if let move = model.lastMove {
            let status: String? = if case let .status(status) = move.change, status != "done" { status } else { nil }
            let symbol = switch move.change {
            case .pause: "pause.circle.fill"
            case .bringBack: "play.circle.fill"
            case .due: "calendar"
            default: status.map(TaskItem.statusSymbol) ?? "checkmark.circle.fill"
            }
            GSUndoBar(symbol: symbol, tint: status.map(GS.status) ?? GS.primary,
                      text: "\(move.change.label): \(move.rows.count == 1 ? move.rows[0].task.title : "\(move.rows.count) tasks")") { Task { await model.undoMove() } }
        }
    }

    private var layoutMenu: some View {
        Menu {
            Picker("View", selection: $model.layout) {
                Label("List", systemImage: "list.bullet").tag(TasksModel.Layout.list)
                Label("Board", systemImage: "rectangle.split.3x1").tag(TasksModel.Layout.board)
            }
            if model.layout == .list {
                // Off by default: the work you asked for, not every step agents take.
                Toggle(isOn: $model.showsSubtasks) {
                    Label("Show sub-tasks", systemImage: "list.bullet.indent")
                }
                Button("Select tasks", systemImage: "checkmark.circle") { picked = [] }
            }
        } label: {
            Image(systemName: model.layout == .board ? "rectangle.split.3x1" : "list.bullet")
        }
        .accessibilityLabel("View: \(model.layout == .board ? "Board" : "List")")
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load tasks", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.visible.isEmpty, model.search.isEmpty {
                GSEmptyState(title: emptyTitle, symbol: model.filter == .paused ? "pause.circle" : model.filter == .due ? "calendar" : "checklist", message: emptyMessage)
            }
        }
    }

    private var emptyTitle: String {
        switch model.filter {
        case .active: "Nothing in progress"
        case .mine: "Nothing on your plate"
        case .due: "Nothing has a due date"
        case .blocked: "Nothing is blocked"
        case .paused: "Nothing is paused"
        case .done: "Nothing done yet"
        }
    }

    private var emptyMessage: String {
        switch model.filter {
        case .active: "Tap New task to give an agent something to do."
        case .mine: "Tasks assigned to you show here."
        case .due: "Hold a task and choose Due date. What is late comes first here."
        case .blocked: "Tasks waiting on someone show here."
        case .paused: "Swipe right on a task to put it off until tomorrow. It waits here until it comes back."
        case .done: "Finished tasks show here."
        }
    }

    private var newTaskButton: some View {
        GSNewButton("New task") { showingNewTask = true }.disabled(model.agents.isEmpty)
    }
}

struct TaskRowView: View {
    let row: TaskRow
    var showsCompany = false
    /// The line for sub-tasks folded into this row ("3 sub-tasks"); nil when there are none.
    var subtasks: String? = nil
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .subheadline) private var glyph: CGFloat = 16
    @ScaledMetric(relativeTo: .caption) private var timeColumn: CGFloat = 56

    /// The website's row: status glyph, title, then id · status · who; time on the right.
    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(spacing: 6) {
                Image(systemName: row.task.isPaused ? "pause.circle" : TaskItem.statusSymbol(row.task.status))
                    .font(.system(size: glyph, weight: .semibold))
                    .foregroundStyle(GS.status(row.task.status))
                    .accessibilityHidden(true)
                // Only the urgent ones, so it stands out when it shows.
                if let priority = row.task.priority, ["high", "critical"].contains(priority) {
                    Image(systemName: TaskItem.prioritySymbol(priority))
                        .font(.system(size: glyph * 0.7, weight: .heavy))
                        .foregroundStyle(priority == "critical" ? GS.destructive : GS.severity(.high))
                        .accessibilityLabel("\(priority.capitalized) priority")
                }
            }
            .frame(width: glyph + 4)
            .padding(.top, 1)
            VStack(alignment: .leading, spacing: 4) {
                // The time sits beside the title only: the lines below keep the full width.
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(row.task.title)
                        .font(GS.font(size: 15, row.task.isUnreadForMe == true ? .bold : .semibold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                        .strikethrough(row.task.status == "cancelled")
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                    if !typeSize.isAccessibilitySize {
                        Spacer(minLength: 0)
                        time.frame(width: timeColumn, alignment: .trailing)
                    }
                }
                details
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                DueLine(task: row.task)
                if let subtasks {
                    // Inline glyph: a Label's icon column leaves a wide gap here.
                    Text("\(Image(systemName: "arrow.turn.down.right")) \(subtasks)")
                        .accessibilityLabel(subtasks)
                        .font(GS.font(size: 12, relativeTo: .caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                }
                if typeSize.isAccessibilitySize { time }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    /// "3 sub-tasks · 1 working".
    static func summary(_ subtasks: TasksModel.Subtasks) -> String {
        let count = subtasks.count == 1 ? "1 sub-task" : "\(subtasks.count) sub-tasks"
        return subtasks.working > 0 ? "\(count) · \(subtasks.working) working" : count
    }

    private var details: some View {
        var parts: [String] = []
        if row.isWorking, let name = row.assigneeName { parts.append("\(name) working") }
        else if let name = row.assigneeName { parts.append(name) }
        if showsCompany { parts.append(row.company.name) }
        let rest = parts.isEmpty ? "" : " · " + parts.joined(separator: " · ")
        return (
            Text(row.task.identifier.map { "\($0) · " } ?? "").font(GS.font(size: 12, relativeTo: .caption).monospacedDigit())
                + Text(row.task.isPaused ? PutOff.done(until: row.task.tabledUntil) : TaskItem.statusLabel(row.task.status)).font(GS.font(size: 12, .medium, relativeTo: .caption))
                    .foregroundColor(GS.status(row.task.status))
                + Text(rest).font(GS.font(size: 12, relativeTo: .caption))
        )
        .foregroundStyle(GS.mutedForeground)
    }

    private var time: some View {
        Text(row.task.activityAt, format: .relative(presentation: .named, unitsStyle: .abbreviated))
            .font(GS.font(size: 12, relativeTo: .caption))
            .foregroundStyle(GS.mutedForeground)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}

/// When a task is due, in red once that day has passed; nothing for one with no date.
struct DueLine: View {
    let task: TaskItem
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if let due = task.dueWords() {
            // Inline glyph: a Label's icon column leaves a wide gap here.
            Text("\(Image(systemName: due.isLate ? "exclamationmark.circle.fill" : "calendar")) \(due.text)")
                .font(GS.font(size: 12, due.isLate ? .semibold : .regular, relativeTo: .caption))
                .foregroundStyle(due.isLate ? GS.status("blocked") : GS.mutedForeground)
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                .accessibilityLabel(due.text)
        }
    }
}

/// A status chip: the hue's glyph and word on a 15% wash with a hairline.
struct TaskStatusLabel: View {
    let status: String

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: TaskItem.statusSymbol(status))
                .font(.system(size: 13, weight: .semibold))
            Text(TaskItem.statusLabel(status))
                .font(GS.font(size: 12, .medium, relativeTo: .caption))
                .strikethrough(status == "cancelled")
        }
        .foregroundStyle(GS.status(status))
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
        .background(Capsule().fill(GS.status(status).opacity(0.15)))
        .overlay(Capsule().strokeBorder(GS.status(status).opacity(0.6)))
        .fixedSize()
    }
}

/// A task: its card at the top, then its comments, with a composer to reply.
struct TaskDetailView: View {
    let row: TaskRow
    let model: TasksModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// What was changed here, so the card changes at once even for a task
    /// outside the current list.
    @State private var local: TaskRow?
    @State private var chat: ChatModel
    @State private var changes = 0
    @State private var nudge: NudgeState = .ready
    @State private var nudgeFailures = 0
    @State private var deliverables: TaskDeliverablesModel
    @State private var email: TaskEmailModel
    @State private var editing = false
    /// The task as the server has it while it is paused (Not now, or moved to Backlog).
    @State private var paused: TaskItem?
    @State private var bringingBack = false
    /// Goes up when the task is paused here, to bring its card into view.
    @State private var pauses = 0
    /// Why a change did not go through. Shown here: the page opens from many places.
    @State private var failure: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    enum NudgeState { case ready, sending, sent }

    init(row: TaskRow, model: TasksModel, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.row = row
        self.model = model
        self.session = session
        self.onSessionEnded = onSessionEnded
        _chat = State(initialValue: ChatModel(conversation: Self.conversation(for: row), session: session, onSessionEnded: onSessionEnded))
        _deliverables = State(initialValue: TaskDeliverablesModel(issueId: row.id, session: session, onSessionEnded: onSessionEnded))
        _email = State(initialValue: TaskEmailModel(client: session.client, companyId: row.company.id, issueId: row.id))
    }

    var body: some View {
        let current = local ?? model.row(id: row.id) ?? row
        let agents = model.agents(for: row.company)
        return ScrollViewReader { proxy in
            ChatView(
                model: chat,
                showsCompany: session.companies.count > 1,
                header: AnyView(VStack(spacing: GS.Space.section) {
                    if let paused {
                        PausedTaskCard(task: paused, isWorking: bringingBack, onDay: { day in Task { await pause(current, until: day) } }) { Task { await bringBack(current) } }
                            .id(PausedTaskCard.anchor)
                    }
                    TaskCard(
                        row: current,
                        agents: agents,
                        me: (session.account.userId, session.account.user?.name ?? "Me"),
                        nudge: current.canNudge && paused == nil ? nudge : nil,
                        deliverablesCount: deliverables.isLoading ? nil : deliverables.items.count,
                        onStatus: { status in
                            var edited = current
                            edited.task.status = status
                            change(to: edited) { await model.setStatus(status, for: current) }
                        },
                        onPriority: { priority in
                            var edited = current
                            edited.task.priority = priority
                            change(to: edited) { await model.setPriority(priority, for: current) }
                        },
                        onAssign: { agent, userId in
                            change(to: current.assigned(agent: agent, userId: userId)) {
                                await model.assign(current, agent: agent, userId: userId)
                            }
                        },
                        onDue: { day in
                            var edited = current
                            edited.task.dueDate = day
                            change(to: edited) { await model.setDue(day, for: current) }
                        },
                        onNudge: { Task { await sendNudge(current) } },
                        onPause: TaskChange.canPause(current) ? { day in Task { await pause(current, until: day) } } : nil,
                        onDeliverables: {
                            withAnimation(reduceMotion ? nil : .snappy) {
                                proxy.scrollTo(TaskDeliverablesSection.anchor, anchor: .top)
                            }
                        }
                    )
                    TaskEmailSection(model: email, agentName: email.thread.flatMap { names(agents)[$0.endpoint.assignedAgentId] } ?? "The agent", agentWords: agentWords,
                                     agentNames: names(agents), files: deliverables.files)
                    TaskDeliverablesSection(model: deliverables, company: row.company, names: names(agents))
                }),
                composerPrompt: "Comment",
                barTitle: current.task.identifier
            )
            .onChange(of: pauses) { withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(PausedTaskCard.anchor, anchor: .top) } }
        }
        .pageLink(current.task.title, "issues/\(current.task.identifier ?? current.task.id)", company: current.company)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Edit") { editing = true }
                    .accessibilityHint("Edits every field of the task")
            }
        }
        .sheet(isPresented: $editing) {
            TaskEditSheet(row: current, session: session, agents: agents, onSessionEnded: onSessionEnded) { task in
                var edited = current
                edited.task = task
                edited.agent = agents.first { $0.id == task.assigneeAgentId }
                local = edited
                model.replace(edited)
                changes += 1
            }
        }
        .alert("Not done", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(failure ?? "")
        }
        .sensoryFeedback(.success, trigger: changes)
        .sensoryFeedback(.error, trigger: nudgeFailures)
        // The bar says "being worked on" from the chat's side.
        .onChange(of: current.isWorking) { chat.conversation.isWorking = current.isWorking }
        .task { await model.loadAgents(for: row.company) }
        .task(id: current.task.status) { await loadPause(current) }
        // A new email or answer arrives as a comment too.
        .task(id: chat.messages.last?.id) { await email.load() }
        .task {
            await deliverables.load()
            #if DEBUG
            if DemoMode.opensTaskEdit { DemoMode.opensTaskEdit = false; editing = true }
            #endif
        }
    }

    /// The agent's last words here, leaving out the emails the task also shows as comments.
    private var agentWords: String? {
        let mails = Set(email.thread?.messages.compactMap(\.commentId) ?? [])
        return chat.messages.last { !$0.fromMe && $0.author != nil && !mails.contains($0.id) }?.body
    }

    /// Who made each deliverable: the company's agents and the signed-in user.
    private func names(_ agents: [Agent]) -> [String: String] {
        var names = row.names
        for agent in agents { names[agent.id] = agent.name }
        names[session.account.userId] = "You"
        return names
    }

    /// Shows the change at once; puts the card back if the server says no
    /// (the model surfaces the reason).
    private func change(to edited: TaskRow, _ save: @escaping () async -> Bool) {
        let previous = local
        local = edited
        changes += 1
        Task {
            if await save() { return await loadPause(edited) }
            local = previous
            failure = model.actionError
            model.actionError = nil
        }
    }

    /// A paused task waits in Backlog; only the task itself says that it is paused.
    private func loadPause(_ row: TaskRow) async {
        guard row.task.status == "backlog" else { paused = nil; return }
        guard let task = try? await session.client.task(id: row.id), !Task.isCancelled else { return }
        paused = task.tabledAt == nil ? nil : task
    }

    /// Pauses the task, or moves the day it comes back.
    private func pause(_ row: TaskRow, until day: Date?) async {
        do {
            let task = try await session.client.putOff(taskId: row.id, until: day)
            var edited = row
            (edited.task.status, edited.task.executionRunId) = (task.status, nil)
            (edited.task.tabledAt, edited.task.tabledUntil) = (task.tabledAt, task.tabledUntil)
            local = edited
            model.replace(edited)
            paused = task
            changes += 1
            pauses += 1
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            failure = (paused == nil ? "The task was not paused. " : "The day did not change. ") + error.localizedDescription
        }
    }

    private func bringBack(_ row: TaskRow) async {
        bringingBack = true
        defer { bringingBack = false }
        do {
            var edited = row
            edited.task.status = try await session.client.bringBack(taskId: row.id).status
            (edited.task.tabledAt, edited.task.tabledUntil) = (nil, nil)
            local = edited
            model.replace(edited)
            paused = nil
            changes += 1
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            failure = "The task is still paused. \(error.localizedDescription)"
        }
    }

    /// A short comment that @mentions the agent, which wakes it on the task.
    private func sendNudge(_ row: TaskRow) async {
        guard let text = row.nudgeText, nudge == .ready else { return }
        nudge = .sending
        if await chat.post(text) {
            nudge = .sent
            changes += 1
        } else {
            nudge = .ready
            nudgeFailures += 1
        }
    }

    private static func conversation(for row: TaskRow) -> Conversation {
        Conversation(
            id: "task:\(row.id)",
            kind: .group,
            company: row.company,
            name: row.task.title,
            agentId: nil,
            issueId: row.id,
            lastMessageAt: nil,
            lastMessagePreview: nil,
            lastMessageFromMe: false,
            unreadCount: 0,
            muted: false,
            names: row.names,
            personId: row.task.assigneeUserId,
            // The header shows who holds the task.
            avatarPath: row.agent?.avatarPath,
            isWorking: row.isWorking
        )
    }
}

struct TaskCard: View {
    let row: TaskRow
    var agents: [Agent] = []
    /// The signed-in user's id and name, for "Me".
    var me: (id: String, name: String)? = nil
    /// Nudge's state when an agent holds the task and is not on it; nil hides it.
    var nudge: TaskDetailView.NudgeState? = nil
    /// The task's deliverables, once counted; nil hides the chip.
    var deliverablesCount: Int? = nil
    let onStatus: (String) -> Void
    var onPriority: (String) -> Void = { _ in }
    var onAssign: (Agent?, String?) -> Void = { _, _ in }
    var onDue: (String?) -> Void = { _ in }
    var onNudge: () -> Void = {}
    /// Nil where there is nothing to pause.
    var onPause: ((Date?) -> Void)?
    var onDeliverables: () -> Void = {}
    @State private var expanded = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            Text(row.task.title)
                .font(GS.font(.title3, .bold))
                .foregroundStyle(GS.foreground)

            // No space between the rows: each is already 44 points tall to tap.
            // The largest text fills those 44, so there it gets some.
            VStack(alignment: .leading, spacing: typeSize.isAccessibilitySize ? GS.Space.s : 0) {
                // Side by side normally; stacked at the accessibility text sizes,
                // where the two menus no longer fit on one line.
                GSAdaptiveStack(spacing: 8) {
                    Menu {
                        Picker("Status", selection: Binding(get: { row.task.status }, set: { onStatus($0) })) {
                            ForEach(TaskItem.statusOrder, id: \.self) { status in
                                Label(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status)).tag(status)
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            TaskStatusLabel(status: row.task.status)
                            chevron
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Status: \(TaskItem.statusLabel(row.task.status)). Change")

                    Menu {
                        Picker("Priority", selection: Binding(get: { row.task.priority ?? "medium" }, set: { onPriority($0) })) {
                            ForEach(TaskItem.priorityOrder, id: \.self) { priority in
                                Label(priority.capitalized, systemImage: TaskItem.prioritySymbol(priority)).tag(priority)
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Label((row.task.priority ?? "medium").capitalized, systemImage: TaskItem.prioritySymbol(row.task.priority))
                                .font(GS.font(size: 12, .medium, relativeTo: .caption))
                                .foregroundStyle(row.task.priority == "critical" ? GS.destructive : GS.foreground)
                            chevron
                        }
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Priority: \((row.task.priority ?? "medium").capitalized). Change")
                    Spacer(minLength: 0)
                }

                GSWrap(lineSpacing: typeSize.isAccessibilitySize ? GS.Space.s : 0) {
                    if !["done", "cancelled"].contains(row.task.status) {
                        let due = row.task.dueWords()
                        NewDateMenu(about: row.task.title, now: .now, due: row.task.dueDate, soon: true, clear: due == nil ? nil : { onDue(nil) }, move: { onDue($0) }) {
                            chip(due == nil ? "Due date" : row.task.dueDate.flatMap(WSDay.label).map { "\(due?.isLate == true ? "Was due" : "Due") \($0)" } ?? "Due date",
                                 due?.isLate == true ? "exclamationmark.circle.fill" : "calendar", tint: due?.isLate == true ? GS.status("blocked") : GS.foreground)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(due.map { "\($0.text). Change" } ?? "Give the task a due date")
                        .accessibilityInputLabels(["Due date"])
                    }
                    if let onPause {
                        PutOffMenu(choose: onPause) { chip("Pause", "pause.circle") }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Pause the task")
                            .accessibilityInputLabels(["Pause"])
                    }
                    if let deliverablesCount, deliverablesCount > 0 {
                        Button(action: onDeliverables) { chip("Deliverables · \(deliverablesCount)", "shippingbox") }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Deliverables, \(deliverablesCount)")
                            .accessibilityHint("Jumps to the task's deliverables")
                    }
                }

                GSAdaptiveStack(spacing: 8) {
                    Menu {
                        Picker("Who has it", selection: Binding(get: { assigneeTag }, set: assign)) {
                            if let me { Label("Me", systemImage: "person.crop.circle").tag("user:\(me.id)") }
                            ForEach(agents) { Text($0.name).tag("agent:\($0.id)") }
                            Text("Nobody").tag("")
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if let name = row.assigneeName {
                                Avatar(name: name, who: row.task.assigneeUserId, imagePath: row.agent?.avatarPath, size: 24, live: row.isWorking)
                                Text(row.isWorking ? "\(name) is working" : name).lineLimit(1)
                            } else {
                                Text("Nobody has it").foregroundStyle(GS.mutedForeground)
                            }
                            chevron
                        }
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.foreground)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Assigned to \(row.assigneeName ?? "nobody"). Change")

                    Spacer(minLength: 0)

                    if let nudge {
                        Button(action: onNudge) {
                            Label(nudge == .sent ? "Nudged" : "Nudge", systemImage: nudge == .sent ? "checkmark" : "bell")
                                .font(GS.font(.subheadline, .semibold))
                                .foregroundStyle(nudge == .sent ? GS.mutedForeground : GS.primary)
                                .frame(minHeight: 44)
                        }
                        .disabled(nudge != .ready)
                        .accessibilityHint("Asks \(row.assigneeName ?? "the agent") for an update")
                    }
                }
            }

            if let description = row.task.description?.trimmingCharacters(in: .whitespacesAndNewlines), !description.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(markdown(description))
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(expanded ? nil : 6)
                        .textSelection(.enabled)
                    if description.count > 280 {
                        Button(expanded ? "Show less" : "Show more") { expanded.toggle() }
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.primary)
                            .buttonStyle(.gsTap)
                    }
                }
            }
        }
        .padding(GS.Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).strokeBorder(GS.border))
        .padding(.top, GS.Space.s)
    }

    private func chip(_ title: String, _ symbol: String, tint: Color = GS.foreground) -> some View {
        Label(title, systemImage: symbol)
            .font(GS.font(size: 12, .semibold, relativeTo: .caption))
            .foregroundStyle(tint)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .background(Capsule().fill(GS.muted))
            .frame(minHeight: 44)
            .contentShape(Rectangle())
    }

    private var chevron: some View {
        Image(systemName: "chevron.down")
            .font(.caption2.weight(.bold))
            .foregroundStyle(GS.mutedForeground)
    }

    private var assigneeTag: String {
        if let id = row.task.assigneeAgentId { return "agent:\(id)" }
        if let id = row.task.assigneeUserId { return "user:\(id)" }
        return ""
    }

    private func assign(_ tag: String) {
        guard tag != assigneeTag else { return }
        if tag.hasPrefix("agent:") {
            let id = String(tag.dropFirst(6))
            onAssign(agents.first { $0.id == id }, nil)
        } else if tag.hasPrefix("user:") {
            onAssign(nil, String(tag.dropFirst(5)))
        } else {
            onAssign(nil, nil)
        }
    }

    private func markdown(_ text: String) -> AttributedString {
        let text = AppLink.linkifyTaskIds(text, prefixes: Set([row.company.issuePrefix].compactMap { $0 }))
        return (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(text)
    }
}

/// A new task that comes from somewhere, such as a call: whose it is and what is known so far.
struct TaskStart {
    let company: Company
    var agent: Agent?
    var title = ""
    var details = ""
}

/// New task: a title, optionally who does it, how urgent and which project.
/// One screen, keyboard up.
struct NewTaskSheet: View {
    @State private var failure: String?
    let model: TasksModel
    let session: Session
    /// The agent it was opened from, already chosen.
    let agent: AgentRow?
    let start: TaskStart?
    /// Create stays off until it is done.
    let onCreated: (TaskRow) async -> Void
    @State private var title: String
    @State private var details: String
    @State private var companyId: String
    @State private var agentId: String
    @State private var priority = "medium"
    @State private var projectId = ""
    @State private var projects: [WSProject] = []
    @State private var choicesMissing = false
    @State private var saving = false
    @FocusState private var titleFocused: Bool

    init(model: TasksModel, session: Session, to agent: AgentRow? = nil, from start: TaskStart? = nil, onCreated: @escaping (TaskRow) async -> Void) {
        self.model = model
        self.session = session
        self.agent = agent
        self.start = start
        self.onCreated = onCreated
        _title = State(initialValue: start?.title ?? "")
        _details = State(initialValue: start?.details ?? "")
        _companyId = State(initialValue: agent?.company.id ?? start?.company.id ?? session.companies.first?.id ?? "")
        _agentId = State(initialValue: agent?.agent.id ?? start?.agent?.id ?? "")
    }

    private var company: Company? { session.companies.first { $0.id == companyId } }
    /// The server refuses work for an agent that still waits for approval.
    private var agents: [Agent] {
        (model.agents.first { $0.company.id == companyId }?.agents ?? [agent?.agent ?? start?.agent].compactMap(\.self)).filter { $0.status != "pending_approval" }
    }

    private var unsaved: Bool { CancelButton.typed(title == start?.title ? "" : title, details == start?.details ? "" : details) }

    private var whatHappens: String {
        if agentId.isEmpty { return "It waits in the list until someone takes it." }
        return agents.first { $0.id == agentId }?.status == "paused" ? "The agent is paused. It starts once you resume it." : "The agent starts on it right away."
    }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    TextField("What needs doing?", text: $title, axis: .vertical)
                        .font(GS.font(.body, .semibold))
                        .lineLimit(1 ... 3)
                        .focused($titleFocused)
                    TextField("Details (optional)", text: $details, axis: .vertical)
                        .font(GS.font(.body))
                        .lineLimit(3 ... 8)
                }
                if session.companies.count > 1, agent == nil, start == nil {
                    SettingsSection("Company") {
                        SettingsPicker("Company", selection: $companyId) {
                            ForEach(session.companies) { Text($0.name).tag($0.id) }
                        }
                    }
                }
                if let failure {
                    SettingsSection {
                        Label(failure, systemImage: "exclamationmark.triangle.fill")
                            .font(GS.font(.subheadline, .medium))
                            .foregroundStyle(GS.destructive)
                    }
                }
                if choicesMissing { ChoicesMissing { await loadChoices() } }
                SettingsSection {
                    SettingsPicker("Give to", selection: $agentId) {
                        Text("Nobody yet").tag("")
                        ForEach(agents) { Text($0.name).tag($0.id) }
                    }
                } footer: {
                    Text(whatHappens)
                }
                SettingsSection {
                    SettingsPicker("Priority", selection: $priority, current: priority.capitalized) {
                        ForEach(TaskItem.priorityOrder, id: \.self) { priority in
                            Label(priority.capitalized, systemImage: TaskItem.prioritySymbol(priority)).tag(priority)
                        }
                    }
                    SettingsPicker("Project", selection: $projectId) {
                        Text("None").tag("")
                        ForEach(projects) { Text($0.name).tag($0.id) }
                    }
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Create") { Task { await create() } }
                            .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || company == nil)
                    }
                }
            }
            // Filled in already: the whole form shows, no keyboard over it.
            .onAppear { titleFocused = title.isEmpty }
            .onChange(of: companyId) { agentId = ""; projectId = ""; projects = [] }
            .task(id: companyId) { await loadChoices() }
        }
        .presentationDetents([.large])
        .interactiveDismissDisabled(unsaved || saving)
    }

    private func loadChoices() async {
        guard let company else { return }
        async let team = model.loadAgents(for: company)
        let projects = await choices { try await session.client.wsProjects(companyId: company.id) }
        let arrived = await team && projects != nil
        guard !Task.isCancelled else { return }
        if let projects { self.projects = projects.filter { $0.archivedAt == nil } }
        choicesMissing = !arrived
    }

    private func create() async {
        guard let company else { return }
        saving = true
        defer { saving = false }
        if let row = await model.create(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: details.trimmingCharacters(in: .whitespacesAndNewlines),
            company: company,
            agentId: agentId.isEmpty ? nil : agentId,
            priority: priority,
            projectId: projectId.isEmpty ? nil : projectId
        ) {
            await onCreated(row)
        } else {
            // Keep the sheet and what was typed; say why here.
            failure = model.actionError ?? "Could not create the task."
            model.actionError = nil
        }
    }
}
