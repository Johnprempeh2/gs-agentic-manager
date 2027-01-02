import SwiftUI

// The programs agents run on (Claude, Codex and so on), and adding others.

struct ServerAdapter: Decodable, Equatable, Identifiable, Sendable {
    let type: String
    var label: String? = nil
    var source: String? = nil
    var modelsCount: Int? = nil
    var loaded: Bool? = nil
    var disabled: Bool? = nil
    var version: String? = nil
    var packageName: String? = nil
    var isLocalPath: Bool? = nil
    var overriddenBuiltin: Bool? = nil
    var overridePaused: Bool? = nil

    var id: String { type }
    var title: String { label ?? AgentHarness.name(type) }
    var isAdded: Bool { source == "external" }
}

struct AdapterInstall: Equatable {
    var package = ""
    var version = ""
    var isPath = false

    var name: String { package.trimmingCharacters(in: .whitespacesAndNewlines) }
    var tag: String { version.trimmingCharacters(in: .whitespacesAndNewlines) }

    var valid: Bool {
        isPath ? name.range(of: "^(/|~/|[A-Za-z]:[\\\\/]|\\\\\\\\)", options: .regularExpression) != nil
            : PackageName.valid(name) && (tag.isEmpty || tag.range(of: "^[A-Za-z0-9.+_~^-]+$", options: .regularExpression) != nil)
    }

    var message: String {
        (isPath ? "Adds what is in the folder \(name) on the server." : "Downloads \(tag.isEmpty ? "the latest version" : "version \(tag)") of \(name) from npm, a public library of programs.")
            + " Its code runs on the server, with your agents' work and keys. Only add one you trust."
    }

    var json: JSONFields {
        var fields: JSONFields = ["packageName": .string(name), "isLocalPath": .bool(isPath)]
        if !isPath, !tag.isEmpty { fields["version"] = .string(tag) }
        return fields
    }
}

extension GSAMClient {
    func adapters() async throws -> [ServerAdapter] { try await send("GET", "/api/adapters") }
    func setAdapter(_ type: String, offered: Bool) async throws { try await change("PATCH", "/api/adapters/\(type)", ["disabled": .bool(!offered)]) }
    func setAdapterReplacement(_ type: String, on: Bool) async throws { try await change("PATCH", "/api/adapters/\(type)/override", ["paused": .bool(!on)]) }
    func removeAdapter(_ type: String) async throws { try await change("DELETE", "/api/adapters/\(type)", timeout: 120) }
    func reloadAdapter(_ type: String) async throws { try await change("POST", "/api/adapters/\(type)/reload", timeout: 60) }
    func updateAdapter(_ type: String) async throws { try await change("POST", "/api/adapters/\(type)/reinstall", timeout: 300) }
    func installAdapter(_ install: AdapterInstall) async throws { try await change("POST", "/api/adapters/install", install.json, timeout: 300) }

    /// How many agents run on each adapter, in the companies this person can open.
    func agentsPerAdapter() async throws -> [String: Int] {
        var count: [String: Int] = [:]
        for company in try await companies() {
            let agents: [JSONValue] = try await send("GET", "/api/companies/\(company.id)/agents")
            for agent in agents where agent["status"]?.string != "terminated" { if let type = agent["adapterType"]?.string { count[type, default: 0] += 1 } }
        }
        return count
    }
}

struct AdaptersView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()
    @State private var install = AdapterInstall()

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let adapters = client.adapters()
                    async let uses = client.agentsPerAdapter()
                    return try await (adapters: adapters, uses: try? uses)
                } content: { loaded, reload in
                    let added = loaded.adapters.filter(\.isAdded)
                    ForEach(added) { card($0, client, uses: loaded.uses, reload) }
                    SettingsSection {
                        ForEach(loaded.adapters.filter { !$0.isAdded }) { offered($0, client, uses: loaded.uses, reload) }
                    } header: {
                        Text("Comes with GSAM")
                    } footer: {
                        Text("An adapter lets your agents work with an AI program, such as Claude or Codex. Off hides it when you hire or edit an agent. Agents already on it carry on.")
                    }
                    add(client, reload)
                }
            } else {
                SettingsSection { Text("Only the server's operators can see this.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Adapters")
    }

    /// nil when the agents could not be counted.
    static func use(_ type: String, _ uses: [String: Int]?) -> String {
        guard let uses else { return "GSAM could not check which agents use it." }
        let count = uses[type] ?? 0
        return count == 0 ? "No agent you can see uses it." : "\(count) \(count == 1 ? "agent uses" : "agents use") it."
    }

    private func offered(_ adapter: ServerAdapter, _ client: GSAMClient, uses: [String: Int]?, _ reload: @escaping () async -> Void) -> some View {
        SettingsSwitch(title: adapter.title, detail: [adapter.modelsCount.map { "\($0) \($0 == 1 ? "model" : "models")" }, uses?[adapter.type].map { "\($0) \($0 == 1 ? "agent" : "agents")" }].compactMap { $0 }.joined(separator: " · "),
                       isOn: adapter.disabled != true, runner: runner, warn: { on in
            on || (uses != nil && uses?[adapter.type] == nil) ? nil
                : SettingsWarning(title: "Stop offering \(adapter.title)?", message: "\(Self.use(adapter.type, uses)) They carry on working, but nobody can choose it for a new agent or switch one to it.", confirm: "Stop offering it")
        }) { on in
            try await client.setAdapter(adapter.type, offered: on)
            await reload()
        }
    }

    private func card(_ adapter: ServerAdapter, _ client: GSAMClient, uses: [String: Int]?, _ reload: @escaping () async -> Void) -> some View {
        SettingsSection {
            offered(adapter, client, uses: uses, reload)
            SettingsFact(title: adapter.packageName ?? adapter.type, detail: [adapter.isLocalPath == true ? "From a folder on the server" : "From npm", adapter.version.map { "Version \($0)" }, adapter.loaded == false ? "Not loaded" : nil]
                .compactMap { $0 }.joined(separator: " · "))
            if adapter.overriddenBuiltin == true {
                SettingsSwitch(title: "Use instead of GSAM's own", isOn: adapter.overridePaused != true, runner: runner, warn: { on in
                    SettingsWarning(title: on ? "Use the added one?" : "Go back to GSAM's own?", message: "\(Self.use(adapter.type, uses)) They run on \(on ? "the added version" : "GSAM's own version") from their next piece of work.")
                }) { on in
                    try await client.setAdapterReplacement(adapter.type, on: on)
                    await reload()
                }
            }
            SettingsActionButton(title: "Load it again", runner: runner) {
                try await client.reloadAdapter(adapter.type)
                await reload()
            }
            if adapter.isLocalPath != true {
                SettingsActionButton(title: "Update \(adapter.title)", runner: runner, question: "Update \(adapter.title)?",
                                     message: "Downloads the latest version of \(adapter.packageName ?? adapter.type) and runs it on the server. \(Self.use(adapter.type, uses))", sensitive: true) {
                    try await client.updateAdapter(adapter.type)
                    await reload()
                }
            }
            SettingsActionButton(title: "Remove \(adapter.title)", runner: runner, role: .destructive, question: "Remove \(adapter.title)?",
                                 message: "\(Self.use(adapter.type, uses)) " + (adapter.overriddenBuiltin == true ? "They go back to GSAM's own version." : "Any agent on it stops working until you move it to another."), sensitive: true) {
                try await client.removeAdapter(adapter.type)
                await reload()
            }
        } header: {
            Text("Added")
        }
    }

    private func add(_ client: GSAMClient, _ reload: @escaping () async -> Void) -> some View {
        SettingsSection {
            SettingsPicker("From", selection: $install.isPath) {
                Text("npm").tag(false)
                Text("A folder on the server").tag(true)
            }
            SettingsExactField(title: install.isPath ? "Full path" : "Package name", text: $install.package)
            if !install.isPath { SettingsExactField(title: "Version, or leave empty for the latest", text: $install.version) }
            SettingsActionButton(title: "Install adapter", runner: runner, question: "Install \(install.name)?", message: install.message, sensitive: true) {
                try await client.installAdapter(install)
                install = AdapterInstall()
                await reload()
            }
            .disabled(!install.valid)
        } header: {
            Text("Install another")
        } footer: {
            Text("This can take a few minutes.")
        }
    }
}
