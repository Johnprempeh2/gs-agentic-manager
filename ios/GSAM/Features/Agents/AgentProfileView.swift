import SwiftUI

/// An agent's profile: who it is and where it sits, Chat, Call, Give work
/// and Make lead, its budget, what it is on now, its week and its recent runs.
struct AgentDetailView: View {
    let row: AgentRow
    let model: AgentsModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var profile: AgentProfileModel
    @State private var confirmingPause = false
    @State private var makingLead = false
    @State private var leadError: String?
    @State private var callStatus: VoiceCallStatus?
    @State private var calling = false
    @State private var watching: RunWatchRoute?
    @State private var tasks: TasksModel
    @State private var giving = false
    @State private var changingLook = false
    /// The task just given, opened.
    @State private var given: TaskRow?
    @Environment(\.motion) private var motion
    @Environment(\.dynamicTypeSize) private var typeSize

    init(row: AgentRow, model: AgentsModel, messages: ConversationsModel, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.row = row
        self.model = model
        self.messages = messages
        self.session = session
        self.onSessionEnded = onSessionEnded
        _profile = State(initialValue: AgentProfileModel(session: session, onSessionEnded: onSessionEnded))
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
    }

    private var current: AgentRow { model.row(id: row.id) ?? row }

    private var team: [AgentRow] {
        guard case let .loaded(rows) = model.state else { return [] }
        return rows.filter { $0.company.id == current.company.id }
    }

    private var loadedProfile: AgentProfile? {
        if case let .loaded(loaded) = profile.state { loaded } else { nil }
    }

    var body: some View {
        let row = current
        ScrollView {
            VStack(spacing: GS.Space.l) {
                hero(row)
                actions(row)
                if row.agent.status == "error" {
                    ProblemCard(row: row, profile: loadedProfile, model: model) { watching = RunWatchRoute(row: row) }
                }
                if let share = row.budgetShare { BudgetCard(agent: row.agent, share: share, paused: row.isPaused) }
                else if row.isPaused, row.agent.pauseReason == "budget" { BudgetCard(agent: row.agent, share: 1, paused: true) }
                nowSection(row)
                profileSections
            }
            .padding(.horizontal, GS.Space.margin)
            .padding(.bottom, GS.Space.xxl)
        }
        .gsReadableWidth()
        .gsScrollEdgeFade()
        .gsTopGlow(height: 480)
        .gsTitleAfterScroll(row.agent.name, past: 200)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .toolbar { pauseButton(row) }
        .pageLink(row.agent.name, "agents/\(row.id)", company: row.company)
        .gsRefreshable {
            model.session.client.agentsStore.clear()
            await model.load()
            await profile.load(current)
        }
        .task(id: row.id) {
            #if DEBUG
            if DemoMode.opensWatch { DemoMode.opensWatch = false; watching = RunWatchRoute(row: row) }
            #endif
            await profile.load(row)
        }
        .opens($watching) {
            RunWatchView(row: model.row(id: $0.row.id) ?? $0.row, messages: messages, session: session, onSessionEnded: onSessionEnded)
        }
        .navigationDestination(item: $given) {
            TaskDetailView(row: $0, model: tasks, session: session, onSessionEnded: onSessionEnded)
        }
        // Back from the new task: "Now" may have it already.
        .onChange(of: given) { _, open in
            if open == nil { Task { await model.load() } }
        }
        // Back from its run: it may be well again, or in trouble.
        .onChange(of: watching) { _, open in
            guard open == nil else { return }
            Task { await model.load(); await profile.load(current) }
        }
        .sheet(isPresented: $changingLook) {
            LookSheet(agentId: row.id, companyId: row.company.id, name: row.agent.name, picture: row.agent.avatarUrl, client: session.client) { await model.load() }
        }
        .sheet(isPresented: $giving) {
            NewTaskSheet(model: tasks, session: session, to: current) { giving = false; given = $0 }
        }
        .task(id: row.company.id) {
            callStatus = try? await session.client.voiceCallStatus(companyId: row.company.id)
        }
        .fullScreenCover(isPresented: $calling) {
            VoiceCallView(
                engine: VoiceCallEngine(client: session.client, companyId: row.company.id, agentId: row.id),
                name: row.agent.name,
                avatarPath: row.agent.avatarPath
            )
            .environment(\.gsamClient, session.client)
        }
        .sensoryFeedback(.warning, trigger: leadError) { _, new in new != nil }
        .alert("Lead not changed", isPresented: Binding(get: { leadError != nil }, set: { if !$0 { leadError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(leadError ?? "")
        }
    }

    // MARK: Hero

    private func hero(_ row: AgentRow) -> some View {
        let manager = row.agent.reportsTo.flatMap { id in team.first { $0.id == id } }
        let reports = team.filter { $0.agent.reportsTo == row.id && $0.id != row.id }
        return VStack(spacing: 10) {
            Button { changingLook = true } label: {
                Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 116, live: row.agent.isWorking, turns: true)
                    .shadow(color: GS.primary.opacity(0.25), radius: 24, y: 8)
                    .overlay(alignment: .topTrailing) {
                        Image(systemName: "paintbrush.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(GS.foreground)
                            .frame(width: 32, height: 32)
                            .gsGlass(cornerRadius: 999, interactive: true)
                            .offset(x: 6, y: -2)
                    }
                    .dynamicTypeSize(.large)
                    .contentShape(.rect)
            }
            .buttonStyle(.gsTap)
            .accessibilityLabel(row.agent.isWorking ? "Change look, working now" : "Change look")
            .accessibilityHint("Pick \(row.agent.name)'s shape and colours")
            .padding(.bottom, 4)
            VStack(spacing: 4) {
                Text(row.agent.name)
                    .font(GS.font(.largeTitle, .bold))
                    .foregroundStyle(GS.foreground)
                if let title = row.agent.title {
                    Text(title)
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            HStack(spacing: 6) {
                AgentStatusPill(agent: row.agent)
                if row.isLead {
                    Label("Lead", systemImage: "star.fill")
                        .font(GS.font(.caption, .bold))
                        .foregroundStyle(GS.primaryForeground)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(GS.primary))
                        .accessibilityLabel("Lead agent")
                }
            }
            if let manager {
                NavigationLink(value: manager) {
                    HStack(spacing: 6) {
                        Avatar(name: manager.agent.name, imagePath: manager.agent.avatarPath, size: 22)
                            .dynamicTypeSize(.large)
                        Text("Reports to ") .foregroundStyle(GS.mutedForeground) + Text(manager.agent.name).foregroundStyle(GS.foreground)
                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityHidden(true)
                    }
                    .font(GS.font(.footnote, .semibold))
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .gsGlass(cornerRadius: 999, interactive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Reports to \(manager.agent.name)")
                .accessibilityHint("Opens \(manager.agent.name)'s profile")
                .padding(.top, 4)
            }
            if !reports.isEmpty {
                HStack(spacing: 8) {
                    HStack(spacing: -8) {
                        ForEach(reports.prefix(6)) { report in
                            NavigationLink(value: report) {
                                Avatar(name: report.agent.name, imagePath: report.agent.avatarPath, size: 32)
                                    .dynamicTypeSize(.large)
                                    .overlay(Circle().stroke(GS.background, lineWidth: 2))
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(report.agent.name)
                            .accessibilityHint("Opens \(report.agent.name)'s profile")
                        }
                    }
                    Text(reports.count == 1 ? "1 direct report" : "\(reports.count) direct reports")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Direct reports")
            }
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
    }

    // MARK: Actions

    private func actions(_ row: AgentRow) -> some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        let canLead = !row.isPaused && row.agent.status != "pending_approval"
        return layout {
            NavigationLink(value: messages.conversation(for: row.agent, in: row.company)) {
                ProfileAction(title: "Chat", symbol: "bubble.left.and.bubble.right.fill", prominent: true)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens your chat with \(row.agent.name)")

            if callStatus?.enabled == true {
                Button { calling = true } label: {
                    ProfileAction(title: "Call", symbol: "phone.fill")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Call \(row.agent.name)")
                .accessibilityHint("Starts a voice call")
            }

            if row.agent.status != "pending_approval" {
                Button { giving = true } label: { ProfileAction(title: "Give work", symbol: "square.and.pencil") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Give \(row.agent.name) work")
                    .accessibilityHint("Starts a new task for \(row.agent.name)")
            }

            // The badge above says who already leads.
            if !row.isLead {
                Button {
                    Task { await makeLead(row) }
                } label: {
                    ProfileAction(title: "Make lead", symbol: "star", busy: makingLead)
                }
                .buttonStyle(.plain)
                .disabled(!canLead || makingLead)
                .opacity(canLead ? 1 : 0.5)
                .accessibilityHint(canLead ? "New chats, Ask, the widget and Siri go to \(row.agent.name)" : "")
            }
        }
    }

    @ToolbarContentBuilder
    private func pauseButton(_ row: AgentRow) -> some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Button {
                if row.isPaused {
                    Task { await model.setPaused(false, row) }
                } else {
                    confirmingPause = true
                }
            } label: {
                if model.working.contains(row.id) {
                    ProgressView()
                } else {
                    Label(row.isPaused ? "Resume" : "Pause", systemImage: row.isPaused ? "play.fill" : "pause.fill")
                }
            }
            .disabled(model.working.contains(row.id))
            .confirmationDialog("Pause \(row.agent.name)?", isPresented: $confirmingPause, titleVisibility: .visible) {
                Button("Pause", role: .destructive) { Task { await model.setPaused(true, row) } }
            } message: {
                Text("Its running work stops and it takes no new tasks until you resume it.")
            }
        }
    }

    // MARK: Now

    private func nowSection(_ row: AgentRow) -> some View {
        let now = row.tasks.filter { $0.task.status == "in_progress" || $0.isWorking }
        return ProfileSection(title: "Now", symbol: "bolt.fill") {
            if row.agent.isWorking {
                Button { watching = RunWatchRoute(row: row) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: "dot.radiowaves.left.and.right")
                            .font(.subheadline.weight(.bold))
                            .symbolEffect(.variableColor.iterative, options: .repeating, isActive: motion.allows(visible: true))
                            .foregroundStyle(GS.live)
                            .accessibilityHidden(true)
                        Text("Watch it work")
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityHidden(true)
                    }
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.live.opacity(0.10)))
                    .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows \(row.agent.name)'s run live, step by step")
            }
            if now.isEmpty {
                Text(row.isPaused ? "Paused. It takes no new work." : row.tasks.isEmpty ? "Nothing assigned right now." : "\(row.tasks.count) open task\(row.tasks.count == 1 ? "" : "s"), none started.")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(Array(now.enumerated()), id: \.element.id) { index, task in
                if index > 0 { Divider().overlay(GS.border) }
                NavigationLink(value: task) {
                    TaskRowView(row: task)
                        .padding(.vertical, 6)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: Week, activity, instructions

    @ViewBuilder
    private var profileSections: some View {
        switch profile.state {
        case .loading:
            Group {
                WeekCard(profile: .placeholder)
                ActivityCard(profile: .placeholder, row: current)
            }
            .redacted(reason: .placeholder)
            .allowsHitTesting(false)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Loading this week and recent activity")
        case let .failed(message):
            GSEmptyState(title: "Could not load this week", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await profile.load(current) } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
            .frame(maxWidth: .infinity)
        case let .loaded(loaded):
            WeekCard(profile: loaded)
            ActivityCard(profile: loaded, row: current)
            if let instructions = loaded.instructions { InstructionsCard(text: instructions) }
        }
    }

    private func makeLead(_ row: AgentRow) async {
        makingLead = true
        defer { makingLead = false }
        do {
            try await model.makeLead(row)
        } catch {
            leadError = error.localizedDescription
        }
    }
}

// MARK: - Pieces

/// One of the round action tiles under the name.
private struct ProfileAction: View {
    let title: String
    let symbol: String
    var prominent = false
    var busy = false

    var body: some View {
        VStack(spacing: 6) {
            ZStack {
                if busy { ProgressView() } else {
                    Image(systemName: symbol)
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(prominent ? GS.primaryForeground : GS.foreground)
                }
            }
            .frame(width: 46, height: 46)
            .background(Circle().fill(prominent ? GS.primary : GS.muted.opacity(0.7)))
            Text(title)
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.foreground)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .gsGlass(cornerRadius: 20, interactive: true)
        .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
    }
}

/// A titled card on the profile.
private struct ProfileSection<Content: View>: View {
    let title: String
    let symbol: String
    var trailing: String?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            // The shared section header, its note at the end.
            GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: GS.Space.s) {
                GSSectionHeader(title, symbol: symbol, onCard: true)
                if let trailing {
                    Text(trailing)
                        .font(GS.font(.caption, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            content
        }
        .padding(GS.Space.l)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).strokeBorder(GS.border))
    }
}

extension BudgetLevel {
    var color: Color {
        switch self {
        case .fine: GS.primary
        case .warning: GS.severity(.medium)
        case .usedUp: GS.destructive
        }
    }
}

/// An agent that stopped on a problem: what happened, and what to do about it.
private struct ProblemCard: View {
    let row: AgentRow
    /// Nil until the page has its runs.
    let profile: AgentProfile?
    let model: AgentsModel
    let onRetried: () -> Void
    @State private var busy: String?
    @State private var failure: String?

    private var run: AgentRun? { profile?.problem }
    private var task: TaskItem? { run?.issueId.flatMap { profile?.tasks[$0] } }

    private var story: String {
        let stopped = "\(row.agent.name) stopped " + (task.map { "while working on “\($0.title)”." } ?? "on a problem.")
        return [stopped, run?.reason].compactMap { $0 }.joined(separator: " ")
    }

    var body: some View {
        ProfileSection(title: "Needs help", symbol: "exclamationmark.triangle.fill", trailing: run?.at.formatted(.relative(presentation: .named))) {
            Text(story)
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.foreground)
                .fixedSize(horizontal: false, vertical: true)
            if let said = run?.error, !said.isEmpty {
                Text(said)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(6)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(GS.Space.m)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.muted.opacity(0.6)))
                    .accessibilityLabel("What GSAM said: \(said)")
            }
            GSAdaptiveStack(spacing: GS.Space.m) {
                if let run {
                    Button { act("retry") { try await model.session.client.retryRun(run.id, agentId: row.id); onRetried() } } label: {
                        if busy == "retry" { ProgressView() } else { Text("Try again") }
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                    .accessibilityHint("Starts the same work again")
                }
                Button { act("clear") { try await model.clearError(row) } } label: {
                    if busy == "clear" { ProgressView() } else { Text("Mark as sorted").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground) }
                }
                .buttonStyle(GSTapButtonStyle(inset: GS.Space.s))
                .accessibilityHint("\(row.agent.name) is ready for work again. Nothing starts.")
            }
            if let failure {
                Text(failure)
                    .font(GS.font(.footnote, .medium))
                    .foregroundStyle(GS.destructive)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .disabled(busy != nil)
        .sensoryFeedback(.warning, trigger: failure) { _, new in new != nil }
    }

    private func act(_ name: String, _ work: @escaping @MainActor () async throws -> Void) {
        busy = name
        failure = nil
        Task {
            defer { busy = nil }
            do { try await work() } catch is CancellationError {} catch { failure = settingsReason(error) }
        }
    }
}

/// This month's spend as a ring against the monthly budget.
private struct BudgetCard: View {
    let agent: Agent
    let share: Double
    let paused: Bool
    @ScaledMetric(relativeTo: .title) private var ring: CGFloat = 88
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown: Double = 0

    private var level: BudgetLevel { BudgetLevel(share: share) }
    private var percent: Int { Int((share * 100).rounded(.down)) }

    var body: some View {
        ProfileSection(title: "Budget", symbol: "creditcard.fill", trailing: "This month") {
            GSAdaptiveStack(spacing: 16) {
                ZStack {
                    Circle().stroke(GS.muted, lineWidth: 10)
                    Circle()
                        .trim(from: 0, to: min(shown, 1))
                        .stroke(level.color, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                    Text("\(percent)%")
                        .font(GS.font(.headline, .bold))
                        .foregroundStyle(GS.foreground)
                        .minimumScaleFactor(0.6)
                }
                .frame(width: ring, height: ring)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(BudgetLevel.money(agent.spentMonthlyCents ?? 0))
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                    Text("of \(BudgetLevel.money(agent.budgetMonthlyCents ?? 0))")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                    Text(note)
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(level == .fine ? GS.mutedForeground : level.color)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Spend this month")
            .accessibilityValue("\(BudgetLevel.money(agent.spentMonthlyCents ?? 0)) of \(BudgetLevel.money(agent.budgetMonthlyCents ?? 0)), \(percent) percent. \(note)")
        }
        .onAppear {
            if reduceMotion { shown = share } else { withAnimation(.easeOut(duration: 0.9)) { shown = share } }
        }
        .onChange(of: share) { _, new in shown = new }
    }

    private var note: String {
        if paused, agent.pauseReason == "budget" {
            return "Paused: it has used its budget for this month. It takes no new work until the budget is raised or the month ends."
        }
        switch level {
        case .fine: return "Within budget"
        case .warning: return "\(percent)% used. Close to the limit."
        case .usedUp: return "Budget used up"
        }
    }
}

/// Tasks finished in the last seven days, with a bar per day.
private struct WeekCard: View {
    let profile: AgentProfile
    @ScaledMetric(relativeTo: .body) private var chartHeight: CGFloat = 56

    private var total: Int { profile.week.reduce(0, +) }

    private var days: [Date] {
        let calendar = Calendar.current
        let start = AgentProfileModel.weekStart(now: .now, calendar: calendar)
        return (0 ..< 7).compactMap { calendar.date(byAdding: .day, value: $0, to: start) }
    }

    var body: some View {
        ProfileSection(title: "This week", symbol: "chart.bar.fill", trailing: "Last 7 days") {
            HStack(alignment: .bottom, spacing: 16) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(total)")
                        .font(GS.font(size: 40, .bold, relativeTo: .largeTitle))
                        .foregroundStyle(GS.foreground)
                        .contentTransition(.numericText())
                    Text(total == 1 ? "task finished" : "tasks finished")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
                .fixedSize()
                bars
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(total) task\(total == 1 ? "" : "s") finished in the last 7 days")
            .accessibilityValue(zip(days, profile.week).map { "\($0.formatted(.dateTime.weekday(.wide))) \($1)" }.joined(separator: ", "))
        }
    }

    private var bars: some View {
        let top = max(profile.week.max() ?? 0, 1)
        return HStack(alignment: .bottom, spacing: 6) {
            ForEach(Array(zip(days, profile.week).enumerated()), id: \.offset) { index, day in
                VStack(spacing: 4) {
                    RoundedRectangle(cornerRadius: 4, style: .continuous)
                        .fill(index == 6 ? GS.primary : GS.primary.opacity(day.1 == 0 ? 0.15 : 0.55))
                        .frame(maxWidth: 16)
                        .frame(height: max(4, chartHeight * CGFloat(day.1) / CGFloat(top)))
                        .frame(height: chartHeight, alignment: .bottom)
                    Text(day.0.formatted(.dateTime.weekday(.narrow)))
                        .font(GS.font(.caption2, .semibold))
                        .foregroundStyle(index == 6 ? GS.foreground : GS.mutedForeground)
                }
                .frame(maxWidth: .infinity)
            }
        }
    }
}

/// The last runs: outcome, when, and the task each was on.
private struct ActivityCard: View {
    let profile: AgentProfile
    let row: AgentRow

    var body: some View {
        ProfileSection(title: "Recent activity", symbol: "clock.arrow.circlepath") {
            if let runs = profile.runs {
                if runs.isEmpty {
                    empty("No runs yet.")
                }
                ForEach(Array(runs.enumerated()), id: \.element.id) { index, run in
                    if index > 0 { Divider().overlay(GS.border) }
                    let task = run.issueId.flatMap { profile.tasks[$0] }
                    link(task) { RunLine(run: run, task: task) }
                }
            } else {
                // No run history for this login: the week's finished tasks instead.
                Text("Run history is not available, so this shows finished tasks.")
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                if profile.finished.isEmpty { empty("Nothing finished this week.") }
                ForEach(Array(profile.finished.prefix(10).enumerated()), id: \.element.id) { index, task in
                    if index > 0 { Divider().overlay(GS.border) }
                    link(task) { TaskRowView(row: taskRow(task)).padding(.vertical, 6) }
                }
            }
        }
    }

    private func empty(_ text: String) -> some View {
        Text(text)
            .font(GS.font(.subheadline))
            .foregroundStyle(GS.mutedForeground)
    }

    private func taskRow(_ task: TaskItem) -> TaskRow {
        TaskRow(company: row.company, task: task, agent: row.agent, names: [row.agent.id: row.agent.name])
    }

    @ViewBuilder
    private func link(_ task: TaskItem?, @ViewBuilder _ label: () -> some View) -> some View {
        if let task {
            NavigationLink(value: taskRow(task)) {
                label().contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the task")
        } else {
            label()
        }
    }
}

private struct RunLine: View {
    let run: AgentRun
    let task: TaskItem?
    @ScaledMetric(relativeTo: .subheadline) private var badge: CGFloat = 30

    private var tone: Color {
        switch run.status {
        case "succeeded": GS.status("done")
        case "failed", "timed_out": GS.destructive
        case "running": GS.live
        case "cancelled", "interrupted": GS.severity(.medium)
        default: GS.mutedForeground
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: run.outcomeSymbol)
                .font(.system(size: badge * 0.42, weight: .bold))
                .foregroundStyle(tone)
                .frame(width: badge, height: badge)
                .background(Circle().fill(tone.opacity(0.14)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(run.outcome)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                    Text(run.at, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                }
                if let task {
                    Text("\(task.identifier.map { "\($0) · " } ?? "")\(task.title)")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(2)
                } else if run.issueId == nil {
                    Text("Routine check-in")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            Spacer(minLength: 0)
            if task != nil {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

/// The start of the agent's instructions, folded away until asked for.
private struct InstructionsCard: View {
    let text: String
    @State private var open = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ProfileSection(title: "Instructions", symbol: "doc.text.fill") {
            VStack(alignment: .leading, spacing: 10) {
                Text(MessageBubble.render(text))
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(open ? nil : 5)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .textSelection(.enabled)
                Button(open ? "Show less" : "Show more") {
                    if reduceMotion { open.toggle() } else { withAnimation(.snappy) { open.toggle() } }
                }
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.gsTap)
                .accessibilityHint(open ? "Folds the instructions" : "Shows the first lines of the instructions")
            }
        }
    }
}

private extension AgentProfile {
    /// Stand-in shapes for the loading skeleton.
    static var placeholder: AgentProfile {
        let task = TaskItem(
            id: "placeholder", companyId: "", identifier: "GRE-0000", title: "Loading the task title here", description: nil,
            status: "done", priority: nil, assigneeAgentId: nil, assigneeUserId: nil, executionRunId: nil,
            updatedAt: .now, lastActivityAt: nil, isUnreadForMe: nil
        )
        let runs = (0 ..< 3).map { AgentRun(id: "p\($0)", status: "succeeded", createdAt: .now, contextSnapshot: .init(issueId: "placeholder")) }
        return AgentProfile(finished: [], week: [2, 4, 1, 3, 5, 2, 3], runs: runs, tasks: ["placeholder": task], instructions: nil)
    }
}
