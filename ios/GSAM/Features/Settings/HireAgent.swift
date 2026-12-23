import SwiftUI

// Hiring an agent: a name, the AI account it works on and a model. The same
// request the website's setup sends once its choices are made.

struct HireDraft: Equatable {
    var name = ""
    var title = ""
    var account: AIBinding?
    var model = ""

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

extension GSAMClient {
    func environments(companyId: String) async throws -> [ServerEnvironment] { try await send("GET", "/api/companies/\(companyId)/environments") }

    func serverSettings(_ page: String) async throws -> [String: JSONValue] { try await send("GET", "/api/instance/settings/\(page)") }

    func hireAgent(companyId: String, _ draft: HireDraft, team: [Agent]) async throws -> HireResult {
        guard let account = draft.account, let harness = AgentHarness.byProvider[account.provider] else { throw GSAMError.unreadableResponse }
        async let environments = environments(companyId: companyId)
        async let general = serverSettings("general")
        async let experimental = serverSettings("experimental")
        // A server that hides one of these also uses its usual place.
        var mode: String?
        if case let .string(value)? = (try? await general)?["executionMode"] { mode = value }
        let managedOnly = (try? await experimental)?["enableManagedSandboxOnly"] == .bool(true)
        let place = try ServerEnvironment.forced(executionMode: mode, managedOnly: managedOnly, in: (try? await environments) ?? [])

        var runtime = AgentHarness.newRuntime
        runtime["aiConnection"] = account.json
        var fields: [String: JSONValue] = [
            "name": .string(draft.name.trimmingCharacters(in: .whitespacesAndNewlines)),
            // The first agent leads the company.
            "role": .string(team.isEmpty ? "ceo" : "general"),
            "adapterType": .string(harness),
            "adapterConfig": .object(AgentHarness.newConfig(harness, model: draft.model)),
            "defaultEnvironmentId": place.map(JSONValue.string) ?? .null,
            "runtimeConfig": .object(runtime),
            "budgetMonthlyCents": .number(0),
        ]
        let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines)
        if !title.isEmpty { fields["title"] = .string(title) }
        if let lead = team.first(where: { $0.role == "ceo" && $0.status != "terminated" }) { fields["reportsTo"] = .string(lead.id) }
        return try await change("POST", "/api/companies/\(companyId)/agent-hires", fields, timeout: 60)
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
    @State private var models: [AIModel] = []
    @State private var hired: HireResult?

    init(client: GSAMClient, context: SettingsContext, loaded: HireAgentView.Loaded) {
        self.client = client
        self.context = context
        self.loaded = loaded
        _editor = State(initialValue: SettingsEditor(HireDraft(account: loaded.choices.first?.binding)))
    }

    private var harness: String { editor.draft.account.flatMap { AgentHarness.byProvider[$0.provider] } ?? "claude_local" }

    var body: some View {
        if let hired {
            SettingsSection {
                SettingsFact(title: hired.waits ? "\(hired.agent.name) is waiting for approval" : "\(hired.agent.name) is hired",
                             detail: hired.waits ? "Your company checks new hires. It is in Decisions." : "Give it a task, or write its instructions first.")
                SettingsLink(value: .agentInstructions(hired.agent.id)) { SettingsLabel(title: "Write its instructions", symbol: "doc.text") }
                SettingsLink(value: .agentSetup(hired.agent.id)) { SettingsLabel(title: "Its setup", symbol: "slider.horizontal.3") }
            }
        } else if loaded.choices.isEmpty {
            SettingsSection {
                Text("An agent needs an AI account to work on, and this company has none connected.").foregroundStyle(GS.mutedForeground)
                SettingsLink(value: .connectors) { SettingsLabel(title: "Connect an AI account", symbol: "app.connected.to.app.below.fill") }
            }
        } else {
            SettingsSection {
                SettingsField(title: "Name", text: $editor.draft.name, prompt: "Mica")
                SettingsField(title: "Job title", text: $editor.draft.title, prompt: "Optional, such as Researcher")
                SettingsPicker("AI account", selection: $editor.draft.account) {
                    ForEach(loaded.choices, id: \.binding) { Text($0.label).tag(Optional($0.binding)) }
                }
                SettingsPicker("Model", selection: $editor.draft.model) {
                    Text("Standard for \(AgentHarness.name(harness))").tag("")
                    ForEach(models) { Text($0.label ?? $0.id).tag($0.id) }
                }
                SettingsSaveRow(editor: editor, title: "Hire", valid: editor.draft.ready, needsEdit: false) { draft in
                    guard let company = context.companyId else { return }
                    hired = try await client.hireAgent(companyId: company, draft, team: loaded.team)
                }
            } footer: {
                Text("Personal means the account of whoever gives it work. It starts with no monthly limit and wakes only when it has work. Set a limit in Budgets.")
            }
            .task(id: harness) {
                editor.draft.model = ""
                models = []
                if let company = context.companyId { models = (try? await client.models(companyId: company, harness: harness)) ?? [] }
            }
        }
    }
}
