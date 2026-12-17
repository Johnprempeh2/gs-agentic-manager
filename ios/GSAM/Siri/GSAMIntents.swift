import AppIntents
import Foundation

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

struct ApproveTopIntent: AppIntent {
    static let title: LocalizedStringResource = "Approve the top decision"

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let commands = try await SiriCommands.spoken { try SiriCommands.live() }
        guard let top = try await SiriCommands.spoken({ try await commands.topApprovable() }) else {
            return .result(dialog: "Nothing is waiting for a one-tap yes.")
        }
        let label = top.card.primaryAction?.label ?? "Approve"
        try await requestConfirmation(dialog: "\(label) \(top.card.title)?")
        let reply = try await SiriCommands.spoken { try await commands.approve(top) }
        return .result(dialog: "\(reply)")
    }
}

struct TellAgentIntent: AppIntent {
    static let title: LocalizedStringResource = "Tell an agent"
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

/// An agent John can message.
struct AgentEntity: AppEntity, Equatable {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Agent"
    static let defaultQuery = AgentQuery()

    let id: String
    let name: String
    let title: String?

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: title.map { "\($0)" })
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
            .map { AgentEntity(id: $0.agent.id, name: $0.agent.name, title: $0.agent.title) }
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
            intent: AddTaskIntent(),
            phrases: [
                "Add a \(.applicationName) task",
                "Add a task in \(.applicationName)",
            ],
            shortTitle: "Add a task",
            systemImageName: "plus.circle"
        )
    }
}
