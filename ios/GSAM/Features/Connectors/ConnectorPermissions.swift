import Observation
import SwiftUI

// Which agents may use a connector and what they may do with it: the
// website's Permissions tab. A save replaces everything at once
// (`tools/apps/:id/finish`), so nothing here may be edited until all of the
// current state has been read.

/// One thing an app can do (`ToolCatalogEntry`).
struct ConnectorAction: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let toolName: String
    var title: String? = nil
    var description: String? = nil
    var isReadOnly: Bool? = nil
    var isDestructive: Bool? = nil
    /// `active`, `quarantined` (new, waiting for a yes) or `disabled`.
    var status: String? = nil

    var label: String { title ?? toolName.replacingOccurrences(of: "_", with: " ").capitalizedFirst }
}

private extension String {
    var capitalizedFirst: String { prefix(1).uppercased() + dropFirst() }
}

struct ConnectorProfile: Decodable, Sendable {
    struct Entry: Decodable, Sendable {
        var effect: String? = nil
        var catalogEntryId: String? = nil
    }
    var profileKey: String? = nil
    var entries: [Entry]? = nil
    var bindings: [ConnectorInstalls.Install]? = nil
}

struct ConnectorPolicy: Decodable, Sendable {
    /// Never fails the list: other policies keep other things in their config.
    struct Config: Decodable, Sendable {
        var source: String?
        var connectionId: String?
        var catalogEntryId: String?
        private enum Keys: String, CodingKey { case source, connectionId, catalogEntryId }
        init(from decoder: Decoder) throws {
            guard let values = try? decoder.container(keyedBy: Keys.self) else { return }
            source = try? values.decode(String.self, forKey: .source)
            connectionId = try? values.decode(String.self, forKey: .connectionId)
            catalogEntryId = try? values.decode(String.self, forKey: .catalogEntryId)
        }
    }
    var id: String? = nil
    var name: String? = nil
    var policyType: String? = nil
    var enabled: Bool? = nil
    var config: Config? = nil
    var selectors: [String: JSONValue]? = nil
    var conditions: JSONValue? = nil
}

extension GSAMClient {
    func connectorActions(id: String) async throws -> [ConnectorAction] {
        struct Answer: Decodable { let catalog: [ConnectorAction] }
        let answer: Answer = try await send("GET", "/api/tool-connections/\(id)/catalog")
        return answer.catalog
    }

    func connectorProfiles(companyId: String) async throws -> [ConnectorProfile] {
        struct Answer: Decodable { let profiles: [ConnectorProfile] }
        let answer: Answer = try await send("GET", "/api/companies/\(companyId)/tools/profiles")
        return answer.profiles
    }

    func connectorPolicies(companyId: String) async throws -> [ConnectorPolicy] {
        struct Answer: Decodable { let policies: [ConnectorPolicy] }
        let answer: Answer = try await send("GET", "/api/companies/\(companyId)/tools/policies")
        return answer.policies
    }

    /// Asks the provider again what the app can do.
    func refreshConnectorActions(id: String) async throws {
        let _: Ignored = try await send("POST", "/api/tool-connections/\(id)/catalog/refresh")
    }

    func agentAccess(companyId: String) async throws -> AgentAccessList {
        try await send("GET", "/api/companies/\(companyId)/tools/agent-access")
    }
}

@MainActor
@Observable
final class ConnectorPermissionsModel {
    enum Mode: String, CaseIterable, Sendable {
        case off, ask, allowed
        var label: String {
            switch self {
            case .off: "Off"
            case .ask: "Ask first"
            case .allowed: "Allowed"
            }
        }
        var symbol: String {
            switch self {
            case .off: "nosign"
            case .ask: "hand.raised"
            case .allowed: "checkmark"
            }
        }
    }

    struct Snapshot: Equatable {
        var enabled: Set<String> = []
        var askFirst: Set<String> = []
        var access = ConnectorAccess(agentIds: [])
        var installs: [ConnectorInstalls.Install] = []
    }

    private(set) var connector: Connector
    private(set) var actions: LoadState<[ConnectorAction]> = .loading
    private(set) var state = Snapshot()
    private(set) var agents: [Agent] = []
    private(set) var can: ConnectorGrants.Can?
    private(set) var saving = false
    var error: String?
    let client: GSAMClient
    let companyId: String

    init(connector: Connector, client: GSAMClient, companyId: String) {
        self.connector = connector
        self.client = client
        self.companyId = companyId
    }

    var all: [ConnectorAction] { if case let .loaded(all) = actions { all.filter { $0.status != "disabled" } } else { [] } }
    var new: [ConnectorAction] { all.filter { $0.status == "quarantined" } }
    var reading: [ConnectorAction] { all.filter { $0.status != "quarantined" && $0.isReadOnly == true } }
    var changing: [ConnectorAction] { all.filter { $0.status != "quarantined" && $0.isReadOnly != true } }

    /// The server's own answer, and only for one that is on: a save also
    /// turns a connector on, which must not happen behind a pause.
    var editable: Bool { can?.canConfigure == true && connector.state != .off && !connector.isDraft && !saving }
    var editableAgents: Set<String>? { can?.editableAgentIds.map(Set.init) }
    /// Why it cannot be changed; nil when it can.
    var locked: String? {
        guard case .loaded = actions else { return nil }
        if can?.canConfigure != true { return "Only people who manage this connector can change this." }
        if connector.isDraft { return "Finish setting it up first." }
        if connector.state == .off { return "It is paused. Turn it on again to change this." }
        return nil
    }

    func mode(_ action: ConnectorAction) -> Mode {
        !state.enabled.contains(action.id) ? .off : state.askFirst.contains(action.id) ? .ask : .allowed
    }

    func load() async {
        do {
            async let connector = client.connector(id: connector.id)
            async let grants = client.connectorGrants(id: self.connector.id)
            async let installs = client.connectorInstalls(id: self.connector.id)
            async let agents = client.agents(companyId: companyId)
            self.connector = try await connector
            can = try await grants.capabilities
            self.agents = try await agents.filter { $0.status != "terminated" }
            var next = Snapshot()
            next.installs = try await installs.installs
            // An AI login has agents but no actions.
            guard !self.connector.isAI else {
                next.access = Self.access(profile: nil, installs: next.installs)
                state = next
                actions = .loaded([])
                return
            }
            async let actions = client.connectorActions(id: self.connector.id)
            async let profiles = client.connectorProfiles(companyId: companyId)
            async let policies = client.connectorPolicies(companyId: companyId)
            let id = self.connector.id
            let profile = try await profiles.first { $0.profileKey == "app:\(id)" }
            next.enabled = Set((profile?.entries ?? []).filter { $0.effect == "include" }.compactMap(\.catalogEntryId))
            next.askFirst = Set(try await policies.filter {
                $0.policyType == "require_approval" && $0.enabled != false && $0.config?.source == "app_gallery_finish" && $0.config?.connectionId == id
            }.compactMap { $0.config?.catalogEntryId })
            next.access = Self.access(profile: profile, installs: next.installs)
            let loaded = try await actions.sorted { $0.label.localizedCaseInsensitiveCompare($1.label) == .orderedAscending }
            state = next
            self.actions = .loaded(loaded)
        } catch {
            actions = .failed(message: ConnectorProblem.text(error))
        }
    }

    /// The website's `accessFrom`: the profile's agents, and when it names
    /// none, exactly the installed ones. Never "everyone" by default.
    static func access(profile: ConnectorProfile?, installs: [ConnectorInstalls.Install]) -> ConnectorAccess {
        let bindings = profile?.bindings ?? []
        if bindings.contains(where: { $0.targetType == "company" }) { return .everyone }
        let bound = bindings.filter { $0.targetType == "agent" }.map(\.targetId)
        let installed = installs.filter { $0.targetType == "agent" }.map(\.targetId)
        if installs.contains(where: { $0.targetType == "company" }) { return .everyone }
        return ConnectorAccess(agentIds: Set(bound + installed))
    }

    func set(_ changed: [ConnectorAction], to mode: Mode) async {
        var next = state
        for action in changed {
            if mode == .off { next.enabled.remove(action.id) } else { next.enabled.insert(action.id) }
            if mode == .ask { next.askFirst.insert(action.id) } else { next.askFirst.remove(action.id) }
        }
        await save(next)
    }

    /// Says yes to the new actions chosen and no to the rest of them.
    func review(allowing ids: Set<String>) async {
        var next = state
        let new = new.map(\.id)
        next.enabled.subtract(new)
        next.enabled.formUnion(ids.intersection(new))
        await save(next, reviewed: new)
    }

    /// An agent taken off loses its installed copy too, or it would keep its access.
    func setAccess(_ access: ConnectorAccess) async {
        var next = state
        next.access = access
        if connector.isAI {
            next.installs = access.agentIds.map { $0.sorted().map { .init(targetType: "agent", targetId: $0) } } ?? [.init(targetType: "company", targetId: companyId)]
        } else if let chosen = access.agentIds {
            next.installs = next.installs.filter { $0.targetType == "agent" && chosen.contains($0.targetId) }
        }
        await save(next)
    }

    func refresh() async {
        guard editable else { return }
        saving = true
        error = nil
        do { try await client.refreshConnectorActions(id: connector.id) } catch { self.error = ConnectorProblem.text(error) }
        await load()
        saving = false
    }

    private func save(_ next: Snapshot, reviewed: [String]? = nil) async {
        guard editable, next != state || reviewed != nil else { return }
        let before = state
        state = next
        saving = true
        error = nil
        defer { saving = false }
        do {
            if next.installs != before.installs { try await client.setInstalls(id: connector.id, next.installs) }
            guard !connector.isAI else { return }
            // Only actions the app still has: a save naming a removed one is refused.
            let known = Set(all.map(\.id)), enabled = next.enabled.intersection(known)
            try await client.finishConnector(companyId: companyId, id: connector.id, enabled: enabled.sorted(),
                                             askFirst: next.askFirst.intersection(enabled).sorted(), reviewed: reviewed, access: next.access)
            if reviewed != nil { await load() }
        } catch {
            self.error = "Not saved. " + ConnectorProblem.text(error)
            // Part of it may have landed: show what the server has now.
            state = before
            await load()
        }
    }
}

struct ConnectorPermissionsView: View {
    @State private var model: ConnectorPermissionsModel
    @State private var query = ""
    @State private var allowing: Set<String> = []

    init(connector: Connector, client: GSAMClient, companyId: String) {
        _model = State(initialValue: ConnectorPermissionsModel(connector: connector, client: client, companyId: companyId))
    }

    var body: some View {
        SettingsScroll {
            switch model.actions {
            case .loading:
                ProgressView().frame(maxWidth: .infinity)
            case let .failed(message):
                SettingsSection {
                    Text(message).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await model.load() } }
                }
            case .loaded:
                if let error = model.error {
                    SettingsSection { Text(error).foregroundStyle(GS.destructive) }
                }
                if let locked = model.locked {
                    SettingsSection { Label(locked, systemImage: "lock").foregroundStyle(GS.mutedForeground) }
                }
                SettingsSection {
                    AccessPicker(access: Binding(get: { model.state.access }, set: { next in Task { await model.setAccess(next) } }),
                                 agents: model.agents, mayShareWithAll: model.can?.canSetCompanyInstall != false, editable: model.editableAgents)
                        .disabled(!model.editable)
                } header: { Text("Agents that may use it") } footer: {
                    Text("An agent you take off loses it at once.")
                }
                if !model.new.isEmpty { newActions }
                if model.connector.isAI {
                    SettingsSection { Text("This is an AI login. Agents run on it, so there are no single actions to choose.").foregroundStyle(GS.mutedForeground) }
                } else {
                    section("Can read", model.reading)
                    section("Can make changes", model.changing)
                    SettingsSection {
                        Button("Look for new actions", systemImage: "arrow.clockwise") { Task { await model.refresh() } }
                            .disabled(!model.editable)
                    } footer: {
                        Text(model.all.isEmpty ? "The app has not said what it can do yet." : "Ask first: someone in the company says yes to each use.")
                    }
                }
            }
        }
        .searchable(text: $query, prompt: "Search actions")
        .settingsPage("Agents and actions")
        .toolbar { if model.saving { ToolbarItem(placement: .topBarTrailing) { ProgressView().accessibilityLabel("Saving") } } }
        .task { await model.load() }
    }

    private var newActions: some View {
        SettingsSection {
            ForEach(model.new) { action in
                Toggle(isOn: Binding(get: { allowing.contains(action.id) }, set: { if $0 { allowing.insert(action.id) } else { allowing.remove(action.id) } })) {
                    ActionText(action: action)
                }
            }
            Button(allowing.isEmpty ? "Keep them all off" : "Allow \(allowing.count) of \(model.new.count)") {
                Task { await model.review(allowing: allowing); allowing = [] }
            }
            .font(GS.font(.body, .semibold))
        } header: { Text("New since you last looked") } footer: {
            Text("Agents cannot use these until you decide.")
        }
        .disabled(!model.editable)
    }

    @ViewBuilder
    private func section(_ title: String, _ all: [ConnectorAction]) -> some View {
        let words = query.lowercased().split(separator: " ")
        let shown = all.filter { action in words.allSatisfy { "\(action.label) \(action.toolName) \(action.description ?? "")".lowercased().contains($0) } }
        SettingsSection {
            if shown.count > 1 {
                Menu {
                    modes { mode in Task { await model.set(shown, to: mode) } }
                } label: {
                    HStack {
                        Text(query.isEmpty ? "Set all \(shown.count)" : "Set these \(shown.count)").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down").foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                    }
                    .frame(minHeight: GS.Size.control)
                }
            }
            ForEach(shown) { action in
                GSAdaptiveStack(spacing: GS.Space.m) {
                    ActionText(action: action).frame(maxWidth: .infinity, alignment: .leading)
                    Menu { modes { mode in Task { await model.set([action], to: mode) } } } label: { ModeChip(mode: model.mode(action)) }
                        .accessibilityLabel("\(action.label): \(model.mode(action).label)")
                        .accessibilityHint("Changes what agents may do")
                }
            }
        } header: { if !shown.isEmpty { Text("\(title) · \(shown.count)") } }
        .disabled(!model.editable)
    }

    private func modes(_ choose: @escaping (ConnectorPermissionsModel.Mode) -> Void) -> some View {
        ForEach(ConnectorPermissionsModel.Mode.allCases.reversed(), id: \.self) { mode in
            Button(mode.label, systemImage: mode.symbol) { choose(mode) }
        }
    }
}

private struct ActionText: View {
    let action: ConnectorAction

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(action.label).foregroundStyle(GS.foreground)
            if let description = action.description, !description.isEmpty {
                Text(description).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).gsLineLimit(2)
            }
            if action.isDestructive == true {
                Text("Can delete").font(GS.font(.caption, .semibold)).foregroundStyle(GS.destructive)
            }
        }
        .multilineTextAlignment(.leading)
    }
}

private struct ModeChip: View {
    let mode: ConnectorPermissionsModel.Mode

    private var color: Color {
        switch mode {
        case .off: GS.mutedForeground
        case .ask: GS.status("todo")
        case .allowed: GS.primary
        }
    }

    var body: some View {
        Label(mode.label, systemImage: mode.symbol)
            .font(GS.font(.footnote, .semibold))
            .foregroundStyle(color)
            .padding(.horizontal, GS.Space.m)
            .frame(minHeight: GS.Size.control)
            .background(Capsule().fill(color.opacity(0.12)))
    }
}

// MARK: - Every agent's access

/// What each agent can reach and whether it works (`GET …/tools/agent-access`).
struct AgentAccessList: Decodable, Equatable, Sendable {
    struct Row: Decodable, Equatable, Identifiable, Sendable {
        let agentId: String
        let name: String
        var items: [Item] = []
        var id: String { agentId }
        /// What needs a look first.
        var sorted: [Item] { items.sorted { ($0.rank, $0.label) < ($1.rank, $1.label) } }
        var attention: Int { items.count { $0.rank == 0 } }
    }

    struct Item: Decodable, Equatable, Sendable {
        /// `connection`, `mcp_token`, `secret` or `channel`.
        let kind: String
        let id: String
        let label: String
        var connectionId: String? = nil
        /// `failing`, `missing`, `expiring`, `unchecked` or `ok`.
        let state: String
        var reason: String? = nil

        var rank: Int { ["failing", "missing", "expiring"].contains(state) ? 0 : 1 }
        var stateLabel: String {
            switch state {
            case "failing": "Not working"
            case "missing": "Missing"
            case "expiring": "Expiring soon"
            case "unchecked": "Not checked"
            default: "Working"
            }
        }
        var symbol: String {
            switch kind {
            case "secret": "key"
            case "mcp_token": "lock.open"
            case "channel": "bubble.left"
            default: "app.connected.to.app.below.fill"
            }
        }
    }

    var agents: [Row] = []
}

struct AgentAccessView: View {
    let client: GSAMClient
    let companyId: String
    @State private var list: LoadState<AgentAccessList> = .loading
    @State private var connectors: [String: Connector] = [:]
    @State private var query = ""

    var body: some View {
        SettingsScroll {
            switch list {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message):
                SettingsSection {
                    Text(message).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await load() } }
                }
            case let .loaded(list):
                let words = query.lowercased().split(separator: " ")
                ForEach(list.agents.filter { row in words.allSatisfy { word in row.name.lowercased().contains(word) || row.items.contains { $0.label.lowercased().contains(word) } } }
                    .sorted { ($0.attention > 0 ? 0 : 1, $0.name) < ($1.attention > 0 ? 0 : 1, $1.name) }) { row in
                    SettingsSection(row.name) {
                        if row.items.isEmpty { Text("No apps yet").foregroundStyle(GS.mutedForeground) }
                        ForEach(row.sorted, id: \.id) { item in
                            if let connector = item.connectionId.flatMap({ connectors[$0] }), !connector.isChannel {
                                NavigationLink {
                                    ConnectorPermissionsView(connector: connector, client: client, companyId: companyId)
                                } label: { SettingsChevron { label(item) } }
                                    .buttonStyle(.plain)
                                    .accessibilityHint("Changes who may use it")
                            } else {
                                label(item)
                            }
                        }
                    }
                }
            }
        }
        .searchable(text: $query, prompt: "Search agents and apps")
        .settingsPage("Agent access to apps")
        .refreshable { await load() }
        .task { await load() }
    }

    private func label(_ item: AgentAccessList.Item) -> some View {
        SettingsLabel(title: item.label, symbol: item.symbol, subtitle: [item.stateLabel, item.reason].compactMap { $0 }.joined(separator: ". "))
    }

    private func load() async {
        do {
            async let all = try? client.connectors(companyId: companyId)
            let fresh = try await client.agentAccess(companyId: companyId)
            connectors = Dictionary((await all ?? []).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            list = .loaded(fresh)
        } catch {
            list = .failed(message: ConnectorProblem.text(error))
        }
    }
}
