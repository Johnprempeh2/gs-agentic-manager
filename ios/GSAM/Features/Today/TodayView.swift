import SwiftUI
import TipKit

/// Today: the one screen to open first. What needs John, who is working, what
/// is stuck, and the money, in a thumb's reach. Everything opens in place.
struct TodayView: View {
    let decisions: DecisionsModel
    let agents: AgentsModel
    let tasks: TasksModel
    let messages: ConversationsModel
    let blocked: BlockedModel
    let inbox: InboxModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Switches the app to another tab.
    let go: (HomeView.Tab) -> Void
    /// Tasks needing John (unread updates, blocked on him), on the Tasks button.
    var tasksBadge = 0
    /// Opens Tasks over the tabs, on a segment.
    var openTasks: (TasksSection) -> Void = { _ in }

    @State private var decided = 0
    @State private var path = NavigationPath()
    @State private var askAlerts = false
    @State private var pending: DecisionsView.PendingInput?
    /// High-stakes yeses ask for Face ID first.
    @State private var gate = DecisionGate()
    /// The decision opened in full from Today.
    @State private var focus: FocusedDecision?
    /// A review card open on the full-screen review.
    @State private var reviewing: CompanyDecision?
    @State private var toast: String?
    /// A GSAM link from a decision, opened as an app screen.
    @State private var link: AppLink?
    @Namespace private var zoom
    /// The server's summary of the day (due, done, deals, where you left off).
    @State private var day: YourDayModel?
    /// Today's headline from Intelligence, for a company that has it.
    @State private var intelligence: IntelligenceModel?
    @State private var plan: PlanNoticeModel?
    /// What the agents did since the person last looked.
    @State private var away: AwayModel?
    /// Open deals past their date, due soon or gone quiet.
    @State private var deals: DealWatchModel?
    /// Goals past their date, behind plan or due soon.
    @State private var goals: GoalWatchModel?
    @State private var lookBack: YearRecapModel?
    @AppStorage("yearRecapPlayed") private var playedYear = 0
    @State private var showsTeamLive = false
    @Bindable private var week = WeekRecapLauncher.shared
    /// Search, open with what is typed in it first (the demo's "deck").
    @State private var search: TypedRequest?
    /// "Get started", for a brand-new company.
    @State private var firstRun: FirstRunModel?
    @State private var showsNewProject = false
    /// John's open focus sessions ("Pick up where you left off"); made on first load, not in init.
    @State private var pickUp: PickUpModel?
    /// Until the first load lands, what shows is from the last visit.
    @State private var updating = true
    /// New focus session, open with what is typed in it first (the demo's goal).
    @State private var newSession: TypedRequest?
    /// "Your team today" open; read here, written only by its tap.
    @State private var teamOpen = TeamToday.isOpen()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.account) private var account
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        #if DEBUG
        let _ = LaunchProbe.todayBody()
        #endif
        GSStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: GS.Space.section) {
                    ForEach(TodaySection.blocks(TodaySection.order), id: \.self) { block in
                        if block.count == 1, !TodaySection.grouped.contains(block[0]) {
                            view(for: block[0])
                        } else {
                            grouped(block)
                        }
                    }
                }
                .padding(.horizontal, GS.Space.margin)
                .padding(.bottom, GS.Space.xxl)
            }
            .contentMargins(.bottom, GS.Space.xl, for: .scrollContent)
            .gsReadableWidth()
            .scrollIndicators(.hidden)
            .gsScrollEdgeFade(page: GS.todayBackground)
            // Ask the lead agent, by the thumb; on this screen only, so it
            // never sits under a chat's own composer. A bar, not a plain
            // inset, so the content under it fades instead of showing through.
            .gsBottomBar {
                VStack(spacing: GS.Space.s) {
                    TipView(GSTips.HoldToTalk()).gsTip()
                    AskLeadAccessory(messages: messages, session: session, onSessionEnded: onSessionEnded)
                        .frame(minHeight: 48)
                        .fixedSize(horizontal: false, vertical: true)
                        .gsGlass(cornerRadius: GS.Space.xl, interactive: true)
                }
                .frame(maxWidth: Adaptive.readableWidth - 2 * GS.Space.margin)
                .padding(.horizontal, GS.Space.margin)
                .padding(.bottom, GS.Space.s)
            }
            .background { AuroraBackground(vivid: true).overlay { Backdrop() } }
            .gsRefreshable {
                session.client.agentsStore.clear()
                await loadAll(force: true)
            }
            .navigationTitle("Today")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Two buttons a side, so the title sits in the middle (APP-73).
                ToolbarItem(placement: .topBarLeading) { AccountMenu() }
                ToolbarItem(placement: .topBarLeading) {
                    Button { showsTeamLive = true } label: { Label("Team view", systemImage: "circle.hexagongrid") }
                        .accessibilityHint("Shows the team as a live map")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { openTasks(.tasks) } label: {
                        Label("Tasks", systemImage: "checkmark.circle")
                    }
                    .accessibilityLabel(tasksBadge > 0 ? "Tasks, \(tasksBadge) need you" : "Tasks")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { search = TypedRequest() } label: { Label("Search", systemImage: "magnifyingglass") }
                        .accessibilityHint("Searches tasks, agents, chats and clients")
                }
            }
            .fullScreenCover(isPresented: $week.isPresented) {
                WeekRecapView(session: session, messages: messages, onSessionEnded: onSessionEnded)
                    .navigationTransition(.zoom(sourceID: "week", in: zoom))
            }
            .fullScreenCover(item: $week.year, onDismiss: { playedYear = lookBack?.stats?.year?.year ?? playedYear }) { stats in
                WeekRecapView(session: session, messages: messages, year: stats, onSessionEnded: onSessionEnded)
                    .navigationTransition(.zoom(sourceID: "year", in: zoom))
            }
            .fullScreenCover(item: $search) { request in
                SearchView(agents: agents, decisions: decisions, messages: messages, tasks: tasks, session: session, onSessionEnded: onSessionEnded,
                           query: request.text, sessions: pickUp?.all ?? [])
                    // Search covers Today, so it needs its own "Ask <lead>" sheet.
                    .askAboutHost(session: session, messages: messages, onSessionEnded: onSessionEnded)
            }
            .fullScreenCover(isPresented: $showsTeamLive) {
                TeamLiveView(agents: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded)
            }
            .onChange(of: NotificationRouter.shared.opensIntelligence, initial: true) { _, opens in
                guard opens else { return }
                NotificationRouter.shared.opensIntelligence = false
                path = NavigationPath([TodayRoute.workspace(.intelligence)])
            }
            .navigationDestination(for: TodayRoute.self) { route in
                switch route {
                case .agents:
                    AgentsView(model: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded, embedded: true)
                case .blocked:
                    BlockedListView(model: blocked, session: session)
                case .away:
                    if let away { SinceLastVisitView(model: away) }
                case .deals:
                    if let deals { DealWatchView(model: deals) }
                case .goals:
                    if let goals { GoalWatchView(model: goals) }
                case let .workspace(destination):
                    WorkspaceDestinationView(destination: destination, session: session, onSessionEnded: onSessionEnded)
                }
            }
            .navigationDestination(for: AgentRow.self) { row in
                AgentDetailView(row: row, model: agents, messages: messages, session: session, onSessionEnded: onSessionEnded)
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
            .appLink($link, session: session, onSessionEnded: onSessionEnded, push: true)
            .reviewCover($reviewing, session: session, onSessionEnded: onSessionEnded) { message in
                toast = message
                Task { await decisions.load() }
            }
            .reviewToast($toast)
            .sheet(item: $newSession) { request in
                NewSessionSheet(session: session, preferredProjectId: pickUp?.shown(pinned: messages.starredProjects).first?.project.id, text: request.text,
                                onSessionEnded: onSessionEnded) { link in
                    newSession = nil
                    openSession(link)
                    if let pickUp { Task { await pickUp.load() } }
                }
            }
            .sheet(isPresented: $showsNewProject, onDismiss: reloadFirstRun) {
                NewProjectSheet(session: session) { _ in showsNewProject = false }
            }
            .sheet(item: $focus) { focus in
                DecisionFocusSheet(
                    decisionId: focus.id, decisions: decisions, messages: messages,
                    session: session, onSessionEnded: onSessionEnded
                ) { href in
                    self.focus = nil
                    openLink(href)
                }
                .presentationDetents([.large])
            }
            .sheet(item: $pending) { pending in
                if pending.action.type == "answer" {
                QuestionAnswerSheet(decision: pending.decision, client: session.client, session: session, onSessionEnded: onSessionEnded) {
                    decided += 1; Task { await decisions.load() }
                }
            } else {
            ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                    self.pending = nil
                    Task { if await decisions.run(pending.action, on: pending.decision, value: value) { decided += 1 } }
                }
            }
            }
        }
        .decisionGate(gate)
        // Apart from the loads, so they do not wait for the settings read.
        .task { askAlerts = await FirstRun.alertStatus() == .notDetermined }
        .task {
            #if DEBUG
            if let destination = DemoMode.opensWorkspace { DemoMode.opensWorkspace = nil; path.append(TodayRoute.workspace(destination)) }
            if DemoMode.opensOrgChart || DemoMode.opensAgents, path.isEmpty { DemoMode.opensAgents = false; path.append(TodayRoute.agents) }
            if DemoMode.opensTeamLive { DemoMode.opensTeamLive = false; showsTeamLive = true }
            if DemoMode.opensWeek { DemoMode.opensWeek = false; week.isPresented = true }
            if DemoMode.opensAgentProfile { DemoMode.opensAgentProfile = false; link = .agent(prefix: nil, id: "ag1") }
            if DemoMode.opensReview { DemoMode.opensReview = false; link = .deliverable(prefix: "GRE", id: "w8") }
            #endif
            await loadAll()
            #if DEBUG
            // After the load, as a person would: Search has the sessions, New session the latest one's project.
            if let query = DemoMode.opensSearch { DemoMode.opensSearch = nil; search = TypedRequest(text: query) }
            if let goal = DemoMode.opensNewSession { DemoMode.opensNewSession = nil; newSession = TypedRequest(text: goal) }
            #endif
        }
        .sensoryFeedback(.success, trigger: decided)
        #if DEBUG
        .onAppear { LaunchProbe.todayAppeared() }
        #endif
        // Back from a step (the lead picker, Settings, iOS Settings): tick it off.
        .onChange(of: path.isEmpty) { _, empty in if empty { reloadFirstRun() } }
        .onChange(of: link == nil) { _, closed in if closed { reloadFirstRun() } }
        .onChange(of: NotificationRouter.shared.teamChanged) { reloadFirstRun() }
        .onChange(of: scenePhase) { _, phase in if phase == .active { reloadFirstRun() } }
        .whatsNew()
    }

    /// One section of Today, in `TodaySection.order`: John's own work first,
    /// the agents folded into "Your team today".
    @ViewBuilder
    private func view(for section: TodaySection) -> some View {
        switch section {
        case .header:
            // At accessibility sizes the tiles say it all; the sentence would fill the screen.
            if !typeSize.isAccessibilitySize { header }
        case .firstRun:
            if SampleCompany.isOpen {
                SampleGuideCard(guide: .shared)
            } else if let firstRun, firstRun.phase != .hidden {
                FirstRunCard(model: firstRun) { perform($0) }
                    .transition(.opacity.combined(with: .scale(scale: 0.97)))
            }
        case .hero: heroCard
        case .decideNext: if hero != .decision { youreClear }
        case .plan: if let plan { PlanNoticeCard(model: plan) { link = .settings("billing") } }
        case .pickUp: pickUpCard
        case .briefing: if hero != .briefing, !agents.noneYet { BriefingCard(session: session, agents: agents, compact: true) }
        // In the grouped card; `grouped(_:)` draws them.
        case .away: awayRow
        case .stuck: stuckRow
        case .team: teamRow
        case .tasks: yourTasks
        case .meetings: MeetingsCard(session: session, agents: agents) { go(.calendar) }
        case .deals: WatchEntry(symbol: "briefcase", title: DealWatchView.title, summary: deals?.summary, route: TodayRoute.deals)
        case .goals: WatchEntry(symbol: "target", title: GoalWatchView.title, summary: goals?.summary, route: TodayRoute.goals)
        case .intelligence: if let intelligence { IntelligenceRow(model: intelligence) }
        // Near the top until it has been played, then a row by the week's.
        case .year: if playedYear != lookBack?.stats?.year?.year { yearCard(prominent: true) }
        case .week:
            if playedYear == lookBack?.stats?.year?.year { yearCard(prominent: false) }
            WeekEntryCard { week.isPresented = true }.matchedTransitionSource(id: "week", in: zoom)
        // The Get started card asks for alerts itself.
        case .alerts: if askAlerts, firstRun?.phase != .steps { alertsPrompt }
        case .unread: unread
        case .workspace: workspace
        case .spend: spend
        }
    }

    // MARK: The grouped card

    /// Your team, Your tasks and Meetings as rows on one card; the team's
    /// numbers open under it.
    @ViewBuilder
    private func grouped(_ block: [TodaySection]) -> some View {
        GSGroupedCard(dividerInset: GS.Space.l + GS.Size.icon + GS.Space.m) {
            ForEach(block, id: \.self) { view(for: $0) }
        }
        if block.contains(.team), teamOpen {
            Group {
                pulse
                workingNow
                yourDay
            }
            .transition(.opacity)
        }
    }

    @ViewBuilder
    private func yearCard(prominent: Bool) -> some View {
        if let stats = lookBack?.stats {
            WeekEntryCard(title: stats.title, detail: "Your year with your agents", prominent: prominent) { week.year = stats }
                .matchedTransitionSource(id: "year", in: zoom)
        }
    }

    /// There only when something was finished, asked or went wrong while the person was away.
    @ViewBuilder
    private var awayRow: some View {
        if let away, let summary = away.summary {
            NavigationLink(value: TodayRoute.away) {
                TodayRow(symbol: "clock.arrow.circlepath", title: SinceLastVisitView.title, detail: summary) {
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
        }
    }

    /// There only while an agent is stopped on a problem: to its page, or to the team for more than one.
    @ViewBuilder
    private var stuckRow: some View {
        let stuck = agents.stuck
        if let line = TeamToday.stuckLine(stuck.map(\.agent.name)), let first = stuck.first {
            Button { if stuck.count == 1 { path.append(first) } else { path.append(TodayRoute.agents) } } label: {
                TodayRow(symbol: "exclamationmark.bubble", title: line.title, detail: line.detail) {
                    Avatar(name: first.agent.name, imagePath: first.agent.avatarPath, size: GS.Size.icon)
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground)
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(line.title), \(line.detail)")
            .accessibilityAddTraits(.isButton)
        }
    }

    /// The agents' side of the day in one line, opened in place on a tap.
    private var teamRow: some View {
        let summary = switch agents.state {
        case .loading: "Checking who is working"
        case .failed: "Could not check your team"
        case .loaded: TeamToday.summary(working: agents.workingCount, moved: TeamToday.movedToday(inbox), blocked: blocked.total)
        }
        return Button {
            withAnimation(reduceMotion ? nil : .snappy) { teamOpen = TeamToday.toggle(teamOpen) }
        } label: {
            TodayRow(symbol: "person.2", title: "Your team today", detail: summary) {
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .rotationEffect(.degrees(teamOpen ? 180 : 0))
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Your team today")
        .accessibilityValue("\(summary), \(teamOpen ? "expanded" : "collapsed")")
        .accessibilityAddTraits(.isButton)
        .accessibilityHint(teamOpen ? "Hides the team's numbers" : "Shows the team's numbers, who is working, and your day")
    }

    /// Everything Today shows, at once. Coming back to Today skips what
    /// loaded in the last few seconds; pull to refresh loads it all.
    private func loadAll(force: Bool = false) async {
        func load(_ model: some FreshLoading) async { if force { await model.load() } else { await model.loadIfStale() } }
        async let a: Void = load(decisions)
        async let b: Void = load(agents)
        async let c: Void = load(blocked)
        async let d: Void = load(messages)
        async let e: Void = load(inbox)
        let day = day ?? YourDayModel(session: session, onSessionEnded: onSessionEnded)
        self.day = day
        async let f: Void = load(day)
        let firstRun = firstRun ?? FirstRunModel(session: session)
        self.firstRun = firstRun
        async let g: Void = firstRun.load(force: force)
        let pickUp = pickUp ?? PickUpModel(session: session, onSessionEnded: onSessionEnded)
        self.pickUp = pickUp
        async let h: Void = load(pickUp)
        let intelligence = intelligence ?? IntelligenceModel(session: session, onSessionEnded: onSessionEnded)
        self.intelligence = intelligence
        async let i: Void = load(intelligence)
        let plan = plan ?? PlanNoticeModel(session: session)
        self.plan = plan
        async let j: Void = load(plan)
        let deals = deals ?? DealWatchModel(session: session, onSessionEnded: onSessionEnded)
        self.deals = deals
        async let k: Void = load(deals)
        let away = away ?? AwayModel(session: session, onSessionEnded: onSessionEnded)
        self.away = away
        async let l: Void = load(away)
        let lookBack = lookBack ?? YearRecapModel(session: session)
        self.lookBack = lookBack
        async let m: Void = lookBack.load(force: force)
        let goals = goals ?? GoalWatchModel(session: session, onSessionEnded: onSessionEnded)
        self.goals = goals
        async let n: Void = load(goals)
        _ = await (a, b, c, d, e, f, g, h, i, j, k, l, m, n)
        updating = false
        if case let .loaded(rows) = agents.state {
            LiveActivityController.sync(rows: rows, decisions: decisions.count)
        }
    }

    // MARK: Get started

    private func perform(_ action: FirstRunAction) {
        switch action {
        case .newProject: showsNewProject = true
        case .firstConversation:
            Task {
                guard let firstRun else { return }
                if let task = await firstRun.startConversation() {
                    openSession(SessionLink(task: task))
                    reloadFirstRun()
                } else if firstRun.startError == nil, !firstRun.isStarting {
                    showsNewProject = true
                }
            }
        case .quickStarts: path.append(TodayRoute.workspace(.quickStarts))
        case .turnOnAlerts:
            Task {
                await FirstRun.turnOnAlerts { link = $0 }
                askAlerts = false
                reloadFirstRun()
            }
        case .chooseLead, .hireAgent, .addConnector, .invite:
            link = action.link(prefix: firstRun?.company?.issuePrefix)
        }
    }

    private func reloadFirstRun() {
        guard let firstRun, firstRun.phase != .hidden else { return }
        Task { await firstRun.load() }
    }

    // MARK: Pick up where you left off

    /// John's latest open focus sessions; nothing at all when he has none.
    @ViewBuilder
    private var pickUpCard: some View {
        let heroSession: String? = if case let .session(id) = hero { id } else { nil }
        if let pickUp, pickUp.shown.contains(where: { $0.id != heroSession }) {
            PickUpCard(model: pickUp, leadName: leadName, pinned: messages.starredProjects, excluding: heroSession) { row in
                pickUp.markRead(row.id)
                openSession(SessionLink(task: row.session.task))
            } newSession: {
                newSession = TypedRequest()
            }
            .transition(.opacity)
        }
    }

    private func leadName(_ task: TaskItem) -> String {
        let unknown = task.parentId == nil ? "The lead" : "An agent"
        guard case let .loaded(rows) = agents.state, let id = task.assigneeAgentId else { return unknown }
        return rows.first { $0.agent.id == id }?.agent.name ?? unknown
    }

    /// A session opens inside Projects, on its project (HomeView switches tabs).
    private func openSession(_ link: SessionLink) {
        NotificationRouter.shared.openSession = link
    }

    // MARK: Your day

    @ViewBuilder
    private var yourDay: some View {
        if let day, day.loaded, !day.lines.isEmpty {
            section("Your day", trailing: day.doneCount > 0 ? "\(day.doneCount) done" : nil, action: nil)
            YourDayCard(model: day, onOpen: { openLink($0) }) {
                tasks.filter = .due
                openTasks(.tasks)
            }
        }
    }

    // MARK: Your tasks

    /// Tasks used to be a tab: this row (and the toolbar button) opens it,
    /// with what changed on the tasks John is part of.
    private var yourTasks: some View {
        let unread = inbox.unreadRows
        return Button { openTasks(unread.isEmpty ? .tasks : .updates) } label: {
            TodayRow(symbol: "checkmark.circle", title: "Your tasks",
                     detail: unread.isEmpty
                        ? "Everything you're part of"
                        : "\(unread.count) \(unread.count == 1 ? "update" : "updates"): \(unread[0].task.listTitle)") {
                if tasksBadge > 0 { CountBadge(count: tasksBadge) }
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Tasks")
    }

    // MARK: Header

    /// Never "All quiet" when GSAM could not be reached: zero then means unknown.
    private var briefSentence: String {
        if case .failed = decisions.state {
            return "Could not reach GSAM, so this may be out of date. Pull down to try again."
        }
        // The first visit, with nothing saved: zero means not known yet.
        if case .loading = decisions.state { return "Checking in with your agents." }
        let sessions = pickUp?.all.filter { !$0.session.isDone }.count ?? 0
        return TodayBrief.sentence(decisions: decisions.count, working: agents.workingCount, blocked: blocked.total,
                                   unread: messages.unreadCount, sessions: sessions, hasAgents: !agents.noneYet)
    }

    private var header: some View {
        let counts = glance
        return VStack(alignment: .leading, spacing: GS.Space.l) {
            VStack(alignment: .leading, spacing: 6) {
                Text(Date().formatted(.dateTime.weekday(.wide).day().month(.wide)) + (updating ? " · Updating" : ""))
                    .font(GS.font(.footnote, .semibold))
                    .textCase(.uppercase)
                    .kerning(1.2)
                    .foregroundStyle(GS.mutedForeground)
                Text(greeting)
                    .font(GS.font(size: 30, .bold, relativeTo: .largeTitle))
                    .foregroundStyle(GS.foreground)
                // The numbers below say the rest; words when there are none.
                if counts.isEmpty {
                    Text(briefSentence)
                        .font(GS.font(.body, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if !counts.isEmpty {
                HStack(spacing: GS.Space.s) {
                    ForEach(counts) { GlanceTile(item: $0) }
                }
                .transition(.opacity)
            }
        }
        .padding(.top, 8)
        .animation(reduceMotion ? nil : .snappy, value: counts.map(\.value))
    }

    /// What waits on John, as numbers to tap. None when GSAM was not reached
    /// (zero then means unknown) or there is nothing at all.
    private var glance: [GlanceItem] {
        if case .failed = decisions.state { return [] }
        let items = [
            GlanceItem(value: decisions.count, label: "Decide", symbol: "checklist", color: GS.severity(.high)) { go(.needsYou) },
            GlanceItem(value: messages.unreadCount, label: "Unread", symbol: "bubble.left.fill", color: GS.live) { go(.messages) },
            GlanceItem(value: inbox.unreadRows.count, label: "Updates", symbol: "bolt.fill", color: GS.severity(.medium)) { openTasks(.updates) },
            GlanceItem(value: blocked.total, label: "Blocked", symbol: "hand.raised.fill", color: GS.severity(.critical)) { path.append(TodayRoute.blocked) },
        ]
        return items.contains { $0.value > 0 } ? items : []
    }

    private var greeting: String {
        let first = account.name?.split(separator: " ").first.map(String.init)
        let hour = Calendar.current.component(.hour, from: Date())
        let part = hour < 5 ? "Late night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
        return first.map { "\(part), \($0)" } ?? part
    }

    // MARK: Pulse

    private var pulse: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            PulseTile(value: decisions.knownCount, label: "Decide", symbol: "checklist", hot: decisions.count > 0) { go(.needsYou) }
            PulseTile(value: agents.knownWorking, label: "Working", symbol: "sparkles", hot: false, live: agents.workingCount > 0) { path.append(TodayRoute.agents) }
            PulseTile(value: blocked.knownTotal, label: "Blocked", symbol: "hand.raised", hot: blocked.total > 0) {
                path.append(TodayRoute.blocked)
            }
        }
    }

    private var alertsPrompt: some View {
        AlertsPrompt { askAlerts = false }
    }

    // MARK: Hero

    /// What needs John now, by `TodayHero.pick`.
    private var hero: TodayHero {
        TodayHero.pick(decisions: phoneCards.count, sessions: pickUp?.shown.map(\.session) ?? [])
    }

    /// Today's first card, full width: the top decision, a running focus
    /// session or the briefing.
    @ViewBuilder
    private var heroCard: some View {
        switch hero {
        case .decision: decideNext
        case let .session(id):
            if let row = pickUp?.all.first(where: { $0.id == id }) { sessionHero(row) }
        // Nobody to write or read one yet.
        case .briefing: if !agents.noneYet { BriefingCard(session: session, agents: agents) }
        }
    }

    /// A focus session the lead is working on right now.
    private func sessionHero(_ row: PickUpModel.Row) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            GSSectionHeader("Focus session", symbol: "sparkles", actionTitle: "New session") { newSession = TypedRequest() }
            Button {
                pickUp?.markRead(row.id)
                openSession(SessionLink(task: row.session.task))
            } label: {
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    HStack(spacing: GS.Space.s) {
                        Circle().fill(GS.live).frame(width: GS.Space.s, height: GS.Space.s)
                        Text("\(leadName(row.session.workingTask ?? row.session.task)) is working")
                            .font(GS.font(.caption, .bold))
                            .foregroundStyle(GS.live)
                        Spacer(minLength: GS.Space.xs)
                        ProjectChip(project: row.project.item)
                    }
                    Text(row.session.task.listTitle)
                        .font(GS.font(.title3, .bold))
                        .foregroundStyle(GS.foreground)
                        .multilineTextAlignment(.leading)
                    if let preview = row.session.preview {
                        Text(preview)
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }
                    if let progress = row.session.progress {
                        HStack(spacing: GS.Space.s) {
                            ProjectProgressBar(fraction: Double(progress.done) / Double(progress.total))
                            Text(progress.count)
                                .font(GS.font(.caption, .semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .fixedSize()
                        }
                    }
                    Label("Open session", systemImage: "arrow.right")
                        .labelStyle(.titleAndIcon)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: GS.Size.control)
                }
                .padding(GS.Space.l)
                .frame(maxWidth: .infinity, alignment: .leading)
                .gsClearCard(tint: GS.primary.opacity(0.08), interactive: true)
                .contentShape(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the session")
        }
    }

    // MARK: Decide next

    /// The hero for a decision: the top one in full, the next two as rows.
    @ViewBuilder
    private var decideNext: some View {
        let cards = phoneCards
        if let next = cards.first {
          VStack(alignment: .leading, spacing: GS.Space.s) {
            GSSectionHeader("Decide next", count: decisions.count,
                            actionTitle: decisions.count > 1 ? "See all" : nil) { go(.needsYou) }
            VStack(alignment: .leading, spacing: GS.Space.m) {
                // Same spacing as the card, so nothing moves: one element for VoiceOver.
                VStack(alignment: .leading, spacing: 10) {
                    // Stacked at the largest sizes so "APPROVAL" is not broken mid-word.
                    let header = typeSize.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                        : AnyLayout(HStackLayout(spacing: 8))
                    header {
                        HStack(spacing: 8) {
                            Circle().fill(GS.severity(next.card.severity)).frame(width: 8, height: 8)
                            if let face = agent(for: next) {
                                Avatar(name: face.name, imagePath: face.avatarPath, size: 22, live: face.isWorking)
                                    .dynamicTypeSize(.large)
                                    .accessibilityHidden(true)
                            }
                            Text(next.card.kindLabel.uppercased())
                                .font(GS.font(.caption2, .bold))
                                .kerning(0.8)
                                .foregroundStyle(GS.mutedForeground)
                        }
                        if !typeSize.isAccessibilitySize { Spacer() }
                        Text(next.card.waitingLabel())
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    Text(next.card.title)
                        .font(GS.font(.title3, .bold))
                        .foregroundStyle(GS.foreground)
                    // The button below decides in one tap: say what it decides.
                    if let ask = next.card.ask {
                        Text(LongAsk.short(ask))
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.foreground)
                            .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                        LongAskHint(text: ask)
                    }
                    if let text = next.card.recommendation?.text, !text.isEmpty {
                        Label {
                            Text(text)
                        } icon: {
                            Image(systemName: "sparkle")
                        }
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(3)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(next.card.spokenSummary(company: session.companies.count > 1 ? next.company.name : nil))
                .accessibilityValue([next.card.ask, next.card.recommendation?.text].compactMap { $0 }.joined(separator: " "))
                .accessibilityInputLabels([next.card.title])
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Opens the decision")
                .accessibilityAction { focus = FocusedDecision(id: next.id) }
                if let primary = next.card.primaryAction {
                    // Stacked at accessibility sizes, as on Decisions, so Not now fits its box.
                    let stacked = typeSize.isAccessibilitySize
                    (stacked ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))) {
                        Button {
                            act(primary, on: next)
                        } label: {
                            HStack {
                                if decisions.working.contains(next.id) { ProgressView().tint(GS.primaryForeground) }
                                Text(primary.label)
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(GSPrimaryButtonStyle())
                        .disabled(decisions.working.contains(next.id))
                        if let notNow = next.card.notNowAction {
                            Button(notNow.label) { act(notNow, on: next) }
                                .font(GS.font(.body, .semibold))
                                .foregroundStyle(GS.foreground)
                                .buttonStyle(.gsTap(inset: 16, minWidth: 96, maxWidth: stacked ? .infinity : nil))
                                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                        }
                    }
                }
            }
            .padding(GS.Space.l)
            .padding(.leading, GS.Size.accent)
            // The severity as a leading accent inside the card, as on Desk.
            .background(alignment: .leading) {
                Rectangle().fill(GS.severity(next.card.severity)).frame(width: GS.Size.accent)
            }
            // A little of the severity's colour in the corner, so the card that matters stands out.
            .background(LinearGradient(colors: [GS.severity(next.card.severity).opacity(0.14), .clear], startPoint: .topLeading, endPoint: .center))
            .clipShape(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
            .gsClearCard()
            // Tap anywhere off the buttons: the whole decision, and its agent to talk to.
            .contentShape(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
            .onTapGesture { focus = FocusedDecision(id: next.id) }
            // The next decision comes up in the same place.
            .settles(on: next.id)
            .transition(reduceMotion ? .opacity : .asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .scale(scale: 0.9).combined(with: .opacity)))
            .id(next.id)
            .animation(.snappy, value: next.id)
            upNext(Array(cards.dropFirst().prefix(2)))
          }
        }
    }

    /// Nothing to decide: one line, and Desk.
    @ViewBuilder
    private var youreClear: some View {
        if case .loaded = decisions.state {
            HStack(spacing: GS.Space.m) {
                Image(systemName: "checkmark.seal.fill")
                    .foregroundStyle(GS.primary)
                    .symbolEffect(.bounce, value: decided)
                    .accessibilityHidden(true)
                Text("You're clear: nothing to decide.")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                Spacer(minLength: GS.Space.xs)
                Button("Desk") { go(.needsYou) }
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .buttonStyle(.gsTap)
                    .accessibilityHint("Opens Desk")
            }
            .padding(.horizontal, GS.Space.l)
            .gsClearCard()
        }
    }

    /// The decisions, starred projects' first (Desk's pins), each group in feed order.
    private var phoneCards: [CompanyDecision] {
        var taskProjects: [String: String] = [:]
        if case let .loaded(rows) = tasks.state {
            taskProjects = Dictionary(rows.compactMap { row in row.task.projectId.map { (row.task.id, $0) } }, uniquingKeysWith: { a, _ in a })
        }
        return DeskFilter.pinnedFirst(decisions.phoneCards, starred: messages.starredProjects) {
            DeskFilter.project(for: $0.card, taskProjects: taskProjects, projects: [:])?.id
        }
    }

    /// The two after the first, one tap from opening in full.
    @ViewBuilder
    private func upNext(_ rest: [CompanyDecision]) -> some View {
        if !rest.isEmpty {
            VStack(spacing: 0) {
                ForEach(rest) { decision in
                    Button {
                        focus = FocusedDecision(id: decision.id)
                    } label: {
                        HStack(spacing: 10) {
                            if let face = agent(for: decision) {
                                Avatar(name: face.name, imagePath: face.avatarPath, size: 28, live: face.isWorking)
                                    .dynamicTypeSize(.large)
                            } else {
                                Circle().fill(GS.severity(decision.card.severity)).frame(width: 8, height: 8).frame(width: 28)
                            }
                            VStack(alignment: .leading, spacing: 1) {
                                Text(decision.card.title)
                                    .font(GS.font(.subheadline, .semibold))
                                    .foregroundStyle(GS.foreground)
                                    .lineLimit(typeSize.isAccessibilitySize ? nil : 1)
                                Text(decision.card.ask.map(LongAsk.short) ?? decision.card.primaryAction?.label ?? decision.card.kindLabel)
                                    .font(GS.font(.footnote))
                                    .foregroundStyle(GS.mutedForeground)
                                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                                    .multilineTextAlignment(.leading)
                            }
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, GS.Space.l)
                        .padding(.vertical, GS.Space.s)
                        .frame(minHeight: GS.Size.row)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(decision.card.spokenSummary(company: session.companies.count > 1 ? decision.company.name : nil))
                    .accessibilityValue(decision.card.ask ?? "")
                    .accessibilityInputLabels([decision.card.title])
                    .accessibilityHint("Opens the decision")
                    if decision.id != rest.last?.id { Divider().overlay(GS.border).padding(.leading, GS.Space.l + 28 + 10) }
                }
            }
            .gsClearCard()
        }
    }

    /// The agent waiting on a decision (or advising on it), for its face.
    private func agent(for decision: CompanyDecision) -> Agent? {
        guard let ref = decision.card.waiting ?? decision.card.recommendation?.by else { return nil }
        return messages.agents.first { $0.company.id == decision.company.id }?.agents.first { $0.id == ref.id }
    }

    /// A GSAM link from a decision (its task, project, deal…), opened in the app.
    private func openLink(_ href: String?) {
        link = href.map { AppLink(href: $0, server: session.client.baseURL) }
    }

    private func act(_ action: DecisionCardAction, on decision: CompanyDecision) {
        if action.type == "review" {
            reviewing = decision
        } else if action.input != nil || action.type == "answer" {
            pending = DecisionsView.PendingInput(decision: decision, action: action)
        } else if action.type == "request" {
            gate.ask(action, on: decision) {
                Task { if await decisions.run(action, on: decision) { decided += 1 } }
            }
        } else {
            go(.needsYou)
        }
    }

    // MARK: Working now

    @ViewBuilder
    private var workingNow: some View {
        if case let .loaded(rows) = agents.state, !rows.isEmpty {
            let ordered = TeamToday.ordered(rows)
            section("Your team", trailing: "All") { path.append(TodayRoute.agents) }
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(ordered.prefix(8)) { row in
                        NavigationLink(value: row) {
                            AgentChip(row: row)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
            .scrollIndicators(.hidden)
            .padding(.horizontal, -16)
        }
    }

    // MARK: Unread

    @ViewBuilder
    private var unread: some View {
        if case let .loaded(rows) = messages.state {
            let waiting = rows.filter { $0.unreadCount > 0 && !$0.muted }.prefix(3)
            if !waiting.isEmpty {
                section("Unread", trailing: "Messages") { go(.messages) }
                VStack(spacing: 0) {
                    ForEach(Array(waiting)) { conversation in
                        NavigationLink(value: conversation) {
                            ConversationRow(conversation: conversation, showsCompany: session.companies.count > 1)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        if conversation.id != waiting.last?.id { Divider().overlay(GS.border).padding(.leading, 70) }
                    }
                }
                .gsClearCard(cornerRadius: 20)
            }
        }
    }

    // MARK: Spend

    @ViewBuilder
    private var spend: some View {
        if case let .loaded(rows) = agents.state {
            let budget = rows.compactMap(\.agent.budgetMonthlyCents).reduce(0, +)
            let spent = rows.compactMap(\.agent.spentMonthlyCents).reduce(0, +)
            if budget > 0 {
                let share = Double(spent) / Double(budget)
                section("Spend this month", trailing: nil, action: nil)
                VStack(alignment: .leading, spacing: 10) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(Money.dollars(spent))
                            .font(GS.font(size: 28, .bold, relativeTo: .title))
                            .foregroundStyle(GS.foreground)
                            .contentTransition(.numericText())
                        Text("of \(Money.dollars(budget))")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                        Spacer()
                        Text(share, format: .percent.precision(.fractionLength(0)))
                            .font(GS.font(.subheadline, .bold))
                            .foregroundStyle(share >= 0.9 ? GS.destructive : GS.primary)
                    }
                    BudgetBar(share: share)
                    Text(Money.pace(share: share))
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                }
                .padding(16)
                .gsClearCard(cornerRadius: 20)
                .accessibilityElement(children: .combine)
            }
        }
    }

    // MARK: Workspace

    private var workspace: some View {
        VStack(alignment: .leading, spacing: 0) {
            section("Workspace", trailing: nil, action: nil)
                .padding(.bottom, GS.Space.section)
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible(), spacing: 10)], spacing: 10) {
                ForEach(WorkspaceDestination.allCases.filter { $0 != .intelligence || intelligence?.isOn == true }) { destination in
                    NavigationLink(value: TodayRoute.workspace(destination)) {
                        WorkspaceTile(symbol: destination.symbol, title: destination.title, blurb: destination.blurb)
                    }
                    .buttonStyle(.plain)
                }
                NavigationLink(value: TodayRoute.agents) {
                    WorkspaceTile(symbol: "person.2", title: "Agents", blurb: "Who is doing what")
                }
                .buttonStyle(.plain)
            }
        }
    }

    /// The shared section header, held close to what it heads (the stack's
    /// gap is a section's).
    private func section(_ title: String, trailing: String?, action: (() -> Void)?) -> some View {
        GSSectionHeader(title, actionTitle: action == nil ? nil : trailing, action: action)
            .padding(.bottom, GS.Space.s - GS.Space.section)
    }
}

struct FocusedDecision: Identifiable { let id: String }

/// A sheet asked for (Search, New focus session), with what goes in its field.
struct TypedRequest: Identifiable {
    let id = UUID()
    var text = ""
}

enum TodayRoute: Hashable {
    case agents
    case blocked
    case away
    case deals
    case goals
    case workspace(WorkspaceDestination)
}

/// Today's sections, top to bottom: John's own work first, then the
/// agents folded into one card, then the rest.
enum TodaySection: CaseIterable {
    case header, firstRun, hero, decideNext, plan, pickUp, year, briefing, away, stuck, team, tasks, meetings, deals, goals, intelligence, week, alerts, unread, workspace, spend
    static let order = allCases

    /// Compact rows that share one card when they sit next to each other.
    static let grouped: Set<TodaySection> = [.away, .stuck, .team, .tasks, .meetings, .deals, .goals, .intelligence]

    /// `order` as Today draws it: each grouped run one block (one card), every other section its own.
    static func blocks(_ order: [TodaySection]) -> [[TodaySection]] {
        var blocks: [[TodaySection]] = []
        for section in order {
            if grouped.contains(section), let last = blocks.last?.last, grouped.contains(last) {
                blocks[blocks.count - 1].append(section)
            } else {
                blocks.append([section])
            }
        }
        return blocks
    }
}

/// Today's hero: whatever needs John now. A waiting decision first, then a
/// focus session the lead is working on, else the briefing.
enum TodayHero: Equatable {
    case decision
    case session(String)
    case briefing

    static func pick(decisions: Int, sessions: [FocusSession]) -> TodayHero {
        if decisions > 0 { return .decision }
        if let running = sessions.first(where: { $0.isWorking && !$0.isDone }) { return .session(running.id) }
        return .briefing
    }
}

/// A compact row on Today's grouped card: an icon, a title, one line, and
/// what sits at the end.
struct TodayRow<Trailing: View>: View {
    let symbol: String
    let title: String
    let detail: String
    /// The end is words, not a sign: at the largest text sizes they go under the lines.
    var endsInWords = false
    @ViewBuilder var trailing: Trailing
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let below = endsInWords && typeSize.isAccessibilitySize
        let layout = below ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0)) : AnyLayout(HStackLayout(spacing: GS.Space.m))
        HStack(spacing: GS.Space.m) {
            Image(systemName: symbol)
                .font(GS.font(.subheadline, .semibold))
                .dynamicTypeSize(...DynamicTypeSize.xLarge) // it sits in a circle that does not grow
                .foregroundStyle(GS.primary)
                .frame(width: GS.Size.icon, height: GS.Size.icon)
                .background(Circle().fill(GS.limeWash))
                .accessibilityHidden(true)
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.foreground)
                    Text(detail)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .gsLineLimit(2)
                        .contentTransition(.numericText())
                }
                if !below { Spacer(minLength: GS.Space.xs) }
                HStack(spacing: GS.Space.m) { trailing }
            }
            if below { Spacer(minLength: 0) }
        }
        .contentShape(Rectangle())
    }
}

/// "Your team today": the agents' day in one line, folded by default.
enum TeamToday {
    static let openKey = "GSAM.today.teamOpen"

    static func isOpen(_ defaults: UserDefaults = .standard) -> Bool { defaults.bool(forKey: openKey) }

    /// The tap: flips it and saves it. Nothing else writes the setting.
    static func toggle(_ open: Bool, defaults: UserDefaults = .standard) -> Bool {
        defaults.set(!open, forKey: openKey)
        return !open
    }

    /// Who needs a hand first, then who works, then the rest by name.
    static func ordered(_ rows: [AgentRow]) -> [AgentRow] {
        func rank(_ row: AgentRow) -> Int { row.agent.status == "error" ? 0 : row.agent.isWorking ? 1 : 2 }
        return rows.sorted { (rank($0), $0.agent.name) < (rank($1), $1.agent.name) }
    }

    /// The row for who needs help: one by name, more as a count with the names under it.
    static func stuckLine(_ names: [String]) -> (title: String, detail: String)? {
        switch names.count {
        case 0: nil
        case 1: ("\(names[0]) needs help", "Stopped on a problem")
        default: ("\(names.count) agents need help", names.formatted(.list(type: .and)))
        }
    }

    /// "3 agents working · 12 tasks moved today · 2 blocked": agents always,
    /// the other two only when there are any.
    static func summary(working: Int, moved: Int, blocked: Int) -> String {
        var parts = [working == 0 ? "No agents working" : "\(working) \(working == 1 ? "agent" : "agents") working"]
        if moved > 0 { parts.append("\(moved) \(moved == 1 ? "task" : "tasks") moved today") }
        if blocked > 0 { parts.append("\(blocked) blocked") }
        return parts.joined(separator: " · ")
    }

    /// Tasks John is part of with activity today, from Tasks' updates (already loaded).
    @MainActor
    static func movedToday(_ inbox: InboxModel, now: Date = Date(), calendar: Calendar = .current) -> Int {
        guard case let .loaded(rows) = inbox.state else { return 0 }
        return rows.filter { calendar.isDate($0.task.activityAt, inSameDayAs: now) }.count
    }
}

/// The one-line brief under the greeting: what needs John and his sessions,
/// the agents last.
enum TodayBrief {
    static func sentence(decisions: Int, working: Int, blocked: Int, unread: Int, sessions: Int = 0, hasAgents: Bool = true) -> String {
        var parts: [String] = []
        if decisions > 0 { parts.append("\(decisions) \(decisions == 1 ? "decision waits" : "decisions wait") on you") }
        if unread > 0 { parts.append("\(unread) unread \(unread == 1 ? "message" : "messages")") }
        if sessions > 0 { parts.append("\(sessions) focus \(sessions == 1 ? "session is" : "sessions are") open") }
        if working > 0 { parts.append("\(working) \(working == 1 ? "agent is" : "agents are") working") }
        if blocked > 0 { parts.append("\(blocked) \(blocked == 1 ? "task is" : "tasks are") blocked") }
        guard !parts.isEmpty else { return hasAgents ? "All quiet. Your agents have nothing for you." : "Hire your first agent, and its work shows here." }
        if parts.count == 1 { return parts[0].prefix(1).uppercased() + parts[0].dropFirst() + "." }
        let head = parts.dropLast().joined(separator: ", ")
        let sentence = head + " and " + parts.last!
        return sentence.prefix(1).uppercased() + sentence.dropFirst() + "."
    }
}

enum Money {
    /// GSAM budgets are US dollars.
    static func dollars(_ cents: Int) -> String {
        "$" + (cents / 100).formatted(.number.grouping(.automatic))
    }

    /// Spend against how far through the month we are.
    static func pace(share: Double, now: Date = Date(), calendar: Calendar = .current) -> String {
        let day = Double(calendar.component(.day, from: now))
        let days = Double(calendar.range(of: .day, in: .month, for: now)?.count ?? 30)
        let elapsed = day / days
        if share >= 1 { return "Over budget. Agents pause at the limit." }
        if share > elapsed + 0.1 { return "Ahead of pace for this point in the month." }
        if share < elapsed - 0.1 { return "Under pace. Plenty of room left." }
        return "On pace for the month."
    }
}

/// One number at the top of Today.
struct GlanceItem: Identifiable {
    let value: Int
    let label: String
    let symbol: String
    let color: Color
    let action: () -> Void
    var id: String { label }
}

struct GlanceTile: View {
    let item: GlanceItem

    var body: some View {
        let on = item.value > 0
        let color = on ? item.color : GS.mutedForeground
        Button(action: item.action) {
            VStack(spacing: GS.Space.xs) {
                Image(systemName: item.symbol)
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(color)
                    .frame(width: GS.Size.icon, height: GS.Size.icon)
                    .background(Circle().fill(color.opacity(on ? 0.18 : 0.10)))
                Text(item.value > 99 ? "99+" : "\(item.value)")
                    .font(GS.font(.title2, .bold))
                    .foregroundStyle(on ? GS.foreground : GS.mutedForeground)
                    .contentTransition(.numericText(value: Double(item.value)))
                Text(item.label)
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            .padding(.vertical, GS.Space.m)
            .padding(.horizontal, GS.Space.xs)
            .frame(maxWidth: .infinity)
            .gsClearCard()
            .contentShape(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(item.value) \(item.label)")
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens them")
    }
}

struct PulseTile: View {
    /// Nil when it is not known: still loading, or GSAM was not reached. Never a made-up zero.
    let value: Int?
    let label: String
    let symbol: String
    let hot: Bool
    var live = false
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button(action: action) {
            if typeSize.isAccessibilitySize { wide } else { tall }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(value.map { "\($0) \(label)" } ?? "\(label), not known")
        .accessibilityHint("Opens \(label)")
    }

    /// At accessibility sizes: one full-width row, number then word.
    private var wide: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .foregroundStyle(hot ? GS.primary : GS.foreground.opacity(0.7))
            // Number above the word, so a long word never breaks mid-way.
            VStack(alignment: .leading, spacing: 2) {
                Text(value.map(String.init) ?? "–")
                    .font(GS.font(.title, .bold))
                    .foregroundStyle(GS.foreground)
                    .contentTransition(.numericText(value: Double(value ?? 0)))
                Text(label)
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .gsClearCard(cornerRadius: 20, interactive: true)
    }

    private var tall: some View {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Image(systemName: symbol)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(hot ? GS.primary : GS.foreground.opacity(0.7))
                        .livePulse(live)
                    Spacer()
                    if live {
                        Circle().fill(GS.live).frame(width: 7, height: 7)
                    }
                }
                Text(value.map(String.init) ?? "–")
                    .font(GS.font(size: 32, .bold, relativeTo: .title))
                    .foregroundStyle(GS.foreground)
                    .contentTransition(.numericText(value: Double(value ?? 0)))
                    .animation(.snappy, value: value)
                    .minimumScaleFactor(0.6)
                    .lineLimit(1)
                Text(label)
                    .font(GS.font(.footnote, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .gsClearCard(cornerRadius: 20, interactive: true)
    }
}

struct WorkspaceTile: View {
    let symbol: String
    let title: String
    let blurb: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(GS.primary)
                .frame(width: 36, height: 36)
                .background(Circle().fill(GS.limeWash))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(GS.font(.subheadline, .bold))
                    .foregroundStyle(GS.foreground)
                Text(blurb)
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(2, reservesSpace: true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsClearCard(cornerRadius: 18)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

struct AgentChip: View {
    let row: AgentRow

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 34, live: row.agent.isWorking)
                VStack(alignment: .leading, spacing: 0) {
                    Text(row.agent.name)
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.foreground)
                    Text(row.agent.statusLabel)
                        .font(GS.font(.caption))
                        .foregroundStyle(row.agent.isWorking ? GS.live : row.agent.status == "error" ? GS.destructive : GS.mutedForeground)
                }
            }
            Text(row.current?.task.listTitle ?? "No task started")
                .font(GS.font(.caption))
                .foregroundStyle(row.current == nil ? GS.mutedForeground : GS.foreground)
                .lineLimit(2, reservesSpace: true)
                .multilineTextAlignment(.leading)
        }
        .padding(12)
        .frame(width: 168, alignment: .leading)
        .gsClearCard(cornerRadius: 18, stroke: row.agent.isWorking ? GS.live.opacity(0.5) : GS.border)
        .accessibilityElement(children: .combine)
    }
}

struct BudgetBar: View {
    let share: Double

    var body: some View {
        GeometryReader { proxy in
            ZStack(alignment: .leading) {
                Capsule().fill(GS.muted)
                Capsule()
                    .fill(LinearGradient(colors: share >= 0.9 ? [GS.destructive.opacity(0.7), GS.destructive] : [GS.primary.opacity(0.6), GS.primary],
                                         startPoint: .leading, endPoint: .trailing))
                    .frame(width: max(8, proxy.size.width * min(share, 1)))
            }
        }
        .frame(height: 10)
        .accessibilityRepresentation { ProgressView(value: min(share, 1)) }
    }
}
