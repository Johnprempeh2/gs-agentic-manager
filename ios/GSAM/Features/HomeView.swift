import SwiftUI

struct HomeView: View {
    enum Tab: String {
        case today, messages, needsYou, inbox, tasks, agents
    }

    let store: SessionStore
    let session: Session
    @State var tab: Tab = .needsYou
    @State private var decisions: DecisionsModel
    @State private var tasks: TasksModel
    @State private var agents: AgentsModel
    @State private var messages: ConversationsModel
    @State private var blocked: BlockedModel
    @State private var inbox: InboxModel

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

    var body: some View {
        // A tab bar on iPhone; on iPad the same tabs can open as a sidebar,
        // which is where the rest of GSAM's sections will go.
        TabView(selection: $tab) {
            SwiftUI.Tab(value: Tab.today) {
                TodayView(decisions: decisions, agents: agents, tasks: tasks, messages: messages, blocked: blocked, inbox: inbox,
                          session: session, onSessionEnded: { store.sessionEnded() }, go: { tab = $0 })
            } label: {
                Label("Today", systemImage: "sun.horizon").environment(\.symbolVariants, .none)
            }

            SwiftUI.Tab(value: Tab.messages) {
                MessagesView(model: messages, session: session, onSessionEnded: { store.sessionEnded() })
            } label: {
                Label("Messages", systemImage: "bubble.left.and.bubble.right").environment(\.symbolVariants, .none)
            }
            .badge(messages.unreadCount)

            SwiftUI.Tab(value: Tab.needsYou) {
                NavigationStack {
                    DecisionsView(model: decisions, session: session)
                }
            } label: {
                Label("Decisions", systemImage: "checklist").environment(\.symbolVariants, .none)
            }
            .badge(decisions.count)

            SwiftUI.Tab(value: Tab.inbox) {
                InboxView(model: inbox, tasks: tasks, session: session, onSessionEnded: { store.sessionEnded() })
            } label: {
                Label("Inbox", systemImage: "tray").environment(\.symbolVariants, .none)
            }
            .badge(inbox.unreadCount)

            SwiftUI.Tab(value: Tab.tasks) {
                TasksView(model: tasks, session: session, onSessionEnded: { store.sessionEnded() })
            } label: {
                Label("Tasks", systemImage: "checkmark.circle").environment(\.symbolVariants, .none)
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        // Outline tab icons from the first frame, as on the website (explicit
        // ".fill" names inside screens are unaffected).
        .environment(\.symbolVariants, .none)
        .tint(GS.primary)
        .gsMinimizesTabBar()
        .sensoryFeedback(.selection, trigger: tab)
        .onChange(of: NotificationRouter.shared.openDecisions) { tab = .needsYou }
        .onChange(of: decisions.count) { WidgetBridge.refresh() }
        .task { WidgetBridge.publish(server: session.client.baseURL, token: session.client.token) }
        .onOpenURL { url in
            // gsam://decisions, gsam://agent/<id>, gsam://today… from widgets and Shortcuts.
            switch DeepLink(url: url) {
            case .decisions: tab = .needsYou
            case .inbox: tab = .inbox
            case .messages: tab = .messages
            case .tasks: tab = .tasks
            case .today: tab = .today
            case let .agent(id):
                messages.pendingAgentId = id
                tab = .messages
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
