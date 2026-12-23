import SwiftUI
import UniformTypeIdentifiers

// What only the GitHub and iMessage bots have: GitHub's checks, key file and
// review rules, and Photon's numbers.

struct GitHubChecks: Decodable, Equatable, Sendable {
    struct Check: Decodable, Equatable, Identifiable, Sendable {
        let key: String
        let label: String
        let ok: Bool
        var detail: String = ""
        var id: String { key }
    }
    var ready: Bool
    var checks: [Check]
}

/// The bot's rules. Kept as the server sent them, so saving one never drops
/// what the app does not show.
struct GitHubRulesRecord: Decodable, Equatable, Sendable {
    var revision: Int
    var configuration: [String: JSONValue]

    var defaults: [String: JSONValue] {
        get { if case let .object(values)? = configuration["defaults"] { values } else { [:] } }
        set { configuration["defaults"] = .object(newValue) }
    }

    subscript(text key: String) -> String {
        get { defaults[key]?.fieldText ?? "" }
        set { defaults[key] = .string(newValue) }
    }

    subscript(on key: String) -> Bool {
        get { defaults[key] == .bool(true) }
        set { defaults[key] = .bool(newValue) }
    }

    subscript(list key: String) -> [String] {
        get { if case let .array(values)? = defaults[key] { values.compactMap(\.fieldText) } else { [] } }
        set { defaults[key] = .strings(newValue) }
    }
}

struct PhotonProject: Decodable, Equatable, Sendable {
    struct Line: Decodable, Equatable, Identifiable, Sendable {
        let lineId: String
        let phoneNumber: String
        var eligible: Bool = false
        var unavailableReason: String? = nil
        var id: String { lineId }
    }
    let projectId: String
    /// `shared` or `dedicated`.
    let allocation: String
    var eligible: Bool = false
    var lines: [Line] = []
}

/// What an agent runs on, from the same list as its name.
struct AgentRuntime: Decodable, Equatable, Sendable {
    struct Permissions: Decodable, Equatable, Sendable { var trustPreset: String? = nil }
    let id: String
    var adapterType: String? = nil
    var permissions: Permissions? = nil

    /// The server gives GitHub's tools to these only.
    var worksOnGitHub: Bool { ["paperclip_runner", "codex_local"].contains(adapterType) }
    /// Made to read what strangers write.
    var isGuarded: Bool { permissions?.trustPreset == "low_trust_review" }
}

extension GSAMClient {
    func agentRuntimes(companyId: String) async throws -> [AgentRuntime] { try await send("GET", "/api/companies/\(companyId)/agents") }

    func chatWebhookSecret(botId: String) async throws -> String {
        struct Answer: Decodable { let webhookSecret: String }
        let answer: Answer = try await send("POST", "/api/chat-endpoints/\(botId)/setup-secret")
        return answer.webhookSecret
    }

    /// The keys go in this one request; the server checks them with GitHub and keeps them.
    func connectGitHubApp(botId: String, _ keys: [String: String]) async throws -> ChatBot {
        try await send("POST", "/api/chat-endpoints/\(botId)/github/app", body: keys)
    }

    func gitHubRepositories(botId: String) async throws -> [ChatRoom] { try await send("POST", "/api/chat-endpoints/\(botId)/github/repositories/refresh") }

    func checkGitHubBot(id: String) async throws -> GitHubChecks { try await send("POST", "/api/chat-endpoints/\(id)/github/verify") }

    func gitHubRules(botId: String) async throws -> GitHubRulesRecord { try await send("GET", "/api/chat-endpoints/\(botId)/github/configuration") }

    /// Refused when someone else saved meanwhile.
    func saveGitHubRules(botId: String, _ rules: GitHubRulesRecord) async throws -> GitHubRulesRecord {
        let body: [String: JSONValue] = ["expectedRevision": .number(Double(rules.revision)), "configuration": .object(rules.configuration)]
        return try await send("PUT", "/api/chat-endpoints/\(botId)/github/configuration", rawBody: try JSONEncoder().encode(body))
    }

    func photonProject(botId: String, projectId: String, secret: String) async throws -> PhotonProject {
        try await send("POST", "/api/chat-endpoints/\(botId)/photon/inspect", body: ["projectId": projectId, "projectSecret": secret])
    }

    func connectPhoton(botId: String, project: PhotonProject, line: PhotonProject.Line?, secret: String) async throws -> ChatBot {
        var photon: [String: JSONValue] = ["allocation": .string(project.allocation), "projectId": .string(project.projectId)]
        if project.allocation != "shared" { photon["lineId"] = line.map { .string($0.lineId) } }
        let body: [String: JSONValue] = ["action": .string("configure"), "credentials": .object(["projectSecret": .string(secret)]), "photon": .object(photon)]
        return try await send("POST", "/api/chat-endpoints/\(botId)/setup", rawBody: try JSONEncoder().encode(body))
    }
}

/// Making the App on GitHub and giving the server its keys.
struct GitHubAppForm: View {
    @Bindable var model: ChatBotModel
    @State private var name = ""
    @State private var organization = ""

    var body: some View {
        SettingsSection {
            if let secret = model.values["webhookSecret"], !secret.isEmpty {
                CopyRow(title: "Webhook secret", value: secret, secret: true)
            } else {
                Button { Task { await model.makeWebhookSecret() } } label: {
                    SettingsLabel(title: "Make the webhook secret", symbol: "key", subtitle: "GitHub signs its messages with it")
                }
                .buttonStyle(.plain)
                .disabled(model.working)
            }
        } header: { Text("1. A secret for GitHub") } footer: {
            Text("Shown until you tap Connect. If you leave this page or GitHub refuses the keys, make a new one and paste that into the App on GitHub.")
        }
        // On the first section: the later ones appear only when scrolled to.
        .onAppear { if name.isEmpty { name = String("\(model.bot?.agentName ?? "Agent") agent \(model.bot?.id.prefix(4) ?? "")".prefix(34)) } }
        SettingsSection {
            NamedField(label: "App name") { TextField("Nobody else on GitHub may have it", text: $name) }
            NamedField(label: "GitHub organisation (optional)") { TextField("Blank for your own account", text: $organization) }
            StepList(steps: ChatGuide.of("github").steps)
            if let page = ChatGuide.gitHubRegistration(name: name.tidy, organization: organization, webhook: model.bot?.setup?.webhookUrl ?? "") {
                ProviderLink(title: "Create the App on GitHub", address: page)
            } else { Text("An organisation's name has only letters, numbers and hyphens.").foregroundStyle(GS.mutedForeground) }
        } header: { Text("2. Create the App") }
        SettingsSection {
            ForEach(model.fields.filter { $0.key != "privateKey" }, id: \.key) { ConnectorField(field: $0, text: $model.values[text: $0.key]) }
            KeyFileField(text: $model.values[text: "privateKey"])
        } header: { Text("3. Paste what it gives you") } footer: {
            Text("Sent once to your GSAM server, which keeps it in its vault. Never saved by this app. Delete the .pem file from this device after.")
        }
        SettingsSection {
            Button { Task { await model.connect() } } label: {
                HStack(spacing: GS.Space.s) {
                    if model.working { ProgressView().tint(GS.primaryForeground) }
                    Text(model.working ? "Checking with GitHub…" : "Connect")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(model.problem != nil || model.working)
        } footer: { if model.error == nil, let problem = model.problem { Text(problem) } }
    }
}

/// A private key, from its file or the clipboard. Its text never shows.
struct KeyFileField: View {
    @Binding var text: String
    var saved = false
    @State private var choosing = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            Text("Private key").font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground)
            if text.isEmpty {
                if saved { Text("Leave it to keep the saved one").foregroundStyle(GS.mutedForeground) }
            } else {
                Label("Key added", systemImage: "checkmark.circle.fill").foregroundStyle(GS.primary)
            }
            GSAdaptiveStack(spacing: GS.Space.l) {
                Button("Choose the .pem file", systemImage: "doc") { choosing = true }
                PasteButton(payloadType: String.self) { texts in
                    let pasted = texts.first ?? ""
                    Task { @MainActor in text = pasted; problem = nil }
                }
                .labelStyle(.titleAndIcon)
                if !text.isEmpty { Button("Clear", role: .destructive) { text = "" } }
            }
            .buttonStyle(.borderless)
            .foregroundStyle(GS.primary)
            if let problem { Text(problem).font(GS.font(.caption)).foregroundStyle(GS.destructive) }
        }
        .fileImporter(isPresented: $choosing, allowedContentTypes: [.item]) { result in
            guard case let .success(url) = result else { return }
            let opened = url.startAccessingSecurityScopedResource()
            defer { if opened { url.stopAccessingSecurityScopedResource() } }
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? .max
            guard size <= 32_000, let read = try? String(contentsOf: url, encoding: .utf8) else {
                problem = "That file is not a private key."
                return
            }
            text = read
            problem = nil
        }
    }
}

/// When the bot reviews by itself and what it may write.
struct GitHubRules: View {
    let model: ChatBotModel
    let canChange: Bool
    @State private var saved: GitHubRulesRecord?
    @State private var rules: GitHubRulesRecord?
    @State private var working = false
    @State private var showsFilters = false
    @State private var error: String?

    private static let events = [("opened", "New pull requests"), ("synchronize", "New commits"), ("reopened", "Reopened"), ("ready_for_review", "Ready for review")]
    private static let filters = [
        ("includeAuthors", "Only these authors", "Blank for any."), ("excludeAuthors", "Never these authors", ""),
        ("targetBranches", "Only these branches", "Blank for all. * and ** work."), ("excludedBranches", "Never these branches", ""),
        ("requiredLabels", "Only with these labels", "All of them must be there."), ("excludedLabels", "Never with these labels", ""),
        ("ignoredPaths", "Files to leave out", "Also when someone asks. * and ** work."),
    ]

    var body: some View {
        Group {
            if let rules {
                let policy = Binding(get: { self.rules ?? rules }, set: { self.rules = $0 })
                SettingsSection {
                    SettingsPicker("Reviews by itself", selection: policy[text: "invocation"]) {
                        Text("Only when mentioned").tag("mentions_only")
                        Text("Linked people's pull requests").tag("linked_authors")
                        Text("Allowed authors' pull requests").tag("allowed_authors")
                    }
                    if rules[text: "invocation"] != "mentions_only" {
                        ForEach(Self.events, id: \.0) { event, name in
                            Toggle(name, isOn: Binding(get: { rules[list: "events"].contains(event) }, set: { on in
                                self.rules?[list: "events"].removeAll { $0 == event }
                                if on { self.rules?[list: "events"].append(event) }
                            }))
                        }
                        Toggle("Drafts too", isOn: policy[on: "reviewDrafts"])
                    }
                    saveRow
                } header: { Text("When it reviews") }
                SettingsSection {
                    Toggle("A summary", isOn: policy[on: "publishSummary"])
                    Toggle("Comments on lines", isOn: policy[on: "publishInline"])
                    SettingsPicker("Comments from", selection: policy[text: "minimumCommentSeverity"]) {
                        Text("Info").tag("info")
                        Text("Warning").tag("warning")
                        Text("Error").tag("error")
                    }
                    Toggle("Formal approvals", isOn: policy[on: "allowApprove"])
                    Toggle("Formal requests for changes", isOn: policy[on: "allowRequestChanges"])
                    SettingsPicker("Pull request check", selection: Binding(get: { rules[text: "ratingThreshold"] }, set: { self.rules?.defaults["ratingThreshold"] = Double($0).map(JSONValue.number) ?? .null })) {
                        Text("Report only").tag("")
                        ForEach([5, 4, 3, 2, 1], id: \.self) { Text("Needs \($0) of 5").tag("\($0)") }
                    }
                    saveRow
                } header: { Text("What it may write") }
                SettingsSection {
                    TextField("For example: look at security first", text: policy[text: "instructions"], axis: .vertical).lineLimit(2 ... 10)
                    Toggle("Filters", isOn: $showsFilters)
                    if showsFilters {
                        ForEach(Self.filters, id: \.0) { key, name, help in
                            NamedField(label: name) {
                                TextField("One per line", text: Binding(get: { rules[list: key].joined(separator: "\n") }, set: { self.rules?[list: key] = $0.components(separatedBy: "\n") }), axis: .vertical)
                            }
                            if !help.isEmpty { Text(help).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                        }
                    }
                    saveRow
                } header: { Text("How it reviews") } footer: {
                    if let error { Text(error).foregroundStyle(GS.destructive) }
                    else { Text("Rules for one repository, words for each event, and guests are kept as they were set on the website.") }
                }
            } else {
                // Something must show, or the load below never starts.
                SettingsSection { if let error { Text(error).foregroundStyle(GS.mutedForeground) } else { ProgressView().frame(maxWidth: .infinity) } }
            }
        }
        .disabled(!canChange || working)
        .task { await load() }
    }

    /// Under each part, so a change is never left unsaved out of sight.
    @ViewBuilder
    private var saveRow: some View {
        if let rules, rules != saved {
            Button(working ? "Saving…" : "Save these rules") { Task { await save() } }.foregroundStyle(GS.primary).disabled(working || rules[text: "instructions"].count > 24_000)
        }
    }

    private func load() async {
        guard let bot = model.bot, rules == nil else { return }
        do {
            saved = try await model.client.gitHubRules(botId: bot.id)
            rules = saved
        } catch { self.error = ConnectorProblem.text(error) }
    }

    private func save() async {
        guard let bot = model.bot, var sent = rules else { return }
        for (key, _, _) in Self.filters { sent[list: key] = sent[list: key].map(\.tidy).filter { !$0.isEmpty } }
        working = true
        error = nil
        defer { working = false }
        do {
            saved = try await model.client.saveGitHubRules(botId: bot.id, sent)
            rules = saved
        } catch { self.error = ConnectorProblem.text(error) }
    }
}
