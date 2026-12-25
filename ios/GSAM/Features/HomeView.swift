import CoreSpotlight
import SwiftUI

struct HomeView: View {
    /// The tab bar, in order. The one place the tabs are defined (the iPad
    /// sidebar reads the same list). Tasks (with Updates, once the Inbox tab)
    /// lives in Projects › My tasks.
    enum Tab: String, CaseIterable, Identifiable {
        case today, messages, needsYou, calendar, projects

        var id: String { rawValue }

        var title: String {
            switch self {
            case .today: "Today"
            case .messages: "Messages"
            case .needsYou: "Desk"
            case .calendar: "Calendar"
            case .projects: "Projects"
            }
        }

        var symbol: String {
            switch self {
            case .today: "sun.horizon"
            case .messages: "bubble.left.and.bubble.right"
            case .needsYou: "tray.full"
            case .calendar: "calendar"
            case .projects: "folder"
            }
        }

        var link: DeepLink {
            switch self {
            case .today: .today
            case .messages: .messages
            case .needsYou: .decisions
            case .calendar: .calendar
            case .projects: .projects
            }
        }
    }

    /// Where a link lands: a tab and, in Projects, a segment (and Tasks' segment).
    struct Route: Equatable {
        var tab: Tab
        var projects: ProjectsHome.Segment? = nil
        var tasks: TasksSection? = nil
    }

    /// `tasks` and `new-task` open Projects › My tasks; `inbox` opens its
    /// Updates segment; `projects` and project pages open Projects.
    static func route(_ link: DeepLink, from current: Tab) -> Route {
        switch link {
        case .tasks, .newTask: Route(tab: .projects, projects: .myTasks, tasks: .tasks)
        case .inbox: Route(tab: .projects, projects: .myTasks, tasks: .updates)
        case .projects, .project: Route(tab: .projects, projects: .projects)
        case .decisions, .decision: Route(tab: .needsYou)
        case .messages, .newMessage, .agent, .chat: Route(tab: .messages)
        case .search: Route(tab: current)
        case .today, .briefing, .intelligence, .week: Route(tab: .today)
        case .calendar: Route(tab: .calendar)
        case let .open(href): href.contains("/projects/") ? Route(tab: .projects, projects: .projects) : Route(tab: current)
        }
    }

    let store: SessionStore
    let session: Session
    @State var tab: Tab = .needsYou
    @State private var projectsSegment: ProjectsHome.Segment = .projects
    /// Tasks' segment, and a counter that reopens Tasks on it.
    @State private var tasksSection: TasksSection = .tasks
    @State private var tasksToken = 0
    @State private var decisions: DecisionsModel
    @State private var tasks: TasksModel
    @State private var agents: AgentsModel
    @State private var messages: ConversationsModel
    @State private var blocked: BlockedModel
    @State private var inbox: InboxModel
    /// A GSAM screen asked for from outside (a notification, a widget).
    @State private var link: AppLink?
    @State private var searches = false
    /// Tabs opened so far. The others stay empty until first opened, so
    /// launch builds only the tab on screen, not Calendar and Projects too.
    @State private var opened: Set<Tab> = []
    @Environment(\.scenePhase) private var phase

    init(store: SessionStore, session: Session, tab: Tab = .today) {
        self.store = store
        self.session = session
        _tab = State(initialValue: tab)
        _decisions = State(initialValue: DecisionsModel(session: session, onSessionEnded: { store.sessionEnded() }))
        let tasks = TasksModel(session: session, onSessionEnded: { store.sessionEnded() })
        #if DEBUG
        if DemoMode.opensBlocked { tasks.filter = .blocked }
        #endif
        _tasks = State(initialValue: tasks)
        _agents = State(initialValue: AgentsModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _messages = State(initialValue: ConversationsModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _inbox = State(initialValue: InboxModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _blocked = State(initialValue: BlockedModel(session: session, onSessionEnded: { store.sessionEnded() }))
    }

    /// The Tasks button's badge: unread updates, and blocked tasks waiting on John.
    private var tasksNeedingYou: Int {
        inbox.unreadCount + blocked.items.filter { $0.item.owner.type == .board }.count
    }

    var body: some View {
        #if DEBUG
        let _ = LaunchProbe.homeBody()
        #endif
        // A tab bar on iPhone; on iPad the same tabs can open as a sidebar.
        TabView(selection: $tab) {
            // SwiftUI.Tab (not .tabItem) so the iPad sidebar lists the same
            // five destinations, in order, with the same badges.
            ForEach(Tab.allCases) { tab in
                SwiftUI.Tab(value: tab) {
                    if opened.contains(tab) || tab == self.tab { screen(tab) } else { Color.clear }
                } label: {
                    Label(tab.title, systemImage: tab.symbol).environment(\.symbolVariants, .none)
                }
                .badge(badge(tab))
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        // Outline tab icons from the first frame, as on the website (explicit
        // ".fill" names inside screens are unaffected).
        .environment(\.symbolVariants, .none)
        .tint(GS.primary)
        .gsMinimizesTabBar()
        .gsMiniPlayer(open: openPlaying)
        .sensoryFeedback(.selection, trigger: tab)
        .onChange(of: tab, initial: true) { opened.insert(tab) }
        .onChange(of: NotificationRouter.shared.openDecisions) { tab = .needsYou }
        // A focus session (a push, a link, Today, Search) opens inside Projects, on its project.
        .onChange(of: NotificationRouter.shared.openSession) { _, link in
            if link != nil { apply(Route(tab: .projects, projects: .projects)) }
        }
        .onChange(of: decisions.count) { WidgetBridge.refresh() }
        .onChange(of: NotificationRouter.shared.decided) { Task { await decisions.load() } }
        .onChange(of: NotificationRouter.shared.teamChanged) {
            Task {
                async let a: Void = agents.load()
                async let m: Void = messages.load()
                _ = await (a, m)
            }
        }
        .task { WidgetBridge.publish(server: session.client.baseURL, token: session.client.token) }
        .task { await Spotlight.indexProjects(session) }
        // A link or quick action, including one that came in while signing in (RootView takes the URLs).
        // Held while locked, and opened after Unlock.
        .onChange(of: NotificationRouter.shared.pendingLink, initial: true) { openPendingLink() }
        // Already signed in: an address link must not wait for the next sign-out.
        .onChange(of: NotificationRouter.shared.offeredServer, initial: true) { NotificationRouter.shared.offeredServer = nil }
        .onChange(of: AppLock.shared.isLocked) { openPendingLink() }
        // A GSAM result tapped in iPhone search: its id is the same link.
        .onContinueUserActivity(CSSearchableItemActionType) { activity in
            if let link = Spotlight.link(from: activity) { NotificationRouter.shared.openFromOutside(link) }
        }
        .appLink($link, session: session, onSessionEnded: { store.sessionEnded() })
        .fullScreenCover(isPresented: $searches) { search }
        // Back from the background: what was decided or said elsewhere shows at once.
        .onChange(of: phase) { _, new in if new == .active { Task { await refresh() } } }
        .task(id: phase) { if phase == .active { await MeetingReminder.sync() } }
        // While open, the counts that matter stay current.
        .task(id: phase) {
            while phase == .active {
                try? await Task.sleep(for: .seconds(60))
                if Task.isCancelled { break }
                await refresh(full: false)
            }
        }
        .environment(\.gsamClient, session.client)
        .environment(\.account, AccountInfo(
            name: session.account.user?.name ?? session.account.user?.email,
            email: session.account.user?.email,
            host: session.client.baseURL.host(),
            webURL: session.client.webURL(for: session.companies.first?.issuePrefix.map { "/\($0)/dashboard" } ?? "/"),
            signOut: { Task { await store.signOut() } }
        ))
    }

    private var search: some View {
        SearchView(agents: agents, decisions: decisions, messages: messages, tasks: tasks, session: session,
                   onSessionEnded: { store.sessionEnded() })
            .askAboutHost(session: session, onSessionEnded: { store.sessionEnded() })
    }

    private func openPendingLink() {
        if let link = NotificationRouter.shared.takeLink(locked: AppLock.shared.isLocked) { open(link) }
    }

    @ViewBuilder
    private func screen(_ tab: Tab) -> some View {
        switch tab {
        case .today:
            TodayView(decisions: decisions, agents: agents, tasks: tasks, messages: messages, blocked: blocked, inbox: inbox,
                      session: session, onSessionEnded: { store.sessionEnded() }, go: { self.tab = $0 },
                      tasksBadge: tasksNeedingYou, openTasks: { apply(Route(tab: .projects, projects: .myTasks, tasks: $0)) })
        case .messages:
            MessagesView(model: messages, session: session, onSessionEnded: { store.sessionEnded() })
        case .needsYou:
            NavigationStack {
                DecisionsView(model: decisions, session: session, tasks: tasks)
            }
        case .calendar:
            CalendarTab(session: session, agents: agents)
        case .projects:
            ProjectsHome(segment: $projectsSegment, tasksSection: $tasksSection, tasksToken: tasksToken,
                         tasks: tasks, inbox: inbox, session: session, onSessionEnded: { store.sessionEnded() })
        }
    }

    private func badge(_ tab: Tab) -> Int {
        switch tab {
        case .messages: messages.unreadCount
        case .needsYou: decisions.count
        case .projects: tasksNeedingYou
        case .today, .calendar: 0
        }
    }

    /// Reloads quietly (no spinners): decisions, inbox and messages every
    /// time; the rest when the app comes back.
    private func refresh(full: Bool = true) async {
        async let d: Void = decisions.load()
        async let i: Void = inbox.load()
        async let m: Void = messages.load()
        if full {
            async let a: Void = agents.load()
            async let b: Void = blocked.load()
            _ = await (a, b)
        }
        _ = await (d, i, m)
    }

    /// Where what is being read came from; an agent's answer has no page.
    private var openPlaying: (() -> Void)? {
        switch BriefingPlayer.shared.title {
        case BriefingPlayer.briefingTitle: { tab = .today }
        case let title where title.hasPrefix(BriefingPlayer.newsTitle): { open(.intelligence) }
        default: nil
        }
    }

    private func open(_ deepLink: DeepLink) {
        apply(Self.route(deepLink, from: tab))
        switch deepLink {
        case .briefing:
            BriefingPlayer.shared.start(client: session.client)
        case .intelligence:
            NotificationRouter.shared.opensIntelligence = true
        case .week:
            WeekRecapLauncher.shared.isPresented = true
        case .newTask:
            tasks.opensNewTask = true
        case .newMessage:
            messages.opensNewMessage = true
        case .search:
            searches = true
        case let .decision(id):
            NotificationRouter.shared.openCardId = id
        case let .project(id):
            NotificationRouter.shared.openProjectId = id
        case let .agent(id):
            messages.pendingAgentId = id
        case let .chat(issueId):
            messages.pendingAgentId = "chat:\(issueId)"
        case let .open(href):
            link = AppLink(href: href, server: session.client.baseURL)
        case .decisions, .inbox, .messages, .tasks, .today, .calendar, .projects:
            break
        }
    }

    private func apply(_ route: Route) {
        tab = route.tab
        if let segment = route.projects { projectsSegment = segment }
        if let section = route.tasks {
            tasksSection = section
            tasksToken += 1
        }
    }

    private func issuePath(company: Company, issue: IssueRef) -> String? {
        guard let prefix = company.issuePrefix, let identifier = issue.identifier else { return nil }
        return "/\(prefix)/issues/\(identifier)"
    }

}

struct AttentionRow: View {
    let item: AttentionItem
    let url: URL?

    var body: some View {
        RowLink(url: url) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline) {
                    SeverityBadge(severity: item.severity)
                    if let identifier = item.subject.identifier {
                        Text(identifier)
                            .font(.caption.monospaced())
                            .foregroundStyle(Color.secondary)
                    }
                    Spacer()
                    Text(item.activityAt, format: .relative(presentation: .named))
                        .font(.caption)
                        .foregroundStyle(Color.secondary)
                }
                Text(item.subject.title ?? item.whyNow)
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(Color.primary)
                if item.subject.title != nil {
                    Text(item.whyNow)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(Color.secondary)
                        .lineLimit(3)
                }
            }
            .padding(.vertical, 2)
        }
    }
}

struct BlockedRow: View {
    let item: BlockedWorkItem
    let url: URL?

    var body: some View {
        RowLink(url: url) {
            VStack(alignment: .leading, spacing: 4) {
                if let identifier = item.issue.identifier {
                    Text(identifier)
                        .font(.caption.monospaced())
                        .foregroundStyle(Color.secondary)
                }
                Text(item.issue.title)
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(Color.primary)
                HStack(spacing: 4) {
                    Image(systemName: ownerSymbol)
                        .accessibilityHidden(true)
                    Text(ownerText)
                    if let since = item.waitingSince {
                        Text("·").accessibilityHidden(true)
                        Text("blocked \(since, format: .relative(presentation: .named))")
                    }
                }
                .font(GS.font(.subheadline))
                .foregroundStyle(Color.secondary)
            }
            .padding(.vertical, 2)
        }
    }

    private var ownerText: String {
        switch item.owner.type {
        case .agent: "Waiting on an agent"
        case .user: "Waiting on a person"
        case .board: "Waiting on you"
        case .nobody: "No one is named to act"
        }
    }

    private var ownerSymbol: String {
        switch item.owner.type {
        case .agent: "cpu"
        case .user: "person"
        case .board: "person.crop.circle.badge.exclamationmark"
        case .nobody: "questionmark.circle"
        }
    }
}

/// A row that opens its GSAM page in Safari, or plain text when it has none.
/// A `Link` tints `.primary` and `.secondary`, so rows use `Color.primary` and `Color.secondary`.
private struct RowLink<Content: View>: View {
    let url: URL?
    @ViewBuilder let content: Content

    var body: some View {
        if let url {
            Link(destination: url) { content }
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens in GSAM")
        } else {
            content
                .accessibilityElement(children: .combine)
        }
    }
}

struct SeverityBadge: View {
    let severity: AttentionItem.Severity

    var body: some View {
        // Words and a symbol, not colour alone.
        Label(text, systemImage: symbol)
            .font(GS.font(.caption, .semibold))
            .foregroundStyle(color)
            .labelStyle(.titleAndIcon)
            .accessibilityLabel("\(text) priority")
    }

    private var text: String {
        switch severity {
        case .critical: "Critical"
        case .high: "High"
        case .medium: "Medium"
        case .low: "Low"
        }
    }

    private var symbol: String {
        switch severity {
        case .critical: "exclamationmark.octagon.fill"
        case .high: "exclamationmark.triangle.fill"
        case .medium: "circle.fill"
        case .low: "circle"
        }
    }

    private var color: Color {
        switch severity {
        case .critical, .high: GS.destructive
        case .medium: GS.primary
        case .low: GS.mutedForeground
        }
    }
}
