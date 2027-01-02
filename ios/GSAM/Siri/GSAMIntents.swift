import AppIntents
import Foundation
import SwiftUI

// The three Siri commands. Each intent runs in the background with the saved
// sign-in (it does not open the app) and hands the work to SiriCommands,
// which the tests drive with a fake server.

struct GSAMStatusIntent: AppIntent {
    static let title: LocalizedStringResource = "GSAM status"

    func answer(using commands: SiriCommands) async throws -> String {
        try await SiriCommands.spoken { try await commands.status() }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let reply = try await answer(using: SiriCommands.spoken { try SiriCommands.live() })
        return .result(value: reply, dialog: "\(reply)")
    }
}

struct NeedsApprovalIntent: AppIntent {
    static let title: LocalizedStringResource = "What needs my approval"

    func answer(using commands: SiriCommands) async throws -> String {
        try await SiriCommands.spoken { try await commands.needsApproval() }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let reply = try await answer(using: SiriCommands.spoken { try SiriCommands.live() })
        return .result(value: reply, dialog: "\(reply)")
    }
}

struct AddTaskIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a GSAM task"
    /// It changes data: never from a locked iPhone.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @Parameter(title: "Title", requestValueDialog: "What is the task?")
    var taskTitle: String

    @Parameter(title: "Company", requestValueDialog: "Which company is it for?")
    var company: CompanyEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Add \(\.$taskTitle) to \(\.$company)")
    }

    func answer(using commands: SiriCommands) async throws -> String {
        let chosen = Company(id: company.id, name: company.name, issuePrefix: nil)
        let title = taskTitle
        return try await SiriCommands.spoken { try await commands.addTask(title: title, company: chosen) }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let reply = try await answer(using: SiriCommands.spoken { try SiriCommands.live() })
        return .result(value: reply, dialog: "\(reply)")
    }
}

struct BriefIntent: AppIntent {
    static let title: LocalizedStringResource = "GSAM brief"

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let reply = try await SiriCommands.spoken { try await SiriCommands.live().brief() }
        return .result(value: reply, dialog: "\(reply)")
    }
}

struct NewsIntent: AppIntent {
    static let title: LocalizedStringResource = "GSAM news"
    static let description = IntentDescription("Says the day's headline from Intelligence.")

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let reply = try await SiriCommands.spoken { try await SiriCommands.live().news() }
        return .result(value: reply, dialog: "\(reply)")
    }
}

/// Opens GSAM and plays "Your briefing" in the lead agent's voice; it keeps
/// playing with the screen locked.
struct PlayBriefingIntent: AppIntent {
    static let title: LocalizedStringResource = "Brief me"
    static let description = IntentDescription("Plays a one-minute briefing of your day, read by your lead agent.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        let commands = try await SiriCommands.spoken { try SiriCommands.live() }
        BriefingPlayer.shared.start(client: commands.client)
        return .result()
    }
}

/// One page of the app, for the Action button, a shortcut or an automation.
struct OpenPageIntent: AppIntent {
    static let title: LocalizedStringResource = "Open a page"
    static let description = IntentDescription("Opens one page of GSAM, such as your clients or your sales.")
    static let openAppWhenRun = true

    @Parameter(title: "Page") var page: AppPage

    static var parameterSummary: some ParameterSummary { Summary("Open \(\.$page)") }

    @MainActor
    func perform() async throws -> some IntentResult {
        NotificationRouter.shared.openFromOutside(.open("gsam://page/\(page.rawValue)"))
        return .result()
    }
}

extension AppPage: AppEnum {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Page"
    /// Apple reads these from the source, so they cannot come from `title`; a test keeps the two the same.
    static let caseDisplayRepresentations: [AppPage: DisplayRepresentation] = [
        .clients: "Clients", .recentContact: "Recent contact", .pipelines: "Pipelines", .sales: "Your sales",
        .dealWatch: "Deals to look after", .goals: "Goals", .goalWatch: "Goals to look after", .deliverables: "Deliverables", .agents: "Agents", .quickStarts: "Quick starts",
    ]
}

struct ApproveTopIntent: AppIntent {
    static let title: LocalizedStringResource = "Approve the top decision"
    /// It changes data: never from a locked iPhone.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let commands = try await SiriCommands.spoken { try SiriCommands.live() }
        guard let top = try await SiriCommands.spoken({ try await commands.topApprovable() }) else {
            return .result(dialog: "Nothing is waiting for a one-tap yes.")
        }
        // A review, or a yes that needs Face ID, is never approved by voice: no confirmation, just where to do it.
        if top.card.opensReview || DecisionAlerts.oneTapAction(top.card) == nil {
            return .result(dialog: "\(try await commands.approve(top))")
        }
        let label = top.card.primaryAction?.label ?? "Approve"
        try await requestConfirmation(dialog: "\(SiriCommands.confirmation(label, top.card))")
        let reply = try await SiriCommands.spoken { try await commands.approve(top) }
        return .result(dialog: "\(reply)")
    }
}

struct TellAgentIntent: AppIntent {
    static let title: LocalizedStringResource = "Tell an agent"
    /// It changes data: never from a locked iPhone.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication
    static let description = IntentDescription("Sends a message to one of your agents, your lead agent if you do not pick one.")

    @Parameter(title: "Agent", requestValueDialog: "Which agent?")
    var agent: AgentEntity?

    @Parameter(title: "Message", requestValueDialog: "What should I tell them?")
    var message: String

    static var parameterSummary: some ParameterSummary {
        Summary("Tell \(\.$agent) \(\.$message)")
    }

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let reply = try await SiriCommands.spoken { try await SiriCommands.live().tell(agentId: agent?.id, message: message) }
        return .result(dialog: "\(reply)")
    }
}

/// Asks an agent a question and reads the reply: in the agent's voice when
/// the server can speak it, else Siri's. A reply that takes longer than about
/// 25 seconds arrives as the usual push alert.
struct AskAgentIntent: AudioPlaybackIntent {
    static let title: LocalizedStringResource = "Ask an agent"
    /// It changes data: never from a locked iPhone.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication
    static let description = IntentDescription("Asks one of your agents a question and reads you the reply, your lead agent if you do not pick one.")

    @Parameter(title: "Question", requestValueDialog: "What do you want to ask?")
    var question: String

    @Parameter(title: "Agent", requestValueDialog: "Which agent?")
    var agent: AgentEntity?

    static var parameterSummary: some ParameterSummary {
        Summary("Ask \(\.$agent) \(\.$question)")
    }

    func answer(using commands: SiriCommands) async throws -> SiriCommands.Answer {
        let agentId = agent?.id
        let question = question
        return try await SiriCommands.spoken { try await commands.ask(agentId: agentId, question: question) }
    }

    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        let commands = try await SiriCommands.spoken { try SiriCommands.live() }
        let answer = try await answer(using: commands)
        var dialog = IntentDialog("\(answer.spoken)")
        if answer.reply != nil,
           await BriefingPlayer.shared.playReply(answer.spoken, from: answer.agent, companyId: answer.companyId, client: commands.client) {
            // The agent's voice is reading it: Siri only shows the text.
            dialog = IntentDialog(full: "", supporting: "\(answer.spoken)")
        }
        // A snippet is drawn once, so the gem has to be there already.
        if let look = answer.agent.avatarPath.flatMap(GemLook.init(path:)) { _ = await AvatarCache.shared.draw(look, pixels: 96) }
        return .result(dialog: dialog, view: AskAgentSnippet(answer: answer))
    }
}

/// The question and the reply, under the agent's initial.
struct AskAgentSnippet: View {
    let answer: SiriCommands.Answer

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Avatar(name: answer.agent.name, imagePath: answer.agent.avatarPath, size: 32)
                Text(answer.agent.name).font(GS.font(.headline, .semibold))
            }
            Text(answer.question)
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.mutedForeground)
            Text(answer.spoken).font(GS.font(.body))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
    }
}

/// An agent John can message.
struct AgentEntity: AppEntity, Equatable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Agent"
    static let defaultQuery = AgentQuery()

    let id: String
    let name: String
    let title: String?
    /// Its gem, for the list in Shortcuts.
    var picture: Data?

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: title.map { "\($0)" }, image: picture.map { .init(data: $0) })
    }
}

struct AgentQuery: EntityStringQuery {
    func entities(for identifiers: [AgentEntity.ID]) async throws -> [AgentEntity] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }

    func entities(matching string: String) async throws -> [AgentEntity] {
        try await suggestedEntities().filter { $0.name.localizedCaseInsensitiveContains(string) }
    }

    func suggestedEntities() async throws -> [AgentEntity] {
        try await SiriCommands.spoken { try await SiriCommands.live().agents() }
            .map { AgentEntity(id: $0.agent.id, name: $0.agent.name, title: $0.agent.title,
                               picture: $0.agent.avatarPath.flatMap(GemLook.init(path:)).flatMap { GemArt.image($0, side: 192)?.pngData() }) }
    }
}

/// A company John can see, for Siri to offer when he adds a task.
struct CompanyEntity: AppEntity, Equatable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Company"
    static let defaultQuery = CompanyQuery()

    let id: String
    let name: String

    init(id: String, name: String) {
        self.id = id
        self.name = name
    }

    init(_ company: Company) {
        self.init(id: company.id, name: company.name)
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)")
    }
}

struct CompanyQuery: EntityQuery {
    func entities(for identifiers: [CompanyEntity.ID]) async throws -> [CompanyEntity] {
        try await suggestedEntities().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [CompanyEntity] {
        try await SiriCommands.spoken { try await SiriCommands.live().companies() }.map { CompanyEntity($0) }
    }
}

/// The phrases Siri listens for. Apple requires the app name in each phrase.
struct GSAMShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: GSAMStatusIntent(),
            phrases: [
                "\(.applicationName) status",
                "What is my \(.applicationName) status",
            ],
            shortTitle: "GSAM status",
            systemImageName: "gauge.with.needle"
        )
        AppShortcut(
            intent: NeedsApprovalIntent(),
            phrases: [
                "What needs my approval in \(.applicationName)",
                "What needs my \(.applicationName) approval",
            ],
            shortTitle: "Needs my approval",
            systemImageName: "checkmark.seal"
        )
        AppShortcut(
            intent: PlayBriefingIntent(),
            phrases: [
                "Brief me in \(.applicationName)",
                "Play my \(.applicationName) briefing",
            ],
            shortTitle: "Brief me",
            systemImageName: "waveform"
        )
        AppShortcut(
            intent: BriefIntent(),
            phrases: [
                "\(.applicationName) brief",
                "What's happening in \(.applicationName)",
            ],
            shortTitle: "GSAM brief",
            systemImageName: "sun.horizon"
        )
        AppShortcut(
            intent: NewsIntent(),
            phrases: [
                "What's the news in \(.applicationName)",
                "\(.applicationName) news",
            ],
            shortTitle: "GSAM news",
            systemImageName: "newspaper"
        )
        AppShortcut(
            intent: ApproveTopIntent(),
            phrases: [
                "Approve the top decision in \(.applicationName)",
                "\(.applicationName) approve",
            ],
            shortTitle: "Approve top decision",
            systemImageName: "checkmark.circle"
        )
        AppShortcut(
            intent: TellAgentIntent(),
            phrases: [
                "Tell an agent in \(.applicationName)",
                "Message my lead in \(.applicationName)",
                "Send a \(.applicationName) message",
            ],
            shortTitle: "Tell an agent",
            systemImageName: "bubble.left.and.text.bubble.right"
        )
        AppShortcut(
            intent: AskAgentIntent(),
            phrases: [
                "Ask \(.applicationName) a question",
                "Ask my lead in \(.applicationName)",
                "Ask an agent in \(.applicationName)",
            ],
            shortTitle: "Ask an agent",
            systemImageName: "questionmark.bubble"
        )
        AppShortcut(
            intent: AddTaskIntent(),
            phrases: [
                "Add a \(.applicationName) task",
                "Add a task in \(.applicationName)",
            ],
            shortTitle: "Add a task",
            systemImageName: "plus.circle"
        )
        // The tenth: Apple allows no more.
        AppShortcut(
            intent: LookUpClientIntent(),
            phrases: [
                "Look up a client in \(.applicationName)",
                "Tell me about a client in \(.applicationName)",
                "\(.applicationName) client",
            ],
            shortTitle: "Look up a client",
            systemImageName: "building.2"
        )
    }
}
