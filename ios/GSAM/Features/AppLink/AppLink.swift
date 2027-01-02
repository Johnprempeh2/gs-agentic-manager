import SwiftUI

/// A GSAM web link (an `href` from the API) read as a native screen, so
/// nothing in the app opens the website. Paths look like
/// `/GRE/issues/GRE-123`; the first part is the company's issue prefix.
enum AppLink: Hashable, Identifiable {
    case task(prefix: String?, id: String)
    case project(prefix: String?, id: String)
    case goal(prefix: String?, id: String)
    case client(prefix: String?, id: String)
    /// A pipeline's board, or one of its deals when the link names it.
    case pipeline(prefix: String?, id: String, dealId: String? = nil)
    case agent(prefix: String?, id: String)
    /// A deliverable (or a task's work product), on the review screen; a
    /// work product that is no deliverable opens `taskId` instead.
    case deliverable(prefix: String?, id: String, taskId: String? = nil)
    /// One approval's decision card, or "Already decided" when it left the feed.
    case approval(String)
    /// The app's Settings, on one section (`notifications`) or the main screen.
    case settings(String?)
    /// A whole list, or another page without a tab of its own.
    case page(AppPage)
    /// A tab, opened with the app's own `gsam://` link.
    case tab(String)
    /// No native screen: the last resort, in Safari inside the app.
    case web(String)

    var id: String { "\(self)" }

    private static let sections: Set<String> = [
        "dashboard", "issues", "tasks", "projects", "goals", "pipelines", "organisations", "clients",
        "agents", "decisions", "approvals", "inbox", "messages", "chats", "deliverables", "notifications",
        "billing", "costs", "settings", "apps", "budgets", "calendar", "company", "desk", "intelligence", "morning",
        "routines", "today", "weekly-report",
    ]

    /// Web pages whose place in the app is a tab or a Settings page, by how their path starts; the longest start first.
    private static let places: [(start: String, link: AppLink)] = [
        ("apps/mailboxes", .settings("mailboxes")), ("apps/access", .settings("agentAccess")), ("apps/browse", .settings("addConnector")),
        ("apps/connect", .settings("addConnector")), ("apps", .settings("connectors")),
        // What the Desk's plan, budget and join request cards open.
        ("billing", .settings("billing")), ("costs", .settings("budgets")), ("budgets", .settings("budgets")), ("settings/access", .settings("members")),
        ("company/settings/access", .settings("members")), ("company/settings/members", .settings("members")),
        ("company/settings/invites", .settings("invites")), ("company/settings/secrets", .settings("secrets")),
        ("company/settings/integrations", .settings("integrations")), ("company/settings/pipelines-access", .settings("pipelineAccess")),
        ("company/settings/get-help", .settings("support")), ("company/settings/instance/environments", .settings("environments")),
        ("notifications", .settings("notifications")), ("routines", .settings("routines")),
        // The morning and evening summaries: Today has the briefing, and a tapped alert must not start talking.
        ("today", .tab("today")), ("morning", .tab("today")), ("dashboard", .tab("today")), ("desk", .tab("decisions")), ("calendar", .tab("calendar")),
        ("intelligence", .tab("intelligence")), ("weekly-report", .tab("week")),
    ]

    /// Reads `href`. A full URL on another server than `server` stays on the web.
    init(href: String, server: URL? = nil) {
        if let link = Self.inApp(href) { self = link; return }
        guard let components = URLComponents(string: href),
              components.host == nil || components.host == server?.host()
        else { self = .web(href); return }
        var parts = components.path.split(separator: "/").map(String.init)
        let prefix = parts.first.flatMap { Self.sections.contains($0) ? nil : $0 }
        if prefix != nil { parts.removeFirst() }
        let id = parts.count > 1 ? parts[1] : nil
        let workProduct = components.fragment.flatMap { $0.hasPrefix("work-product-") ? String($0.dropFirst(13)) : nil }
        let opened = components.queryItems?.first { $0.name == "open" }?.value

        switch (parts.first, id) {
        case let ("issues", task?) where workProduct?.isEmpty == false:
            self = .deliverable(prefix: prefix, id: workProduct!, taskId: task)
        case ("deliverables", nil) where opened?.isEmpty == false:
            self = .deliverable(prefix: prefix, id: opened!)
        case (nil, _): self = .tab("today")
        case ("issues", nil), ("tasks", nil): self = .tab("tasks")
        case let ("issues", id?): self = .task(prefix: prefix, id: id)
        case let ("projects", id?): self = .project(prefix: prefix, id: id)
        case let ("goals", id?): self = .goal(prefix: prefix, id: id)
        case let ("pipelines", id?):
            let deal = parts.count > 3 && ["cases", "items"].contains(parts[2]) ? parts[3] : nil
            self = .pipeline(prefix: prefix, id: id, dealId: deal)
        case let ("organisations", id?), let ("clients", id?): self = .client(prefix: prefix, id: id)
        case let (list?, nil) where AppPage(web: list) != nil: self = AppPage(web: list).map(AppLink.page) ?? .web(href)
        // The website's tabs over its list of agents, and its form for a new one.
        case ("agents", "all"), ("agents", "active"), ("agents", "paused"), ("agents", "error"), ("agents", "builtin"): self = .page(.agents)
        case ("agents", "new"): self = .settings("hire")
        // An agent or one of its runs; its setup pages stay on the web.
        case let ("agents", id?) where parts.count == 2 || parts[2] == "runs": self = .agent(prefix: prefix, id: id)
        case let ("approvals", id?): self = .approval(id)
        case ("decisions", _), ("approvals", _): self = .tab("decisions")
        case ("inbox", _): self = .tab("inbox")
        case let ("chats", agent?): self = .tab("agent/\(agent.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")")
        case let ("messages", chat?): self = .tab("chat/\(chat.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")")
        case ("messages", _), ("chats", _): self = .tab("messages")
        case ("projects", nil): self = .tab("projects")
        default:
            let path = parts.joined(separator: "/") + "/"
            self = Self.places.first { path.hasPrefix($0.start + "/") }?.link ?? .web(href)
        }
    }

    /// `gsam://settings/<section>` and `gsam://page/<name>`.
    private static func inApp(_ href: String) -> AppLink? {
        guard let url = URL(string: href), url.scheme == "gsam" else { return nil }
        let name = url.pathComponents.first { $0 != "/" }
        switch url.host() {
        case "settings": return .settings(name == "default-lead" ? "lead" : name)
        case "page": return name.flatMap(AppPage.init(rawValue:)).map(AppLink.page)
        default: return nil
        }
    }

    /// A link tapped in a message: GSAM paths (relative, or on `server`) and
    /// `agent://` mentions open in the app; nil leaves the URL to the system.
    init?(opening url: URL, server: URL?) {
        if let link = Self.inApp(url.absoluteString) { self = link; return }
        if url.scheme == "agent" {
            guard let id = url.host(), !id.isEmpty else { return nil }
            self = .agent(prefix: nil, id: id)
            return
        }
        let onServer = (url.scheme == "http" || url.scheme == "https") && url.host() != nil && url.host() == server?.host()
        guard url.scheme == nil || onServer else { return nil }
        self.init(href: url.absoluteString, server: server)
    }

    /// Turns bare task ids ("GRE-1234") whose prefix is one of `prefixes`
    /// into Markdown links to the task. Leaves links, URLs and code alone.
    static func linkifyTaskIds(_ text: String, prefixes: Set<String>) -> String {
        guard !prefixes.isEmpty else { return text }
        let pattern = #"(\[[^\]]*\]\([^)]*\)|`[^`\n]*`|[a-z][a-z0-9+.-]*://\S+)|(?<![\w/-])([A-Z]{2,6})-(\d+)(?![\w-])"#
        let regex = try! NSRegularExpression(pattern: pattern)
        let source = text as NSString
        var result = ""
        var last = 0
        for match in regex.matches(in: text, range: NSRange(location: 0, length: source.length)) {
            guard match.range(at: 1).location == NSNotFound else { continue }
            let prefix = source.substring(with: match.range(at: 2))
            guard prefixes.contains(prefix) else { continue }
            let id = source.substring(with: match.range)
            result += source.substring(with: NSRange(location: last, length: match.range.location - last))
            result += "[\(id)](/\(prefix)/issues/\(id))"
            last = match.range.location + match.range.length
        }
        return result + source.substring(from: last)
    }

    var tabURL: URL? {
        if case let .tab(name) = self { return URL(string: "gsam://\(name)") }
        return nil
    }

    var isScreen: Bool {
        switch self {
        case .tab, .web, .deliverable, .settings, .approval: false
        default: true
        }
    }
}

/// Loads what a link names and shows the app's own screen for it.
struct AppLinkView: View {
    let link: AppLink
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var state: LoadState<Screen> = .loading
    @State private var tasks: TasksModel
    @State private var agents: AgentsModel
    @State private var messages: ConversationsModel
    @Environment(\.dismiss) private var dismiss

    enum Screen: Equatable {
        case task(TaskRow)
        case project(WSLink<WSProject>)
        case goal(WSLink<WSGoal>)
        case client(WSLink<WSOrganisation>)
        case pipeline(WSLink<WSPipeline>, dealId: String?)
        case agent(AgentRow)
        case page(AppPage)
    }

    init(link: AppLink, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
        // A page loads itself.
        if case let .page(page) = link { _state = State(initialValue: .loaded(.page(page))) }
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
        _agents = State(initialValue: AgentsModel(session: session, onSessionEnded: onSessionEnded))
        _messages = State(initialValue: ConversationsModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        Group {
            switch state {
            case .loading:
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            case let .failed(message):
                GSEmptyState(title: "Could not open this", symbol: "exclamationmark.magnifyingglass", message: message) {
                    TryAgainButton { await load() }.buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(screen):
                switch screen {
                case let .task(row): TaskDetailView(row: row, model: tasks, session: session, onSessionEnded: onSessionEnded)
                case let .project(link): ProjectView(link: link, session: session, onSessionEnded: onSessionEnded)
                case let .goal(link): WSGoalDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
                case let .client(link): WSClientDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
                case let .pipeline(link, dealId?): WSDealPage(link: link, dealId: dealId, session: session, onSessionEnded: onSessionEnded)
                case let .pipeline(link, nil): WSPipelineBoardView(link: link, session: session, onSessionEnded: onSessionEnded)
                case let .agent(row): AgentDetailView(row: row, model: agents, messages: messages, session: session, onSessionEnded: onSessionEnded)
                case let .page(page): AppPageView(page: page, agents: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(GS.background)
        // Once: this runs again when a page above closes, and loading again would send the page back to its top.
        .task { if state == .loading { await load() } }
        // This page has its own copy of the team, so Home's does not bring it a new look.
        .onChange(of: NotificationRouter.shared.teamChanged) { Task { await agents.load() } }
        // What these pages link to: a project's tasks and map, an agent's manager and reports, a goal's sub-goals.
        .projectRoutes(session: session, tasks: tasks, onSessionEnded: onSessionEnded)
        .navigationDestination(for: AgentRow.self) { row in
            AgentDetailView(row: row, model: agents, messages: messages, session: session, onSessionEnded: onSessionEnded)
        }
        .navigationDestination(for: WSLink<WSGoal>.self) { link in
            WSGoalDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
        }
    }

    private struct NotFound: Error {}

    /// The company a prefix names; the only company when there is no prefix.
    private func company(for prefix: String?) throws -> Company {
        let match = session.companies.first { $0.issuePrefix?.caseInsensitiveCompare(prefix ?? "") == .orderedSame }
        guard let company = match ?? (session.companies.count == 1 ? session.companies.first : nil) else { throw NotFound() }
        return company
    }

    /// A task link's screen, from one fetch of the task. A focus session
    /// opens in Projects instead: it goes to `router` and nil comes back.
    static func taskScreen(id: String, session: Session, router: NotificationRouter = .shared) async throws -> Screen? {
        let task = try await session.client.task(id: id)
        if ProjectFocus.opensAsSession(task, me: session.account.userId) {
            router.openSession = SessionLink(task: task)
            return nil
        }
        guard let company = session.companies.first(where: { $0.id == task.companyId }) else { throw NotFound() }
        let agents = try await session.client.agents(companyId: company.id)
        return .task(TaskRow(company: company, task: task, agents: agents, account: session.account))
    }

    private func load() async {
        state = .loading
        let client = session.client
        do {
            switch link {
            case let .task(_, id):
                // A focus session opens in Projects instead: this screen steps aside.
                guard let screen = try await Self.taskScreen(id: id, session: session) else { dismiss(); return }
                state = .loaded(screen)
            case let .project(prefix, id):
                let company = try self.company(for: prefix)
                guard let project = try await client.wsProjects(companyId: company.id, archived: true).first(where: { $0.id == id || $0.urlKey == id })
                else { throw NotFound() }
                state = .loaded(.project(WSLink(company: company, item: project)))
            case let .goal(prefix, id):
                let company = try self.company(for: prefix)
                state = .loaded(.goal(WSLink(company: company, item: try await client.wsGoal(id: id))))
            case let .client(prefix, id):
                let company = try self.company(for: prefix)
                let detail = try await client.wsOrganisation(companyId: company.id, id: id)
                state = .loaded(.client(WSLink(company: company, item: detail.organisation)))
            case let .pipeline(prefix, id, dealId):
                let company = try self.company(for: prefix)
                state = .loaded(.pipeline(WSLink(company: company, item: try await client.wsPipeline(id: id)), dealId: dealId))
            case let .agent(_, id):
                await agents.load()
                if case let .failed(message) = agents.state { state = .failed(message: message); return }
                guard let row = agents.row(id: id) else { throw NotFound() }
                state = .loaded(.agent(row))
            case let .page(page): state = .loaded(.page(page))
            case .tab, .web, .deliverable, .settings, .approval:
                throw NotFound()
            }
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch is NotFound {
            state = .failed(message: "It may have been deleted, or your login cannot see it.")
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }
}

extension TaskRow {
    /// A row with its agent and the names comments need.
    init(company: Company, task: TaskItem, agents: [Agent], account: Account) {
        var names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
        names[account.userId] = account.user?.name ?? "You"
        self.init(company: company, task: task, agent: agents.first { $0.id == task.assigneeAgentId }, names: names)
    }
}

/// A link's screen in its own sheet, with a Done button and the
/// destinations its screens push.
private struct AppLinkSheet: View {
    let link: AppLink
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var tasks: TasksModel
    @Environment(\.dismiss) private var dismiss

    init(link: AppLink, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.link = link
        self.session = session
        self.onSessionEnded = onSessionEnded
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        // A sheet covers the banner at the top of the app: saved numbers must not pass for new ones.
        VStack(spacing: 0) {
            OfflineBanner()
            GSStack {
                AppLinkView(link: link, session: session, onSessionEnded: onSessionEnded)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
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
            }
        }
        .askAboutHost(session: session, onSessionEnded: onSessionEnded)
        .environment(\.gsamClient, session.client)
    }
}

/// Opens a link set on `link`: a tab through `gsam://`, a screen pushed
/// (`push`, inside a stack that already pushes tasks and chats) or in a
/// sheet, and only a link with no native screen in Safari.
private struct AppLinkPresenter: ViewModifier {
    @Binding var link: AppLink?
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    let push: Bool
    @Environment(\.openURL) private var openURL
    @State private var toast: String?

    private var screen: Binding<AppLink?> {
        Binding(get: { link?.isScreen == true ? link : nil }, set: { link = $0 })
    }

    private var review: Binding<AppLink?> {
        Binding(get: { if case .deliverable? = link { link } else { nil } }, set: { if $0 == nil, case .deliverable? = link { link = nil } })
    }

    private var settings: Binding<AppLink?> {
        Binding(get: { if case .settings? = link { link } else { nil } }, set: { if $0 == nil, case .settings? = link { link = nil } })
    }

    private var approval: Binding<AppLink?> {
        Binding(get: { if case .approval? = link { link } else { nil } }, set: { if $0 == nil, case .approval? = link { link = nil } })
    }

    private var webPage: Binding<WebPage?> {
        Binding(
            get: { if case let .web(href)? = link { session.client.webURL(for: href).map(WebPage.init) } else { nil } },
            set: { if $0 == nil { link = nil } }
        )
    }

    func body(content: Content) -> some View {
        Group {
            if push {
                content.opens(screen) { link in
                    AppLinkView(link: link, session: session, onSessionEnded: onSessionEnded)
                }
            } else {
                content.sheet(item: screen) { link in
                    AppLinkSheet(link: link, session: session, onSessionEnded: onSessionEnded)
                }
            }
        }
        .sheet(item: webPage) { page in SafariView(url: page.url).ignoresSafeArea() }
        .sheet(item: approval) { target in
            if case let .approval(id) = target {
                ApprovalLinkSheet(approvalId: id, session: session, onSessionEnded: onSessionEnded) { link = $0 }
            }
        }
        .sheet(item: settings) { target in
            if case let .settings(section) = target { SettingsLinkSheet(section: section).environment(\.gsamClient, session.client) }
        }
        .fullScreenCover(item: review) { target in
            if case let .deliverable(prefix, id, taskId) = target {
                ReviewLinkView(prefix: prefix, id: id, session: session, onSessionEnded: onSessionEnded,
                               onNotDeliverable: taskId.map { task in { link = .task(prefix: prefix, id: task) } },
                               onDone: { toast = $0 })
            }
        }
        .reviewToast($toast)
        .onChange(of: link) {
            guard let url = link?.tabURL else { return }
            link = nil
            openURL(url)
        }
    }
}

/// A settings link's screen: notifications on their own, else Settings, on
/// Connectors (or its Add page) when the link names them.
private struct SettingsLinkSheet: View {
    let section: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if section == "notifications" {
            NavigationStack {
                NotificationSettingsView()
                    .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            }
        } else {
            SettingsView(startPath: SettingsView.path(forSection: section))
        }
    }
}

extension View {
    func appLink(_ link: Binding<AppLink?>, session: Session, onSessionEnded: @escaping @MainActor () -> Void, push: Bool = false) -> some View {
        modifier(AppLinkPresenter(link: link, session: session, onSessionEnded: onSessionEnded, push: push))
    }
}
