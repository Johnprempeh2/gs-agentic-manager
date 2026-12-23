import Foundation
import Testing
@testable import GSAM

/// The pages for whoever runs the server, and an agent's extras, against the
/// same throwaway server (`LiveServerTests.swift`): one suite, so sign-ins stay paced.
extension LiveServerTests {
    // MARK: Who gets through

    @Test func onlyOperatorsGetThrough() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Gate")
        let sam = try await LiveServer.shared.newPerson("Sam Admin")
        // An admin of the company still does not run the server.
        try await sam.accept(try await owner.client.createInvite(companyId: company, role: .admin))
        let access = try await sam.client.settingsAccess()
        #expect(!access.instanceAdmin && access.canManageCompany(company))
        let serverRows = Set(SettingsCatalog.all.filter { $0.needs == .instanceAdmin }.map(\.id))
        #expect(serverRows.isSuperset(of: ["serverSecurity", "serverRuns", "serverAI", "serverVoice", "serverBackups", "serverTeams", "instanceAccess", "environments", "plugins", "adapters", "experimental"]))
        #expect(serverRows.isDisjoint(with: SettingsCatalog.visible(access: access, companyId: company).map(\.id)))
        #expect(serverRows.isSubset(of: SettingsCatalog.visible(access: try await owner.client.settingsAccess(), companyId: company).map(\.id)))

        let client = sam.client
        let calls: [(String, () async throws -> Void)] = [
            ("general", { try await client.setGeneral(["censorUsernameInLogs": .bool(true)]) }),
            ("two-step", { try await client.setGeneral(["requireTwoStepSignIn": .bool(true)]) }),
            ("run limits", { try await client.setRunLimits(RunLimits(runs: "1", memoryMb: "0", diskGb: "0"), runsChanged: true) }),
            ("sign-ins", { _ = try await client.signInActivity() }),
            ("people", { _ = try await client.serverPeople("") }),
            ("person", { _ = try await client.serverPerson(id: owner.id) }),
            ("promote", { try await client.setServerOperator(id: sam.id, true) }),
            ("demote", { try await client.setServerOperator(id: owner.id, false) }),
            ("company access", { try await client.change("PUT", "/api/admin/users/\(sam.id)/company-access", ["companyIds": .strings([])]) }),
            ("add environment", { try await client.saveEnvironment(id: nil, companyId: company, ["name": .string("Mine"), "driver": .string("local"), "config": .object([:])]) }),
            ("remove plugin", { try await client.removePlugin(id: "made-up") }),
            ("turn plugin off", { try await client.setPlugin(id: "made-up", on: false) }),
            ("install plugin", { try await client.installPlugin("made-up-plugin", isLocalPath: false) }),
            ("turn adapter off", { try await client.setAdapter("process", offered: false) }),
            ("install adapter", { try await client.installAdapter(AdapterInstall(package: "made-up-adapter")) }),
            ("experimental", { try await client.setExperimental("enablePipelines", .bool(true)) }),
        ]
        for (name, call) in calls {
            await #expect(throws: GSAMError.forbidden, "\(name)") { try await call() }
        }
        #expect(try await owner.client.serverPerson(id: owner.id).user?.isInstanceAdmin == true)
    }

    // MARK: Server settings

    @Test func serverSettings() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Server")
        let client = owner.client
        func general() async throws -> JSONFields { try await client.serverSettings("general") }

        try await client.setGeneral(["censorUsernameInLogs": .bool(true)])
        #expect(try await general()["censorUsernameInLogs"]?.bool == true)
        try await client.setGeneral(["censorUsernameInLogs": .bool(false)])

        // Only the limits that changed are saved, and the server's own check reads them.
        try await client.setRunLimits(RunLimits(runs: "6", memoryMb: "512", diskGb: "1"), runsChanged: false)
        #expect(try await general()["runAdmission"]?["maxConcurrentRuns"]?.int == nil)
        try await client.setRunLimits(RunLimits(runs: "3", memoryMb: "512", diskGb: "1"), runsChanged: true)
        #expect(try await general()["runAdmission"]?["maxConcurrentRuns"]?.int == 3)
        #expect(try await client.runStatus().maxConcurrentRuns == 3)
        try await client.setRunLimits(RunLimits(runs: "20", memoryMb: "0", diskGb: "0"), runsChanged: true)
        let advice = await client.runAdvice(keepFreeMb: 2048)
        #expect((advice?.maxRuns ?? 0) >= 1)

        try await client.editGeneral("strategyBoardEmail") { $0["whyRequests"] = .bool(false) }
        try await client.editGeneral("backupRetention") { $0["dailyDays"] = .number(14) }
        try await client.setGeneral(["teamCatalogFilter": .string("all"), "teamCatalogAddMode": .string("install"), "feedbackDataSharingPreference": .string("not_allowed")])
        let saved = try await general()
        #expect(saved["strategyBoardEmail"]?["whyRequests"]?.bool == false && saved["strategyBoardEmail"]?["slippageAlerts"]?.bool == true)
        #expect(saved["backupRetention"]?["dailyDays"]?.int == 14)
        #expect(saved["teamCatalogFilter"]?.string == "all" && saved["teamCatalogAddMode"]?.string == "install" && saved["feedbackDataSharingPreference"]?.string == "not_allowed")

        for route in AIRoute.choices.map(\.value).reversed() {
            try await client.setGeneral(["aiAccessRoute": route.isEmpty ? .null : .string(route)])
            #expect(try await general()["aiAccessRoute"]?.string ?? "" == route)
        }

        try await client.editGeneral("voiceCalls") { $0["speech"] = .string("off"); $0["maxMinutes"] = .number(15) }
        try await client.editGeneral("voiceCalls") { $0["vocabulary"] = .strings(VoiceSettings.words("Greyfriars\nTema, Tema")) }
        var voice = try await general()["voiceCalls"]
        #expect(voice?["speech"]?.string == "off" && voice?["maxMinutes"]?.int == 15 && voice?["vocabulary"]?.items.count == 2)
        #expect(try await !client.voiceStatus(companyId: company).ready)
        try await client.editGeneral("voiceCalls") { $0["speech"] = .string("local"); $0["voice"] = .string("bm_george"); $0["followUp"] = .bool(false) }
        voice = try await general()["voiceCalls"]
        #expect(voice?["voice"]?.string == "bm_george" && voice?["followUp"]?.bool == false && voice?["maxMinutes"]?.int == 15)

        #expect(try await client.signInActivity().counts.signedIn >= 0)
        #expect(try await client.serverHealth().deploymentMode == "authenticated")
    }

    @Test func requiringTwoStepNeedsYourOwnFirst() async throws {
        let (owner, _) = try await LiveServer.shared.newCompany("Everyone")
        // Pat has none, so the server refuses and says why.
        do {
            try await owner.client.setGeneral(["requireTwoStepSignIn": .bool(true)])
            Issue.record("the server let someone lock themselves out")
        } catch {
            #expect(settingsReason(error).localizedCaseInsensitiveContains("two-step"), "\(settingsReason(error))")
        }

        let ash = try await LiveServer.shared.newPerson("Ash Operator")
        try await owner.client.setServerOperator(id: ash.id, true)
        #expect(try await ash.client.settingsAccess().instanceAdmin)
        let flow = ash.flow(.turnOnTwoStep)
        flow.password = ash.password
        await LiveServer.pace()
        await flow.next()
        guard case let .setUp(key) = flow.step else { Issue.record("no key"); return }
        flow.code = LiveServer.code(try #require(key.secret))
        await flow.next()
        #expect(flow.step == .done)

        try await ash.client.setGeneral(["requireTwoStepSignIn": .bool(true)])
        let on = try? await ash.client.serverSettings("general")["requireTwoStepSignIn"]?.bool
        // Someone without it is held at the door while it is on.
        let heldUp = await Result { try await owner.client.companies() }
        try await ash.client.setGeneral(["requireTwoStepSignIn": .bool(false)])
        #expect(on == true)
        #expect(throws: (any Error).self) { try heldUp.get() }
        #expect(try await !owner.client.companies().isEmpty)
        try await owner.client.setServerOperator(id: ash.id, false)
        #expect(try await !ash.client.settingsAccess().instanceAdmin)
    }

    @Test func instanceAccess() async throws {
        let (owner, first) = try await LiveServer.shared.newCompany("First")
        let (_, second) = try await LiveServer.shared.newCompany("Second")
        let (_, third) = try await LiveServer.shared.newCompany("Third")
        let client = owner.client
        let lee = try await LiveServer.shared.newPerson("Lee Everywhere")
        #expect(try await client.serverPeople(" Lee Every ").map(\.id) == [lee.id])
        try await client.setCompanyAccess(id: lee.id, from: [], to: [first])
        #expect(try await client.serverPerson(id: lee.id).open == [first])
        // Someone else opened the third meanwhile: it is kept.
        try await client.setCompanyAccess(id: lee.id, from: [first], to: [first, third])
        try await client.setCompanyAccess(id: lee.id, from: [first], to: [second])
        #expect(try await client.serverPerson(id: lee.id).open == [second, third])
        #expect(try await Set(lee.client.companies().map(\.id)) == [second, third])
        #expect(try await Set(client.everyCompany().map(\.id)).isSuperset(of: [first, second, third]))
    }

    // MARK: Where agents run

    @Test func environments() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Places")
        let client = owner.client
        try await owner.connectPretendClaude(company: company, name: "Pretend Claude", token: "works")
        let account = try #require(AIAccount.choices(try await client.aiAccounts(companyId: company)).first)
        let model = try await client.models(companyId: company, harness: "claude_local", provider: "anthropic").first?.id ?? ""
        let hired = try await client.hireAgent(companyId: company, HireDraft(name: "Mover", account: account.binding, model: model), team: []).agent.id
        _ = try await client.sandboxProviders(companyId: company)

        var draft = EnvironmentDraft()
        draft.name = "Spare computer"
        draft.host = "127.0.0.1"
        draft.port = "9"
        draft.username = "nobody"
        draft.folder = "/tmp/gsam"
        draft.privateKey = "invented key, not a real one"
        draft.variables = [EnvVariable(name: "REGION", text: "west")]
        #expect(draft.problem(schema: nil) == nil)
        try await client.saveEnvironment(id: nil, companyId: company, draft.json)
        func saved() async throws -> ServerEnvironment? { try await client.environments(companyId: company).first { $0.driver == "ssh" } }
        var place = try #require(try await saved())
        // The key goes in once and never comes back.
        var again = EnvironmentDraft(place)
        #expect(again.privateKey.isEmpty && !again.keySecretId.isEmpty)
        #expect(!(String(decoding: try JSONEncoder().encode(place.config ?? [:]), as: UTF8.self)).contains("invented key"))
        again.name = "Spare computer 2"
        try await client.saveEnvironment(id: place.id, companyId: company, again.json)
        place = try #require(try await saved())
        #expect(place.name == "Spare computer 2" && EnvironmentDraft(place).keySecretId == again.keySecretId)
        #expect(EnvironmentDraft(place).variables.map(\.name) == ["REGION"])

        // Nothing listens there, so the test says so.
        #expect(try await !client.testEnvironment(id: place.id, companyId: company).ok)

        #expect(try await client.otherPlaces(companyId: company, adapterType: "claude_local").map(\.id) == [place.id])
        #expect(try await client.otherPlaces(companyId: company, adapterType: "process").isEmpty)
        // The server first looks at that computer, which is not there, and says why it will not.
        await #expect(throws: GSAMError.self) { try await client.updateAgent(id: hired, ["defaultEnvironmentId": .string(place.id)]) }

        // The default cannot be deleted.
        try await client.setDefaultEnvironment(place.id)
        #expect(try await client.environmentUse(id: place.id).blocked != nil)
        try await client.setDefaultEnvironment(nil)
        #expect(try await client.environmentUse(id: place.id).blocked == nil)
        try await client.deleteEnvironment(id: place.id, moving: [], to: nil, destroySandboxes: false)
        #expect(try await saved() == nil)
    }

    // MARK: Plugins and adapters

    /// A folder on this Mac the server can read too.
    private func folder(_ name: String, _ files: [String: String]) throws -> String {
        let folder = FileManager.default.temporaryDirectory.appending(path: "live-\(name)-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for (path, text) in files { try Data(text.utf8).write(to: folder.appending(path: path)) }
        return folder.path()
    }

    @Test func plugins() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Plugins")
        let client = owner.client
        // No way out to npm from here, and nothing at that path.
        await #expect(throws: GSAMError.self) { try await client.installPlugin("made-up-plugin-for-tests", isLocalPath: false) }
        await #expect(throws: GSAMError.self) { try await client.installPlugin("/nowhere/at/all", isLocalPath: true) }

        let bundled = try #require(try await client.bundledPlugins().first { $0.packageName.contains("kitchen-sink") })
        try await client.installPlugin(bundled.localPath, isLocalPath: true)
        let plugin = try #require(try await client.plugins().first { $0.packageName == bundled.packageName })
        #expect(plugin.isOn, "\(plugin.status) \(plugin.lastError ?? "")")
        let schema = try #require(plugin.schema)
        var config = SchemaField.defaults(schema)
        #expect(SchemaField.problem(schema, config) == nil)
        config["showSidebarEntry"] = .bool(false)
        #expect(try await client.testPluginConfig(id: plugin.id, companyId: company, config).ok)
        try await client.savePluginConfig(id: plugin.id, companyId: company, config)
        #expect(try await client.pluginConfig(id: plugin.id, companyId: company)?["showSidebarEntry"]?.bool == false)

        try await client.setPlugin(id: plugin.id, on: false)
        #expect(try await !client.plugin(id: plugin.id).isOn)
        try await client.setPlugin(id: plugin.id, on: true)
        #expect(try await client.plugin(id: plugin.id).isOn)
        try await client.removePlugin(id: plugin.id)
        #expect(try await !client.plugins().contains { $0.id == plugin.id && $0.status != "uninstalled" })
    }

    @Test func adapters() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Adapters")
        let client = owner.client
        _ = try await hire(client, company, "Uses process")
        #expect(try await client.agentsPerAdapter()["process", default: 0] >= 1)
        func adapter(_ type: String) async throws -> ServerAdapter? { try await client.adapters().first { $0.type == type } }

        try await client.setAdapter("cursor", offered: false)
        #expect(try await adapter("cursor")?.disabled == true)
        try await client.setAdapter("cursor", offered: true)
        #expect(try await adapter("cursor")?.disabled == false)

        await #expect(throws: GSAMError.self) { try await client.installAdapter(AdapterInstall(package: "made-up-adapter-for-tests")) }
        let path = try folder("adapter", [
            "package.json": #"{"name":"live-test-adapter","version":"1.2.3","type":"module","main":"index.js","exports":{".":"./index.js"}}"#,
            "index.js": "export function createServerAdapter() { return { type: 'live_test', label: 'Live test', models: [], execute: async () => ({ exitCode: 0, signal: null, timedOut: false }), testEnvironment: async () => ({ adapterType: 'live_test', status: 'pass', checks: [], testedAt: new Date().toISOString() }) }; }",
        ])
        let install = AdapterInstall(package: path, isPath: true)
        #expect(install.valid)
        try await client.installAdapter(install)
        let added = try #require(try await adapter("live_test"))
        #expect(added.isAdded && added.version == "1.2.3" && added.isLocalPath == true)
        try await client.reloadAdapter("live_test")
        try await client.removeAdapter("live_test")
        #expect(try await adapter("live_test") == nil)
    }

    @Test func experimental() async throws {
        let (owner, _) = try await LiveServer.shared.newCompany("Labs")
        let client = owner.client
        for feature in ExperimentalFeature.all where feature.key != "enableManagedSandboxOnly" {
            let was = try await client.serverSettings("experimental")[feature.key]?.bool ?? false
            try await client.setExperimental(feature.key, .bool(!was))
            #expect(try await client.serverSettings("experimental")[feature.key]?.bool == !was, "\(feature.key)")
            try await client.setExperimental(feature.key, .bool(was))
        }
        // This server has no signed plan, and says so.
        #expect(try await !client.serverPlan().isOn)
    }

    // MARK: Agent extras

    private func hire(_ client: GSAMClient, _ company: String, _ name: String, env: JSONFields = [:]) async throws -> String {
        struct Hired: Decodable { struct Made: Decodable { let id: String }; let agent: Made }
        let hired: Hired = try await client.change("POST", "/api/companies/\(company)/agent-hires", [
            "name": .string(name), "adapterType": .string("process"), "adapterConfig": .object(["command": .string("true"), "env": .object(env)]),
        ])
        return hired.agent.id
    }

    @Test func agentTimingAndVariables() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Extras")
        let client = owner.client
        let id = try await hire(client, company, "Fern")
        var agent = try await client.agentSetup(id: id)
        let before = AgentTiming(agent)
        var timing = before
        timing.timer = true
        timing.every = "900"
        timing.skipUnchanged = true
        timing.wakes = false
        timing.atOnce = "2"
        timing.timeout = "1800"
        timing.attempts = "4"
        timing.delay = "5"
        timing.needs = ["git"]
        #expect(timing.problem == nil)
        try await client.updateAgent(id: id, timing.fields(over: agent, from: before))
        agent = try await client.agentSetup(id: id)
        #expect(AgentTiming(agent) == timing)
        #expect(agent.adapterConfig?["command"]?.string == "true", "the rest of its setup is kept")
        var cleared = timing
        cleared.needs = []
        try await client.updateAgent(id: id, cleared.fields(over: agent, from: timing))
        #expect(AgentTiming(try await client.agentSetup(id: id)) == cleared)

        try await client.addSecret(companyId: company, SecretDraft(name: "Fern key", value: "invented-9"))
        let secret = try #require(try await client.secrets(companyId: company).first)
        var typed = EnvVariable(name: "API_TOKEN")
        typed.text = "invented-token"
        var linked = EnvVariable(name: "OTHER_KEY", source: .secret)
        linked.secretId = secret.id
        try await client.updateAgent(id: id, ["adapterConfig": .object(["env": EnvVariable.value([typed, linked])])])
        var rows = EnvVariable.rows(try await client.agentSetup(id: id).adapterConfig?["env"]?.object)
        #expect(rows.map(\.name) == ["API_TOKEN", "OTHER_KEY"])
        #expect(rows[0].text != "invented-token", "a typed secret is not sent back")
        #expect(rows[1].secretId == secret.id)
        // Saving with it untouched keeps it; removing a row removes it.
        rows.append(EnvVariable(name: "REGION", text: "west"))
        try await client.updateAgent(id: id, ["adapterConfig": .object(["env": EnvVariable.value(rows)])])
        rows = EnvVariable.rows(try await client.agentSetup(id: id).adapterConfig?["env"]?.object)
        #expect(rows.map(\.name) == ["API_TOKEN", "OTHER_KEY", "REGION"])
        rows.removeAll { $0.name != "REGION" }
        try await client.updateAgent(id: id, ["adapterConfig": .object(["env": EnvVariable.value(rows)])])
        #expect(EnvVariable.rows(try await client.agentSetup(id: id).adapterConfig?["env"]?.object).map(\.name) == ["REGION"])
    }

    @Test func agentPermissions() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Rights")
        let client = owner.client
        _ = try await hire(client, company, "Lead")
        let id = try await hire(client, company, "Sage")
        func agent() async throws -> AgentSetup { try await client.agentSetup(id: id) }

        try await client.setAgentPermissions(agent(), creates: false, assigns: false)
        for (key, held) in [("canConfigureAgents", "agents:configure"), ("canChangeSkills", "skills:create")] {
            try await client.setAgentPermissions(agent(), [key: .bool(true)])
            #expect(try await agent().holds(held))
            try await client.setAgentPermissions(agent(), [key: .bool(false)])
            #expect(try await !agent().holds(held))
        }
        let plain = try await agent()
        #expect(!plain.creates && !plain.assigns)

        await #expect(throws: GSAMError.self, "no shop without the website") { try await client.setAgentPermissions(agent(), ["canUseCommerce": .bool(true)]) }
        try await client.setAgentPermissions(agent(), ["websiteAccess": .string("edit"), "websiteSiteId": .null])
        #expect(try await agent().website.level == "edit")
        try await client.setAgentPermissions(agent(), ["canUseCommerce": .bool(true)])
        #expect(try await agent().commerce)
        try await client.setAgentPermissions(agent(), ["canUseCommerce": .bool(false)])
        try await client.setAgentPermissions(agent(), ["websiteAccess": .string("none"), "websiteSiteId": .null])
        #expect(try await agent().website.level == "none")

        // Contained, kept to one project, then let out again.
        struct Made: Decodable { let id: String }
        let project: Made = try await client.change("POST", "/api/companies/\(company)/projects", ["name": .string("Fair")])
        let other: Made = try await client.change("POST", "/api/companies/\(company)/projects", ["name": .string("Annex")])
        try await client.setAgentPermissions(agent(), creates: false, agent().trust(contained: true, boundary: nil, companyId: company))
        let held = try await agent()
        #expect(held.contained && held.boundary == nil)
        try await client.setAgentPermissions(agent(), agent().trust(contained: true, boundary: .init(kind: .project, id: project.id), companyId: company))
        #expect(try await agent().boundary == .init(kind: .project, id: project.id))
        try await client.addProjectAccess(agentId: id, projectId: other.id)
        #expect(try await client.projectAccess(agentId: id).contains(other.id))
        try await client.setAgentPermissions(agent(), agent().trust(contained: false, boundary: nil, companyId: company))
        #expect(try await !agent().contained)

        // Memory rights, where memory is on.
        if await client.memoryIsOn(companyId: company) {
            try await client.setMemoryRight(companyId: company, agentId: id, "memory:contribute", on: true)
            #expect(try await agent().holds("memory:contribute"))
        } else {
            await #expect(throws: GSAMError.self) { try await client.setMemoryRight(companyId: company, agentId: id, "memory:contribute", on: true) }
        }

        // Someone who only works here is refused.
        let vic = try await LiveServer.shared.newPerson("Vic Viewer")
        try await vic.accept(try await client.createInvite(companyId: company, role: .viewer))
        let now = try await agent()
        await #expect(throws: GSAMError.self) { try await vic.client.setAgentPermissions(now, creates: true) }
        await #expect(throws: GSAMError.self) { try await vic.client.setAgentPermissions(now, ["websiteAccess": .string("edit")]) }
        await #expect(throws: GSAMError.self) { try await vic.client.updateAgent(id: id, ["adapterConfig": .object(["timeoutSec": .number(1)])]) }
        #expect(try await !agent().creates)
    }

    @Test func pipelinesAccess() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Cases")
        let client = owner.client
        let id = try await hire(client, company, "Clerk")
        try await client.setExperimental("enablePipelines", .bool(false))
        #expect(await client.hiddenSettings().contains("feature.pipelines"))
        await #expect(throws: GSAMError.self) { _ = try await client.pipelineAccess(companyId: company) }
        try await client.setExperimental("enablePipelines", .bool(true))
        #expect(await !client.hiddenSettings().contains("feature.pipelines"))

        for name in ["Leads", "Refunds"] { try await client.change("POST", "/api/companies/\(company)/pipelines", ["key": .string(name.lowercased()), "name": .string(name)]) }
        var matrix = try await client.pipelineAccess(companyId: company)
        #expect(matrix.canManage && matrix.open.count == 2)
        let leads = try #require(matrix.open.first { $0.name == "Leads" }).id
        func row() async throws -> PipelineMatrix.Row {
            matrix = try await client.pipelineAccess(companyId: company)
            return try #require(matrix.agents.first { $0.agentId == id })
        }
        try await client.setPipelineAccess(companyId: company, agentId: id, pipelineId: nil, level: "view")
        #expect(try await row().allPipelinesLevel == "view")
        try await client.setPipelineAccess(companyId: company, agentId: id, pipelineId: leads, level: "work_cases")
        let mixed = try await row()
        #expect(mixed.levels[leads] == "work_cases" && mixed.allPipelinesLevel == nil)
        #expect((mixed.lastChanges?[leads] ?? nil)?.at != nil)

        let vic = try await LiveServer.shared.newPerson("Val Viewer")
        try await vic.accept(try await client.createInvite(companyId: company, role: .viewer))
        #expect(try await !vic.client.pipelineAccess(companyId: company).canManage)
        await #expect(throws: GSAMError.self) { try await vic.client.setPipelineAccess(companyId: company, agentId: id, pipelineId: nil, level: "administer") }
    }

    @Test func skillVersionsAndKeys() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Versions")
        let client = owner.client
        let made = try await client.addSkill(companyId: company, SkillDraft(name: "Brief", about: "One page"))
        let first = try await client.skillText(companyId: company, id: made.id)
        try await client.change("POST", "/api/companies/\(company)/skills/\(made.id)/versions", ["label": .string("First")])
        try await client.saveSkillText(companyId: company, id: made.id, first + "\nChanged.\n")
        let versions = try await client.skillVersions(companyId: company, id: made.id)
        let version = try #require(versions.first { $0.label == "First" })
        #expect(version.fileInventory.contains { $0.content == first })
        try await client.restoreSkill(companyId: company, id: made.id, to: version)
        #expect(try await client.skillText(companyId: company, id: made.id) == first)
        #expect(try await client.skillVersions(companyId: company, id: made.id).contains { $0.label == "Restore of v\(version.revisionNumber)" })

        try await client.shareSkill(companyId: company, id: made.id, scope: "private")
        #expect(try await client.skill(companyId: company, id: made.id).sharingScope == "private")
        try await client.shareSkill(companyId: company, id: made.id, scope: "company")
        #expect(try await client.skill(companyId: company, id: made.id).sharingScope == "company")

        let keys = try await client.keysNeeded(companyId: company)
        #expect(!keys.items.isEmpty && keys.waiting > 0 && keys.lines.contains("="))
    }
}

private extension Result where Failure == any Error {
    init(_ work: () async throws -> Success) async {
        do { self = .success(try await work()) } catch { self = .failure(error) }
    }
}
