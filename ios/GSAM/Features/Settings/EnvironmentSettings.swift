import SwiftUI

// Where agents run: the server itself, a machine over SSH, or a sandbox from
// a plugin. One default for every agent that has no place of its own.

struct SandboxProvider: Decodable, Equatable, Sendable {
    var displayName: String? = nil
    var description: String? = nil
    var supportsRunExecution: Bool? = nil
    var configSchema: JSONValue? = nil
}

struct EnvironmentTest: Decodable, Equatable, Sendable {
    let ok: Bool
    var summary: String? = nil
    var details: JSONValue? = nil
    var text: String { [summary, details?["error"]?.string].compactMap { $0 }.joined(separator: " ") }
}

struct EnvironmentUse: Decodable, Equatable, Sendable {
    struct Fixed: Decodable, Equatable, Sendable {
        var isManagedLocal = false
        var isInstanceDefault = false
        var agentDefaultCount = 0
        var executionWorkspaceSelectionCount = 0
        var issueSelectionCount = 0
        var projectSelectionCount = 0
        var secretBindingCount = 0
    }
    struct Running: Decodable, Equatable, Sendable { var hasActiveRuntimeUse = false }
    let deleteBlockedReasons: [String]
    let staticReferences: Fixed
    let activeRuntimeUse: Running
    var pendingCleanupLeaseCount = 0
    var reusableSandboxLeaseCount = 0

    /// Sandboxes kept for later work can be destroyed with it, once that is agreed to.
    var destroysSandboxes: Bool { !deleteBlockedReasons.isEmpty && deleteBlockedReasons.allSatisfy { $0 == "reusable_sandbox_lease" } }

    var blocked: String? {
        if deleteBlockedReasons.isEmpty || destroysSandboxes { return nil }
        if staticReferences.isManagedLocal { return "The server's own environment cannot be deleted." }
        if staticReferences.isInstanceDefault { return "This is the default. Choose another default first." }
        if pendingCleanupLeaseCount > 0 { return "A sandbox here is still being cleaned up. Try again in a few minutes." }
        return "Something is still using this environment."
    }

    /// What deleting it does, said before it is done.
    func message(agents: Int, movingTo place: String) -> String {
        let choices = staticReferences.executionWorkspaceSelectionCount + staticReferences.issueSelectionCount + staticReferences.projectSelectionCount
        return [
            agents > 0 ? "\(agents) \(agents == 1 ? "agent here moves" : "agents here move") to \(place)." : nil,
            staticReferences.agentDefaultCount > agents ? "Agents in other companies that use it move to the default." : nil,
            choices > 0 ? "\(choices) tasks, projects or workspaces that chose it go back to the default." : nil,
            destroysSandboxes ? "\(reusableSandboxLeaseCount) kept \(reusableSandboxLeaseCount == 1 ? "sandbox is" : "sandboxes are") destroyed, with any unsaved work in \(reusableSandboxLeaseCount == 1 ? "it" : "them")." : nil,
            activeRuntimeUse.hasActiveRuntimeUse ? "Work is running here now and may stop." : nil,
            "This cannot be undone.",
        ].compactMap { $0 }.joined(separator: " ")
    }
}

struct EnvironmentDraft: Equatable {
    var name = ""
    var about = ""
    var driver = "ssh"
    var host = ""
    var port = "22"
    var username = ""
    var folder = ""
    var privateKey = ""
    var keySecretId = ""
    var knownHosts = ""
    var strict = true
    var provider = ""
    var sandbox: JSONFields = [:]
    var variables: [EnvVariable] = []

    init() {}

    init(_ saved: ServerEnvironment) {
        name = saved.name
        about = saved.description ?? ""
        driver = saved.driver
        variables = EnvVariable.rows(saved.envVars)
        let config = saved.config ?? [:]
        if driver == "ssh" {
            host = config["host"]?.string ?? ""
            port = config["port"]?.int.map(String.init) ?? config["port"]?.string ?? "22"
            username = config["username"]?.string ?? ""
            folder = config["remoteWorkspacePath"]?.string ?? ""
            keySecretId = config["privateKeySecretRef"]?["secretId"]?.string ?? ""
            knownHosts = config["knownHosts"]?.string ?? ""
            strict = config["strictHostKeyChecking"]?.bool ?? true
        } else if driver == "sandbox" {
            sandbox = config
            provider = sandbox.removeValue(forKey: "provider")?.string ?? ""
        }
    }

    private static func clean(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    func problem(schema: JSONValue?) -> String? {
        if Self.clean(name).isEmpty { return "Give it a name." }
        if driver == "ssh" {
            if [host, username, folder].contains(where: { Self.clean($0).isEmpty }) { return "Fill in the address, username and folder." }
            if RunLimits.whole(port, 1...65535) == nil { return "The port is a number from 1 to 65535." }
        }
        if driver == "sandbox" {
            if provider.isEmpty { return "Choose a sandbox." }
            if let schema, let wrong = SchemaField.problem(schema, sandbox) { return wrong }
        }
        return EnvVariable.problem(variables)
    }

    var json: JSONFields {
        func text(_ value: String) -> JSONValue { Self.clean(value).isEmpty ? .null : .string(Self.clean(value)) }
        var config: JSONFields = [:]
        if driver == "ssh" {
            config = [
                "host": text(host), "port": .number(Double(RunLimits.whole(port, 1...65535) ?? 22)), "username": text(username), "remoteWorkspacePath": text(folder),
                "privateKey": text(privateKey),
                "privateKeySecretRef": !Self.clean(privateKey).isEmpty || keySecretId.isEmpty ? .null
                    : .object(["type": .string("secret_ref"), "secretId": .string(keySecretId), "version": .string("latest")]),
                "knownHosts": text(knownHosts), "strictHostKeyChecking": .bool(strict),
            ]
        } else if driver == "sandbox" {
            config = sandbox
            config["provider"] = .string(provider)
        }
        return ["name": .string(Self.clean(name)), "description": text(about), "driver": .string(driver), "config": .object(config), "envVars": EnvVariable.value(variables)]
    }
}

extension ServerEnvironment {
    /// Set up by whoever hosts the server: only its variables can change.
    var isManaged: Bool { metadata?["managedByPaperclip"]?.bool == true }
    static let kinds = ["local": "This server", "ssh": "SSH", "sandbox": "Sandbox"]
    var kind: String { Self.kinds[driver] ?? driver.capitalized }
}

extension GSAMClient {
    func sandboxProviders(companyId: String) async throws -> [String: SandboxProvider] {
        struct Page: Decodable { var sandboxProviders: [String: SandboxProvider]? }
        let page: Page = try await send("GET", "/api/companies/\(companyId)/environments/capabilities")
        return (page.sandboxProviders ?? [:]).filter { $0.key != "fake" && $0.value.supportsRunExecution == true }
    }

    /// Where an agent on this adapter may run besides the server itself; the server refuses the rest.
    func otherPlaces(companyId: String, adapterType: String) async throws -> [ServerEnvironment] {
        async let places = environments(companyId: companyId)
        let able: JSONValue = try await send("GET", "/api/companies/\(companyId)/environments/capabilities")
        let drivers = able["adapters"]?.items.first { $0["adapterType"]?.string == adapterType }?["drivers"]
        return try await places.filter { $0.driver != "local" && drivers?[$0.driver]?.string == "supported" }
    }

    /// The company says whose secrets the settings may name.
    func saveEnvironment(id: String?, companyId: String, _ fields: JSONFields) async throws {
        if let id { try await change("PATCH", "/api/environments/\(id)", fields, query: ["companyId": companyId]) }
        else { try await change("POST", "/api/companies/\(companyId)/environments", fields) }
    }

    func testEnvironment(id: String, companyId: String) async throws -> EnvironmentTest { try await change("POST", "/api/environments/\(id)/probe", query: ["companyId": companyId], timeout: 120) }

    func testEnvironment(draft: JSONFields, companyId: String) async throws -> EnvironmentTest {
        try await change("POST", "/api/companies/\(companyId)/environments/probe-config", draft, timeout: 120)
    }

    func environmentUse(id: String) async throws -> EnvironmentUse { try await send("GET", "/api/environments/\(id)/delete-blast-radius") }

    /// Moves this company's agents first, so each one's history says where it went.
    func deleteEnvironment(id: String, moving agents: [String], to place: String?, destroySandboxes: Bool) async throws {
        for agent in agents { try await updateAgent(id: agent, ["defaultEnvironmentId": place.map(JSONValue.string) ?? .null]) }
        try await change("DELETE", "/api/environments/\(id)", query: destroySandboxes ? ["destroyReusableSandboxLeases": "true"] : [:], timeout: 120)
    }

    func setDefaultEnvironment(_ id: String?) async throws { try await change("PATCH", "/api/instance/settings", ["defaultEnvironmentId": id.map(JSONValue.string) ?? .null]) }
}

struct EnvironmentsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()
    @State private var tests: [String: EnvironmentTest] = [:]

    struct Loaded { let all: [ServerEnvironment]; let defaultId: String; let managedOnly: Bool; let on: Bool }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let all = client.environments(companyId: company)
                    async let settings = client.serverSettings()
                    async let flags = client.serverSettings("experimental")
                    let experimental = try await flags
                    return try await Loaded(all: all, defaultId: settings["defaultEnvironmentId"]?.string ?? "",
                                            managedOnly: experimental["enableManagedSandboxOnly"]?.bool == true, on: experimental["enableEnvironments"]?.bool == true)
                } content: { loaded, reload in
                    if loaded.on { list(client, company, loaded, reload) } else {
                        SettingsSection { Text("Your plan does not include managing environments. Agents carry on in the ones already set up.").foregroundStyle(GS.mutedForeground) }
                    }
                }
            } else {
                SettingsSection { Text("Only the server's operators can see this.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Environments")
    }

    @ViewBuilder
    private func list(_ client: GSAMClient, _ company: String, _ loaded: Loaded, _ reload: @escaping () async -> Void) -> some View {
        let others = loaded.all.filter { $0.driver != "local" }
        let current = others.contains { $0.id == loaded.defaultId } ? loaded.defaultId : ""
        SettingsSection {
            SettingsChoice(title: "Agents run on", value: current,
                           options: [("", loaded.managedOnly ? "Choose one" : "This server")] + others.map { ($0.id, $0.name) }, runner: runner,
                           warn: { id in
                               SettingsWarning(title: "Change where agents run?", message: "Every agent without its own environment, in every company, starts its next work \(id.isEmpty ? "on this server" : "in \(others.first { $0.id == id }?.name ?? "it")"). If that place is not ready, they stop. Test it first.", confirm: "Change it")
                           }) { id in
                try await client.setDefaultEnvironment(id.isEmpty ? nil : id)
                await reload()
            }
            SettingsLink(value: .environment(nil)) { SettingsLabel(title: "Add an environment", symbol: "plus") }
        } footer: {
            Text("An environment is a computer your agents work on. This one is for every agent without its own.")
        }
        ForEach(loaded.all) { environment in
            SettingsSection {
                SettingsLink(value: .environment(environment.id)) {
                    SettingsFact(title: environment.name, detail: [environment.isManaged ? "Set up for you" : environment.kind, environment.config?["host"]?.string, environment.description]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                }
                if environment.driver != "local" {
                    SettingsActionButton(title: "Test \(environment.name)", runner: runner) {
                        tests[environment.id] = nil
                        tests[environment.id] = try await client.testEnvironment(id: environment.id, companyId: company)
                    }
                }
                if let test = tests[environment.id] { TestResult(test: test) }
            }
        }
    }
}

struct TestResult: View {
    let test: EnvironmentTest

    var body: some View {
        Label(test.text.isEmpty ? (test.ok ? "It works." : "It did not work.") : test.text, systemImage: test.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
            .foregroundStyle(test.ok ? GS.mutedForeground : GS.destructive)
    }
}

struct EnvironmentView: View {
    let context: SettingsContext
    let environmentId: String?

    struct Loaded { let saved: ServerEnvironment?; let others: [ServerEnvironment]; let providers: [String: SandboxProvider]; let secrets: [CompanySecret] }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let all = client.environments(companyId: company)
                    async let providers = client.sandboxProviders(companyId: company)
                    let secrets = try await client.secretsToPick(companyId: company)
                    let found = try await all
                    return Loaded(saved: found.first { $0.id == environmentId }, others: found.filter { $0.id != environmentId && $0.driver != "local" },
                                  providers: (try? await providers) ?? [:], secrets: secrets)
                } content: { loaded, _ in
                    if environmentId != nil, loaded.saved == nil {
                        SettingsSection { Text("This environment is no longer here.").foregroundStyle(GS.mutedForeground) }
                    } else {
                        EnvironmentForm(client: client, companyId: company, loaded: loaded)
                    }
                }
            }
        }
        .settingsPage(environmentId == nil ? "Add an environment" : "Environment")
    }
}

private struct EnvironmentForm: View {
    let client: GSAMClient
    let companyId: String
    let loaded: EnvironmentView.Loaded
    @State private var editor: SettingsEditor<EnvironmentDraft>
    @State private var secrets: [CompanySecret]
    @State private var runner = SettingsRunner()
    @State private var test: EnvironmentTest?
    @State private var use: (impact: EnvironmentUse, agents: [String])?
    @State private var moveTo = ""
    @Environment(\.dismiss) private var dismiss

    init(client: GSAMClient, companyId: String, loaded: EnvironmentView.Loaded) {
        self.client = client
        self.companyId = companyId
        self.loaded = loaded
        _editor = State(initialValue: SettingsEditor(loaded.saved.map(EnvironmentDraft.init) ?? EnvironmentDraft()))
        _secrets = State(initialValue: loaded.secrets)
    }

    private var managed: Bool { loaded.saved?.isManaged ?? false }
    private var schema: JSONValue? { loaded.providers[editor.draft.provider]?.configSchema }

    var body: some View {
        if managed {
            SettingsSection {
                SettingsFact(title: editor.draft.name, detail: editor.draft.about.isEmpty ? nil : editor.draft.about)
            } footer: {
                Text("Whoever hosts this server looks after it. You can add variables for your agents.")
            }
        } else {
            about
            if editor.draft.driver == "ssh" { ssh }
            if editor.draft.driver == "sandbox" { sandbox }
        }
        EnvVariablesSection(rows: $editor.draft.variables, secrets: $secrets, client: client, companyId: companyId, runner: runner)
            .settingsErrors(runner)
        SettingsSection {
            let problem = editor.draft.problem(schema: schema)
            SettingsSaveRow(editor: editor, title: loaded.saved == nil ? "Add environment" : "Save", valid: problem == nil) { draft in
                try await client.saveEnvironment(id: loaded.saved?.id, companyId: companyId, managed ? ["envVars": EnvVariable.value(draft.variables)] : draft.json)
                // Leaving drops the typed key with the page.
                dismiss()
            }
            if !managed, editor.draft.driver != "local" {
                SettingsActionButton(title: "Test before saving", runner: runner) {
                    test = nil
                    test = try await client.testEnvironment(draft: editor.draft.json, companyId: companyId)
                }
                .disabled(problem != nil)
                if let test { TestResult(test: test) }
            }
        } footer: {
            Text(editor.draft.problem(schema: schema) ?? "Changes apply from the next piece of work.")
        }
        if let saved = loaded.saved, !managed, saved.driver != "local" { delete(saved) }
    }

    private var about: some View {
        SettingsSection("About") {
            SettingsField(title: "Name", text: $editor.draft.name)
            SettingsField(title: "What it is for", text: $editor.draft.about, lines: 1...4)
            if editor.draft.driver == "local" {
                LabeledContent("Kind", value: "This server")
            } else {
                SettingsPicker("Kind", selection: $editor.draft.driver) {
                    Text("A machine over SSH").tag("ssh")
                    if !loaded.providers.isEmpty || editor.draft.driver == "sandbox" { Text("Sandbox").tag("sandbox") }
                }
                .onChange(of: editor.draft.driver) { _, driver in
                    if driver == "sandbox", editor.draft.provider.isEmpty, let first = loaded.providers.keys.min() { editor.draft.provider = first }
                }
            }
        }
    }

    private var ssh: some View {
        SettingsSection {
            SettingsExactField(title: "Address", text: $editor.draft.host)
            SettingsField(title: "Port", text: $editor.draft.port).keyboardType(.numberPad)
            SettingsExactField(title: "Username", text: $editor.draft.username)
            SettingsExactField(title: "Folder to work in", text: $editor.draft.folder)
            SecretPicker(title: "Private key", secretId: $editor.draft.keySecretId, secrets: secrets, none: "Type it below, or none")
                .onChange(of: editor.draft.keySecretId) { _, id in if !id.isEmpty { editor.draft.privateKey = "" } }
            if editor.draft.keySecretId.isEmpty { SettingsExactField(title: "Paste a private key", text: $editor.draft.privateKey, minLines: 3).privacySensitive() }
            SettingsExactField(title: "Known hosts", text: $editor.draft.knownHosts, minLines: 2)
            Toggle("Only connect to known hosts", isOn: $editor.draft.strict)
        } header: {
            Text("SSH")
        } footer: {
            Text("Give the folder's full address on that computer. Leave the key empty to use the server's own. A key you paste is kept secret. Keep \u{201C}known hosts\u{201D} on: it stops another computer from posing as this one.")
        }
    }

    private var sandbox: some View {
        SettingsSection {
            SettingsPicker("Sandbox", selection: $editor.draft.provider) {
                if loaded.providers[editor.draft.provider] == nil { Text(editor.draft.provider.isEmpty ? "Choose one" : editor.draft.provider).tag(editor.draft.provider) }
                ForEach(loaded.providers.sorted { $0.key < $1.key }, id: \.key) { Text($0.value.displayName ?? $0.key).tag($0.key) }
            }
            .onChange(of: editor.draft.provider) { _, provider in
                let saved = editor.saved.provider == provider ? editor.saved.sandbox : nil
                editor.draft.sandbox = saved ?? loaded.providers[provider]?.configSchema.map(SchemaField.defaults) ?? [:]
            }
            if let schema { SchemaForm(schema: schema, values: $editor.draft.sandbox, secrets: secrets).id(editor.draft.provider) }
            Toggle("Show output while it works", isOn: Binding(get: { editor.draft.sandbox["streamRunLogs"]?.bool != false }, set: { editor.draft.sandbox["streamRunLogs"] = .bool($0) }))
        } header: {
            Text("Sandbox")
        } footer: {
            Text(loaded.providers[editor.draft.provider]?.description ?? "")
        }
    }

    private func delete(_ saved: ServerEnvironment) -> some View {
        SettingsSection {
            if let use {
                if let blocked = use.impact.blocked {
                    Text(blocked).foregroundStyle(GS.mutedForeground)
                } else {
                    if !use.agents.isEmpty {
                        SettingsPicker("Move its agents to", selection: $moveTo) {
                            Text("The default").tag("")
                            ForEach(loaded.others) { Text($0.name).tag($0.id) }
                        }
                    }
                    SettingsActionButton(title: "Delete \(saved.name)", runner: runner, role: .destructive, question: "Delete \(saved.name)?",
                                         message: use.impact.message(agents: use.agents.count, movingTo: loaded.others.first { $0.id == moveTo }?.name ?? "the default"), sensitive: true) {
                        try await client.deleteEnvironment(id: saved.id, moving: use.agents, to: moveTo.isEmpty ? nil : moveTo, destroySandboxes: use.impact.destroysSandboxes)
                        dismiss()
                    }
                }
            } else {
                SettingsActionButton(title: "Delete this environment", runner: runner, role: .destructive) {
                    async let impact = client.environmentUse(id: saved.id)
                    let agents: [JSONValue] = try await client.send("GET", "/api/companies/\(companyId)/agents")
                    use = try await (impact, agents.filter { $0["defaultEnvironmentId"]?.string == saved.id && $0["status"]?.string != "terminated" }.compactMap { $0["id"]?.string })
                }
            }
        } footer: {
            Text("It first checks what uses this, and asks before it deletes anything.")
        }
    }
}
