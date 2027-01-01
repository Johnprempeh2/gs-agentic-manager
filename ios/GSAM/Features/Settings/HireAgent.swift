import SwiftUI

// Hiring an agent: a name, the AI account it works on and a model. The same
// request the website's setup sends once its choices are made.

struct HireDraft: Equatable {
    var name = ""
    var title = ""
    var account: AIBinding?
    var model = ""
    /// Without one the server picks.
    var look: GemLook?

    /// The first agent leads the company; one that has left does not count.
    static func isFirst(in team: [Agent]) -> Bool { team.allSatisfy { $0.status == "terminated" } }

    var ready: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && account != nil }
}

/// What a hire came back as: working now, or waiting for someone's yes.
struct HireResult: Decodable, Equatable, Sendable {
    struct Agent: Decodable, Equatable, Sendable { let id: String; let name: String; var status: String? = nil }
    struct Approval: Decodable, Equatable, Sendable { let id: String }
    let agent: Agent
    var approval: Approval? = nil

    var waits: Bool { approval != nil || agent.status == "pending_approval" }
}

struct ServerEnvironment: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    var description: String? = nil
    var driver: String
    var status: String? = nil
    var config: [String: JSONValue]? = nil
    var metadata: [String: JSONValue]? = nil
    var envVars: [String: JSONValue]? = nil

    /// Where a new agent must run when this server only allows one place;
    /// nil when the server's usual one is fine.
    static func forced(executionMode: String?, managedOnly: Bool, in all: [ServerEnvironment]) throws -> String? {
        if executionMode == "kubernetes" {
            guard let found = all.first(where: { $0.driver == "sandbox" && $0.config?["provider"] == .string("kubernetes") }) else { throw NoEnvironment() }
            return found.id
        }
        guard managedOnly else { return nil }
        guard let found = all.first(where: { $0.driver != "local" && $0.status == "active" && $0.metadata?["managedByPaperclip"] == .bool(true) }) else { throw NoEnvironment() }
        return found.id
    }

    struct NoEnvironment: LocalizedError {
        var errorDescription: String? { "This server has nowhere for agents to run yet. Its operator needs to set up an environment first." }
    }
}

/// What a harness said when asked to try an AI account.
struct ConnectionTest: Decodable, Equatable, Sendable {
    struct Check: Decodable, Equatable, Sendable { let code: String; var level: String? = nil; var message: String? = nil }
    let status: String
    let checks: [Check]

    static let signInMissing = "adapter_auth_missing"
    var blocked: Bool { status == "fail" || checks.contains { $0.code == Self.signInMissing } }
    /// It was asked to say hello, and it did.
    var asked: Bool { checks.contains { $0.code.contains("hello_probe") } }
    var answered: Bool { checks.contains { $0.code.hasSuffix("hello_probe_passed") } }

    var failure: Failure {
        let worst = checks.first { $0.level == "error" } ?? checks.first { $0.code == Self.signInMissing }
            ?? checks.first { $0.level == "warn" && $0.code.contains("hello_probe") }
        return Failure(detail: worst?.message)
    }

    struct Failure: LocalizedError, Equatable {
        var detail: String?
        var errorDescription: String? {
            "The AI account did not pass its test, so nobody was hired. " + (detail ?? "Check it in Connectors, then try again.")
        }
    }
}

extension GSAMClient {
    func environments(companyId: String) async throws -> [ServerEnvironment] { try await send("GET", "/api/companies/\(companyId)/environments") }

    func serverSettings(_ page: String? = nil) async throws -> [String: JSONValue] {
        try await send("GET", "/api/instance/settings" + (page.map { "/" + $0 } ?? ""))
    }

    /// Where a new agent must run, and where its connection test should run.
    private func hirePlaces(companyId: String) async throws -> (hire: String?, test: String?) {
        async let environments = environments(companyId: companyId)
        async let general = serverSettings("general")
        async let experimental = serverSettings("experimental")
        // A server that hides one of these also uses its usual place.
        var mode: String?
        if case let .string(value)? = (try? await general)?["executionMode"] { mode = value }
        let managedOnly = (try? await experimental)?["enableManagedSandboxOnly"] == .bool(true)
        let all = (try? await environments) ?? []
        let forced = try ServerEnvironment.forced(executionMode: mode, managedOnly: managedOnly, in: all)
        if let forced { return (forced, forced) }
        // With no choice made, the server tests in the place a real run would use.
        guard let usual = try? await serverSettings(), usual["defaultEnvironmentId"] == nil || usual["defaultEnvironmentId"] == .null else { return (nil, nil) }
        return (nil, all.first { $0.driver == "local" && $0.metadata?["defaultForInstance"] == .bool(true) }?.id)
    }

    /// Asks the chosen AI account to say hello, as the website does before a
    /// hire. Throws the reason when it does not answer.
    func testConnection(companyId: String, harness: String, model: String, account: AIBinding, environmentId place: String?) async throws {
        func ask(_ config: [String: JSONValue]) async throws -> ConnectionTest {
            try await change("POST", "/api/companies/\(companyId)/adapters/\(harness)/test-environment", [
                "adapterConfig": .object(config), "aiConnection": account.json, "environmentId": place.map(JSONValue.string) ?? .null,
            ], timeout: 180)
        }
        var config = AgentHarness.newConfig(harness, model: model)
        var result = try await ask(config)
        // Claude and Codex may only say they are ready; their CLI's hello proves the account works.
        if !result.blocked, !result.asked, ["claude_local", "codex_local"].contains(harness) {
            config["engine"] = .string("cli")
            let second = try await ask(config)
            result = ConnectionTest(status: second.status, checks: result.checks + second.checks)
        }
        // Every other harness has no hello to wait for.
        let needsHello = ["claude_local", "codex_local", "grok_local"].contains(harness)
        if result.blocked || (needsHello && !result.answered) { throw result.failure }
    }

    func hireAgent(companyId: String, _ draft: HireDraft, team: [Agent]) async throws -> HireResult {
        guard let account = draft.account, let harness = AgentHarness.byProvider[account.provider] else { throw GSAMError.unreadableResponse }
        let place = try await hirePlaces(companyId: companyId)
        try await testConnection(companyId: companyId, harness: harness, model: draft.model, account: account, environmentId: place.test)

        var runtime = AgentHarness.newRuntime
        runtime["aiConnection"] = account.json
        var fields: [String: JSONValue] = [
            "name": .string(draft.name.trimmingCharacters(in: .whitespacesAndNewlines)),
            "role": .string(HireDraft.isFirst(in: team) ? "ceo" : "general"),
            "adapterType": .string(harness),
            "adapterConfig": .object(AgentHarness.newConfig(harness, model: draft.model)),
            "defaultEnvironmentId": place.hire.map(JSONValue.string) ?? .null,
            "runtimeConfig": .object(runtime),
            "budgetMonthlyCents": .number(0),
        ]
        // The server then writes its instructions as the company's chief of staff.
        if HireDraft.isFirst(in: team) { fields["onboardingFirstAgent"] = .bool(true) }
        let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty { fields["title"] = .string(title) }
        if let look = draft.look { fields["appearance"] = look.saved }
        if let lead = team.first(where: { $0.role == "ceo" && $0.status != "terminated" }) { fields["reportsTo"] = .string(lead.id) }
        return try await change("POST", "/api/companies/\(companyId)/agent-hires", fields, timeout: 180)
    }
}

struct HireAgentView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if !context.canManage {
                SettingsSection { Text("Only owners and admins can hire an agent. Ask one of them.").foregroundStyle(GS.mutedForeground) }
            } else if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    async let accounts = client.aiAccounts(companyId: company)
                    async let team = client.agents(companyId: company)
                    return try await Loaded(choices: AIAccount.choices(accounts), team: team)
                } content: { loaded, _ in
                    HireForm(client: client, context: context, loaded: loaded)
                }
            }
        }
        .settingsPage("Hire an agent")
    }

    struct Loaded { let choices: [(binding: AIBinding, label: String)]; let team: [Agent] }
}

private struct HireForm: View {
    let client: GSAMClient
    let context: SettingsContext
    let loaded: HireAgentView.Loaded
    @State private var editor: SettingsEditor<HireDraft>
    /// Nil when they did not arrive.
    @State private var models: [AIModel]? = []
    @State private var hired: HireResult?
    @State private var starting = false
    @State private var startError: String?
    @State private var choosingLook = false
    /// The team's pictures tell which looks this server keeps.
    private let knowsNewer: Bool
    private let shapes: [GemLook.Shape]

    init(client: GSAMClient, context: SettingsContext, loaded: HireAgentView.Loaded) {
        self.client = client
        self.context = context
        self.loaded = loaded
        let newer = loaded.team.contains { LookSheet.knowsNewer($0.avatarUrl) }
        let shapes = newer ? GemLook.Shape.allCases : GemLook.Shape.first
        knowsNewer = newer
        self.shapes = shapes
        _editor = State(initialValue: SettingsEditor(HireDraft(account: loaded.choices.first?.binding, look: .random(shapes: shapes, not: nil))))
    }

    private var isFirst: Bool { HireDraft.isFirst(in: loaded.team) }
    private var harness: String { editor.draft.account.flatMap { AgentHarness.byProvider[$0.provider] } ?? "claude_local" }

    var body: some View {
        if let hired {
            let name = hired.agent.name
            GSEmptyState(
                title: hired.waits ? "\(name) is waiting for approval" : "\(name) is hired",
                symbol: hired.waits ? "hourglass" : "person.crop.circle.badge.checkmark",
                message: hired.waits ? "Your company checks new hires. It is on the Desk."
                    : isFirst ? "\(name) leads your team. It asks what you need, then suggests a plan and a team for you to approve." : "Say hello, or write its instructions first.",
                look: editor.draft.look
            ) {
                Button {
                    if hired.waits {
                        NotificationRouter.shared.openFromOutside(.decisions)
                    } else if isFirst {
                        Task { await start(with: hired.agent.id) }
                    } else {
                        NotificationRouter.shared.openFromOutside(.agent(hired.agent.id))
                    }
                } label: {
                    if starting { ProgressView() } else { Text(hired.waits ? "Open the Desk" : isFirst ? "Start with \(name)" : "Say hello to \(name)") }
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(starting)
                if let startError { Text(startError).font(GS.font(.footnote)).foregroundStyle(GS.destructive).multilineTextAlignment(.center) }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, GS.Space.xl)
            SettingsSection {
                SettingsLink(value: .agentInstructions(hired.agent.id)) { SettingsLabel(title: "Write its instructions", symbol: "doc.text") }
                SettingsLink(value: .agentSetup(hired.agent.id)) { SettingsLabel(title: "Its setup", symbol: "slider.horizontal.3") }
            }
        } else if loaded.choices.isEmpty {
            SettingsSection {
                Text("An agent needs an AI account to work on, and this company has none connected.").foregroundStyle(GS.mutedForeground)
                SettingsLink(value: .connectors) { SettingsLabel(title: "Connect an AI account", symbol: "app.connected.to.app.below.fill") }
            }
        } else {
            if isFirst {
                SettingsSection {
                    SettingsLabel(title: "Your first agent leads the team", symbol: "star.circle",
                                  subtitle: "It plans the work, hires the others with you and asks before big steps.")
                }
            }
            if let look = editor.draft.look {
                SettingsSection {
                    HStack(spacing: GS.Space.m) {
                        Avatar(name: "New agent", imagePath: look.path, size: 84, turns: true)
                        VStack(alignment: .leading, spacing: GS.Space.s) {
                            Button { choosingLook = true } label: { Text("Choose its look").multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading) }
                            Button { editor.draft.look = .random(shapes: shapes, not: look) } label: { Text("Surprise me").multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading) }
                        }
                        .buttonStyle(.borderless)
                    }
                    .sensoryFeedback(.selection, trigger: look)
                }
                .sheet(isPresented: $choosingLook) {
                    let name = editor.draft.name.trimmingCharacters(in: .whitespacesAndNewlines)
                    LookSheet(name: "New agent", title: name.isEmpty ? "Its look" : "\(name)'s look", start: look, knowsNewer: knowsNewer) { chosen, _ in editor.draft.look = chosen }
                }
            }
            SettingsSection {
                SettingsField(title: "Name", text: $editor.draft.name, prompt: "Mica")
                SettingsField(title: "Job title", text: $editor.draft.title, prompt: isFirst ? "Optional, such as Chief of staff" : "Optional, such as Researcher")
                SettingsPicker("AI account", selection: $editor.draft.account) {
                    ForEach(loaded.choices, id: \.binding) { Text($0.label).tag(Optional($0.binding)) }
                }
                SettingsPicker("Model", selection: $editor.draft.model) {
                    Text("Standard for \(AgentHarness.name(harness))").tag("")
                    ForEach(models ?? []) { Text($0.label ?? $0.id).tag($0.id) }
                }
                SettingsSaveRow(editor: editor, title: "Hire", valid: editor.draft.ready, needsEdit: false) { draft in
                    guard let company = context.companyId else { return }
                    hired = try await client.hireAgent(companyId: company, draft, team: loaded.team)
                    NotificationRouter.shared.teamChanged += 1
                }
            } footer: {
                Text("Hiring first checks that the AI account answers, which can take a minute. Personal means the account of whoever gives it work. It starts with no monthly limit and wakes only when it has work. Set a limit in Budgets.")
            }
            .task(id: harness) {
                editor.draft.model = ""
                models = []
                await loadModels()
            }
            if models == nil { ChoicesMissing { await loadModels() } }
        }
    }

    private func loadModels() async {
        guard let company = context.companyId else { return }
        models = await choices { try await client.models(companyId: company, harness: harness, provider: editor.draft.account?.provider) }
    }

    /// The website's first conversation, or the agent's chat in a company that already has work.
    private func start(with agent: String) async {
        guard let company = context.companyId, !starting else { return }
        starting = true
        defer { starting = false }
        startError = nil
        do {
            let task = try await client.firstConversation(companyId: company, leadId: agent)
            NotificationRouter.shared.teamChanged += 1
            guard let task else { NotificationRouter.shared.openFromOutside(.agent(agent)); return }
            OpenSheets.close { NotificationRouter.shared.openSession = SessionLink(task: task) }
        } catch {
            startError = "Could not start: \(error.localizedDescription)"
        }
    }
}
