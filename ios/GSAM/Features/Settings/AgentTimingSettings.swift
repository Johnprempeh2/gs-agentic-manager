import SwiftUI

// When one agent checks in, how long it may work and where, and the values
// its tools need. Owners and admins only, like the rest of its setup.

struct AgentTiming: Equatable {
    var timer = false
    var every = "300"
    var skipUnchanged = false
    var wakes = true
    var cooldown = "10"
    var atOnce = "20"
    var timeout = "0"
    var grace = "15"
    var continues = true
    var attempts = "2"
    var delay = "1"
    var needs: Set<String> = []
    var environment = ""

    /// What the machine must have (`RUN_CAPABILITY_LABELS`).
    static let tools = [("git", "Git"), ("github_cli", "GitHub's gh tool, signed in"), ("docker", "Docker, running"), ("chromium", "Chromium browser")]

    init() {}

    init(_ agent: AgentSetup) {
        func text(_ value: JSONValue?, _ usual: String) -> String { value?.wsNumber.map { String(Int($0)) } ?? usual }
        let heartbeat = agent.runtimeConfig?["heartbeat"]
        let more = heartbeat?["maxTurnContinuation"]
        timer = heartbeat?["enabled"]?.bool ?? false
        every = text(heartbeat?["intervalSec"], every)
        skipUnchanged = heartbeat?["skipTimerWhenNothingChanged"]?.bool ?? false
        wakes = heartbeat?["wakeOnDemand"]?.bool ?? true
        cooldown = text(heartbeat?["cooldownSec"], cooldown)
        atOnce = text(heartbeat?["maxConcurrentRuns"], atOnce)
        timeout = text(agent.adapterConfig?["timeoutSec"], timeout)
        grace = text(agent.adapterConfig?["graceSec"], grace)
        continues = more?["enabled"]?.bool ?? true
        attempts = text(more?["maxAttempts"], attempts)
        delay = more?["delayMs"]?.wsNumber.map { String(Int($0 / 1000)) } ?? delay
        needs = Set((agent.adapterConfig?["requiredCapabilities"]?.items ?? []).compactMap(\.string))
        environment = agent.defaultEnvironmentId ?? ""
    }

    private static let year = 31_536_000

    var problem: String? {
        if timer, RunLimits.whole(every, 1...Self.year) == nil { return "Say how often to check in, in seconds." }
        if RunLimits.whole(timeout, 0...Self.year) == nil || RunLimits.whole(grace, 0...Self.year) == nil || RunLimits.whole(cooldown, 0...Self.year) == nil { return "Times are whole seconds." }
        if RunLimits.whole(atOnce, 1...1000) == nil { return "It must be able to do at least one thing at once." }
        if continues, RunLimits.whole(attempts, 0...10) == nil || RunLimits.whole(delay, 0...300) == nil { return "It can carry on up to 10 times, waiting up to 300 seconds." }
        return nil
    }

    /// Settings that could leave it doing nothing, or stop its work part-way.
    func warning(from saved: AgentTiming, name: String) -> SettingsWarning? {
        if !wakes, saved.wakes {
            return SettingsWarning(title: "Stop \(name) starting work by itself?", message: "It no longer starts when it gets a task or a message." + (timer ? " It only works when its timer comes round." : " With no timer either, it does nothing until someone runs it."), confirm: "Save anyway")
        }
        if let limit = Int(timeout), limit > 0, limit < 60, timeout != saved.timeout {
            return SettingsWarning(title: "Stop its work after \(limit) seconds?", message: "Most work takes longer than a minute, so nearly everything \(name) does would be cut off.", confirm: "Save anyway")
        }
        return nil
    }

    /// Only what this page changes, over what the server says now.
    func fields(over agent: AgentSetup, from saved: AgentTiming) -> JSONFields {
        func number(_ text: String) -> JSONValue { .number(Double(text.trimmingCharacters(in: .whitespaces)) ?? 0) }
        var runtime = agent.runtimeConfig ?? [:]
        var heartbeat = runtime["heartbeat"]?.object ?? [:]
        heartbeat["enabled"] = .bool(timer)
        if RunLimits.whole(every, 1...Self.year) != nil { heartbeat["intervalSec"] = number(every) }
        heartbeat["skipTimerWhenNothingChanged"] = .bool(skipUnchanged)
        heartbeat["wakeOnDemand"] = .bool(wakes)
        heartbeat["cooldownSec"] = number(cooldown)
        heartbeat["maxConcurrentRuns"] = number(atOnce)
        var more = heartbeat["maxTurnContinuation"]?.object ?? [:]
        more["enabled"] = .bool(continues)
        if continues {
            more["maxAttempts"] = number(attempts)
            more["delayMs"] = .number((Double(delay.trimmingCharacters(in: .whitespaces)) ?? 1) * 1000)
        }
        heartbeat["maxTurnContinuation"] = .object(more)
        runtime["heartbeat"] = .object(heartbeat)

        var config: JSONFields = ["timeoutSec": number(timeout), "graceSec": number(grace)]
        if needs != saved.needs { config["requiredCapabilities"] = .strings(needs.sorted()) }
        var fields: JSONFields = ["runtimeConfig": .object(runtime), "adapterConfig": .object(config)]
        if environment != saved.environment { fields["defaultEnvironmentId"] = environment.isEmpty ? .null : .string(environment) }
        return fields
    }
}

struct AgentTimingView: View {
    let context: SettingsContext
    let agentId: String

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId, context.canManage {
                SettingsLoad {
                    let agent = try await client.agentSetup(id: agentId)
                    let places = await choices { try await client.otherPlaces(companyId: company, adapterType: agent.adapterType) }
                    return (agent: agent, places: places)
                } content: { loaded, reload in
                    AgentTimingForm(client: client, agent: loaded.agent, places: loaded.places ?? [])
                    if loaded.places == nil { ChoicesMissing(retry: reload) }
                }
            } else {
                SettingsSection { Text("Only owners and admins can change an agent's setup.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsPage("Timers and limits")
    }
}

private struct AgentTimingForm: View {
    let client: GSAMClient
    let agent: AgentSetup
    let places: [ServerEnvironment]
    @State private var editor: SettingsEditor<AgentTiming>

    init(client: GSAMClient, agent: AgentSetup, places: [ServerEnvironment]) {
        self.client = client
        self.agent = agent
        self.places = places
        _editor = State(initialValue: SettingsEditor(AgentTiming(agent)))
    }

    private func seconds(_ title: String, _ text: Binding<String>) -> some View { SettingsField(title: title, text: text).keyboardType(.numberPad) }

    var body: some View {
        SettingsSection {
            Toggle("Check in on a timer", isOn: $editor.draft.timer)
            if editor.draft.timer {
                seconds("Every (seconds)", $editor.draft.every)
                Toggle("Skip when nothing has changed", isOn: $editor.draft.skipUnchanged)
                seconds("Least time between check-ins (seconds)", $editor.draft.cooldown)
            }
            Toggle("Start when it gets work", isOn: $editor.draft.wakes)
            seconds("Most things at once", $editor.draft.atOnce)
        } header: {
            Text("When it works")
        } footer: {
            Text("Skipping saves money: it still checks in once a day, and new tasks and messages reach it straight away.")
        }
        SettingsSection {
            seconds("Longest one piece of work (seconds, 0 for no limit)", $editor.draft.timeout)
            seconds("Time to finish tidily when stopped (seconds)", $editor.draft.grace)
            Toggle("Carry on after reaching its step limit", isOn: $editor.draft.continues)
            if editor.draft.continues {
                seconds("How many times", $editor.draft.attempts)
                seconds("Wait before each (seconds)", $editor.draft.delay)
            }
        } header: {
            Text("How long it works")
        }
        SettingsSection {
            if !places.isEmpty || !editor.saved.environment.isEmpty {
                SettingsPicker("Runs on", selection: $editor.draft.environment) {
                    Text("The default").tag("")
                    if !editor.draft.environment.isEmpty, !places.contains(where: { $0.id == editor.draft.environment }) { Text("Its current place").tag(editor.draft.environment) }
                    ForEach(places) { Text($0.name).tag($0.id) }
                }
            }
            ForEach(AgentTiming.tools, id: \.0) { key, title in
                Toggle(title, isOn: Binding(get: { editor.draft.needs.contains(key) }, set: { if $0 { editor.draft.needs.insert(key) } else { editor.draft.needs.remove(key) } }))
            }
        } header: {
            Text("Where it works")
        } footer: {
            Text("Turn on what its machine must have. It does not start without them.")
        }
        SettingsSection {
            SettingsSaveRow(editor: editor, valid: editor.draft.problem == nil, warn: { $0.warning(from: editor.saved, name: agent.name) }) { draft in
                // Read again: someone may have changed its account or another setting since.
                try await client.updateAgent(id: agent.id, draft.fields(over: try await client.agentSetup(id: agent.id), from: editor.saved))
            }
        } footer: {
            Text(editor.draft.problem ?? "Applies from its next piece of work.")
        }
    }
}

struct AgentVariablesView: View {
    let context: SettingsContext
    let agentId: String

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId, context.canManage {
                SettingsLoad {
                    async let agent = client.agentSetup(id: agentId)
                    let secrets = try await client.secretsToPick(companyId: company)
                    return try await (agent: agent, secrets: secrets)
                } content: { loaded, _ in
                    AgentVariablesForm(client: client, companyId: company, agent: loaded.agent, secrets: loaded.secrets)
                }
            } else {
                SettingsSection { Text("Only owners and admins can see an agent's variables.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsPage("Environment variables")
    }
}

private struct AgentVariablesForm: View {
    let client: GSAMClient
    let companyId: String
    let agent: AgentSetup
    @State private var editor: SettingsEditor<[EnvVariable]>
    @State private var secrets: [CompanySecret]
    @State private var runner = SettingsRunner()

    init(client: GSAMClient, companyId: String, agent: AgentSetup, secrets: [CompanySecret]) {
        self.client = client
        self.companyId = companyId
        self.agent = agent
        _editor = State(initialValue: SettingsEditor(EnvVariable.rows(agent.adapterConfig?["env"]?.object)))
        _secrets = State(initialValue: secrets)
    }

    var body: some View {
        EnvVariablesSection(rows: $editor.draft, secrets: $secrets, client: client, companyId: companyId, runner: runner, title: agent.name,
                            note: "Name each one the way the tool expects, for example GH_TOKEN. Names starting GSAM_ are set by GSAM and may be replaced.")
            .settingsErrors(runner)
        SettingsSection {
            SettingsSaveRow(editor: editor, valid: EnvVariable.problem(editor.draft) == nil) { rows in
                try await client.updateAgent(id: agent.id, ["adapterConfig": .object(["env": EnvVariable.value(rows)])])
            }
        } footer: {
            Text("Applies from its next piece of work.")
        }
    }
}
