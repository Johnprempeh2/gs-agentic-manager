import SwiftUI

/// A focus session: the agent chat (bubbles, Markdown, files, dictation, the
/// reply line, Find, cards in the thread) on the session's task, with the
/// project, its deliverables, Open or Done, and Bring in above it.
struct FocusSessionView: View {
    let route: FocusRoute
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: FocusSessionModel
    @State private var chat: ChatModel
    @State private var showsDeliverables = false
    @State private var showsBringIn = false
    @State private var showsWork = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    init(route: FocusRoute, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.route = route
        self.session = session
        self.onSessionEnded = onSessionEnded
        // Plain values only: nothing loads or saves until the screen shows.
        _model = State(initialValue: FocusSessionModel(route: route, session: session, onSessionEnded: onSessionEnded))
        _chat = State(initialValue: ChatModel(conversation: route.conversation, session: session,
                                              onSessionEnded: onSessionEnded, draft: route.draft))
    }

    var body: some View {
        ChatView(model: chat, composerPrompt: "Message \(route.names[route.leadId ?? ""] ?? "the lead")")
            .safeAreaInset(edge: .top, spacing: 0) { bar }
            .task { await model.watch() }
            .onChange(of: chat.messages.last?.id) { old, _ in
                // The first page is the opening, not news.
                if old != nil { Task { await model.refreshWork(heard: true) } }
            }
            .onChange(of: model.scope) { chat.scopeChanged(model.scope) }
            .sheet(isPresented: $showsWork) {
                SessionWorkSheet(model: model, session: session, onSessionEnded: onSessionEnded) {
                    showsWork = false
                    showsDeliverables = true
                }
                .presentationDetents([.medium, .large])
            }
            .sheet(isPresented: $showsDeliverables) {
                FocusDeliverablesSheet(model: model, company: route.project.company, names: route.names,
                                       session: session, onSessionEnded: onSessionEnded)
                    .presentationDetents([.medium, .large])
            }
            .sheet(isPresented: $showsBringIn) {
                BringInSheet(model: model) {
                    showsBringIn = false
                    Task { await model.refreshWork() }
                }
            }
            .sensoryFeedback(.success, trigger: model.broughtIn)
            .sensoryFeedback(.success, trigger: model.progress?.isAllDone) { old, new in old == false && new == true }
            .alert("Something went wrong", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model.actionError ?? "")
            }
    }

    /// The project, the deliverables button and Open or Done, in one slim row.
    /// Where the project's name would truncate, Deliverables shrinks to its count.
    private var bar: some View {
        VStack(spacing: GS.Space.xs) {
            if typeSize.isAccessibilitySize {
                ScrollView(.horizontal, showsIndicators: false) { barRow(compact: false) }
            } else {
                ViewThatFits(in: .horizontal) {
                    barRow(compact: false)
                    barRow(compact: true)
                }
            }
            if let progress = model.progress {
                Button { showsWork = true } label: { SessionProgressRow(progress: progress) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Tasks: \(progress.count). \(progress.now)")
                    .accessibilityHint("Shows the tasks this session set off")
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, GS.Space.margin)
        .padding(.vertical, GS.Space.xs)
        .background(GS.background)
        .animation(reduceMotion ? nil : .snappy, value: model.isDone)
        .animation(reduceMotion ? nil : .snappy, value: model.progress)
    }

    private func barRow(compact: Bool) -> some View {
        HStack(spacing: 6) {
            HStack(spacing: 6) {
                Circle().fill(Color(projectHex: route.project.item.color)).frame(width: 8, height: 8)
                Text(route.project.item.name)
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(1)
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 32)
            .background(Capsule().fill(GS.card))
            .overlay(Capsule().strokeBorder(GS.border))
            .accessibilityElement(children: .combine)
            .accessibilityLabel("Project: \(route.project.item.name)")
            Spacer(minLength: 0)
            Button { showsDeliverables = true } label: {
                Label(deliverablesTitle(compact: compact), systemImage: "shippingbox")
                    .font(GS.font(.caption, .semibold))
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 10)
                    .frame(minHeight: 32)
                    .background(Capsule().fill(GS.primary.opacity(0.12)))
                    .foregroundStyle(GS.primary)
                    .contentTransition(.numericText())
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(deliverablesTitle(compact: false))
            .accessibilityHint("Shows what this session has made")
            Menu {
                Picker("Status", selection: Binding(get: { model.isDone }, set: { done in Task { await model.setDone(done) } })) {
                    Label("Open", systemImage: "circle").tag(false)
                    Label("Done", systemImage: "checkmark.circle.fill").tag(true)
                }
            } label: {
                Label(model.isDone ? "Done" : "Open", systemImage: model.isDone ? "checkmark.circle.fill" : "circle")
                    .font(GS.font(.caption, .semibold))
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 10)
                    .frame(minHeight: 32)
                    .background(Capsule().fill(model.isDone ? GS.status("done").opacity(0.15) : GS.card))
                    .overlay(Capsule().strokeBorder(GS.border))
                    .foregroundStyle(model.isDone ? GS.status("done") : GS.foreground)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Status")
            .accessibilityValue(model.isDone ? "Done" : "Open")
            .sensoryFeedback(.selection, trigger: model.isDone)
            Button { showsBringIn = true } label: {
                Image(systemName: "link.badge.plus")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(GS.primary)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(GS.card))
                    .overlay(Circle().strokeBorder(GS.border))
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Bring in a task")
            .accessibilityHint("Links another task of the project to this session")
        }
    }

    private func deliverablesTitle(compact: Bool) -> String {
        if model.deliverablesLoading { return compact ? "…" : "Deliverables" }
        return compact ? "\(model.deliverables.count)" : "Deliverables · \(model.deliverables.count)"
    }
}

/// "1 of 3 done · Juno is on “Write the replies”", with a ring that fills.
private struct SessionProgressRow: View {
    let progress: SessionProgress
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var ring: CGFloat = 16

    var body: some View {
        HStack(spacing: 10) {
            ZStack {
                Circle().stroke(GS.border, lineWidth: 3)
                Circle().trim(from: 0, to: Double(progress.done) / Double(progress.total))
                    .stroke(GS.primary, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            .frame(width: ring, height: ring)
            (Text(progress.count).font(GS.font(.caption, .bold)).foregroundStyle(GS.foreground)
                + Text(progress.isAllDone ? "" : " · \(progress.now)").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground))
                .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                .contentTransition(.numericText())
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.caption2.weight(.bold)).foregroundStyle(GS.mutedForeground)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .frame(minHeight: GS.Size.control)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
        .contentShape(Rectangle())
    }
}

/// The tasks a session set off; a tap opens one.
private struct SessionWorkSheet: View {
    let model: FocusSessionModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    let showDeliverables: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var link: AppLink?

    /// Everything is done: what it made, and closing the session.
    private func finished(_ progress: SessionProgress) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            HStack(spacing: GS.Space.s) {
                Image(systemName: "checkmark.seal.fill").foregroundStyle(GS.primary).accessibilityHidden(true)
                Text(progress.total == 1 ? "The task is done" : "All \(progress.total) tasks are done").foregroundStyle(GS.foreground)
            }
            .font(GS.font(.headline, .bold))
            if !model.deliverables.isEmpty {
                Button(action: showDeliverables) { Text("See what they made").frame(maxWidth: .infinity) }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
            Button {
                Task { await model.setDone(true) }
                dismiss()
            } label: {
                Text("Mark the session done")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(maxWidth: .infinity, minHeight: GS.Size.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
        .padding(.vertical, GS.Space.s)
    }

    var body: some View {
        NavigationStack {
            List {
                if let progress = model.progress, progress.isAllDone, !model.isDone { finished(progress).wsRow() }
                ForEach(model.workRows) { row in
                    Button { link = .task(prefix: row.company.issuePrefix, id: row.id) } label: {
                        TaskRowView(row: row).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .wsRow()
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .gsRefreshable { await model.refreshWork() }
            .navigationTitle(model.progress.map { "Tasks · \($0.count)" } ?? "Tasks")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .appLink($link, session: session, onSessionEnded: onSessionEnded)
        }
    }
}

/// The session's deliverables, and its sub-tasks', newest first.
struct FocusDeliverablesSheet: View {
    let model: FocusSessionModel
    let company: Company
    let names: [String: String]
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                if model.deliverablesLoading {
                    ForEach(0 ..< 2, id: \.self) { _ in TaskDeliverableButton.skeleton.wsRow() }
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("Loading deliverables")
                } else if model.deliverables.isEmpty, model.deliverablesProblem == nil {
                    GSEmptyState(title: "Nothing yet", symbol: "shippingbox",
                                 message: "Files, documents and drafts the lead makes for this session show here.")
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 24)
                        .listRowBackground(Color.clear)
                        .listRowSeparator(.hidden)
                }
                ForEach(model.deliverables) { entry in
                    TaskDeliverableButton(
                        item: entry.item, issueId: entry.task.id, company: company, names: names,
                        session: session, onSessionEnded: onSessionEnded,
                        context: entry.task.id == model.session.id ? nil : entry.task.identifier ?? entry.task.title
                    )
                    .wsRow()
                }
                if let problem = model.deliverablesProblem {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.destructive)
                        .wsRow()
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle(model.deliverablesLoading ? "Deliverables" : "Deliverables · \(model.deliverables.count)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .environment(\.gsamClient, session.client)
        }
    }
}

/// Bring in: pick a task of the project, then how it joins the session.
struct BringInSheet: View {
    let model: FocusSessionModel
    let done: () -> Void
    @State private var search = ""
    @State private var picked: TaskItem?
    @State private var sending = false

    private var shown: [TaskItem] {
        let query = search.trimmingCharacters(in: .whitespaces)
        return model.candidates.filter {
            query.isEmpty || $0.title.localizedCaseInsensitiveContains(query) || ($0.identifier ?? "").localizedCaseInsensitiveContains(query)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(shown) { task in
                        Button { picked = task } label: {
                            HStack(spacing: 10) {
                                Image(systemName: TaskItem.statusSymbol(task.status))
                                    .foregroundStyle(GS.status(task.status))
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(task.listTitle).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                                        .multilineTextAlignment(.leading)
                                    Text([task.identifier, TaskItem.statusLabel(task.status)].compactMap { $0 }.joined(separator: " · "))
                                        .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                }
                                Spacer(minLength: 0)
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(sending)
                    }
                } footer: {
                    Text("The lead is told in the thread, so it can use the task's work here.")
                }
            }
            .overlay {
                if shown.isEmpty {
                    GSEmptyState(title: "No tasks to bring in", symbol: "checklist",
                                 message: search.isEmpty ? "This project has no other tasks yet." : "Try another word.")
                }
            }
            .searchable(text: $search, prompt: "Search the project's tasks")
            .navigationTitle("Bring in a task")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: done) }
            }
            .confirmationDialog(picked?.title ?? "", isPresented: Binding(get: { picked != nil }, set: { if !$0 { picked = nil } }),
                                titleVisibility: .visible, presenting: picked) { task in
                ForEach(BringInLink.allCases) { link in
                    Button(link.label) {
                        sending = true
                        Task {
                            let ok = await model.bringIn(task, as: link)
                            sending = false
                            if ok { done() }
                        }
                    }
                }
                Button("Cancel", role: .cancel) {}
            }
        }
    }
}
