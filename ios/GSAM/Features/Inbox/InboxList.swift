import SwiftUI

/// Where Tasks opens: the task list, or Updates (what was Inbox).
enum TasksSection: String, CaseIterable, Identifiable, Sendable {
    case tasks, updates
    var id: String { rawValue }
    var label: String {
        switch self {
        case .tasks: "My tasks"
        case .updates: "Updates"
        }
    }
}

/// Updates, inside Tasks (it was the Inbox tab): every task John is part of,
/// newest first, grouped by day. Swipe right to mark read or unread, left to
/// archive (with Undo). Rows open through the host's `TaskRow` destination.
struct InboxList: View {
    @Bindable var model: InboxModel
    let session: Session
    @State private var archived = 0
    @State private var undoTask: Task<Void, Never>?

    var body: some View {
        content
            .background(GS.background)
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
            .sensoryFeedback(.impact(weight: .light), trigger: archived)
    }

    private var content: some View {
        // Worked out once per render, not once per row.
        let threads = model.threads
        return List {
            Picker("Show", selection: $model.filter) {
                ForEach(InboxModel.Filter.allCases) { filter in
                    Text(filter.label).tag(filter)
                }
            }
            .pickerStyle(.segmented)
            .sensoryFeedback(.selection, trigger: model.filter)
            .controlSize(.large)
            .listRowBackground(GS.background)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 6, trailing: 16))

            InboxCatchUp(rows: model.unreadRows)

            ForEach(InboxModel.grouped(threads.rows), id: \.title) { section in
                Section {
                    ForEach(section.rows) { row in
                        NavigationLink(value: row) {
                            InboxRow(row: row, showsCompany: session.companies.count > 1, subtasks: threads.folded[row.id]?.count)
                        }
                        // Opening it reads it, as the Inbox did.
                        .simultaneousGesture(TapGesture().onEnded {
                            if row.task.isUnreadForMe == true { Task { await model.setRead(true, row) } }
                        })
                        .gsHidesDisclosure()
                        .listRowSeparator(.hidden)
                        .listRowBackground(GS.background)
                        .listRowInsets(EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 16))
                        .swipeActions(edge: .leading, allowsFullSwipe: true) {
                            let unread = row.task.isUnreadForMe == true
                            Button {
                                Task { await model.setRead(unread, row) }
                            } label: {
                                Label(unread ? "Read" : "Unread", systemImage: unread ? "envelope.open" : "envelope.badge")
                            }
                            .tint(GS.live)
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                            Button {
                                archive(row)
                            } label: {
                                Label("Archive", systemImage: "archivebox")
                            }
                            .tint(GS.primary)
                        }
                        .contextMenu {
                            let unread = row.task.isUnreadForMe == true
                            Button(unread ? "Mark read" : "Mark unread", systemImage: unread ? "envelope.open" : "envelope.badge") {
                                Task { await model.setRead(unread, row) }
                            }
                            Button("Archive", systemImage: "archivebox") { archive(row) }
                        }
                        .accessibilityAction(named: "Archive") { archive(row) }
                    }
                } header: {
                    Label(section.title, systemImage: InboxModel.sectionSymbol(section.title))
                        .font(GS.font(.footnote, .bold))
                        .textCase(.uppercase)
                        .kerning(0.8)
                        .foregroundStyle(GS.mutedForeground)
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .refreshable { await model.load() }
        .overlay { stateOverlay }
        .animation(.snappy, value: model.state)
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
                Text("Archived \(row.task.identifier ?? "task")")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(1)
                Spacer()
                Button("Undo") {
                    undoTask?.cancel()
                    Task { await model.undoArchive() }
                }
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.primary)
                .frame(minWidth: 44, minHeight: 44)
            }
            .padding(.horizontal, 16)
            .gsGlass(cornerRadius: 24)
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
            .gsTransition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load updates", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.sections.isEmpty {
                GSEmptyState(
                    title: model.filter == .unread ? "All caught up" : "No updates",
                    symbol: model.filter == .unread ? "checkmark.seal" : "tray",
                    message: model.filter == .unread
                        ? "Nothing new since you last looked."
                        : "Tasks you create, comment on or are given show here."
                )
            }
        }
    }
}

struct InboxRow: View {
    let row: TaskRow
    var showsCompany = false
    /// How many sub-tasks' updates show on this row.
    var subtasks: Int? = nil

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Circle()
                .fill(row.task.isUnreadForMe == true ? GS.primary : Color.clear)
                .frame(width: 8, height: 8)
                .padding(.top, 7)
                .accessibilityHidden(true)
            TaskRowView(row: row, showsCompany: showsCompany, subtasks: subtasks.map(InboxModel.summary))
                .fontWeight(row.task.isUnreadForMe == true ? .semibold : nil)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(row.task.isUnreadForMe == true ? "Unread" : "")
    }
}
