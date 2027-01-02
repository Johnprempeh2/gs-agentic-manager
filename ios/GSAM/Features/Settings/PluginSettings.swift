import SwiftUI

// Plugins on this server: what is installed, its settings, on or off, and
// installing more. A plugin's code runs on the server, so adding or removing
// one always says exactly what, then asks for Face ID.

struct ServerPlugin: Decodable, Equatable, Identifiable, Sendable {
    struct Manifest: Decodable, Equatable, Sendable {
        struct Driver: Decodable, Equatable, Sendable { let driverKey: String; var displayName: String? = nil }
        struct Folder: Decodable, Equatable, Sendable {
            let folderKey: String
            var displayName: String? = nil
            var description: String? = nil
            var access: String? = nil
            var requiredDirectories: [String]? = nil
            var requiredFiles: [String]? = nil
        }
        struct UI: Decodable, Equatable, Sendable {
            struct Slot: Decodable, Equatable, Sendable { let type: String }
            var slots: [Slot]? = nil
        }
        var displayName: String? = nil
        var description: String? = nil
        var version: String? = nil
        var author: String? = nil
        var capabilities: [String]? = nil
        var environmentDrivers: [Driver]? = nil
        var localFolders: [Folder]? = nil
        var instanceConfigSchema: JSONValue? = nil
        var ui: UI? = nil
    }

    let id: String
    let packageName: String
    var version: String? = nil
    var status: String
    var lastError: String? = nil
    var manifestJson: Manifest? = nil
    var supportsConfigTest: Bool? = nil

    var title: String { manifestJson?.displayName ?? packageName }
    var isOn: Bool { status == "ready" }
    var statusLabel: String { ["ready": "On", "installed": "Off", "disabled": "Off", "error": "Has a problem", "upgrade_pending": "Update waiting"][status] ?? status.capitalized }
    /// The plugin draws its own settings page, in web code this app cannot show.
    var drawsOwnSettings: Bool { manifestJson?.ui?.slots?.contains { $0.type == "settingsPage" } ?? false }
    var schema: JSONValue? { manifestJson?.instanceConfigSchema.flatMap { SchemaField.all($0).isEmpty ? nil : $0 } }
}

struct BundledPlugin: Decodable, Equatable, Identifiable, Sendable {
    let packageName: String
    var displayName: String? = nil
    var description: String? = nil
    let localPath: String
    var tag: String? = nil
    var id: String { packageName }
}

struct PluginFolder: Decodable, Equatable, Sendable {
    struct Problem: Decodable, Equatable, Sendable { let message: String }
    let folderKey: String
    var path: String? = nil
    var healthy: Bool? = nil
    var problems: [Problem]? = nil
}

/// What an npm package may be called. Never a leading dash: npm would read it as an option.
enum PackageName {
    static func valid(_ name: String) -> Bool { name.range(of: "^(@[a-z0-9~][a-z0-9._~-]*/)?[a-z0-9~][a-z0-9._~-]*$", options: .regularExpression) != nil }
}

extension GSAMClient {
    func plugins() async throws -> [ServerPlugin] { try await send("GET", "/api/plugins") }
    func plugin(id: String) async throws -> ServerPlugin { try await send("GET", "/api/plugins/\(id)") }
    func bundledPlugins() async throws -> [BundledPlugin] { try await send("GET", "/api/plugins/examples") }

    func installPlugin(_ package: String, isLocalPath: Bool) async throws {
        try await change("POST", "/api/plugins/install", ["packageName": .string(package)].merging(isLocalPath ? ["isLocalPath": .bool(true)] : [:]) { $1 }, timeout: 300)
    }

    func setPlugin(id: String, on: Bool) async throws { try await change("POST", "/api/plugins/\(id)/\(on ? "enable" : "disable")", timeout: 60) }
    func removePlugin(id: String) async throws { try await change("DELETE", "/api/plugins/\(id)", timeout: 60) }

    /// nil until it is saved for this company once.
    func pluginConfig(id: String, companyId: String) async throws -> JSONFields? {
        let saved: JSONValue = try await send("GET", "/api/plugins/\(id)/config", query: ["companyId": companyId])
        return saved["configJson"]?.object
    }

    func savePluginConfig(id: String, companyId: String, _ config: JSONFields) async throws {
        try await change("POST", "/api/plugins/\(id)/config", ["companyId": .string(companyId), "configJson": .object(config)])
    }

    func testPluginConfig(id: String, companyId: String, _ config: JSONFields) async throws -> EnvironmentTest {
        let answer: JSONValue = try await change("POST", "/api/plugins/\(id)/config/test", ["companyId": .string(companyId), "configJson": .object(config)], timeout: 60)
        return EnvironmentTest(ok: answer["valid"]?.bool ?? false, summary: answer["message"]?.string)
    }

    func pluginFolders(id: String, companyId: String) async throws -> [PluginFolder] {
        struct Page: Decodable { let folders: [PluginFolder] }
        let page: Page = try await send("GET", "/api/plugins/\(id)/companies/\(companyId)/local-folders")
        return page.folders
    }

    func savePluginFolder(id: String, companyId: String, _ folder: ServerPlugin.Manifest.Folder, path: String) async throws -> PluginFolder {
        var fields: JSONFields = ["path": .string(path.trimmingCharacters(in: .whitespacesAndNewlines))]
        if let access = folder.access { fields["access"] = .string(access) }
        if let list = folder.requiredDirectories { fields["requiredDirectories"] = .strings(list) }
        if let list = folder.requiredFiles { fields["requiredFiles"] = .strings(list) }
        return try await change("PUT", "/api/plugins/\(id)/companies/\(companyId)/local-folders/\(folder.folderKey)", fields)
    }
}

struct PluginsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()
    @State private var package = ""

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let installed = client.plugins()
                    async let bundled = client.bundledPlugins()
                    return try await (installed: installed.filter { $0.status != "uninstalled" }, bundled: (try? bundled) ?? [])
                } content: { loaded, reload in
                    SettingsSection {
                        if loaded.installed.isEmpty { Text("No plugins yet.").foregroundStyle(GS.mutedForeground) }
                        ForEach(loaded.installed) { plugin in
                            SettingsLink(value: .plugin(plugin.id)) {
                                SettingsFact(title: plugin.title, detail: plugin.manifestJson?.description, value: plugin.statusLabel)
                            }
                        }
                    } header: {
                        Text("Installed")
                    } footer: {
                        Text("A plugin adds something to GSAM, such as a tool for your agents. Plugins are new and may still change.")
                    }
                    let ready = loaded.bundled.filter { item in !loaded.installed.contains { $0.packageName == item.packageName } }
                    SettingsSection("Comes with GSAM") {
                        ForEach(ready) { item in
                            let name = item.displayName ?? item.packageName
                            SettingsFact(title: name, detail: [item.tag == "example" ? "Example" : nil, item.description].compactMap { $0 }.joined(separator: " · "))
                            SettingsActionButton(title: "Install \(name)", runner: runner, question: "Install \(name)?",
                                                 message: "Installs \(item.packageName) from this server's own copy, at \(item.localPath). Its code runs on the server.", sensitive: true) {
                                try await client.installPlugin(item.localPath, isLocalPath: true)
                                await reload()
                            }
                        }
                    }
                    SettingsSection {
                        SettingsExactField(title: "npm package name", text: $package)
                        let name = package.trimmingCharacters(in: .whitespacesAndNewlines)
                        SettingsActionButton(title: "Install from npm", runner: runner, question: "Install \(name)?",
                                             message: "Downloads the latest version of \(name) from npm, a public library of programs, and runs its code on the server, with access to your companies' data. Only install one you trust.", sensitive: true) {
                            try await client.installPlugin(name, isLocalPath: false)
                            package = ""
                            await reload()
                        }
                        .disabled(!PackageName.valid(name))
                    } header: {
                        Text("Install another")
                    } footer: {
                        Text("For example @company/plugin-name. This can take a few minutes.")
                    }
                }
            } else {
                SettingsSection { Text("Only the server's operators can see this.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Plugins")
    }
}

struct PluginView: View {
    let context: SettingsContext
    let pluginId: String
    @State private var runner = SettingsRunner()
    @Environment(\.dismiss) private var dismiss

    struct Loaded { let plugin: ServerPlugin; let config: JSONFields?; let folders: [PluginFolder]; let secrets: [CompanySecret] }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    let plugin = try await client.plugin(id: pluginId)
                    let config = plugin.schema == nil || plugin.drawsOwnSettings ? nil : try await client.pluginConfig(id: pluginId, companyId: company)
                    let folders = plugin.manifestJson?.localFolders?.isEmpty == false ? try await client.pluginFolders(id: pluginId, companyId: company) : []
                    return Loaded(plugin: plugin, config: config, folders: folders, secrets: try await client.secretsToPick(companyId: company))
                } content: { loaded, reload in
                    page(client, company, loaded, reload)
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Plugin")
    }

    @ViewBuilder
    private func page(_ client: GSAMClient, _ company: String, _ loaded: Loaded, _ reload: @escaping () async -> Void) -> some View {
        let plugin = loaded.plugin
        SettingsSection {
            SettingsFact(title: plugin.title, detail: plugin.manifestJson?.description, value: plugin.statusLabel)
            SettingsFact(title: plugin.packageName, detail: [plugin.manifestJson?.author.map { "By \($0)" }, (plugin.manifestJson?.version ?? plugin.version).map { "Version \($0)" }].compactMap { $0 }.joined(separator: " · "))
            if let error = plugin.lastError, plugin.status == "error" { Text(error).foregroundStyle(GS.destructive).textSelection(.enabled) }
            SettingsSwitch(title: "On", isOn: plugin.isOn, runner: runner, warn: { on in
                on ? nil : SettingsWarning(title: "Turn \(plugin.title) off?", message: "Everything it adds stops at once, in every company. Agents that use its tools or environments cannot until it is on again. Its settings are kept.", confirm: "Turn it off")
            }) { on in
                try await client.setPlugin(id: plugin.id, on: on)
                await reload()
            }
        }
        ForEach(plugin.manifestJson?.localFolders ?? [], id: \.folderKey) { folder in
            PluginFolderForm(client: client, companyId: company, pluginId: plugin.id, folder: folder, saved: loaded.folders.first { $0.folderKey == folder.folderKey })
        }
        if plugin.drawsOwnSettings {
            SettingsSection("Settings") { Text("This plugin draws its own settings page, which only shows in a browser.").foregroundStyle(GS.mutedForeground) }
        } else if let schema = plugin.schema {
            PluginConfigForm(client: client, companyId: company, plugin: plugin, schema: schema, saved: loaded.config, secrets: loaded.secrets, runner: runner)
        } else if plugin.manifestJson?.environmentDrivers?.isEmpty == false {
            SettingsSection("Settings") {
                SettingsLink(value: .environments) { SettingsLabel(title: "Set it up in Environments", symbol: "server.rack") }
            }
        }
        SettingsSection {
            SettingsActionButton(title: "Remove \(plugin.title)", runner: runner, role: .destructive, question: "Remove \(plugin.title)?",
                                 message: "Uninstalls \(plugin.packageName) from this server for every company. Anything it adds stops at once. This cannot be undone.", sensitive: true) {
                try await client.removePlugin(id: plugin.id)
                dismiss()
            }
        }
    }
}

private struct PluginFolderForm: View {
    let client: GSAMClient
    let companyId: String
    let pluginId: String
    let folder: ServerPlugin.Manifest.Folder
    @State private var editor: SettingsEditor<String>
    @State private var status: PluginFolder?

    init(client: GSAMClient, companyId: String, pluginId: String, folder: ServerPlugin.Manifest.Folder, saved: PluginFolder?) {
        self.client = client
        self.companyId = companyId
        self.pluginId = pluginId
        self.folder = folder
        _editor = State(initialValue: SettingsEditor(saved?.path ?? ""))
        _status = State(initialValue: saved)
    }

    var body: some View {
        SettingsSection {
            SettingsExactField(title: "Folder on the server, as a full path", text: $editor.draft)
            SettingsSaveRow(editor: editor, valid: editor.draft.trimmingCharacters(in: .whitespaces).range(of: "^(/|[A-Za-z]:[\\\\/]|\\\\\\\\)", options: .regularExpression) != nil) { path in
                status = try await client.savePluginFolder(id: pluginId, companyId: companyId, folder, path: path)
            }
            if let status, status.path != nil {
                Text(status.healthy == true ? "The folder is ready." : (status.problems ?? []).map(\.message).joined(separator: " "))
                    .foregroundStyle(status.healthy == true ? GS.mutedForeground : GS.destructive)
            }
        } header: {
            Text(folder.displayName ?? folder.folderKey)
        } footer: {
            Text([folder.description, folder.access == "read" ? "It only reads this folder." : "It can read and change this folder."].compactMap { $0 }.joined(separator: " "))
        }
    }
}

private struct PluginConfigForm: View {
    let client: GSAMClient
    let companyId: String
    let plugin: ServerPlugin
    let schema: JSONValue
    let neverSaved: Bool
    let secrets: [CompanySecret]
    let runner: SettingsRunner
    @State private var editor: SettingsEditor<JSONFields>
    @State private var test: EnvironmentTest?

    init(client: GSAMClient, companyId: String, plugin: ServerPlugin, schema: JSONValue, saved: JSONFields?, secrets: [CompanySecret], runner: SettingsRunner) {
        self.client = client
        self.companyId = companyId
        self.plugin = plugin
        self.schema = schema
        neverSaved = saved == nil
        self.secrets = secrets
        self.runner = runner
        _editor = State(initialValue: SettingsEditor(SchemaField.defaults(schema).merging(saved ?? [:]) { $1 }))
    }

    var body: some View {
        let problem = SchemaField.problem(schema, editor.draft)
        SettingsSection {
            SchemaForm(schema: schema, values: $editor.draft, secrets: secrets)
            SettingsSaveRow(editor: editor, valid: problem == nil, needsEdit: !neverSaved) { try await client.savePluginConfig(id: plugin.id, companyId: companyId, $0) }
            if plugin.isOn, plugin.supportsConfigTest == true {
                SettingsActionButton(title: "Test these settings", runner: runner) {
                    test = nil
                    test = try await client.testPluginConfig(id: plugin.id, companyId: companyId, editor.draft)
                }
                .disabled(problem != nil)
                if let test { TestResult(test: test) }
            }
        } header: {
            Text("Settings")
        } footer: {
            Text(problem ?? "For the company you are in.")
        }
    }
}
