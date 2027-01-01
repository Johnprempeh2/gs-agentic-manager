import SwiftUI

// One agent's setup: who it is, what it runs on, its instructions.

// MARK: - API

struct AgentSetup: Decodable, Equatable, Identifiable, Sendable {
    struct Permissions: Decodable, Equatable, Sendable {
        var canCreateAgents: Bool? = nil
        var canCreateSkills: Bool? = nil
        var canAssignTasks: Bool? = nil
        var trustPreset: String? = nil
        var authorizationPolicy: [String: JSONValue]? = nil
    }
    struct Access: Decodable, Equatable, Sendable {
        struct Grant: Decodable, Equatable, Sendable { let permissionKey: String; var scope: [String: JSONValue]? = nil }
        var canAssignTasks: Bool? = nil
        var grants: [Grant]? = nil
    }

    let id: String
    var name: String
    var title: String? = nil
    var role: String? = nil
    var status: String? = nil
    var reportsTo: String? = nil
    var capabilities: String? = nil
    var avatarUrl: String? = nil
    var adapterType: String
    var defaultEnvironmentId: String? = nil
    var adapterConfig: [String: JSONValue]? = nil
    var runtimeConfig: [String: JSONValue]? = nil
    var permissions: Permissions? = nil
    var access: Access? = nil

    func config(_ key: String) -> String { if case let .string(value)? = adapterConfig?[key] { value } else { "" } }

    /// Where each harness keeps how hard the model thinks.
    var effortKey: String? { AgentHarness.effortKeys[adapterType] }
    var aiBinding: AIBinding? {
        guard case let .object(fields)? = runtimeConfig?["aiConnection"] else { return nil }
        func text(_ key: String) -> String? { if case let .string(value)? = fields[key] { value } else { nil } }
        guard let provider = text("provider"), let method = text("method"), let mode = text("mode") else { return nil }
        return AIBinding(provider: provider, method: method, mode: mode, connectionId: text("connectionId"), grantId: text("grantId"))
    }
}

enum AgentHarness {
    static let effortKeys = ["claude_local": "effort", "codex_local": "modelReasoningEffort", "grok_local": "reasoningEffort", "opencode_local": "variant"]
    /// Which harness runs on each provider's account (`AI_CONNECTION_CAPABILITIES`).
    static let byProvider = ["anthropic": "claude_local", "openai": "codex_local", "xai": "grok_local", "openrouter": "opencode_local"]
    static let names: [String: String] = ["claude_local": "Claude", "codex_local": "Codex", "grok_local": "Grok", "opencode_local": "OpenCode"]

    static func name(_ type: String) -> String {
        names[type] ?? type.replacingOccurrences(of: "_", with: " ").capitalized
    }

    static func name(provider: String) -> String { byProvider[provider].map { name($0) } ?? maker(provider) }

    /// The company behind an account, spelled its own way (`providerDisplayName`).
    static func maker(_ provider: String) -> String {
        ["anthropic": "Anthropic", "aws_bedrock": "AWS Bedrock", "openai": "OpenAI", "openrouter": "OpenRouter", "chatgpt": "ChatGPT",
         "google": "Google", "cursor": "Cursor", "jetbrains": "JetBrains AI", "xai": "xAI"][provider.lowercased()] ?? provider
    }

    /// A new agent's starting configuration, the same as the website's.
    static func newConfig(_ type: String, model: String) -> [String: JSONValue] {
        var config: [String: JSONValue] = ["timeoutSec": .number(0), "graceSec": .number(15)]
        if !model.isEmpty { config["model"] = .string(model) }
        switch type {
        case "claude_local":
            config["maxTurnsPerRun"] = .number(1000)
            config["dangerouslySkipPermissions"] = .bool(true)
        case "codex_local":
            // The website names Codex's standard model (GSAM_RUNNER_DEFAULT_MODELS).
            if model.isEmpty { config["model"] = .string("gpt-5.6-sol") }
            config["search"] = .bool(false)
            config["fastMode"] = .bool(false)
            config["dangerouslyBypassApprovalsAndSandbox"] = .bool(true)
        case "opencode_local":
            config["graceSec"] = .number(20)
            config["dangerouslySkipPermissions"] = .bool(true)
        case "grok_local":
            config["graceSec"] = .number(20)
            if model.isEmpty { config["model"] = .string("grok-build") }
        default: break
        }
        return config
    }

    /// Wakes for work, not on a timer.
    static let newRuntime: [String: JSONValue] = ["heartbeat": .object([
        "enabled": .bool(false), "intervalSec": .number(300), "wakeOnDemand": .bool(true),
        "skipTimerWhenNoActionableWork": .bool(true), "skipTimerWhenNothingChanged": .bool(true),
        "cooldownSec": .number(10), "maxConcurrentRuns": .number(20),
    ])]
}

/// Which AI account an agent works on.
struct AIBinding: Hashable, Sendable {
    let provider: String
    let method: String
    /// `responsible_user`: whoever gives the work. `shared`: one company account.
    let mode: String
    var connectionId: String? = nil
    var grantId: String? = nil

    var json: JSONValue {
        var fields: [String: JSONValue] = ["provider": .string(provider), "method": .string(method), "mode": .string(mode)]
        if let connectionId, let grantId { fields["connectionId"] = .string(connectionId); fields["grantId"] = .string(grantId) }
        return .object(fields)
    }
}

struct AIAccount: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let grantId: String
    let provider: String
    let method: String
    let name: String
    var accountLabel: String? = nil
    var ownership: String? = nil
    var isDefault: Bool? = nil
    var status: String? = nil

    var usable: Bool { status == nil || status == "connected" }

    /// The choices these accounts give: each person's own default, once per
    /// provider, and every shared account.
    static func choices(_ accounts: [AIAccount]) -> [(binding: AIBinding, label: String)] {
        var seen = Set<String>()
        return accounts.filter(\.usable).compactMap { account in
            let harness = AgentHarness.name(provider: account.provider)
            if account.ownership == "shared" {
                return (AIBinding(provider: account.provider, method: account.method, mode: "shared", connectionId: account.id, grantId: account.grantId),
                        "\(harness): \(account.name)")
            }
            guard account.isDefault == true, seen.insert(account.provider).inserted else { return nil }
            return (AIBinding(provider: account.provider, method: account.method, mode: "responsible_user"), "\(harness) (personal)")
        }
    }
}

struct AIModel: Decodable, Equatable, Identifiable, Sendable { let id: String; var label: String? = nil }

struct InstructionsBundle: Decodable, Equatable, Sendable {
    struct File: Decodable, Equatable, Identifiable, Sendable {
        let path: String
        var isEntryFile: Bool? = nil
        var editable: Bool? = nil
        var id: String { path }
    }
    var entryFile: String
    var editable: Bool? = nil
    var warnings: [String]? = nil
    var files: [File]
}

extension GSAMClient {
    func agentSetup(id: String) async throws -> AgentSetup { try await send("GET", "/api/agents/\(id)") }

    func updateAgent(id: String, _ fields: [String: JSONValue]) async throws { try await change("PATCH", "/api/agents/\(id)", fields) }

    /// The model, how hard it thinks, and the account. The server merges the
    /// harness settings but replaces the runtime ones, so those go back whole.
    func setAgentModel(_ agent: AgentSetup, model: String, effort: String, account: AIBinding?) async throws {
        var config: [String: JSONValue] = ["model": .string(model)]
        if let key = agent.effortKey { config[key] = .string(effort) }
        var fields: [String: JSONValue] = ["adapterConfig": .object(config)]
        if let account, account != agent.aiBinding {
            // The account decides the harness: a Claude agent moved to a Codex account runs on Codex.
            if let harness = AgentHarness.byProvider[account.provider], harness != agent.adapterType {
                fields["adapterType"] = .string(harness)
                fields["adapterConfig"] = .object(AgentHarness.newConfig(harness, model: model))
            }
            var runtime = agent.runtimeConfig ?? [:]
            runtime["aiConnection"] = account.json
            fields["runtimeConfig"] = .object(runtime)
        }
        try await updateAgent(id: agent.id, fields)
    }

    func terminateAgent(id: String) async throws { try await change("POST", "/api/agents/\(id)/terminate") }

    func aiAccounts(companyId: String, agentId: String? = nil) async throws -> [AIAccount] {
        struct Page: Decodable { let connections: [AIAccount] }
        let page: Page = try await send("GET", "/api/companies/\(companyId)/ai-connections", query: agentId.map { ["agentId": $0] } ?? [:])
        return page.connections
    }

    /// `provider` narrows OpenCode's list to what an OpenRouter account offers.
    func models(companyId: String, harness: String, provider: String?) async throws -> [AIModel] {
        try await send("GET", "/api/companies/\(companyId)/adapters/\(harness)/models", query: provider.map { ["provider": $0] } ?? [:])
    }

    func instructionsBundle(agentId: String) async throws -> InstructionsBundle {
        try await send("GET", "/api/agents/\(agentId)/instructions-bundle")
    }

    func instructionsFile(agentId: String, path: String) async throws -> String {
        struct File: Decodable { let content: String }
        let file: File = try await send("GET", "/api/agents/\(agentId)/instructions-bundle/file", query: ["path": path])
        return file.content
    }

    func saveInstructionsFile(agentId: String, path: String, content: String) async throws {
        try await change("PUT", "/api/agents/\(agentId)/instructions-bundle/file", ["path": .string(path), "content": .string(content)])
    }
}

// MARK: - The agents list

struct AgentsSettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.agents(companyId: company) } content: { agents, _ in
                    if context.canManage {
                        SettingsSection {
                            SettingsLink(value: .hire) { SettingsLabel(title: "Hire an agent", symbol: "person.crop.circle.badge.plus") }
                        }
                    }
                    SettingsSection {
                        ForEach(agents.filter { $0.status != "terminated" }) { agent in
                            SettingsLink(value: .agentSetup(agent.id)) {
                                HStack(spacing: GS.Space.m) {
                                    Avatar(name: agent.name, imagePath: agent.avatarPath, size: 40, live: agent.isWorking).settingsPicture(width: 40)
                                    SettingsFact(title: agent.name, detail: [agent.title, agent.status.map { $0 == "running" ? "Working" : $0.capitalized }]
                                        .compactMap { $0 }.joined(separator: " · "))
                                }
                            }
                        }
                    } footer: {
                        Text("Tap an agent for its name, model, instructions and permissions.")
                    }
                }
            }
        }
        .settingsPage("Agents")
    }
}

// MARK: - One agent

struct AgentSetupView: View {
    let context: SettingsContext
    let agentId: String

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    async let agent = client.agentSetup(id: agentId)
                    async let team = client.agents(companyId: company)
                    async let accounts = choices { try await client.aiAccounts(companyId: company, agentId: agentId) }
                    let setup = try await agent
                    let models = await choices { try await client.models(companyId: company, harness: setup.adapterType, provider: setup.aiBinding?.provider) }
                    return Loaded(agent: setup, team: try await team, accounts: await accounts, models: models)
                } content: { loaded, reload in
                    AgentSetupForm(client: client, context: context, loaded: loaded, reload: reload)
                }
            }
        }
        .settingsPage("Agent setup")
    }

    struct Loaded {
        let agent: AgentSetup
        let team: [Agent]
        /// Nil when they did not arrive.
        let accounts: [AIAccount]?
        let models: [AIModel]?
    }
}

private struct AgentSetupForm: View {
    struct Details: Equatable { var name: String; var title: String; var reportsTo: String?; var capabilities: String }
    struct Model: Equatable { var model: String; var effort: String; var account: AIBinding? }

    let client: GSAMClient
    let context: SettingsContext
    let loaded: AgentSetupView.Loaded
    let reload: () async -> Void
    @State private var changingLook = false
    @State private var details: SettingsEditor<Details>
    @State private var model: SettingsEditor<Model>
    @State private var models: [AIModel]?
    @State private var runner = SettingsRunner()
    @Environment(\.openInApp) private var openInApp
    @Environment(\.dismiss) private var dismiss

    init(client: GSAMClient, context: SettingsContext, loaded: AgentSetupView.Loaded, reload: @escaping () async -> Void) {
        self.client = client
        self.context = context
        self.loaded = loaded
        self.reload = reload
        let agent = loaded.agent
        _details = State(initialValue: SettingsEditor(Details(name: agent.name, title: agent.title ?? "", reportsTo: agent.reportsTo, capabilities: agent.capabilities ?? "")))
        _model = State(initialValue: SettingsEditor(Model(model: agent.config("model"), effort: agent.effortKey.map(agent.config) ?? "", account: agent.aiBinding)))
        _models = State(initialValue: loaded.models)
    }

    private var agent: AgentSetup { loaded.agent }
    private var canEdit: Bool { context.canManage }
    private var harness: String { model.draft.account.flatMap { AgentHarness.byProvider[$0.provider] } ?? agent.adapterType }

    var body: some View {
        SettingsSection {
            Button {
                if let prefix = context.company?.issuePrefix { openInApp(.open("/\(prefix)/agents/\(agent.id)")) }
            } label: {
                SettingsChevron {
                    HStack(spacing: GS.Space.m) {
                        Avatar(name: agent.name, imagePath: agent.avatarUrl, size: 48).settingsPicture(width: 48)
                        SettingsFact(title: agent.name, detail: "Open the profile: chat, pause, make lead")
                    }
                }
            }
            .buttonStyle(.plain)
            if canEdit {
                Button { changingLook = true } label: {
                    SettingsChevron { SettingsLabel(title: "Look", symbol: "paintbrush", subtitle: "Its shape, colours and style, or a photo") }
                }
                .buttonStyle(.plain)
            }
            SettingsLink(value: .agentInstructions(agent.id)) {
                SettingsLabel(title: "Instructions", symbol: "doc.text", subtitle: "What it does and how")
            }
            SettingsLink(value: .agentPermissions(agent.id)) {
                SettingsLabel(title: "Permissions", symbol: "checkmark.shield", subtitle: "What it may do")
            }
            if canEdit {
                SettingsLink(value: .agentTiming(agent.id)) {
                    SettingsLabel(title: "Timers and limits", symbol: "timer", subtitle: "When it checks in, how long it works, where it runs")
                }
                SettingsLink(value: .agentVariables(agent.id)) {
                    SettingsLabel(title: "Environment variables", symbol: "curlybraces", subtitle: "Values and secrets its tools need")
                }
            }
        } footer: {
            if !canEdit { Text("Only owners and admins can change an agent's setup.") }
        }
        .settingsErrors(runner)
        .sheet(isPresented: $changingLook) {
            if let company = context.companyId {
                AgentLookSheet(agentId: agent.id, companyId: company, name: agent.name, picture: agent.avatarUrl, client: client, onSaved: reload)
            }
        }

        SettingsSection("About") {
            SettingsField(title: "Name", text: $details.draft.name)
            SettingsField(title: "Job title", text: $details.draft.title)
            SettingsPicker("Reports to", selection: $details.draft.reportsTo) {
                Text("Nobody").tag(String?.none)
                ForEach(loaded.team.filter { $0.id != agent.id && ($0.status != "terminated" || $0.id == agent.reportsTo) }) { Text($0.name).tag(Optional($0.id)) }
            }
            SettingsField(title: "What it is good at", text: $details.draft.capabilities, lines: 2...6)
            if canEdit {
                SettingsSaveRow(editor: details, valid: !details.draft.name.trimmingCharacters(in: .whitespaces).isEmpty) { draft in
                    func text(_ value: String) -> JSONValue {
                        let value = value.trimmingCharacters(in: .whitespacesAndNewlines)
                        return value.isEmpty ? .null : .string(value)
                    }
                    try await client.updateAgent(id: agent.id, [
                        "name": text(draft.name), "title": text(draft.title), "capabilities": text(draft.capabilities),
                        "reportsTo": draft.reportsTo.map(JSONValue.string) ?? .null,
                    ])
                    await reload()
                }
            }
        }
        .disabled(!canEdit)

        modelSection

        if canEdit, agent.status != "terminated" {
            SettingsSection {
                SettingsActionButton(title: "Let this agent go", runner: runner, role: .destructive, question: "Let \(agent.name) go?",
                                     message: "It stops at once and cannot be brought back. Its past work stays.", sensitive: true) {
                    try await client.terminateAgent(id: agent.id)
                    NotificationRouter.shared.teamChanged += 1
                    dismiss()
                }
            } footer: {
                Text("To stop it for a while, pause it from its profile instead.")
            }
        }
    }

    @ViewBuilder
    private var modelSection: some View {
        SettingsSection {
            let choices = AIAccount.choices(loaded.accounts ?? [])
            if choices.isEmpty {
                LabeledContent("Runs on", value: AgentHarness.name(agent.adapterType))
            } else {
                SettingsPicker("AI account", selection: $model.draft.account) {
                    if model.draft.account == nil || !choices.contains(where: { $0.binding == model.draft.account }) {
                        Text(model.draft.account == nil ? "Server's own" : "Current account").tag(model.draft.account)
                    }
                    ForEach(choices, id: \.binding) { Text($0.label).tag(Optional($0.binding)) }
                }
            }
            SettingsPicker("Model", selection: $model.draft.model) {
                Text("Standard for \(AgentHarness.name(harness))").tag("")
                if !model.draft.model.isEmpty, models?.contains(where: { $0.id == model.draft.model }) != true { Text(model.draft.model).tag(model.draft.model) }
                ForEach(models ?? []) { Text($0.label ?? $0.id).tag($0.id) }
            }
            if AgentHarness.effortKeys[harness] != nil {
                SettingsPicker("How hard it thinks", selection: $model.draft.effort) {
                    Text("Standard").tag("")
                    ForEach(["low", "medium", "high"], id: \.self) { Text($0.capitalized).tag($0) }
                    if !["", "low", "medium", "high"].contains(model.draft.effort) { Text(model.draft.effort.capitalized).tag(model.draft.effort) }
                }
            }
            if canEdit {
                SettingsSaveRow(editor: model) { draft in
                    try await client.setAgentModel(agent, model: draft.model, effort: draft.effort, account: draft.account)
                    await reload()
                }
            }
        } header: {
            Text("Model")
        } footer: {
            Text(harness == agent.adapterType ? "Applies from the agent's next piece of work. Personal means the account of whoever gave it the work."
                : "This account moves \(agent.name) from \(AgentHarness.name(agent.adapterType)) to \(AgentHarness.name(harness)). Its past conversation stays behind.")
        }
        .disabled(!canEdit)
        // Another provider's account has its own models.
        .onChange(of: harness) { _, harness in
            model.draft.model = harness == agent.adapterType ? agent.config("model") : ""
            models = harness == agent.adapterType ? loaded.models : []
            if harness != agent.adapterType { Task { await loadModels() } }
        }
        if models == nil || loaded.accounts == nil {
            ChoicesMissing {
                if loaded.accounts == nil { await reload() }
                if models == nil { await loadModels() }
            }
        }
    }

    private func loadModels() async {
        guard let company = context.companyId else { return }
        let asked = harness, provider = model.draft.account?.provider
        let found = await choices { try await client.models(companyId: company, harness: asked, provider: provider) }
        // Another account was picked meanwhile: its own list is on the way.
        if asked == harness { models = found }
    }
}

// MARK: - Instructions

struct AgentInstructionsView: View {
    let context: SettingsContext
    let agentId: String

    var body: some View {
        SettingsScroll {
            if let client = context.client {
                SettingsLoad(denied: "Your role can't read this agent's instructions.") { try await client.instructionsBundle(agentId: agentId) } content: { bundle, _ in
                    SettingsSection {
                        if bundle.files.isEmpty { Text("This agent has no instruction files yet.").foregroundStyle(GS.mutedForeground) }
                        ForEach(bundle.files.sorted { ($0.isEntryFile ?? false) && !($1.isEntryFile ?? false) }) { file in
                            SettingsLink(value: .agentFile(agentId, file.path, editable: context.canManage && bundle.editable != false && file.editable != false)) {
                                SettingsLabel(title: file.path, symbol: "doc.text", subtitle: file.isEntryFile == true ? "Read first, every time" : nil)
                            }
                        }
                    } footer: {
                        Text((bundle.warnings ?? []).joined(separator: " "))
                    }
                }
            }
        }
        .settingsPage("Instructions")
    }
}
