import SwiftUI

/// Tasks: what the agents are doing, across companies. Built for one hand:
/// filter and search at the top of the list, New task by the thumb, and a
/// task opens to its card and its comments.
struct TasksView: View {
    @Bindable var model: TasksModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var path: [TaskRow] = []
    @State private var showingNewTask = false
    @FocusState private var searchFocused: Bool
    @ScaledMetric(relativeTo: .body) private var buttonClearance: CGFloat = 72
    @State private var statusChanges = 0

    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The open task when the list and the task sit side by side (iPad, and
    /// large iPhones in landscape). On a narrow screen the task is pushed instead.
    @State private var selection: TaskRow?

    var body: some View {
        Group {
            if sizeClass == .regular {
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
                            .background(GS.background)
                        }
                    }
                }
            } else {
                NavigationStack(path: $path) {
                    decorated(list(selection: nil))
                        .navigationDestination(for: TaskRow.self) { detail($0) }
                }
            }
        }
        // Keep the open task open when a window is resized across the breakpoint.
        .onChange(of: sizeClass) { _, newValue in
            if newValue == .regular {
                if let open = path.last { selection = open }
                path = []
            } else if let open = selection {
                path = [open]
            }
        }
        .task(id: model.filter) { await model.load() }
        .sensoryFeedback(.success, trigger: statusChanges)
    }

    private func open(_ row: TaskRow) {
        if sizeClass == .regular {
            selection = row
        } else {
            path.append(row)
        }
    }

    private func detail(_ row: TaskRow) -> some View {
        TaskDetailView(row: row, model: model, session: session, onSessionEnded: onSessionEnded)
    }

    /// Title, toolbar, the New task button, its sheet and errors: the same in both layouts.
    private func decorated(_ list: some View) -> some View {
        list
            .background(GS.background)
            .navigationTitle("Tasks")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { GreatstoneMark() }
                ToolbarItem(placement: .topBarTrailing) { AccountMenu() }
            }
            .overlay(alignment: .bottomTrailing) {
                if model.search.isEmpty, !searchFocused { newTaskButton }
            }
            .sheet(isPresented: $showingNewTask) {
                NewTaskSheet(model: model, session: session) { row in
                    showingNewTask = false
                    open(row)
                }
            }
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
        VStack(spacing: 10) {
            SearchField(text: $model.search, prompt: "Search tasks", focused: $searchFocused)
            Picker("Show", selection: $model.filter) {
                ForEach(TasksModel.Filter.allCases) { filter in
                    Text(filter.label).tag(filter)
                }
            }
            .pickerStyle(.segmented)
        }
        .listRowBackground(GS.background)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 6, trailing: 16))

        ForEach(model.visible) { row in
            NavigationLink(value: row) {
                TaskRowView(row: row, showsCompany: session.companies.count > 1)
            }
            // One thumb: swipe left to finish a task without opening it.
            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                if row.task.status != "done" {
                    Button {
                        statusChanges += 1
                        Task { await model.setStatus("done", for: row) }
                    } label: {
                        Label("Done", systemImage: "checkmark")
                    }
                    .tint(GS.primary)
                }
            }
            .listRowBackground(GS.background)
            .listRowSeparatorTint(GS.border)
            .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
        }
        Color.clear.frame(height: buttonClearance)
            .listRowBackground(GS.background)
            .listRowSeparator(.hidden)
    }

    private func styled(_ list: some View) -> some View {
        list
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .refreshable { await model.load() }
            .overlay { stateOverlay }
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
            if model.visible.isEmpty {
                GSEmptyState(
                    title: model.search.isEmpty ? emptyTitle : "No tasks match",
                    symbol: model.search.isEmpty ? "checklist" : "magnifyingglass",
                    message: model.search.isEmpty ? emptyMessage : "Try a task number, a word from the title or an agent."
                )
            }
        }
    }

    private var emptyTitle: String {
        switch model.filter {
        case .active: "Nothing in progress"
        case .mine: "Nothing on your plate"
        case .blocked: "Nothing is blocked"
        case .done: "Nothing done yet"
        }
    }

    private var emptyMessage: String {
        switch model.filter {
        case .active: "Tap New task to give an agent something to do."
        case .mine: "Tasks assigned to you show here."
        case .blocked: "Tasks waiting on someone show here."
        case .done: "Finished tasks show here."
        }
    }

    private var newTaskButton: some View {
        Button {
            showingNewTask = true
        } label: {
            Label("New task", systemImage: "plus")
                .font(GS.font(.body, .semibold))
                .padding(.horizontal, 20)
                .padding(.vertical, 14)
        }
        .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        .padding(.trailing, 16)
        .padding(.bottom, 12)
        .disabled(model.agents.isEmpty)
    }
}

struct TaskRowView: View {
    let row: TaskRow
    var showsCompany = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            // At accessibility sizes the text needs the whole width; the name is in the details.
            if !typeSize.isAccessibilitySize {
                Avatar(
                    name: row.assigneeName ?? "?",
                    symbol: row.agent == nil ? (row.task.assigneeUserId == nil ? "tray" : "person") : nil,
                    imagePath: row.agent?.avatarPath,
                    size: 40,
                    live: row.isWorking
                )
            }
            VStack(alignment: .leading, spacing: 4) {
                if typeSize.isAccessibilitySize {
                    title
                    time
                } else {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        title
                        Spacer(minLength: 0)
                        time
                    }
                }
                TaskStatusLabel(status: row.task.status)
                    .font(GS.font(.footnote, .medium))
                    .foregroundStyle(GS.mutedForeground)
                Text(details)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        Text(row.task.title)
            .font(GS.font(.body, row.task.isUnreadForMe == true ? .bold : .semibold))
            .foregroundStyle(GS.foreground)
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
    }

    private var time: some View {
        Text(row.task.activityAt, format: .relative(presentation: .named, unitsStyle: .abbreviated))
            .font(GS.font(.caption))
            .foregroundStyle(GS.mutedForeground)
            .lineLimit(1)
            .fixedSize()
    }

    private var details: String {
        var parts: [String] = []
        if let identifier = row.task.identifier { parts.append(identifier) }
        if let name = row.assigneeName { parts.append(row.isWorking ? "\(name) working" : name) }
        if showsCompany { parts.append(row.company.name) }
        return parts.joined(separator: " · ")
    }
}

struct TaskStatusLabel: View {
    let status: String

    var body: some View {
        Label {
            Text(TaskItem.statusLabel(status))
        } icon: {
            Image(systemName: TaskItem.statusSymbol(status))
                .foregroundStyle(color)
        }
        .labelStyle(.titleAndIcon)
        .fixedSize()
    }

    private var color: Color {
        switch status {
        case "blocked": GS.destructive
        case "done": GS.primary
        case "in_progress", "in_review": GS.primary
        default: GS.mutedForeground
        }
    }
}

/// A task: its card at the top, then its comments, with a composer to reply.
struct TaskDetailView: View {
    let row: TaskRow
    let model: TasksModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// The status picked here, so the card changes at once even for a task
    /// outside the current list.
    @State private var status: String?
    @State private var statusChanges = 0

    var body: some View {
        var current = model.row(id: row.id) ?? row
        if let status { current.task = current.task.with(status: status) }
        return ChatView(
            model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
            showsCompany: session.companies.count > 1,
            header: AnyView(TaskCard(row: current) { newStatus in
                let before = current.task.status
                status = newStatus
                statusChanges += 1
                Task {
                    if await !model.setStatus(newStatus, for: current) { status = before }
                }
            }),
            composerPrompt: "Comment"
        )
        .sensoryFeedback(.success, trigger: statusChanges)
    }

    private var conversation: Conversation {
        Conversation(
            id: "task:\(row.id)",
            kind: .group,
            company: row.company,
            name: row.task.identifier ?? "Task",
            agentId: nil,
            issueId: row.id,
            lastMessageAt: nil,
            lastMessagePreview: nil,
            lastMessageFromMe: false,
            unreadCount: 0,
            muted: false,
            names: row.names
        )
    }
}

struct TaskCard: View {
    let row: TaskRow
    let onStatus: (String) -> Void
    @State private var expanded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(row.task.title)
                .font(GS.font(.title3, .bold))
                .foregroundStyle(GS.foreground)

            HStack(spacing: 8) {
                Menu {
                    Picker("Status", selection: Binding(get: { row.task.status }, set: { onStatus($0) })) {
                        ForEach(TaskItem.statusOrder, id: \.self) { status in
                            Label(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status)).tag(status)
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        TaskStatusLabel(status: row.task.status)
                        Image(systemName: "chevron.down").font(.caption2.weight(.bold))
                    }
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(GS.muted))
                }
                .accessibilityLabel("Status: \(TaskItem.statusLabel(row.task.status)). Change")

                if let name = row.assigneeName {
                    HStack(spacing: 6) {
                        Avatar(name: name, imagePath: row.agent?.avatarPath, size: 24, live: row.isWorking)
                        Text(row.isWorking ? "\(name) is working" : name)
                            .lineLimit(1)
                    }
                    .font(GS.font(.subheadline, .medium))
                    .foregroundStyle(GS.foreground)
                }
                Spacer(minLength: 0)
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
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .padding(.top, 8)
    }

    private func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(text)
    }
}

/// New task: a title, optionally who does it. One screen, keyboard up.
struct NewTaskSheet: View {
    let model: TasksModel
    let session: Session
    let onCreated: (TaskRow) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var details = ""
    @State private var companyId: String
    @State private var agentId = ""
    @State private var saving = false
    @FocusState private var titleFocused: Bool

    init(model: TasksModel, session: Session, onCreated: @escaping (TaskRow) -> Void) {
        self.model = model
        self.session = session
        self.onCreated = onCreated
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var company: Company? { session.companies.first { $0.id == companyId } }
    private var agents: [Agent] { model.agents.first { $0.company.id == companyId }?.agents ?? [] }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("What needs doing?", text: $title, axis: .vertical)
                        .font(GS.font(.body, .semibold))
                        .lineLimit(1 ... 3)
                        .focused($titleFocused)
                    TextField("Details (optional)", text: $details, axis: .vertical)
                        .font(GS.font(.body))
                        .lineLimit(3 ... 8)
                }
                if session.companies.count > 1 {
                    Section("Company") {
                        Picker("Company", selection: $companyId) {
                            ForEach(session.companies) { Text($0.name).tag($0.id) }
                        }
                    }
                }
                Section {
                    Picker("Give to", selection: $agentId) {
                        Text("Nobody yet").tag("")
                        ForEach(agents) { Text($0.name).tag($0.id) }
                    }
                } footer: {
                    Text(agentId.isEmpty ? "It waits in the list until someone takes it." : "The agent starts on it right away.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle("New task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Create") { Task { await create() } }
                            .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || company == nil)
                    }
                }
            }
            .onAppear { titleFocused = true }
            .onChange(of: companyId) { agentId = "" }
        }
        .presentationDetents([.large])
    }

    private func create() async {
        guard let company else { return }
        saving = true
        defer { saving = false }
        if let row = await model.create(
            title: title.trimmingCharacters(in: .whitespacesAndNewlines),
            description: details.trimmingCharacters(in: .whitespacesAndNewlines),
            company: company,
            agentId: agentId.isEmpty ? nil : agentId
        ) {
            onCreated(row)
        } else {
            dismiss()
        }
    }
}
