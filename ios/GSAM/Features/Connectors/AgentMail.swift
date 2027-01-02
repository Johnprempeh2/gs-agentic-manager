import Observation
import SwiftUI

// AgentMail: an email address of its own for an agent. Same endpoints as the
// website (`/email/…`). An address lets its agent send email with nobody
// asked first, so the app adds a rule that stops that before it makes one.

struct AgentInbox: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let connectionId: String
    let assignedAgentId: String
    var address: String? = nil
    /// `draft`, `active`, `paused`, `attention`, …
    var status: String
    /// `websocket` or `webhook`.
    var receiveMode: String? = nil
    var lastError: String? = nil
    var lastSyncAt: Date? = nil
}

/// What an AgentMail key reaches.
struct MailReach: Decodable, Equatable, Sendable {
    struct Scope: Decodable, Equatable, Sendable {
        var kind: String
        private enum CodingKeys: String, CodingKey { case kind = "scope_type" }
    }
    struct Inbox: Decodable, Equatable, Sendable {
        var address: String
        private enum CodingKeys: String, CodingKey { case address = "inbox_id" }
    }
    struct Domain: Decodable, Equatable, Sendable {
        var domain: String
        var status: String? = nil
    }
    var scope: Scope
    var inboxes: [Inbox] = []
    var domains: [Domain] = []

    /// A key for one inbox cannot make another.
    var onlyItsInbox: Bool { scope.kind == "inbox" }
    var usableDomains: [String] { ["agentmail.to"] + domains.filter { $0.status == "VERIFIED" && $0.domain != "agentmail.to" }.map(\.domain) }
}

/// The rule that stops an agent from sending email by itself. The server has
/// no "ask first" for email: a call is allowed or refused.
enum MailRule {
    static func selectors(agentId: String) -> [String: JSONValue] {
        ["agentId": .string(agentId), "providerType": .string("agentmail"), "toolNames": .strings(["email.send", "email.reply"])]
    }

    static func stops(_ agentId: String, in policies: [ConnectorPolicy]) -> Bool {
        policies.contains { rule in
            rule.policyType == "block" && rule.enabled != false && rule.selectors == selectors(agentId: agentId)
                && [nil, .null, .object([:])].contains(rule.conditions)
        }
    }

    static func name(_ agentId: String) -> String { "Email: \(agentId) does not send by itself" }

    static func body(agentId: String) -> [String: JSONValue] {
        [
            "name": .string(name(agentId)), "conditions": .null,
            "description": .string("This agent may not send email by itself. Write the answer in the task, so a person can check it and send it."),
            "policyType": .string("block"), "priority": .number(0), "enabled": .bool(true), "selectors": .object(selectors(agentId: agentId)),
        ]
    }
}

extension GSAMClient {
    func agentInboxes(companyId: String) async throws -> [AgentInbox] { try await send("GET", "/api/companies/\(companyId)/email/inboxes") }

    /// The key goes in this one request; the server checks it with AgentMail and keeps it.
    func connectMailAccount(companyId: String, apiKey: String, personal: Bool, key: UUID) async throws -> Connector {
        let body: [String: JSONValue] = ["apiKey": .string(apiKey), "grantKind": .string(personal ? "user" : "organization"),
                                         "allAgents": .bool(false), "agentIds": .strings([]), "idempotencyKey": .string(key.uuidString.lowercased())]
        return try await send("POST", "/api/companies/\(companyId)/email/connections", rawBody: try JSONEncoder().encode(body))
    }

    func mailReach(companyId: String, accountId: String) async throws -> MailReach {
        try await send("POST", "/api/companies/\(companyId)/email/connections/\(accountId)/inspect")
    }

    func makeInbox(companyId: String, _ body: [String: JSONValue]) async throws -> AgentInbox {
        try await send("POST", "/api/companies/\(companyId)/email/inboxes", rawBody: try JSONEncoder().encode(body))
    }

    /// `pause`, `resume` or `remove`.
    @discardableResult
    func inboxAction(id: String, _ action: String) async throws -> AgentInbox {
        try await send("POST", "/api/email/inboxes/\(id)/control", body: ["action": action])
    }

    func reconnectInbox(id: String, apiKey: String, receiveMode: String) async throws {
        let _: Ignored = try await send("POST", "/api/email/inboxes/\(id)/reconnect", body: ["apiKey": apiKey, "receiveMode": receiveMode])
    }

    /// Adds the rule unless it is there already. One that was turned off or changed is put back: its name is taken.
    func stopSendingAlone(companyId: String, agentId: String) async throws {
        let rules = try await connectorPolicies(companyId: companyId)
        guard !MailRule.stops(agentId, in: rules) else { return }
        let old = rules.first { $0.name == MailRule.name(agentId) }?.id
        let _: Ignored = try await send(old == nil ? "POST" : "PATCH", "/api/companies/\(companyId)/tools/policies\(old.map { "/\($0)" } ?? "")", rawBody: try JSONEncoder().encode(MailRule.body(agentId: agentId)))
    }

    /// Turns off every rule that stops this agent, and no other rule.
    func letSendAlone(companyId: String, agentId: String) async throws {
        for rule in try await connectorPolicies(companyId: companyId) where MailRule.stops(agentId, in: [rule]) {
            guard let id = rule.id else { continue }
            let _: Ignored = try await send("PATCH", "/api/companies/\(companyId)/tools/policies/\(id)", rawBody: try JSONEncoder().encode(["enabled": false]))
        }
    }
}

/// Giving an agent an address: the AgentMail key, then which address, whose.
@MainActor
@Observable
final class AgentMailModel {
    enum Stage: Equatable, Sendable { case key, address, done }

    let client: GSAMClient
    let companyId: String
    private(set) var accounts: [Connector]
    private(set) var account: Connector?
    private(set) var reach: MailReach?
    private(set) var made: AgentInbox?
    /// Started before and not finished: the server continues it by its id.
    private(set) var draft: AgentInbox?
    private(set) var working = false
    var error: String?

    var apiKey = ""
    var personal = false
    var agentId: String?
    /// An address AgentMail already has; empty makes a new one.
    var existingAddress = ""
    var username = ""
    var domain = "agentmail.to"
    var receiveMode = "websocket"

    private let accountKey = UUID()
    /// One per agent, as the server ties the request to its agent.
    private var inboxKeys: [String: UUID] = [:]

    init(accounts: [Connector], account: Connector? = nil, draft: AgentInbox? = nil, client: GSAMClient, companyId: String) {
        self.accounts = accounts
        self.account = account
        self.draft = draft
        self.client = client
        self.companyId = companyId
        agentId = draft?.assignedAgentId
        existingAddress = draft?.address ?? ""
    }

    var stage: Stage { made != nil ? .done : account == nil ? .key : .address }

    var address: String { existingAddress.isEmpty ? "\(username.tidy)@\(domain)" : existingAddress }

    var problem: String? {
        guard reach != nil else { return "AgentMail has not answered yet." }
        if agentId == nil { return "Choose the agent." }
        guard existingAddress.isEmpty else { return nil }
        if reach?.onlyItsInbox == true { return "This key works for one inbox only. Choose it above." }
        return username.tidy.wholeMatch(of: /[a-z0-9][a-z0-9._-]{0,63}/) == nil
            ? "The part before the @ takes lowercase letters, numbers, dots, hyphens and underscores." : nil
    }

    static func username(for agent: String) -> String {
        let plain = agent.folding(options: .diacriticInsensitive, locale: nil).lowercased()
            .replacingOccurrences(of: "[^a-z0-9._-]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-._"))
        return String(plain.prefix(64))
    }

    func choose(_ agent: Agent) {
        // A name someone typed stays.
        if username.isEmpty || username == suggested { username = Self.username(for: agent.name) }
        suggested = Self.username(for: agent.name)
        agentId = agent.id
    }
    private var suggested = ""

    func connect() async {
        let key = apiKey.tidy
        guard !key.isEmpty, !working else { return }
        apiKey = ""
        await run(hiding: [key]) { [self] in
            account = try await client.connectMailAccount(companyId: companyId, apiKey: key, personal: personal, key: accountKey)
        }
        await inspect()
    }

    func use(_ account: Connector) async {
        self.account = account
        await inspect()
    }

    func inspect() async {
        guard let account, reach == nil else { return }
        await run { [self] in
            let reach = try await client.mailReach(companyId: companyId, accountId: account.id)
            self.reach = reach
            if reach.onlyItsInbox, existingAddress.isEmpty { existingAddress = reach.inboxes.first?.address ?? "" }
        }
    }

    func make() async {
        guard problem == nil, !working, let agentId, let account else { return }
        let key = draft?.id ?? inboxKeys[agentId, default: UUID()].uuidString.lowercased()
        if draft == nil { inboxKeys[agentId] = UUID(uuidString: key) }
        var body: [String: JSONValue] = ["assignedAgentId": .string(agentId), "credentialConnectionId": .string(account.id),
                                         "receiveMode": .string(receiveMode), "idempotencyKey": .string(key)]
        if existingAddress.isEmpty {
            body["username"] = .string(username.tidy)
            body["domain"] = .string(domain)
        } else {
            body["inboxId"] = .string(existingAddress)
        }
        await run { [self] in
            // First the rule: without it there is no address.
            try await client.stopSendingAlone(companyId: companyId, agentId: agentId)
            made = try await client.makeInbox(companyId: companyId, body)
        }
    }

    private func run(hiding secrets: [String] = [], _ body: () async throws -> Void) async {
        working = true
        error = nil
        defer { working = false }
        do { try await body() } catch { self.error = ConnectorProblem.text(error, hiding: secrets) }
    }
}

struct AgentMailSetup: View {
    @State var model: AgentMailModel
    let agents: [Agent]
    let close: () -> Void
    @State private var showsMore = false
    @State private var runtimes: [String: AgentRuntime] = [:]

    var body: some View {
        Group {
            switch model.stage {
            case .key: key
            case .address: address
            case .done: done
            }
            if let error = model.error {
                SettingsSection {
                    Label { Text(error) } icon: { Image(systemName: "exclamationmark.triangle.fill") }.foregroundStyle(GS.destructive)
                    if model.stage == .address, model.reach == nil { Button("Ask AgentMail again") { Task { await model.inspect() } } }
                }
            }
        }
        .task { await model.inspect() }
        .task {
            guard let all = try? await model.client.agentRuntimes(companyId: model.companyId) else { return }
            runtimes = Dictionary(all.map { ($0.id, $0) }) { first, _ in first }
        }
    }

    @ViewBuilder
    private var key: some View {
        if !model.accounts.isEmpty {
            SettingsSection("Use a key you added before") {
                ForEach(model.accounts) { account in
                    Button { Task { await model.use(account) } } label: {
                        SettingsChevron { SettingsLabel(title: account.name, symbol: "key", subtitle: account.isPersonal ? "Only yours" : account.detail) }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        SettingsSection {
            ProviderLink(title: "Open AgentMail", address: "https://console.agentmail.to")
            NamedField(label: "AgentMail API key") { SecureField("am_…", text: $model.apiKey) }
            GSPicker("Whose key", selection: $model.personal, options: [.init(false, "The company's"), .init(true, "Only mine")])
        } header: { Text("Add a key") } footer: {
            Text("Sent once to your GSAM server, which keeps it in its vault. \(model.personal ? "Only you can make addresses with it." : "Every manager here can make addresses with it.")")
        }
        SettingsSection { main("Continue", busy: "Checking with AgentMail…", enabled: !model.apiKey.tidy.isEmpty) { await model.connect() } }
    }

    @ViewBuilder
    private var address: some View {
        if let reach = model.reach {
            SettingsSection {
                // The server ties an unfinished one to its agent.
                ForEach(agents.filter { model.draft == nil ? !["terminated", "pending_approval"].contains($0.status ?? "") : $0.id == model.draft?.assignedAgentId }) { agent in
                    ChoiceRow(title: agent.name, subtitle: agent.title, chosen: model.agentId == agent.id) { model.choose(agent) }
                }
            } header: { Text("Whose address is it?") } footer: { Text("One address belongs to one agent, and that cannot be changed later.") }
            SettingsSection("Address") {
                if model.draft?.address == nil {
                    if !reach.onlyItsInbox { ChoiceRow(title: "Make a new one", chosen: model.existingAddress.isEmpty) { model.existingAddress = "" } }
                    ForEach(reach.inboxes, id: \.address) { inbox in
                        ChoiceRow(title: inbox.address, subtitle: "Already in AgentMail", chosen: model.existingAddress == inbox.address) { model.existingAddress = inbox.address }
                    }
                }
                if model.existingAddress.isEmpty {
                    NamedField(label: "Before the @") { TextField("support", text: $model.username) }
                    SettingsPicker("After the @", selection: $model.domain) { ForEach(reach.usableDomains, id: \.self) { Text($0).tag($0) } }
                }
                Toggle("More options", isOn: $showsMore)
                if showsMore {
                    SettingsPicker("How mail arrives", selection: $model.receiveMode) {
                        Text("Live connection").tag("websocket")
                        Text("Webhook").tag("webhook")
                    }
                    Text("Not sure? Keep Live connection: it works everywhere. Webhook needs a server with its own public web address (https).").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
            }
            MailSafety()
            if let chosen = model.agentId.flatMap({ runtimes[$0] }), !chosen.isGuarded { UnguardedAgent() }
            SettingsSection {
                main("Give them this address", busy: "Setting it up…", enabled: model.problem == nil) { await model.make() }
            } footer: {
                if let problem = model.problem { Text(problem) } else {
                    Text("Email to \(model.address) reaches \(agents.first { $0.id == model.agentId }?.name ?? "the agent"). GSAM first adds a rule so they cannot send email without a person.")
                }
            }
        } else if model.working {
            ProgressView().frame(maxWidth: .infinity)
        }
    }

    private var done: some View {
        SettingsSection {
            Label("\(model.made?.address ?? model.address) is ready", systemImage: "checkmark.circle.fill").font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
            CopyRow(title: "Address", value: model.made?.address ?? model.address)
            Text("Email to it becomes a task. The agent writes its answer in the task and does not send it.")
            Button("Done", action: close).font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
        }
        .accessibilityElement(children: .contain)
    }

    private func main(_ title: String, busy: String, enabled: Bool, _ action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            HStack(spacing: GS.Space.s) {
                if model.working { ProgressView().tint(GS.primaryForeground) }
                Text(model.working ? busy : title)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(GSPrimaryButtonStyle())
        .disabled(!enabled || model.working)
    }
}

/// One of several choices, ticked when it is the one.
struct ChoiceRow: View {
    let title: String
    var subtitle: String?
    let chosen: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: GS.Space.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(GS.foreground)
                    if let subtitle { Text(subtitle).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle").foregroundStyle(chosen ? GS.primary : GS.mutedForeground)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

/// Strangers' words reach this agent, and it was not set up for that.
struct UnguardedAgent: View {
    var body: some View {
        SettingsSection {
            Label { Text("This agent has its full access") } icon: { Image(systemName: "exclamationmark.shield").foregroundStyle(GS.status("todo")) }
            Text("People you do not know can write to it. An agent with the low-trust review preset is safer here. Presets are under the agent's permissions.")
                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
    }
}

private struct MailSafety: View {
    var body: some View {
        SettingsSection {
            Label { Text("Anyone can write to this address").font(GS.font(.body, .semibold)) } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(GS.status("todo")) }
            Text("Their email can start tasks and agent work. Make a list of allowed senders in AgentMail to limit who. AgentMail keeps separate lists for new mail and replies, and GSAM does not check them.")
                .font(GS.font(.subheadline))
            ProviderLink(title: "How to allow only some senders", address: "https://docs.agentmail.to/knowledge-base/allowlists-blocklists")
        }
    }
}

/// An address that exists: pause it, a new key, and whether its agent may send alone.
@MainActor
@Observable
final class AgentInboxModel {
    private(set) var inbox: AgentInbox?
    /// Nil until the rules were read.
    private(set) var sendsAlone: Bool?
    private(set) var working = false
    var error: String?
    var apiKey = ""
    let connectionId: String
    let client: GSAMClient
    let companyId: String

    init(connectionId: String, client: GSAMClient, companyId: String) {
        self.connectionId = connectionId
        self.client = client
        self.companyId = companyId
    }

    func load() async {
        do { inbox = try await client.agentInboxes(companyId: companyId).first { $0.connectionId == connectionId } } catch {
            self.error = ConnectorProblem.text(error)
        }
        if let inbox, let rules = try? await client.connectorPolicies(companyId: companyId) { sendsAlone = !MailRule.stops(inbox.assignedAgentId, in: rules) }
    }

    func setPaused(_ paused: Bool) async { await run { _ = try await $0.inboxAction(id: $1.id, paused ? "pause" : "resume") } }

    func stopSendingAlone() async {
        await run { [companyId] in try await $0.stopSendingAlone(companyId: companyId, agentId: $1.assignedAgentId) }
    }

    func letSendAlone() async {
        await run { [companyId] in try await $0.letSendAlone(companyId: companyId, agentId: $1.assignedAgentId) }
    }

    func reconnect() async {
        let key = apiKey.tidy
        guard !key.isEmpty else { return }
        apiKey = ""
        await run(hiding: [key]) { try await $0.reconnectInbox(id: $1.id, apiKey: key, receiveMode: $1.receiveMode ?? "websocket") }
    }

    private func run(hiding secrets: [String] = [], _ body: (GSAMClient, AgentInbox) async throws -> Void) async {
        guard let inbox, !working else { return }
        working = true
        error = nil
        defer { working = false }
        var problem: String?
        do { try await body(client, inbox) } catch { problem = ConnectorProblem.text(error, hiding: secrets) }
        await load()
        if let problem { error = problem }
    }
}

struct AgentInboxSettings: View {
    @State var model: AgentInboxModel
    let agentNames: [String: String]
    let canChange: Bool
    let changed: () -> Void
    @State private var replacing = false
    @State private var asksToLift = false

    private var agentName: String { model.inbox.flatMap { agentNames[$0.assignedAgentId] } ?? "The agent" }

    var body: some View {
        Group {
            SettingsSection {
                if let inbox = model.inbox {
                    if let address = inbox.address { CopyRow(title: "\(agentName)'s address", value: address) }
                    if let error = inbox.lastError { Text(error).foregroundStyle(GS.destructive) }
                    if canChange {
                        Toggle(isOn: Binding(get: { inbox.status == "active" }, set: { on in Task { await model.setPaused(!on); changed() } })) {
                            SettingsLabel(title: "It takes email", symbol: "power", subtitle: inbox.lastSyncAt.map { "Checked \($0.formatted(.relative(presentation: .named)))" })
                        }
                        Toggle("Use a new key", isOn: $replacing)
                        if replacing {
                            NamedField(label: "AgentMail API key") { SecureField("am_…", text: $model.apiKey) }
                            Button("Save and check") { Task { await model.reconnect(); if model.error == nil { replacing = false }; changed() } }
                                .foregroundStyle(model.apiKey.tidy.isEmpty ? GS.mutedForeground : GS.primary)
                                .disabled(model.apiKey.tidy.isEmpty)
                        }
                    }
                } else if model.error == nil {
                    ProgressView().frame(maxWidth: .infinity)
                }
            } footer: {
                if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
            }
            if let alone = model.sendsAlone {
                SettingsSection {
                    if alone {
                        Label { Text("\(agentName) can send email from this address without asking anyone").font(GS.font(.body, .semibold)) } icon: {
                            Image(systemName: "exclamationmark.triangle").foregroundStyle(GS.status("todo"))
                        }
                        if canChange {
                            Button { Task { await model.stopSendingAlone() } } label: {
                                SettingsLabel(title: "Stop them sending alone", symbol: "hand.raised", subtitle: "They write answers in the task instead")
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        Label("\(agentName) cannot send email alone", systemImage: "hand.raised")
                        Text("They write the answer in the task. You check it and send it from the task, with Reply by email.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                        if canChange {
                            Button { asksToLift = true } label: { SettingsLabel(title: "Let them send alone", symbol: "paperplane") }
                                .buttonStyle(.plain)
                                .confirmationDialog("Let \(agentName) send email alone?", isPresented: $asksToLift, titleVisibility: .visible) {
                                    Button("Let them send") { Task { await model.letSendAlone() } }
                                } message: {
                                    Text("\(agentName) can then email anyone from this address, and nobody checks it first. You can stop this here at any time.")
                                }
                        }
                    }
                } header: { Text("Sending") }
            }
            MailSafety()
        }
        .disabled(model.working)
        .foregroundStyle(GS.foreground)
        .task { await model.load() }
    }
}
