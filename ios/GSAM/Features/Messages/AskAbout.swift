import SwiftUI

/// "Ask <lead> about this": a context-menu item on tasks, deliverables,
/// projects, goals and decisions. It opens the lead's chat (AskLeadSheet)
/// with a reference to the item in the composer, keyboard up; nothing is sent.
enum AskAbout {
    enum Kind: String { case task, deliverable, project, goal, decision }

    /// `About GRE-4231 "Draft the January client newsletter": ` for a task
    /// with an id; `About the project "Website": ` and the like otherwise.
    static func reference(_ kind: Kind, title: String, id: String? = nil) -> String {
        let quoted = "\"\(title)\""
        return switch (kind, id) {
        case let (.task, id?): "About \(id) \(quoted): "
        case let (_, id?): "About the \(kind.rawValue) \(quoted) (\(id)): "
        default: "About the \(kind.rawValue) \(quoted): "
        }
    }

    static func task(_ row: TaskRow) -> Item {
        Item(companyId: row.company.id, draft: reference(.task, title: row.task.title, id: row.task.identifier))
    }

    static func deliverable(_ link: WSLink<WSDeliverable>) -> Item {
        Item(companyId: link.company.id, draft: reference(.deliverable, title: link.item.title, id: link.item.issue?.identifier))
    }

    static func project(_ link: WSLink<WSProject>) -> Item {
        Item(companyId: link.company.id, draft: reference(.project, title: link.item.name))
    }

    static func goal(_ link: WSLink<WSGoal>) -> Item {
        Item(companyId: link.company.id, draft: reference(.goal, title: link.item.title))
    }

    static func decision(_ decision: CompanyDecision) -> Item {
        Item(companyId: decision.company.id, draft: reference(.decision, title: decision.card.title, id: decision.card.task?.identifier))
    }

    /// Before a call or a meeting. The name is in quotes, as every reference is.
    static func client(_ link: WSLink<WSOrganisation>) -> Item {
        Item(companyId: link.company.id, draft: "Catch me up on the client \"\(link.item.name)\" before I speak to them: open deals, what was last agreed, what we owe them, and a good next step.")
    }

    struct Item: Equatable { let companyId: String; let draft: String }
}

/// Holds the lead's chats and the sheet; set once above Home.
@MainActor
@Observable
final class AskAboutPresenter {
    struct Request: Identifiable {
        let id = UUID()
        let conversation: Conversation
        let draft: String
    }

    let messages: ConversationsModel
    var request: Request?

    init(messages: ConversationsModel) { self.messages = messages }

    /// The lead of the item's company, else the first company's.
    func lead(companyId: String) -> (Agent, Company)? {
        let groups = messages.agents.filter { $0.company.id == companyId } + messages.agents.filter { $0.company.id != companyId }
        for group in groups {
            if let lead = group.agents.lead(preferring: group.company.defaultChatAgentId) { return (lead, group.company) }
        }
        return nil
    }

    /// The chat's company lead, for "Ask <lead> instead"; nil in the lead's own chat.
    func leadOffer(for conversation: Conversation) -> Agent? {
        guard let (lead, company) = lead(companyId: conversation.company.id),
              company.id == conversation.company.id, lead.id != conversation.agentId else { return nil }
        return lead
    }

    /// Opens the lead's chat with John's waiting message in the composer; nothing is sent.
    func askLeadInstead(_ body: String, from conversation: Conversation) {
        guard leadOffer(for: conversation) != nil else { return }
        ask(AskAbout.Item(companyId: conversation.company.id, draft: body))
    }

    func ask(_ item: AskAbout.Item) {
        guard let (agent, company) = lead(companyId: item.companyId) else { return }
        request = Request(conversation: messages.conversation(for: agent, in: company), draft: item.draft)
    }
}

/// The context-menu button; hidden until the lead is known.
struct AskAboutButton: View {
    let item: AskAbout.Item
    @Environment(AskAboutPresenter.self) private var presenter: AskAboutPresenter?

    /// From the lead's name.
    let title: (String) -> String

    init(_ item: AskAbout.Item, title: @escaping (String) -> String = { "Ask \($0) about this" }) { (self.item, self.title) = (item, title) }

    var body: some View {
        if let presenter, let (agent, _) = presenter.lead(companyId: item.companyId) {
            Button(title(agent.name), systemImage: "sparkles") { presenter.ask(item) }
        }
    }
}

/// An empty screen's way on: the lead's chat with the words written, or,
/// before there is a lead, the page that gets one. Nothing is sent.
struct AskLeadButton: View {
    let item: AskAbout.Item
    @Environment(AskAboutPresenter.self) private var presenter: AskAboutPresenter?

    var body: some View {
        if let presenter, case .loaded = presenter.messages.state {
            Group {
                if let (lead, company) = presenter.lead(companyId: item.companyId), company.id == item.companyId {
                    Button("Ask \(lead.name)") { presenter.ask(item) }
                } else {
                    let hasAgents = presenter.messages.agents.contains { $0.company.id == item.companyId && !$0.agents.isEmpty }
                    Button(hasAgents ? "Choose a lead" : "Hire an agent") { FirstRun.openLeadStep(hasAgents: hasAgents) }
                }
            }
            .buttonStyle(GSPrimaryButtonStyle())
        }
    }
}

extension AskAbout.Item {
    @MainActor static func pipeline(_ session: Session) -> Self {
        .init(companyId: session.companies.first?.id ?? "", draft: "Please set up a pipeline to track our deals. Our stages are: ")
    }

    @MainActor static func deliverable(_ session: Session) -> Self {
        .init(companyId: session.companies.first?.id ?? "", draft: "Please write me a one-page brief on ")
    }
}

private struct AskAboutHost: ViewModifier {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var presenter: AskAboutPresenter

    init(session: Session, messages: ConversationsModel?, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _presenter = State(initialValue: AskAboutPresenter(messages: messages ?? ConversationsModel(session: session, onSessionEnded: onSessionEnded)))
    }

    func body(content: Content) -> some View {
        @Bindable var presenter = presenter
        content
            .environment(presenter)
            .task { await presenter.messages.loadIfStale() }
            .sheet(item: $presenter.request) { request in
                AskLeadSheet(conversation: request.conversation, session: session, onSessionEnded: onSessionEnded,
                             draft: request.draft, focused: true)
                    .environment(\.gsamClient, session.client)
            }
    }
}

extension View {
    /// Lets rows below offer "Ask <lead> about this". Home has one; a sheet or
    /// cover with such rows needs its own, as nothing opens from under it.
    /// `messages` saves loading the chats again.
    func askAboutHost(session: Session, messages: ConversationsModel? = nil, onSessionEnded: @escaping @MainActor () -> Void) -> some View {
        modifier(AskAboutHost(session: session, messages: messages, onSessionEnded: onSessionEnded))
    }
}
