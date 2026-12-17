import SwiftUI

/// The team: who is working on what, at a glance. An agent opens to its
/// tasks, a Message button, and Pause or Resume.
struct AgentsView: View {
    let model: AgentsModel
    let tasks: TasksModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Pushed inside another screen's stack (Today), which owns the destinations.
    var embedded = false
    /// The org chart instead of the list.
    #if DEBUG
    @State private var showsChart = DemoMode.opensOrgChart
    #else
    @State private var showsChart = false
    #endif
    @State private var showsTeamLive = false

    var body: some View {
        if embedded {
            content
                .gsReadableWidth()
                .background(GS.background)
                .navigationTitle("Agents")
                .navigationBarTitleDisplayMode(.large)
                .toolbar { chartToggle }
                .task { await model.load() }
        } else {
            standalone
        }
    }

    private var standalone: some View {
        NavigationStack {
            content
                .gsReadableWidth()
                .background(GS.background)
                .navigationTitle("Agents")
                .navigationBarTitleDisplayMode(.large)
                .toolbar {
                    ToolbarItem(placement: .topBarLeading) { AccountMenu() }
                    chartToggle
                }
                .navigationDestination(for: AgentRow.self) { row in
                    AgentDetailView(row: row, model: model, messages: messages, session: session, onSessionEnded: onSessionEnded)
                }
                .navigationDestination(for: TaskRow.self) { row in
                    TaskDetailView(row: row, model: tasks, session: session, onSessionEnded: onSessionEnded)
                }
                .navigationDestination(for: Conversation.self) { conversation in
                    ChatView(
                        model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
                        showsCompany: session.companies.count > 1
                    )
                }
                .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(model.actionError ?? "")
                }
        }
        .task {
            await model.load()
            // Message needs the chats to open an agent's existing conversation.
            if case .loading = messages.state { await messages.load() }
        }
    }

    private var chartToggle: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                showsTeamLive = true
            } label: {
                Label("Team live", systemImage: "circle.hexagongrid")
            }
            .accessibilityHint("Shows the team as a live map")
            Button {
                showsChart.toggle()
            } label: {
                Label(showsChart ? "List" : "Org chart", systemImage: showsChart ? "list.bullet" : "point.3.connected.trianglepath.dotted")
            }
            .accessibilityHint(showsChart ? "Shows the team as a list" : "Shows who reports to whom")
        }
    }

    private var content: some View {
        Group {
            if showsChart, case let .loaded(rows) = model.state {
                OrgChartView(rows: rows, model: model, messages: messages, showsCompany: session.companies.count > 1)
            } else {
                list
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .refreshable { await model.load() }
        .fullScreenCover(isPresented: $showsTeamLive) {
            TeamLiveView(agents: model, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded)
        }
        .overlay {
            switch model.state {
            case .loading:
                ProgressView()
            case let .failed(message):
                GSEmptyState(title: "Could not load agents", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(rows):
                if rows.isEmpty {
                    GSEmptyState(title: "No agents yet", symbol: "person.3", message: "Hire agents on the website; they show here.")
                }
            }
        }
    }

    private var list: some View {
        List {
            if case let .loaded(rows) = model.state {
                ForEach(rows) { row in
                    NavigationLink(value: row) {
                        AgentRowView(row: row, showsCompany: session.companies.count > 1)
                            .alignmentGuide(.listRowSeparatorLeading) { _ in -16 }
                    }
                    .gsHidesDisclosure()
                    .listRowSeparator(row.id == rows.last?.id ? .hidden : .visible, edges: .bottom)
                    .listRowBackground(GS.background)
                    .listRowSeparatorTint(GS.border)
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                }
            }
        }
    }
}

struct AgentRowView: View {
    let row: AgentRow
    var showsCompany = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !typeSize.isAccessibilitySize {
                Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 44, live: row.agent.isWorking)
            }
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(row.agent.name)
                        .font(GS.font(size: 15, .bold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                    if row.isLead {
                        Text("Lead")
                            .font(GS.font(.caption2, .bold))
                            .foregroundStyle(GS.primaryForeground)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(GS.primary))
                    }
                    Spacer(minLength: 0)
                    if !typeSize.isAccessibilitySize { AgentStatusPill(agent: row.agent) }
                }
                // Under the name at the largest sizes, so the name keeps the row.
                if typeSize.isAccessibilitySize { AgentStatusPill(agent: row.agent) }
                if let title = row.agent.title ?? (showsCompany ? row.company.name : nil) {
                    Text(title)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
                Text(nowLine)
                    .font(GS.font(size: 14, relativeTo: .subheadline))
                    .foregroundStyle(row.current == nil ? GS.mutedForeground : GS.foreground)
                    .lineLimit(typeSize.isAccessibilitySize ? 4 : 2)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var nowLine: String {
        if let current = row.current {
            return "\(current.task.identifier.map { "\($0) " } ?? "")\(current.task.title)"
        }
        if row.isPaused { return "Paused. Takes no new work." }
        let open = row.tasks.count
        return open == 0 ? "No open tasks" : "\(open) open task\(open == 1 ? "" : "s"), none started"
    }
}

struct AgentStatusPill: View {
    let agent: Agent

    var body: some View {
        Text(agent.statusLabel)
            .font(GS.font(.caption, .semibold))
            .foregroundStyle(foreground)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(background))
            .fixedSize()
    }

    private var foreground: Color {
        switch agent.status {
        case "running": GS.primaryForeground
        case "error": .white
        default: GS.foreground
        }
    }

    private var background: Color {
        switch agent.status {
        case "running": GS.primary
        case "error": GS.destructive
        default: GS.muted
        }
    }
}

struct AgentDetailView: View {
    let row: AgentRow
    let model: AgentsModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var confirmingPause = false
    @State private var makingLead = false
    @State private var leadError: String?

    private var current: AgentRow { model.row(id: row.id) ?? row }

    var body: some View {
        let row = current
        ScrollView {
            VStack(spacing: 16) {
                VStack(spacing: 8) {
                    Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 96, live: row.agent.isWorking)
                    Text(row.agent.name)
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                    if let title = row.agent.title {
                        Text(title)
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    AgentStatusPill(agent: row.agent)
                }
                .multilineTextAlignment(.center)
                .padding(.top, 8)

                HStack(spacing: 10) {
                    NavigationLink(value: messages.conversation(for: row.agent, in: row.company)) {
                        Label("Message", systemImage: "bubble.left.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GSPrimaryButtonStyle())

                    Button {
                        if row.isPaused {
                            Task { await model.setPaused(false, row) }
                        } else {
                            confirmingPause = true
                        }
                    } label: {
                        HStack(spacing: 6) {
                            if model.working.contains(row.id) { ProgressView() }
                            Label(row.isPaused ? "Resume" : "Pause", systemImage: row.isPaused ? "play.fill" : "pause.fill")
                        }
                        .font(GS.font(.body, .semibold))
                        .foregroundStyle(GS.foreground)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 13)
                        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
                    }
                    .disabled(model.working.contains(row.id))
                    .confirmationDialog("Pause \(row.agent.name)?", isPresented: $confirmingPause, titleVisibility: .visible) {
                        Button("Pause", role: .destructive) { Task { await model.setPaused(true, row) } }
                    } message: {
                        Text("Its running work stops and it takes no new tasks until you resume it.")
                    }
                }

                if !row.isLead, !row.isPaused, row.agent.status != "pending_approval" {
                    Button {
                        Task { await makeLead(row) }
                    } label: {
                        HStack(spacing: 6) {
                            if makingLead { ProgressView() }
                            Label("Make lead", systemImage: "star")
                        }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 10)
                    }
                    .disabled(makingLead)
                    .accessibilityHint("New chats, Ask, the widget and Siri go to \(row.agent.name)")
                }

                if let share = row.budgetShare {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("Spend this month")
                            Spacer()
                            Text("\(money(row.agent.spentMonthlyCents ?? 0)) of \(money(row.agent.budgetMonthlyCents ?? 0))")
                        }
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.mutedForeground)
                        ProgressView(value: min(share, 1))
                            .tint(share >= 0.9 ? GS.destructive : GS.primary)
                    }
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                }

                VStack(alignment: .leading, spacing: 0) {
                    Text("Open tasks (\(row.tasks.count))")
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.mutedForeground)
                        .padding(.bottom, 8)
                    if row.tasks.isEmpty {
                        Text("Nothing assigned right now.")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    ForEach(row.tasks) { task in
                        NavigationLink(value: task) {
                            TaskRowView(row: task)
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Divider().overlay(GS.border)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .gsReadableWidth()
        .background(GS.background)
        .navigationTitle(row.agent.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .refreshable { await model.load() }
        .alert("Lead not changed", isPresented: Binding(get: { leadError != nil }, set: { if !$0 { leadError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(leadError ?? "")
        }
    }

    private func makeLead(_ row: AgentRow) async {
        makingLead = true
        defer { makingLead = false }
        do {
            await messages.apply(try await model.makeLead(row))
        } catch {
            leadError = error.localizedDescription
        }
    }

    private func money(_ cents: Int) -> String {
        // GSAM budgets are in US dollars; show "$312" whatever the phone's region.
        "$" + (cents / 100).formatted(.number.grouping(.automatic))
    }
}
