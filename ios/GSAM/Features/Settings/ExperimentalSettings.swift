import SwiftUI

// Features still being tried out (`InstanceExperimentalSettings.tsx`). The
// website hides the ones it retired or always leaves on, so this does too.

struct ExperimentalFeature {
    let key: String
    let title: String
    let detail: String
    var warn: @Sendable (Bool) -> SettingsWarning? = { _ in nil }

    static let all = [
        ExperimentalFeature(key: "enableFirstTaskPlanProposal", title: "First task: propose with a plan",
                            detail: "For a new company's first request, the lead writes a short plan and a tick-list instead of one yes-or-no card."),
        ExperimentalFeature(key: "enablePromptInjectionModelChecks", title: "Check tool results for hidden instructions",
                            detail: "A model reads each tool result before the agent does. Paid. Without it, only the built-in checks run.") { on in
            on ? SettingsWarning(title: "Turn on paid checks?", message: "Every tool result an agent gets is sent to OpenRouter, with secrets removed. Each check costs money, billed to the company's shared OpenRouter connection and shown in Costs.", confirm: "Turn on paid checks") : nil
        },
        ExperimentalFeature(key: "enableIsolatedWorkspacesByDefault", title: "A separate copy for each task",
                            detail: "In projects with no setting of their own, each task works in its own copy of the code instead of sharing one."),
        ExperimentalFeature(key: "enableManagedSandboxOnly", title: "Managed environment only",
                            detail: "Hides this server as a place to run, and runs every agent in the managed environment.") { on in
            SettingsWarning(title: on ? "Run every agent in the managed environment?" : "Let agents run on this server again?",
                            message: on ? "Agents stop running on this server itself. If no managed environment is set up, every agent stops." : "Agents without an environment of their own may run on this server itself.",
                            confirm: on ? "Turn it on" : "Turn it off")
        },
    ]
}

struct ServerPlan: Decodable, Equatable, Sendable {
    struct Document: Decodable, Equatable, Sendable { var client: String? = nil; var version: Int? = nil; var validUntil: Date? = nil; var graceEndsAt: Date? = nil }
    struct Feature: Decodable, Equatable, Sendable { var entitled: Bool? = nil; var pendingRestart: Bool? = nil }
    let state: String
    var document: Document? = nil
    var features: [String: Feature]? = nil
    var lastError: String? = nil

    var isOn: Bool { state != "disabled" }

    var summary: String {
        func day(_ date: Date?) -> String { date?.formatted(date: .abbreviated, time: .shortened) ?? "an unknown date" }
        return switch state {
        case "floor": "No valid plan. Only the basic features are on."
        case "grace": "This plan has run out. It stays on until \(day(document?.graceEndsAt))."
        default: "Plan for \(document?.client ?? "this server"), until \(day(document?.validUntil))."
        }
    }
}

extension GSAMClient {
    func setExperimental(_ key: String, _ value: JSONValue) async throws { try await change("PATCH", "/api/instance/settings/experimental", [key: value]) }
    func serverPlan() async throws -> ServerPlan { try await send("GET", "/api/instance/entitlements") }

    func syncPlan() async throws {
        let answer: JSONValue = try await change("POST", "/api/instance/entitlements/sync", timeout: 60)
        if let error = answer["error"]?.string { throw GSAMError.server(status: 409, message: error) }
    }
}

struct ExperimentalSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()

    struct Loaded { let flags: JSONFields; let health: ServerHealth; let plan: ServerPlan?; let agents: [Agent] }

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let flags = client.serverSettings("experimental")
                    async let health = client.serverHealth()
                    let plan = try? await client.serverPlan()
                    var agents: [Agent] = []
                    if let company = context.companyId { agents = (try? await client.agents(companyId: company)) ?? [] }
                    return try await Loaded(flags: flags, health: health, plan: plan, agents: agents)
                } content: { loaded, reload in
                    page(client, loaded, reload)
                }
            } else {
                SettingsSection { Text("Only the server's operators can see this.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Experimental")
    }

    /// Why a switch cannot be changed here; nil when it can.
    static func locked(_ key: String, flags: JSONFields, plan: ServerPlan?) -> String? {
        if flags["managedKeys"]?[key]?["managed"]?.bool == true { return "Managed by your hosting service." }
        if let plan, plan.isOn, plan.features?[key]?.entitled == false { return "Not in your plan." }
        return nil
    }

    @ViewBuilder
    private func page(_ client: GSAMClient, _ loaded: Loaded, _ reload: @escaping () async -> Void) -> some View {
        if let plan = loaded.plan, plan.isOn {
            SettingsSection("Plan") {
                Text(plan.summary)
                if let error = plan.lastError { Text(error).foregroundStyle(GS.destructive) }
                SettingsActionButton(title: "Check for a new plan", runner: runner) {
                    try await client.syncPlan()
                    await reload()
                }
            }
        }
        let hidden = Set(loaded.health.hiddenSettings ?? [])
        SettingsSection {
            ForEach(ExperimentalFeature.all.filter { !hidden.contains("instance.experimental.\($0.key)") }, id: \.key) { feature in
                let locked = Self.locked(feature.key, flags: loaded.flags, plan: loaded.plan)
                let restart = loaded.plan?.features?[feature.key]?.pendingRestart == true ? "Changes after the server restarts." : nil
                SettingsSwitch(title: feature.title, detail: [feature.detail, locked, restart].compactMap { $0 }.joined(separator: " "),
                               isOn: loaded.flags[feature.key]?.bool ?? false, runner: runner, warn: feature.warn) { on in
                    try await client.setExperimental(feature.key, .bool(on))
                    await reload()
                }
                .disabled(locked != nil)
            }
        } footer: {
            Text("These may change, break or go away without notice. Avoid them for work that matters.")
        }
        if loaded.flags["enableStrategyBoard"]?.bool == true {
            let current = loaded.flags["strategyBoardSecretaryAgentId"]?.string ?? ""
            SettingsSection {
                SettingsChoice(title: "Board secretary", value: current,
                               options: [("", "Nobody")] + (current.isEmpty || loaded.agents.contains { $0.id == current } ? [] : [(current, "An agent in another company")]) + loaded.agents.filter { $0.status != "terminated" || $0.id == current }.map { ($0.id, $0.name) }, runner: runner) { id in
                    try await client.setExperimental("strategyBoardSecretaryAgentId", id.isEmpty ? .null : .string(id))
                    await reload()
                }
            } footer: {
                Text("It may draft a board pack, which a board member must accept. No other agent can.")
            }
        }
    }
}
