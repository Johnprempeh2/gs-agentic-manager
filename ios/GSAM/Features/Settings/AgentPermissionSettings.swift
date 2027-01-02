import SwiftUI

// What one agent may do, and every agent's level on each pipeline.

extension AgentSetup {
    var creates: Bool { permissions?.canCreateAgents ?? false }
    var assigns: Bool { access?.canAssignTasks ?? permissions?.canAssignTasks ?? false }
    private var grants: [Access.Grant] { access?.grants ?? [] }
    /// Held for the whole company, not a part of it.
    func holds(_ key: String) -> Bool { grants.contains { $0.permissionKey == key && ($0.scope ?? [:]).isEmpty } }
    func holdsPart(_ key: String) -> Bool { grants.contains { $0.permissionKey == key && !($0.scope ?? [:]).isEmpty } }

    var website: (level: String, sites: [String]) {
        guard let view = grants.first(where: { $0.permissionKey == "website:view" }) else { return ("none", []) }
        let sites = [view.scope?["siteId"]?.string].compactMap { $0 } + (view.scope?["siteIds"]?.items ?? []).compactMap(\.string)
        return (grants.contains { $0.permissionKey == "website:edit" } ? "edit" : "view", sites)
    }

    var commerce: Bool { grants.contains { $0.permissionKey == "website:commerce" } }
    var contained: Bool { permissions?.trustPreset == "low_trust_review" }

    /// The one project or task a contained agent is kept to; nil when none or several.
    var boundary: Boundary? {
        guard let fence = permissions?.authorizationPolicy?["trustBoundary"], boundaryCount == 1 else { return nil }
        if let id = fence["projectIds"]?.items.first?.string { return Boundary(kind: .project, id: id) }
        if let id = fence["rootIssueId"]?.string { return Boundary(kind: .taskTree, id: id) }
        return fence["issueIds"]?.items.first?.string.map { Boundary(kind: .task, id: $0) }
    }

    var boundaryCount: Int {
        let fence = permissions?.authorizationPolicy?["trustBoundary"]
        return (fence?["projectIds"]?.items.count ?? 0) + (fence?["rootIssueId"]?.string == nil ? 0 : 1) + (fence?["issueIds"]?.items.count ?? 0)
    }

    struct Boundary: Hashable {
        enum Kind: String, CaseIterable { case project = "Project", taskTree = "Task and its subtasks", task = "One task" }
        var kind = Kind.project
        var id = ""
    }

    /// The website's own shape for each choice (`trust-policy-ui.ts`).
    func trust(contained: Bool, boundary: Boundary?, companyId: String) -> JSONFields {
        var policy = permissions?.authorizationPolicy ?? [:]
        guard contained else {
            for key in ["trustPreset", "reviewPreset", "trustBoundary"] { policy[key] = nil }
            return ["trustPreset": .string("standard"), "authorizationPolicy": .object(policy)]
        }
        let preset = JSONValue.string("low_trust_review")
        policy["trustPreset"] = preset
        policy["reviewPreset"] = .object(["id": preset, "version": .number(1), "rawOutputDisposition": .string("quarantine")])
        if let boundary, !boundary.id.isEmpty {
            var fence = policy["trustBoundary"]?.object ?? [:]
            for key in ["projectIds", "rootIssueId", "issueIds"] { fence[key] = nil }
            fence["mode"] = preset
            fence["companyId"] = .string(companyId)
            switch boundary.kind {
            case .project: fence["projectIds"] = .strings([boundary.id])
            case .taskTree: fence["rootIssueId"] = .string(boundary.id)
            case .task: fence["issueIds"] = .strings([boundary.id])
            }
            policy["trustBoundary"] = .object(fence)
        }
        return ["trustPreset": preset, "authorizationPolicy": .object(policy)]
    }
}

struct NamedThing: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var name: String? = nil
    var title: String? = nil
    var identifier: String? = nil
    var archivedAt: String? = nil
    var label: String { [identifier, name ?? title].compactMap { $0 }.joined(separator: " · ") }
}

extension GSAMClient {
    /// The server takes hiring and giving tasks with every permission change, so both always go as they are.
    func setAgentPermissions(_ agent: AgentSetup, creates: Bool? = nil, assigns: Bool? = nil, _ more: JSONFields = [:]) async throws {
        let creates = creates ?? agent.creates
        try await change("PATCH", "/api/agents/\(agent.id)/permissions", [
            "canCreateAgents": .bool(creates), "canCreateSkills": .bool(agent.permissions?.canCreateSkills ?? true),
            "canAssignTasks": .bool(creates || (assigns ?? agent.assigns)),
        ].merging(more) { $1 })
    }

    func setMemoryRight(companyId: String, agentId: String, _ permission: String, on: Bool) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/memory/grants", [
            "principalType": .string("agent"), "principalId": .string(agentId), "permission": .string(permission), "enabled": .bool(on),
            "reason": .string("Changed on the agent's permissions in the iPhone app"),
        ])
    }

    func memoryIsOn(companyId: String) async -> Bool {
        let settings: JSONValue? = try? await send("GET", "/api/companies/\(companyId)/memory/settings")
        return settings?["enabled"]?.bool ?? false
    }

    func named(_ what: String, companyId: String, query: [String: String] = [:]) async throws -> [NamedThing] { try await send("GET", "/api/companies/\(companyId)/\(what)", query: query) }

    func projectAccess(agentId: String) async throws -> [String] {
        let access: JSONValue = try await send("GET", "/api/agents/\(agentId)/project-access")
        return (access["projectIds"]?.items ?? []).compactMap(\.string)
    }

    func addProjectAccess(agentId: String, projectId: String) async throws { try await change("POST", "/api/agents/\(agentId)/project-access", ["projectIds": .strings([projectId])]) }
}

struct AgentPermissionsView: View {
    let context: SettingsContext
    let agentId: String
    @State private var runner = SettingsRunner()
    @State private var fence = AgentSetup.Boundary()

    struct Loaded {
        let agent: AgentSetup
        let memory: Bool
        let pipelines: Bool
        let sites: [NamedThing]
        let projects: [NamedThing]
        let tasks: [NamedThing]
        let extraProjects: [String]
    }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    let agent = try await client.agentSetup(id: agentId)
                    async let memory = client.memoryIsOn(companyId: company)
                    async let pipelines = client.pipelinesAreOn()
                    async let sites = client.named("website/sites", companyId: company)
                    guard agent.contained else {
                        return await Loaded(agent: agent, memory: memory, pipelines: pipelines, sites: ((try? sites) ?? []).filter { $0.archivedAt == nil }, projects: [], tasks: [], extraProjects: [])
                    }
                    async let projects = client.named("projects", companyId: company)
                    async let tasks = client.named("issues", companyId: company, query: ["sortField": "updated", "limit": "200"])
                    async let extra = client.projectAccess(agentId: agentId)
                    return await Loaded(agent: agent, memory: memory, pipelines: pipelines, sites: ((try? sites) ?? []).filter { $0.archivedAt == nil },
                                        projects: (try? projects) ?? [], tasks: (try? tasks) ?? [], extraProjects: (try? extra) ?? [])
                } content: { loaded, reload in
                    work(client, loaded.agent, reload).disabled(!context.canManage)
                    website(client, loaded, reload).disabled(!context.canManage)
                    if loaded.memory { memory(client, company, loaded.agent, reload).disabled(!context.canManage) }
                    trust(client, company, loaded, reload).disabled(!context.canManage)
                    if loaded.pipelines {
                        SettingsSection {
                            SettingsLink(value: .agentPipelines(agentId)) { SettingsLabel(title: "Pipelines", symbol: "rectangle.split.3x1", subtitle: "What it may do on each one") }
                        }
                    }
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Permissions")
    }

    private func work(_ client: GSAMClient, _ agent: AgentSetup, _ reload: @escaping () async -> Void) -> some View {
        // The server keeps this on for the lead and for any agent that hires.
        let always = agent.role == "ceo" ? "Always on for the lead agent." : agent.creates ? "Always on while it can hire." : nil
        return SettingsSection {
            SettingsSwitch(title: "Hire other agents", detail: "Also lets it give tasks.", isOn: agent.creates, runner: runner) { on in
                try await client.setAgentPermissions(agent, creates: on)
                await reload()
            }
            SettingsSwitch(title: "Give tasks to others", detail: always, isOn: agent.assigns, runner: runner) { on in
                try await client.setAgentPermissions(agent, assigns: on)
                await reload()
            }
            .disabled(always != nil)
            SettingsSwitch(title: "Change other agents", detail: "Their settings and skills.", isOn: agent.holds("agents:configure"), runner: runner) { on in
                try await client.setAgentPermissions(agent, ["canConfigureAgents": .bool(on)])
                await reload()
            }
            SettingsSwitch(title: "Change the company's skills", detail: "Off: it can only suggest changes.", isOn: agent.holds("skills:create"), runner: runner) { on in
                try await client.setAgentPermissions(agent, ["canChangeSkills": .bool(on)])
                await reload()
            }
        } header: {
            Text(agent.name)
        } footer: {
            if !context.canManage { Text("Only owners and admins can change what an agent may do.") }
        }
    }

    private func website(_ client: GSAMClient, _ loaded: Loaded, _ reload: @escaping () async -> Void) -> some View {
        let agent = loaded.agent, access = agent.website
        let site = access.sites.count > 1 ? "several" : access.sites.first ?? ""
        func save(_ level: String, _ site: String) async throws {
            try await client.setAgentPermissions(agent, ["websiteAccess": .string(level), "websiteSiteId": site.isEmpty || site == "several" || level == "none" ? .null : .string(site)])
            await reload()
        }
        return SettingsSection {
            SettingsChoice(title: "Website", value: access.level, options: [("none", "None"), ("view", "View"), ("edit", "Edit drafts")], runner: runner) { try await save($0, site) }
            if access.level != "none", !loaded.sites.isEmpty || !site.isEmpty {
                SettingsChoice(title: "On", value: site,
                               options: [("", "Every site")] + (site == "several" ? [("several", "\(access.sites.count) sites")] : site.isEmpty || loaded.sites.contains { $0.id == site } ? [] : [(site, "One site")])
                                   + loaded.sites.map { ($0.id, $0.label) }, runner: runner) { try await save(access.level, $0) }
            }
            SettingsSwitch(title: "Shop and invoices", detail: access.level == "none" && !agent.commerce ? "Needs website access first." : "It drafts and asks; a person approves each publish and refund.",
                           isOn: agent.commerce, runner: runner) { on in
                try await client.setAgentPermissions(agent, ["canUseCommerce": .bool(on)])
                await reload()
            }
            .disabled(access.level == "none" && !agent.commerce)
        } header: {
            Text("Website")
        } footer: {
            Text("Only people can publish." + (context.canManage && !context.access.instanceAdmin && context.companyId.flatMap(context.access.role) != "owner" ? " Changing these takes the right to manage people's permissions, which owners have." : ""))
        }
    }

    private func memory(_ client: GSAMClient, _ company: String, _ agent: AgentSetup, _ reload: @escaping () async -> Void) -> some View {
        SettingsSection("Company memory") {
            ForEach([("memory:contribute", "Suggest things to remember", "Never about a client, and never anything restricted."),
                     ("memory:approve", "Approve everyday facts", "Prices, policy, legal and client promises stay with the owner.")], id: \.0) { key, title, detail in
                SettingsSwitch(title: title, detail: agent.holdsPart(key) ? "Set for part of the memory only, so it cannot change here." : detail, isOn: agent.holds(key), runner: runner) { on in
                    try await client.setMemoryRight(companyId: company, agentId: agent.id, key, on: on)
                    await reload()
                }
                .disabled(agent.holdsPart(key))
            }
        }
    }

    @ViewBuilder
    private func trust(_ client: GSAMClient, _ company: String, _ loaded: Loaded, _ reload: @escaping () async -> Void) -> some View {
        let agent = loaded.agent
        SettingsSection {
            SettingsSwitch(title: "Keep it contained", detail: "For work with content from outside that could try to mislead it.", isOn: agent.contained, runner: runner, warn: { on in
                on ? SettingsWarning(title: "Contain \(agent.name)?", message: "It can no longer hire, and it stops working until you choose the project or task it is kept to.", confirm: "Contain it")
                    : SettingsWarning(title: "Stop containing \(agent.name)?", message: "It can see and change work across the company again.", confirm: "Stop containing it")
            }) { on in
                try await client.setAgentPermissions(agent, creates: on ? false : nil, agent.trust(contained: on, boundary: nil, companyId: company))
                await reload()
            }
            if agent.contained {
                if agent.boundaryCount > 1 {
                    Text("Kept to \(agent.boundaryCount) projects and tasks.").foregroundStyle(GS.mutedForeground)
                } else {
                    let things = fence.kind == .project ? loaded.projects : loaded.tasks
                    SettingsPicker("Kept to", selection: $fence.kind) { ForEach(AgentSetup.Boundary.Kind.allCases, id: \.self) { Text($0.rawValue).tag($0) } }
                        .onChange(of: fence.kind) { old, kind in if kind != old, kind != agent.boundary?.kind { fence.id = "" } }
                    SettingsPicker(fence.kind == .project ? "Project" : "Task", selection: $fence.id) {
                        Text("Choose one").tag("")
                        if !fence.id.isEmpty, !things.contains(where: { $0.id == fence.id }) { Text("The current one").tag(fence.id) }
                        ForEach(things) { Text($0.label).tag($0.id) }
                    }
                    SettingsActionButton(title: "Save where it is kept", runner: runner) {
                        try await client.setAgentPermissions(agent, agent.trust(contained: true, boundary: fence, companyId: company))
                        await reload()
                    }
                    .disabled(fence.id.isEmpty || fence == agent.boundary)
                }
                SettingsChoice(title: "Also give it a project", value: "", options: [("", "Choose one")] + loaded.projects.filter { !loaded.extraProjects.contains($0.id) }.map { ($0.id, $0.label) }, runner: runner) { id in
                    try await client.addProjectAccess(agentId: agent.id, projectId: id)
                    await reload()
                }
            }
        } header: {
            Text("Trust")
        } footer: {
            if agent.contained {
                let extra = loaded.projects.filter { loaded.extraProjects.contains($0.id) }.map(\.label).joined(separator: ", ")
                Text(agent.boundaryCount == 0 ? "It cannot work until you choose what it is kept to." : "It only sees and changes work there, and other agents do not read what it writes until a person passes it on." + (extra.isEmpty ? "" : " It can also open: \(extra)."))
            }
        }
        .onAppear { if let boundary = agent.boundary { fence = boundary } }
    }
}

// MARK: - Pipelines

struct PipelineMatrix: Decodable, Equatable, Sendable {
    struct Pipeline: Decodable, Equatable, Identifiable, Sendable { let id: String; let name: String; var archivedAt: String? = nil }
    struct Change: Decodable, Equatable, Sendable { var at: Date? = nil; var actorType: String? = nil; var actorName: String? = nil }
    struct Row: Decodable, Equatable, Identifiable, Sendable {
        let agentId: String
        let name: String
        let levels: [String: String]
        var allPipelinesLevel: String? = nil
        var lastChanges: [String: Change?]? = nil
        var id: String { agentId }
    }
    let pipelines: [Pipeline]
    let agents: [Row]
    let canManage: Bool

    static let levels: [(value: String, label: String)] = [("view", "View"), ("work_cases", "Work cases"), ("administer", "Administer")]
    static func label(_ level: String?) -> String { levels.first { $0.value == level }?.label ?? "Differs by pipeline" }
    var open: [Pipeline] { pipelines.filter { $0.archivedAt == nil } }
}

extension GSAMClient {
    func pipelineAccess(companyId: String) async throws -> PipelineMatrix { try await send("GET", "/api/companies/\(companyId)/pipeline-access") }

    /// No pipeline means all of them, now and later.
    func setPipelineAccess(companyId: String, agentId: String, pipelineId: String?, level: String) async throws {
        try await change("PUT", "/api/companies/\(companyId)/pipeline-access/agents/\(agentId)", ["level": .string(level)].merging(pipelineId.map { ["pipelineId": .string($0)] } ?? [:]) { $1 })
    }
}

struct PipelineAccessView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.pipelineAccess(companyId: company) } content: { matrix, _ in
                    SettingsSection {
                        if matrix.open.isEmpty { Text("No pipelines yet.").foregroundStyle(GS.mutedForeground) } else {
                            ForEach(matrix.agents) { agent in
                                SettingsLink(value: .agentPipelines(agent.agentId)) { SettingsFact(title: agent.name, value: PipelineMatrix.label(agent.allPipelinesLevel)) }
                            }
                        }
                    } footer: {
                        Text("\u{201C}View\u{201D} only looks. \u{201C}Work cases\u{201D} can also update the cards. \u{201C}Administer\u{201D} can also change the stages.")
                    }
                }
            }
        }
        .settingsPage("Pipelines access")
    }
}

struct AgentPipelinesView: View {
    let context: SettingsContext
    let agentId: String
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.pipelineAccess(companyId: company) } content: { matrix, reload in
                    if let agent = matrix.agents.first(where: { $0.agentId == agentId }), !matrix.open.isEmpty {
                        SettingsSection {
                            level("All pipelines", agent.allPipelinesLevel, nil, matrix, client, company, reload)
                        } header: {
                            Text(agent.name)
                        } footer: {
                            Text(matrix.canManage ? "This also covers pipelines added later." : "Only people who manage permissions can change these.")
                        }
                        SettingsSection("Each pipeline") {
                            ForEach(matrix.open) { pipeline in
                                VStack(alignment: .leading, spacing: GS.Space.xs) {
                                    level(pipeline.name, agent.levels[pipeline.id] ?? "view", pipeline.id, matrix, client, company, reload)
                                    if let change = agent.lastChanges?[pipeline.id] ?? nil {
                                        Text("Changed by \(change.actorName ?? (change.actorType == "user" ? "a person" : "GSAM"))\(change.at.map { ", " + $0.formatted(.relative(presentation: .named)) } ?? "")")
                                            .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                    }
                                }
                            }
                        }
                    } else {
                        SettingsSection { Text("No pipelines yet.").foregroundStyle(GS.mutedForeground) }
                    }
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Pipelines")
    }

    @ViewBuilder
    private func level(_ title: String, _ value: String?, _ pipelineId: String?, _ matrix: PipelineMatrix, _ client: GSAMClient, _ company: String, _ reload: @escaping () async -> Void) -> some View {
        if matrix.canManage {
            SettingsChoice(title: title, value: value ?? "", options: (value == nil ? [("", PipelineMatrix.label(nil))] : []) + PipelineMatrix.levels, runner: runner) { level in
                try await client.setPipelineAccess(companyId: company, agentId: agentId, pipelineId: pipelineId, level: level)
                await reload()
            }
        } else {
            LabeledContent(title, value: PipelineMatrix.label(value))
        }
    }
}
