import SwiftUI

struct HomeView: View {
    enum Tab: String {
        case messages, needsYou, tasks, agents, blocked
    }

    let store: SessionStore
    let session: Session
    @State var tab: Tab = .needsYou
    @State private var decisions: DecisionsModel
    @State private var tasks: TasksModel
    @State private var agents: AgentsModel
    @State private var blocked: CompanyListModel<BlockedWorkItem>
    @State private var messages: ConversationsModel

    init(store: SessionStore, session: Session, tab: Tab = .messages) {
        self.store = store
        self.session = session
        _tab = State(initialValue: tab)
        _decisions = State(initialValue: DecisionsModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _agents = State(initialValue: AgentsModel(session: session, onSessionEnded: { store.sessionEnded() }))
        _blocked = State(initialValue: .blocked(session: session, onSessionEnded: { store.sessionEnded() }))
        _messages = State(initialValue: ConversationsModel(session: session, onSessionEnded: { store.sessionEnded() }))
    }

    var body: some View {
        TabView(selection: $tab) {
            MessagesView(model: messages, session: session, onSessionEnded: { store.sessionEnded() })
                .tabItem { Label("Messages", systemImage: "bubble.left.and.bubble.right") }
                .badge(messages.unreadCount)
                .tag(Tab.messages)

            NavigationStack {
                DecisionsView(model: decisions, session: session)
                    .toolbar { accountMenu }
            }
            .tabItem { Label("Decisions", systemImage: "checkmark.circle") }
            .badge(decisions.count)
            .tag(Tab.needsYou)

            TasksView(model: tasks, session: session, onSessionEnded: { store.sessionEnded() })
                .tabItem { Label("Tasks", systemImage: "checklist") }
                .tag(Tab.tasks)

            AgentsView(model: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: { store.sessionEnded() })
                .tabItem { Label("Agents", systemImage: "person.3") }
                .tag(Tab.agents)

            NavigationStack {
                CompanyList(
                    model: blocked,
                    emptyTitle: "Nothing is blocked",
                    emptySymbol: "checkmark.seal",
                    emptyMessage: "No task is waiting on someone else."
                ) { company, item in
                    BlockedRow(item: item, url: session.client.webURL(for: issuePath(company: company, issue: item.issue)))
                }
                .navigationTitle("Blocked")
                .toolbar { accountMenu }
            }
            .tabItem { Label("Blocked", systemImage: "hand.raised") }
            .badge(blocked.totalCount)
            .tag(Tab.blocked)
        }
        .tint(GS.primary)
        .environment(\.gsamClient, session.client)
    }

    private func issuePath(company: Company, issue: IssueRef) -> String? {
        guard let prefix = company.issuePrefix, let identifier = issue.identifier else { return nil }
        return "/\(prefix)/issues/\(identifier)"
    }

    private var accountMenu: some ToolbarContent {
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                if let name = session.account.user?.name ?? session.account.user?.email {
                    Text("Signed in as \(name)")
                }
                Text(session.client.baseURL.host() ?? "")
                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                    Task { await store.signOut() }
                }
            } label: {
                Label("Account", systemImage: "person.crop.circle")
            }
        }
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
