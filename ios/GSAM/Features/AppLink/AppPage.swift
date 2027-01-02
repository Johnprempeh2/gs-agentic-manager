import SwiftUI

/// The app's pages that have no tab of their own: what a link to a whole list
/// opens, and what Search finds by name.
enum AppPage: String, CaseIterable, Hashable, Sendable {
    case clients, recentContact, pipelines, sales, dealWatch, goals, goalWatch, deliverables, agents, quickStarts

    /// The website's address for the same list.
    init?(web path: String) {
        switch path {
        case "clients", "organisations": self = .clients
        case "pipelines": self = .pipelines
        case "goals": self = .goals
        case "deliverables": self = .deliverables
        case "agents": self = .agents
        default: return nil
        }
    }

    fileprivate var workspace: WorkspaceDestination? { WorkspaceDestination(rawValue: rawValue) }

    var title: String {
        switch self {
        case .recentContact: RecentContactView.title
        case .sales: SalesView.title
        case .dealWatch: DealWatchView.title
        case .goalWatch: GoalWatchView.title
        case .agents: "Agents"
        default: workspace?.title ?? ""
        }
    }

    var symbol: String {
        switch self {
        case .recentContact: "bubble.left.and.bubble.right"
        case .sales: "chart.bar"
        case .dealWatch: "briefcase"
        case .goalWatch: "target"
        case .agents: "person.2"
        default: workspace?.symbol ?? ""
        }
    }

    var detail: String {
        switch self {
        case .recentContact: "Calls, meetings, emails and notes"
        case .sales: "Open, won and lost deals"
        case .dealWatch: "Late, closing soon or gone quiet"
        case .goalWatch: "Late, behind plan or due soon"
        case .agents: "Who is doing what"
        default: workspace?.blurb ?? ""
        }
    }

    /// What else somebody may type for it.
    var keywords: [String] {
        switch self {
        case .clients: ["customers", "companies", "crm", "people"]
        case .recentContact: ["follow up", "write down a call", "timeline", "client history"]
        case .pipelines: ["sales", "board"]
        case .sales: ["revenue", "forecast", "pipeline", "money"]
        case .dealWatch: ["overdue", "follow up", "sales", "pipeline"]
        case .goals: ["okr", "objectives"]
        case .goalWatch: ["overdue", "at risk", "kpi", "check in"]
        case .deliverables: ["documents", "files"]
        case .agents: ["team", "staff", "org chart", "icons", "gems"]
        case .quickStarts: ["templates", "ideas", "examples"]
        }
    }
}

struct AppPageView: View {
    let page: AppPage
    let agents: AgentsModel
    let tasks: TasksModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void

    var body: some View {
        switch page {
        case .agents: AgentsView(model: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded, embedded: true)
        case .recentContact: Kept(model: RecentContactModel(session: session, onSessionEnded: onSessionEnded)) { RecentContactView(model: $0) }
        case .sales: Kept(model: SalesModel(session: session, onSessionEnded: onSessionEnded)) { SalesView(model: $0) }
        case .dealWatch: Kept(model: DealWatchModel(session: session, onSessionEnded: onSessionEnded)) { DealWatchView(model: $0) }
        case .goalWatch: Kept(model: GoalWatchModel(session: session, onSessionEnded: onSessionEnded)) { GoalWatchView(model: $0) }
        default:
            if let destination = page.workspace {
                WorkspaceDestinationView(destination: destination, session: session, onSessionEnded: onSessionEnded)
            }
        }
    }
}

/// Holds a page's model for as long as the page is open.
private struct Kept<Model, Content: View>: View {
    @State var model: Model
    @ViewBuilder let content: (Model) -> Content

    var body: some View { content(model) }
}

/// A page reached by its name where no company has it.
struct NotOfferedHere: View {
    var body: some View {
        GSEmptyState(title: "Not available here", symbol: "server.rack",
                     message: "Your GSAM server does not offer this yet, or your login cannot see it.") { EmptyView() }
    }
}
