import Foundation
import Testing
@testable import GSAM

/// The rules behind the server pages and an agent's extras.
@Suite struct SettingsOperatorTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport) }

    private func body(_ method: String, _ path: String) throws -> JSONFields {
        let request = try #require(transport.sent.last { $0.httpMethod == method && $0.url?.path() == path }, "\(method) \(path)")
        return try JSONDecoder().decode(JSONFields.self, from: request.httpBody ?? Data("{}".utf8))
    }

    private func agent(_ json: String) throws -> AgentSetup { try JSONDecoder().decode(AgentSetup.self, from: Data(json.utf8)) }

    // MARK: Who sees them

    @Test func onlyOperatorsSeeTheServerRows() throws {
        let server = Set(SettingsCatalog.all.filter { $0.needs == .instanceAdmin }.map(\.id))
        #expect(server.count >= 11)
        for role in ["owner", "admin", "operator", "viewer"] {
            let rows = Set(SettingsCatalog.visible(access: try SettingsTests.access(role: role), companyId: "c1").map(\.id))
            #expect(rows.isDisjoint(with: server), "\(role)")
        }
    }

    @Test func pipelinesNeedThePlan() async throws {
        let owner = try SettingsTests.access(role: "owner")
        transport.on("GET /api/health", json: #"{"hiddenSettings":["company.export"]}"#)
        transport.on("GET /api/instance/settings/experimental", json: #"{"enablePipelines":false}"#)
        let hidden = await client.hiddenSettings()
        #expect(hidden == ["company.export", "feature.pipelines", "feature.companyDeletion"])
        #expect(!SettingsCatalog.visible(access: owner, companyId: "c1", hidden: hidden).contains { $0.id == "pipelineAccess" })
        #expect(SettingsCatalog.visible(access: owner, companyId: "c1").contains { $0.id == "pipelineAccess" })
    }

    // MARK: Warnings

    @Test func tighterRunLimitsWarn() {
        let saved = RunLimits(runs: "6", memoryMb: "2048", diskGb: "20")
        #expect(RunLimits(runs: "2", memoryMb: "2048", diskGb: "20").warning(after: saved) != nil)
        #expect(RunLimits(runs: "8", memoryMb: "4096", diskGb: "20").warning(after: saved) != nil)
        #expect(RunLimits(runs: "8", memoryMb: "1024", diskGb: "0").warning(after: saved) == nil)
        for wrong in ["", "0", "1001", "2.5", "-1", "²"] { #expect(RunLimits(runs: wrong, memoryMb: "0", diskGb: "0").values == nil, "\(wrong)") }
    }

    @Test func anAgentThatWouldStopWorkingWarns() {
        var saved = AgentTiming()
        saved.wakes = true
        var draft = saved
        #expect(draft.warning(from: saved, name: "Mica") == nil)
        draft.wakes = false
        #expect(draft.warning(from: saved, name: "Mica")?.message.contains("does nothing") == true)
        draft.timer = true
        #expect(draft.warning(from: saved, name: "Mica")?.message.contains("timer") == true)
        draft = saved
        draft.timeout = "30"
        #expect(draft.warning(from: saved, name: "Mica") != nil)
        draft.timeout = "3600"
        #expect(draft.warning(from: saved, name: "Mica") == nil)
        draft.attempts = "11"
        #expect(draft.problem != nil)
        draft.continues = false
        #expect(draft.problem == nil)
    }

    // MARK: What is sent

    @Test func aServerGroupKeepsWhatElseIsInIt() async throws {
        transport.on("GET /api/instance/settings/general", json: #"{"voiceCalls":{"speech":"local","vocabulary":["Tema"]}}"#)
        transport.on("PATCH /api/instance/settings/general", json: "{}")
        try await client.editGeneral("voiceCalls") { $0["maxMinutes"] = .number(15) }
        let sent = try body("PATCH", "/api/instance/settings/general")["voiceCalls"]
        #expect(sent == .object(["speech": .string("local"), "vocabulary": .strings(["Tema"]), "maxMinutes": .number(15)]))
    }

    @Test func companyAccessKeepsWhatOthersChanged() async throws {
        transport.on("GET /api/admin/users/u2/company-access", json: #"{"companyAccess":[{"id":"m1","companyId":"c1","status":"active"},{"id":"m3","companyId":"c3","status":"active"}]}"#)
        transport.on("PUT /api/admin/users/u2/company-access", json: "{}")
        try await client.setCompanyAccess(id: "u2", from: ["c1"], to: ["c2"])
        #expect(try body("PUT", "/api/admin/users/u2/company-access")["companyIds"] == .strings(["c2", "c3"]))
    }

    @Test func environmentChangesNameTheCompanyInTheQuery() async throws {
        transport.on("PATCH /api/environments/e1", json: "{}")
        try await client.saveEnvironment(id: "e1", companyId: "c1", ["name": .string("A")])
        #expect(transport.sent.last?.url?.query() == "companyId=c1")
        #expect(transport.sent.last?.url?.path() == "/api/environments/e1")
    }

    @Test func deletingAnEnvironmentMovesItsAgentsFirst() async throws {
        transport.on("PATCH /api/agents/", json: "{}")
        transport.on("DELETE /api/environments/e1", json: "{}")
        try await client.deleteEnvironment(id: "e1", moving: ["a1", "a2"], to: "e2", destroySandboxes: true)
        #expect(transport.sent.map { $0.url?.path() } == ["/api/agents/a1", "/api/agents/a2", "/api/environments/e1"])
        #expect(try body("PATCH", "/api/agents/a2") == ["defaultEnvironmentId": .string("e2")])
        #expect(transport.sent.last?.url?.query() == "destroyReusableSandboxLeases=true")
    }

    @Test func timingKeepsTheRestOfTheSetup() throws {
        let saved = try agent(#"{"id":"a","name":"Mica","adapterType":"claude_local","adapterConfig":{"model":"m","timeoutSec":60},"runtimeConfig":{"modelProfiles":{"cheap":{}},"heartbeat":{"enabled":true,"intervalSec":600,"other":1}}}"#)
        let before = AgentTiming(saved)
        #expect(before.timer && before.every == "600" && before.timeout == "60" && before.grace == "15" && before.wakes)
        var draft = before
        draft.cooldown = "30"
        let fields = draft.fields(over: saved, from: before)
        #expect(fields["runtimeConfig"]?["modelProfiles"] != nil)
        #expect(fields["runtimeConfig"]?["heartbeat"]?["other"]?.int == 1)
        #expect(fields["runtimeConfig"]?["heartbeat"]?["cooldownSec"]?.int == 30)
        #expect(fields["adapterConfig"]?["requiredCapabilities"] == nil && fields["defaultEnvironmentId"] == nil)
    }

    @Test func untouchedVariablesGoBackAsTheyWere() {
        let saved: JSONFields = ["TOKEN": .object(["type": .string("plain"), "value": .string(EnvVariable.hidden)]), "KEY": .object(["type": .string("secret_ref"), "secretId": .string("s1"), "version": .number(3)])]
        var rows = EnvVariable.rows(saved)
        #expect(EnvVariable.value(rows) == .object(saved))
        #expect(EnvVariable.problem(rows) == nil)
        rows.append(EnvVariable(name: "TOKEN", text: "x"))
        #expect(EnvVariable.problem(rows) != nil, "the same name twice")
        #expect(EnvVariable.problem([EnvVariable(name: "1 BAD", text: "x")]) != nil)
    }

    @Test func permissionsAlwaysCarryTheOtherSwitches() async throws {
        transport.on("PATCH /api/agents/a/permissions", json: "{}")
        let mica = try agent(#"{"id":"a","name":"Mica","adapterType":"claude_local","permissions":{"canCreateAgents":false,"canCreateSkills":false},"access":{"canAssignTasks":true,"grants":[{"permissionKey":"agents:configure","scope":null},{"permissionKey":"skills:create","scope":{"folderId":"f"}},{"permissionKey":"website:view","scope":{"siteId":"s1"}}]}}"#)
        #expect(mica.holds("agents:configure") && !mica.holds("skills:create") && mica.holdsPart("skills:create"))
        #expect(mica.website.level == "view" && mica.website.sites == ["s1"] && !mica.commerce)
        try await client.setAgentPermissions(mica, ["canConfigureAgents": .bool(false)])
        #expect(try body("PATCH", "/api/agents/a/permissions") == ["canCreateAgents": .bool(false), "canCreateSkills": .bool(false), "canAssignTasks": .bool(true), "canConfigureAgents": .bool(false)])
    }

    @Test func containingAnAgentKeepsOneFence() throws {
        let mica = try agent(#"{"id":"a","name":"Mica","adapterType":"claude_local","permissions":{"trustPreset":"low_trust_review","authorizationPolicy":{"note":"kept","trustBoundary":{"mode":"low_trust_review","projectIds":["p1"],"allowed":["x"]}}}}"#)
        #expect(mica.contained && mica.boundary == .init(kind: .project, id: "p1"))
        let task = mica.trust(contained: true, boundary: .init(kind: .task, id: "i1"), companyId: "c1")["authorizationPolicy"]
        #expect(task?["trustBoundary"] == .object(["mode": .string("low_trust_review"), "companyId": .string("c1"), "issueIds": .strings(["i1"]), "allowed": .strings(["x"])]))
        let out = mica.trust(contained: false, boundary: nil, companyId: "c1")
        #expect(out["trustPreset"] == .string("standard") && out["authorizationPolicy"] == .object(["note": .string("kept")]))
    }

    @Test func installingSaysExactlyWhat() {
        let package = AdapterInstall(package: " @maker/adapter ", version: "1.2.0")
        #expect(package.valid && package.message.contains("version 1.2.0 of the npm package @maker/adapter"))
        for wrong in ["", "../x", "a b", "x; rm", "--flag", "@-x/y", "https://x.example/a.tgz"] { #expect(!AdapterInstall(package: wrong).valid, "\(wrong)") }
        #expect(AdapterInstall(package: "/opt/adapter", isPath: true).valid && !AdapterInstall(package: "adapter", isPath: true).valid)
    }

    @Test func keyLinesNeverHoldAValue() throws {
        let keys = try JSONDecoder().decode(KeysNeeded.self, from: Data(#"{"envFile":"/srv/.env","items":[{"id":"a","name":"Maps","unlocks":"x","state":"needs_key","variables":[{"name":"MAPS_KEY","set":false},{"name":"MAPS_ID","set":true}],"howToGet":"y","note":null},{"id":"b","name":"Done","unlocks":"x","state":"ready","variables":[{"name":"B","set":true}],"howToGet":"y","note":null}]}"#.utf8))
        #expect(keys.waiting == 1)
        #expect(keys.lines == "# Maps\nMAPS_KEY=")
    }
}
