import SwiftUI

/// Edit task: every field the server lets the board change, on one form.
/// Save sends only what changed. If someone else saved the task meanwhile,
/// the sheet reloads it and keeps only the edits made here.
struct TaskEditSheet: View {
    let row: TaskRow
    let session: Session
    let agents: [Agent]
    let onSessionEnded: @MainActor () -> Void
    let onSaved: (TaskItem) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var details: TaskDetails?
    @State private var original = TaskDraft()
    @State private var draft = TaskDraft()
    @State private var loadError: String?
    @State private var saveError: String?
    @State private var conflict: String?
    @State private var saving = false
    @State private var people: [CompanyPerson] = []
    @State private var projects: [WSProject] = []
    @State private var goals: [WSGoal] = []
    @State private var labels: [TaskLabel] = []
    @State private var tasks: [TaskItem] = []
    @State private var choicesMissing = false

    private var me: String { session.account.userId }
    private var unsaved: Bool { !draft.changes(from: original).isEmpty }

    var body: some View {
        NavigationStack {
            Group {
                if details != nil {
                    form
                } else if let loadError {
                    GSEmptyState(title: "Could not load the task", symbol: "wifi.exclamationmark", message: loadError) {
                        Button("Try again") { Task { await load() } }
                            .buttonStyle(GSPrimaryButtonStyle())
                    }
                } else {
                    ProgressView().accessibilityLabel("Loading the task")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background { AuroraBackground().ignoresSafeArea() }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle("Edit task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    CancelButton(question: "Discard your changes?", unsaved: unsaved)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView().accessibilityLabel("Saving")
                    } else {
                        Button("Save") { Task { await save() } }
                            .disabled(details == nil || !draft.canSave || !unsaved)
                    }
                }
            }
            .task { await load() }
            .sensoryFeedback(.warning, trigger: conflict) { _, new in new != nil }
            .sensoryFeedback(.error, trigger: saveError) { _, new in new != nil }
        }
        .presentationDetents([.large])
        .interactiveDismissDisabled(unsaved)
    }

    private var form: some View {
        SettingsScroll {
            if let conflict {
                SettingsSection {
                    Label(conflict, systemImage: "arrow.triangle.2.circlepath")
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.foreground)
                }
            }
            if let saveError {
                SettingsSection {
                    Label(saveError, systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.destructive)
                }
            }
            SettingsSection("Title") {
                TextField("Title", text: $draft.title, axis: .vertical)
                    .font(GS.font(.body, .semibold))
                    .lineLimit(1 ... 4)
                    .accessibilityLabel("Title")
            }
            SettingsSection("Description") {
                TextField("Add details", text: $draft.description, axis: .vertical)
                    .font(GS.font(.body))
                    .lineLimit(4 ... 14)
                    .accessibilityLabel("Description")
            }
            if choicesMissing { ChoicesMissing { await loadChoices() } }
            SettingsSection {
                SettingsPicker("Status", selection: $draft.status, current: TaskItem.statusLabel(draft.status)) {
                    ForEach(TaskItem.statusOrder, id: \.self) { status in
                        Label(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status)).tag(status)
                    }
                }
                SettingsPicker("Priority", selection: $draft.priority, current: draft.priority.capitalized) {
                    ForEach(TaskItem.priorityOrder, id: \.self) { priority in
                        Label(priority.capitalized, systemImage: TaskItem.prioritySymbol(priority)).tag(priority)
                    }
                }
                SettingsPicker("Assignee", selection: $draft.assignee) {
                    Text("Nobody").tag("")
                    Text("Me").tag("user:\(me)")
                    Section("Agents") {
                        ForEach(agents) { Text($0.name).tag("agent:\($0.id)") }
                    }
                    if !people.isEmpty {
                        Section("People") {
                            ForEach(people) { Text($0.name).tag("user:\($0.id)") }
                        }
                    }
                    // Someone not in these lists keeps their place.
                    if !draft.assignee.isEmpty, !knownAssignees.contains(draft.assignee) {
                        Text(row.assigneeName ?? "Current assignee").tag(draft.assignee)
                    }
                }
            }
            SettingsSection {
                SettingsPicker("Project", selection: $draft.projectId) {
                    Text("None").tag("")
                    ForEach(projects) { Text($0.name).tag($0.id) }
                    unknownOption(draft.projectId, known: projects.map(\.id), name: "Current project")
                }
                SettingsPicker("Goal", selection: $draft.goalId) {
                    Text("None").tag("")
                    ForEach(goals) { Text($0.title).tag($0.id) }
                    unknownOption(draft.goalId, known: goals.map(\.id), name: "Current goal")
                }
                SettingsChevron {
                    Picker("Parent task", selection: $draft.parentId) {
                        Text("None").tag("")
                        ForEach(tasks) { Text(taskName($0)).tag($0.id) }
                        unknownOption(draft.parentId, known: tasks.map(\.id), name: parentName)
                    }
                    .pickerStyle(.navigationLink)
                    .buttonStyle(.plain)
                }
                Toggle("Due date", isOn: Binding(
                    get: { !draft.dueDate.isEmpty },
                    set: { draft.dueDate = $0 ? (draft.dueDate.isEmpty ? Self.day(.now) : draft.dueDate) : "" }
                ))
                if !draft.dueDate.isEmpty {
                    DatePicker("Due", selection: Binding(get: { Self.date(draft.dueDate) ?? .now }, set: { draft.dueDate = Self.day($0) }), displayedComponents: .date)
                }
            } footer: {
                Text("A due date is only kept on a task under a plan goal.")
            }
            SettingsSection {
                NavigationLink {
                    TaskMultiPick(title: "Labels", options: labels.map { ($0.id, $0.name) }, selection: $draft.labelIds)
                } label: {
                    SettingsChevron {
                        LabeledContent("Labels", value: summary(draft.labelIds, names: Dictionary(labels.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })))
                    }
                }
                .buttonStyle(.plain)
                NavigationLink {
                    TaskMultiPick(title: "Blocked by", options: blockerOptions, selection: $draft.blockedByIds)
                } label: {
                    SettingsChevron {
                        LabeledContent("Blocked by", value: summary(draft.blockedByIds, names: Dictionary(blockerOptions, uniquingKeysWith: { a, _ in a })))
                    }
                }
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder
    private func unknownOption(_ id: String, known: [String], name: String) -> some View {
        if !id.isEmpty, !known.contains(id) { Text(name).tag(id) }
    }

    private var knownAssignees: Set<String> {
        Set(agents.map { "agent:\($0.id)" } + people.map { "user:\($0.id)" } + ["user:\(me)"])
    }

    private var parentName: String {
        details?.ancestors?.first { $0.id == draft.parentId }.map { "\($0.identifier.map { "\($0) · " } ?? "")\($0.title)" } ?? "Current parent"
    }

    private var blockerOptions: [(String, String)] {
        var options = tasks.map { ($0.id, taskName($0)) }
        for ref in details?.blockedBy ?? [] where !options.contains(where: { $0.0 == ref.id }) {
            options.append((ref.id, "\(ref.identifier.map { "\($0) · " } ?? "")\(ref.title)"))
        }
        return options
    }

    private func taskName(_ task: TaskItem) -> String {
        "\(task.identifier.map { "\($0) · " } ?? "")\(task.title)"
    }

    private func summary(_ ids: Set<String>, names: [String: String]) -> String {
        if ids.isEmpty { return "None" }
        if ids.count == 1, let name = names[ids.first!] { return name }
        return "\(ids.count)"
    }

    // MARK: Loading and saving

    private func load() async {
        loadError = nil
        let client = session.client
        do {
            let loaded = try await client.taskDetails(id: row.id)
            details = loaded
            original = TaskDraft(loaded)
            draft = original
        } catch GSAMError.signedOut {
            onSessionEnded()
            return
        } catch is CancellationError {
            return
        } catch {
            loadError = error.localizedDescription
            return
        }
        await loadChoices()
    }

    /// The pickers' choices: one that fails leaves its list short and says so; the sheet still works.
    private func loadChoices() async {
        let client = session.client
        let companyId = row.company.id
        let me = me
        async let people = choices { try await client.people(companyId: companyId, except: me) }
        async let projects = choices { try await client.wsProjects(companyId: companyId) }
        async let goals = choices { try await client.wsGoals(companyId: companyId) }
        async let labels = choices { try await client.labels(companyId: companyId) }
        async let tasks = choices { try await client.tasks(companyId: companyId, statuses: ["backlog", "todo", "in_progress", "in_review", "blocked"]) }
        let loaded = await (people, projects, goals, labels, tasks)
        guard !Task.isCancelled else { return }
        if let people = loaded.0 { self.people = people }
        if let projects = loaded.1 { self.projects = projects.filter { $0.archivedAt == nil } }
        if let goals = loaded.2 { self.goals = goals }
        if let labels = loaded.3 { self.labels = labels }
        if let tasks = loaded.4 { self.tasks = tasks.filter { $0.id != row.id } }
        choicesMissing = loaded.0 == nil || loaded.1 == nil || loaded.2 == nil || loaded.3 == nil || loaded.4 == nil
    }

    private func save() async {
        // Never sends without a sign-in; the demo's client talks to no server.
        guard session.client.token != nil else { onSessionEnded(); return }
        guard let details else { return }
        saving = true
        saveError = nil
        defer { saving = false }
        let client = session.client
        do {
            // Someone else saved since this sheet opened: show theirs first.
            let latest = try await client.taskDetails(id: row.id)
            if latest.updatedAt != details.updatedAt {
                takeLatest(latest)
                return
            }
            let fields = draft.changes(from: original)
            guard !fields.isEmpty else { dismiss(); return }
            let saved = try await client.editTask(id: row.id, fields: fields)
            onSaved(saved)
            dismiss()
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch GSAMError.server(status: 409, _) {
            if let latest = try? await client.taskDetails(id: row.id) { takeLatest(latest) }
            else { saveError = "Someone else changed this task. Close and open it again." }
        } catch {
            saveError = "Could not save. \(error.localizedDescription)"
        }
    }

    /// Shows the task as it is now, with this sheet's own edits on top.
    private func takeLatest(_ latest: TaskDetails) {
        let fresh = TaskDraft(latest)
        draft = draft.rebased(from: original, onto: fresh)
        original = fresh
        details = latest
        conflict = "Someone else changed this task. It now shows their changes; your edits are kept. Check it and save again."
    }

    static func day(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func date(_ day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
}

/// A checklist of choices (labels, blockers), with search.
struct TaskMultiPick: View {
    let title: String
    let options: [(String, String)]
    @Binding var selection: Set<String>
    @State private var search = ""

    private var visible: [(String, String)] {
        let query = search.trimmingCharacters(in: .whitespaces)
        return query.isEmpty ? options : options.filter { $0.1.localizedCaseInsensitiveContains(query) }
    }

    var body: some View {
        List {
            if options.isEmpty {
                Text("Nothing to choose from.").foregroundStyle(GS.mutedForeground)
            }
            ForEach(visible, id: \.0) { id, name in
                Button {
                    if selection.contains(id) { selection.remove(id) } else { selection.insert(id) }
                } label: {
                    HStack {
                        Text(name).foregroundStyle(GS.foreground)
                        Spacer()
                        if selection.contains(id) {
                            Image(systemName: "checkmark").foregroundStyle(GS.primary).fontWeight(.semibold)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .accessibilityLabel(name)
                .accessibilityAddTraits(selection.contains(id) ? .isSelected : [])
            }
        }
        .searchable(text: $search)
        .scrollContentBackground(.hidden)
        .background { AuroraBackground().ignoresSafeArea() }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
