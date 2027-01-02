import SwiftUI

/// The team: who is working on what, at a glance. An agent opens to its
/// profile (AgentProfileView.swift).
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
    @State private var makesPicture = false
    @State private var dresses = false

    var body: some View {
        if embedded {
            content
                .gsReadableWidth()
                .gsTopGlow(height: 420)
                .navigationTitle("Agents")
                .gsColumnTitle()
                .toolbar { chartToggle }
                .task { await model.loadIfStale() }
        } else {
            standalone
        }
    }

    private var standalone: some View {
        NavigationStack {
            content
                .gsReadableWidth()
                .gsTopGlow(height: 420)
                .navigationTitle("Agents")
                .gsColumnTitle()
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
                .sensoryFeedback(.warning, trigger: model.actionError) { _, new in new != nil }
                .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(model.actionError ?? "")
                }
        }
        .task {
            await model.loadIfStale()
            // Message needs the chats to open an agent's existing conversation.
            if case .loading = messages.state { await messages.loadIfStale() }
        }
    }

    private var chartToggle: some ToolbarContent {
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button {
                showsTeamLive = true
            } label: {
                Label("Team view", systemImage: "circle.hexagongrid")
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
                OrgChartView(rows: rows, model: model, showsCompany: session.companies.count > 1)
            } else {
                list
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .gsRefreshable {
            session.client.agentsStore.clear()
            await model.load()
        }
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
                    GSEmptyState(title: "No agents yet", symbol: "person.3", message: "Your first agent leads the team and hires the rest with you.") {
                        Button("Hire an agent") { NotificationRouter.shared.openFromOutside(.open("gsam://settings/hire")) }
                            .buttonStyle(GSPrimaryButtonStyle())
                    }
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
                    .listRowBackground(Color.clear)
                    .listRowSeparatorTint(GS.border)
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
                }
                if !rows.isEmpty {
                    Button { makesPicture = true } label: {
                        Label("Make a team picture", systemImage: "photo.on.rectangle.angled")
                            .font(GS.font(.subheadline, .semibold))
                            .frame(maxWidth: .infinity, minHeight: GS.Size.control)
                    }
                    .buttonStyle(.borderless)
                    .tint(GS.primary)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .sheet(isPresented: $makesPicture) { TeamPictureSheet(rows: rows, client: session.client) }
                    Button { dresses = true } label: {
                        Label("Dress the team", systemImage: "paintbrush")
                            .font(GS.font(.subheadline, .semibold))
                            .frame(maxWidth: .infinity, minHeight: GS.Size.control)
                    }
                    .buttonStyle(.borderless)
                    .tint(GS.primary)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .sheet(isPresented: $dresses) { TeamLooksSheet(rows: rows, client: session.client) }
                }
            }
        }
        .gsScrollEdgeFade()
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
        if let standstill = row.standstill { return standstill }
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
