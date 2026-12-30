import SwiftUI

/// Where Tasks opens: the task list, or Updates (what was Inbox).
enum TasksSection: String, CaseIterable, Identifiable, Sendable {
    case tasks, updates
    var id: String { rawValue }
}

/// Updates, inside Tasks (it was the Inbox tab): what others did on the tasks
/// John is part of, read like notifications. New ones first, then by day.
/// Swipe right to mark read or unread, left to archive (with Undo).
struct InboxList: View {
    @Bindable var model: InboxModel
    let session: Session
    let open: (TaskRow) -> Void
    /// Messages, Finished or Files: one kind of update.
    @State private var group: TaskUpdate.Group?
    @State private var archived = 0
    @State private var undoTask: Task<Void, Never>?

    var body: some View {
        content
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if model.unreadCount > 0 {
                        Button {
                            Task { await model.markAllRead() }
                        } label: {
                            Label("Mark all read", systemImage: "checkmark.circle")
                        }
                    }
                }
            }
            .overlay(alignment: .bottom) { undoBar }
            .sensoryFeedback(.warning, trigger: model.actionError) { _, new in new != nil }
            .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model.actionError ?? "")
            }
            .task(id: model.filter) { await model.loadIfStale() }
            // Again whenever the list brings newer activity.
            .task(id: model.newestActivity) {
                if model.newestActivity != nil { await model.loadUpdates() }
            }
            .sensoryFeedback(.impact(weight: .light), trigger: archived)
    }

    private var chips: [WSChips.Chip] {
        let kinds = model.updates == nil ? [] : TaskUpdate.Group.allCases.map { WSChips.Chip(id: $0.rawValue, label: $0.label) }
        let filters = InboxModel.Filter.allCases.map { WSChips.Chip(id: $0.rawValue, label: $0.label) }
        return filters.dropLast() + kinds + filters.suffix(1)
    }

    private var chip: Binding<String> {
        Binding(get: { group?.rawValue ?? model.filter.rawValue }, set: { id in
            group = TaskUpdate.Group(rawValue: id)
            model.filter = InboxModel.Filter(rawValue: id) ?? .mine
        })
    }

    private var content: some View {
        // Worked out once per render, not once per row.
        let sections = model.updatesTried ? UpdateStack.sections(model.stacks(group)) : []
        return List {
            WSChips(chips: chips, selection: chip)
                .sensoryFeedback(.selection, trigger: chip.wrappedValue)
                .wsHeaderRow()

            InboxCatchUp(rows: model.unreadRows) { row in
                Task { await model.setRead(true, row) }
                open(row)
            }

            ForEach(sections, id: \.title) { section in
                Section {
                    ForEach(section.rows) { stack in card(stack) }
                } header: {
                    GSSectionHeader(section.title, symbol: InboxModel.sectionSymbol(section.title))
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .gsScrollEdgeFade()
        .refreshable {
            await model.load()
            await model.loadUpdates()
        }
        .overlay { stateOverlay(isEmpty: sections.isEmpty) }
        .animation(.snappy, value: model.state)
    }

    private func card(_ stack: UpdateStack) -> some View {
        let row = stack.row
        let unread = stack.isUnread
        return UpdateCard(stack: stack, agents: model.agents, showsCompany: session.companies.count > 1) { task in
            // Opening it reads it.
            if unread { Task { await model.setRead(true, row) } }
            open(task)
        }
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 5, leading: GS.Space.margin, bottom: 5, trailing: GS.Space.margin))
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            Button {
                Task { await model.setRead(unread, row) }
            } label: {
                Label(unread ? "Read" : "Unread", systemImage: unread ? "envelope.open" : "envelope.badge")
            }
            .tint(GS.live)
        }
        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
            Button { archive(row) } label: { Label("Archive", systemImage: "archivebox") }
                .tint(GS.primary)
        }
        .contextMenu {
            Button(unread ? "Mark read" : "Mark unread", systemImage: unread ? "envelope.open" : "envelope.badge") {
                Task { await model.setRead(unread, row) }
            }
            Button("Archive", systemImage: "archivebox") { archive(row) }
        }
        .accessibilityAction(named: "Archive") { archive(row) }
    }

    private func archive(_ row: TaskRow) {
        archived += 1
        Task { await model.archive(row) }
        undoTask?.cancel()
        undoTask = Task {
            try? await Task.sleep(for: .seconds(4))
            guard !Task.isCancelled else { return }
            withAnimation { model.clearUndo() }
        }
    }

    @ViewBuilder
    private var undoBar: some View {
        if let row = model.lastArchived {
            HStack(spacing: 12) {
                Image(systemName: "archivebox.fill").foregroundStyle(GS.primary)
                VStack(alignment: .leading, spacing: 0) {
                    Text("Archived").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    Text(row.task.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).lineLimit(1)
                }
                .padding(.vertical, GS.Space.s)
                .accessibilityElement(children: .combine)
                Spacer()
                Button("Undo") {
                    undoTask?.cancel()
                    Task { await model.undoArchive() }
                }
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.gsTap(minWidth: GS.Size.control))
            }
            .padding(.horizontal, 16)
            .gsGlass(cornerRadius: 24)
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            .gsTransition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    @ViewBuilder
    private func stateOverlay(isEmpty: Bool) -> some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load updates", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if !model.updatesTried {
                ProgressView()
            } else if isEmpty, let group {
                GSEmptyState(title: "Nothing here", symbol: "tray", message: "No \(Self.nouns(group)) on your tasks in the last two weeks.")
            } else if isEmpty {
                GSEmptyState(
                    title: model.filter == .unread ? "All caught up" : "No updates",
                    symbol: model.filter == .unread ? "checkmark.seal" : "tray",
                    message: model.filter == .unread
                        ? "Nothing new since you last looked."
                        : "When someone writes, finishes or asks something on a task you are part of, it shows here."
                )
            }
        }
    }

    private static func nouns(_ group: TaskUpdate.Group) -> String {
        switch group {
        case .messages: "messages or questions"
        case .finished: "finished work"
        case .files: "deliverables, documents or files"
        }
    }
}
