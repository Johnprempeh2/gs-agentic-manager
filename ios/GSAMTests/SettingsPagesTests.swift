import Foundation
import SwiftUI
import Testing
import UIKit
@testable import GSAM

/// Settings must not send people to the website.
@Suite struct SettingsWebTests {
    /// The only rows that may still open a website page, and why.
    static let allowed: [String: String] = [:]

    /// A misspelt symbol draws an empty tile and nothing else complains.
    @Test func everyNamedSymbolExists() throws {
        let app = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "GSAM")
        let named = /(?:symbol|systemImage|systemName): "([a-z0-9.]+)"/
        var seen: Set<String> = []
        for case let file as URL in try #require(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil)) where file.pathExtension == "swift" {
            for match in try String(contentsOf: file, encoding: .utf8).matches(of: named) where seen.insert(String(match.1)).inserted {
                #expect(UIImage(systemName: String(match.1)) != nil, "\(match.1) in \(file.lastPathComponent)")
            }
        }
        #expect(seen.count > 50)
    }

    @Test func onlyTheListedRowsOpenTheWebsite() {
        #expect(Set(SettingsCatalog.all.filter(\.opensOnWeb).map(\.id)) == Set(Self.allowed.keys))
        // "Open GSAM on the web" is a convenience: nothing else uses that action.
        #expect(SettingsCatalog.all.filter { $0.destination == .action(.openWebsite) }.map(\.id) == ["website"])
    }

    /// No page's own code links to the website either. `SettingsView` holds
    /// the shared pieces the catalog rows and Connectors use.
    @Test func noSettingsPageLinksToTheWebsite() throws {
        let ios = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        let folder = ios.appending(path: "GSAM/Features/Settings")
        var files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "SettingsView.swift" && $0.lastPathComponent != "SettingsAccess.swift" }
        #expect(files.count >= 15)
        files += ["Features/Onboarding/FirstRun.swift", "Features/Messages/MessagesView.swift", "Features/Agents/AgentsView.swift", "Features/Team/TeamLiveView.swift"]
            .map { ios.appending(path: "GSAM/\($0)") }
        for file in files {
            let source = try String(contentsOf: file, encoding: .utf8)
            for link in ["WebSettingsRow(", "webURL(path:", "openSettingsWeb", "settingsWebURL(", "SafariView(", "agents/new", "on the website; they"] {
                #expect(!source.contains(link), "\(file.lastPathComponent) uses \(link)")
            }
        }
        // The shared file defines its row and nothing uses it there.
        let shared = try String(contentsOf: folder.appending(path: "SettingsView.swift"), encoding: .utf8)
        #expect(!shared.contains("WebSettingsRow("))
    }

    @Test func linksOpenAPageByItsRow() {
        #expect(SettingsView.path(forSection: "hire") == [.hire])
        #expect(SettingsView.path(forSection: "members") == [.members])
        #expect(SettingsView.path(forSection: "export") == [.exportCompany])
        #expect(SettingsView.path(forSection: "nonsense").isEmpty)
    }

    @Test func searchFindsTheNewPages() throws {
        let all = SettingsCatalog.visible(access: try SettingsTests.access(role: "owner", instanceAdmin: true), companyId: "c1")
        for (words, id) in ["logo": "company", "join link": "invites", "archive": "pause", "webhooks": "integrations", "ticket": "support",
                            "add agent": "hire", "by model": "costs", "invoice": "billing", "new password": "password", "permissions owner": "members",
                            "two-step everyone": "serverSecurity", "most agents": "serverRuns", "sandbox": "environments", "missing key": "keysNeeded", "cases administer": "pipelineAccess",
                            "restore": "skills", "npm": "plugins", "claude codex": "adapters", "board secretary": "experimental", "promote": "instanceAccess", "retention": "serverBackups",
                            "share zip": "export", "upload package": "import", "erase": "deleteCompany", "qr": "anotherDevice", "new phone": "anotherDevice"] {
            #expect(SettingsCatalog.search(words, in: all).map(\.id).contains(id), "\(words)")
        }
    }
}

/// What each page sends.
@Suite struct SettingsPagesTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport) }

    /// The last request with this method and path, as JSON.
    private func body(_ method: String, _ path: String) throws -> [String: JSONValue] {
        let request = try #require(transport.sent.last { $0.httpMethod == method && $0.url?.path() == path }, "\(method) \(path)")
        return try JSONDecoder().decode([String: JSONValue].self, from: request.httpBody ?? Data("{}".utf8))
    }

    private func ok(_ match: String, _ json: String = "{}") { transport.on(match, json: json) }

    // MARK: Forms

    @MainActor
    @Test func aFailedSaveKeepsWhatWasTyped() async {
        let editor = SettingsEditor("old")
        editor.draft = "typed"
        #expect(await editor.save { _ in throw GSAMError.server(status: 500, message: "Down") } == false)
        #expect(editor.draft == "typed")
        #expect(editor.dirty)
        #expect(editor.phase == .failed(GSAMError.server(status: 500, message: "Down").localizedDescription))
        var sent: String?
        #expect(await editor.save { sent = $0 })
        #expect(sent == "typed")
        #expect(!editor.dirty)
        #expect(editor.phase == .saved)
    }

    @MainActor
    @Test func aSensitiveChangeStopsWithoutFaceID() async {
        let runner = SettingsRunner(gate: SensitiveGate(authenticator: FakeAuthenticator(.failed)))
        var ran = false
        #expect(await runner.run("Remove", sensitive: true) { ran = true } == false)
        #expect(!ran)
        #expect(await runner.run("Rename") { throw GSAMError.forbidden } == false)
        #expect(runner.error == "Your role can't change this. Ask an owner or admin.")
    }

    @Test func aFileThatChangedOnTheServerIsNotOverwritten() async throws {
        var written: String?
        await #expect(throws: FileConflict.self) {
            try await saveFile("mine", base: "old", read: { "theirs" }, write: { written = $0 })
        }
        #expect(written == nil)
        try await saveFile("mine", base: "old", overwrite: true, read: { "theirs" }, write: { written = $0 })
        #expect(written == "mine")
        try await saveFile("mine 2", base: "old", read: { "old" }, write: { written = $0 })
        #expect(written == "mine 2")
    }

    // MARK: People

    @Test func memberChangesKeepTheOtherPermissions() async throws {
        ok("PATCH /api/companies/c1/members")
        try await client.updateMember(companyId: "c1", id: "m2", role: .viewer, status: "suspended")
        #expect(try body("PATCH", "/api/companies/c1/members/m2") == ["status": .string("suspended"), "membershipRole": .string("viewer")])

        let member = CompanyMember(id: "m2", principalId: "u2", status: "active", grants: [.init(permissionKey: "agents:create"), .init(permissionKey: CompanyMember.reviewKey)])
        let grants = member.grants(reviewsForOthers: false, agentLimit: ["ag1"])
        #expect(grants.map(\.permissionKey) == ["agents:create", CompanyMember.allowListKey])
        try await client.setMemberGrants(companyId: "c1", id: "m2", grants)
        guard case let .array(sent)? = try body("PATCH", "/api/companies/c1/members/m2/permissions")["grants"] else { Issue.record("no grants"); return }
        #expect(sent.count == 2)
    }

    @Test func removingSomeoneAsksForAPlanFirst() async throws {
        ok("POST /api/companies/c1/members/m2/handover", #"{"items":[],"blockers":["Owns a company"],"warnings":[]}"#)
        let plan = try await client.handOver(companyId: "c1", memberId: "m2", to: "u1", dryRun: true)
        #expect(plan.blockers == ["Owns a company"])
        #expect(try body("POST", "/api/companies/c1/members/m2/handover")["dryRun"] == .bool(true))
    }

    @Test func invitesAreForPeopleWithOneRole() async throws {
        ok("POST /api/companies/c1/invites", #"{"inviteUrl":"https://x.example/i"}"#)
        #expect(try await client.createInvite(companyId: "c1", role: .admin).inviteUrl == "https://x.example/i")
        let sent = try body("POST", "/api/companies/c1/invites")
        #expect(sent["allowedJoinTypes"] == .string("human"))
        #expect(sent["humanRole"] == .string("admin"))
    }

    // MARK: Agents

    private var agent: AgentSetup {
        AgentSetup(id: "a1", name: "Mica", adapterType: "claude_local", adapterConfig: ["model": .string("m1")],
                   runtimeConfig: ["heartbeat": .object(["enabled": .bool(true)]), "aiConnection": AIBinding(provider: "anthropic", method: "subscription", mode: "responsible_user").json])
    }

    @Test func aModelChangeSendsOnlyTheModel() async throws {
        ok("PATCH /api/agents/a1")
        try await client.setAgentModel(agent, model: "m2", effort: "high", account: agent.aiBinding)
        #expect(try body("PATCH", "/api/agents/a1") == ["adapterConfig": .object(["model": .string("m2"), "effort": .string("high")])])
    }

    @Test func anotherAccountKeepsTheRestOfTheRuntime() async throws {
        ok("PATCH /api/agents/a1")
        let shared = AIBinding(provider: "openai", method: "api_key", mode: "shared", connectionId: "c", grantId: "g")
        try await client.setAgentModel(agent, model: "", effort: "", account: shared)
        let sent = try body("PATCH", "/api/agents/a1")
        #expect(sent["adapterType"] == .string("codex_local"))
        #expect(sent["runtimeConfig"] == .object(["heartbeat": .object(["enabled": .bool(true)]), "aiConnection": shared.json]))
    }

    @Test func accountsOfferEachPersonsOwnOnceAndEverySharedOne() {
        func account(_ id: String, _ ownership: String, isDefault: Bool = false, status: String = "connected") -> AIAccount {
            AIAccount(id: id, grantId: "g", provider: "anthropic", method: "subscription", name: id, ownership: ownership, isDefault: isDefault, status: status)
        }
        let labels = AIAccount.choices([account("a", "personal", isDefault: true), account("b", "personal"), account("c", "shared"), account("d", "shared", status: "expired")]).map(\.label)
        #expect(labels == ["Claude (personal)", "Claude: c"])
    }

    @Test func hiringSendsTheWebsitesDefaults() async throws {
        ok("GET /api/companies/c1/environments", "[]")
        ok("GET /api/instance/settings", "{}")
        ok("POST /api/companies/c1/adapters/codex_local/test-environment", #"{"status":"pass","checks":[{"code":"codex_hello_probe_passed","level":"info"}]}"#)
        ok("POST /api/companies/c1/agent-hires", #"{"agent":{"id":"n1","name":"Sage"},"approval":{"id":"ap1"}}"#)
        let account = AIBinding(provider: "openai", method: "subscription", mode: "responsible_user")
        let result = try await client.hireAgent(companyId: "c1", HireDraft(name: " Sage ", account: account, look: GemLook(palette: "gs-tide", shape: .heart)), team: [])
        #expect(result.waits)
        let sent = try body("POST", "/api/companies/c1/agent-hires")
        #expect(sent["name"] == .string("Sage"))
        #expect(sent["role"] == .string("ceo"))
        #expect(sent["onboardingFirstAgent"] == .bool(true))
        #expect(sent["appearance"] == GemLook(palette: "gs-tide", shape: .heart).saved)
        #expect(sent["adapterType"] == .string("codex_local"))
        // ui/src/components/new-agent/NewAgentSetup.tsx sends the same.
        guard case let .object(config)? = sent["adapterConfig"], case let .object(runtime)? = sent["runtimeConfig"] else { Issue.record("no config"); return }
        #expect(config["dangerouslyBypassApprovalsAndSandbox"] == .bool(true))
        #expect(config["model"] == .string("gpt-5.6-sol"))
        #expect(runtime["aiConnection"] == account.json)
    }

    @Test func nobodyIsHiredOnAnAccountThatFailsItsTest() async throws {
        ok("GET /api/companies/c1/environments", "[]")
        ok("GET /api/instance/settings", "{}")
        // Ready to run, then no hello from the CLI: the second answer decides.
        transport.on("POST /api/companies/c1/adapters/claude_local/test-environment",
                     FakeTransport.Reply(body: #"{"status":"pass","checks":[{"code":"claude_acp_runtime_scaffold","level":"info"}]}"#),
                     FakeTransport.Reply(body: #"{"status":"warn","checks":[{"code":"claude_hello_probe_timed_out","level":"warn","message":"Claude hello probe timed out."}]}"#))
        let account = AIBinding(provider: "anthropic", method: "subscription", mode: "responsible_user")
        await #expect(throws: ConnectionTest.Failure(detail: "Claude hello probe timed out.")) {
            _ = try await client.hireAgent(companyId: "c1", HireDraft(name: "Sage", account: account), team: [])
        }
        let tests = transport.sent.filter { $0.url?.path().hasSuffix("test-environment") == true }
        #expect(tests.count == 2)
        #expect(!transport.sent.contains { $0.url?.path().hasSuffix("agent-hires") == true })
    }

    @Test func aiCompaniesAreSpelledTheirWay() {
        #expect(["openai", "xai", "openrouter", "somebody_new"].map(AgentHarness.maker) == ["OpenAI", "xAI", "OpenRouter", "somebody_new"])
    }

    @Test func aServerWithOnePlaceForAgentsIsRespected() throws {
        let local = ServerEnvironment(id: "l", name: "Local", driver: "local", status: "active")
        let pod = ServerEnvironment(id: "k", name: "K8s", driver: "sandbox", status: "active", config: ["provider": .string("kubernetes")], metadata: ["managedByPaperclip": .bool(true)])
        #expect(try ServerEnvironment.forced(executionMode: nil, managedOnly: false, in: [local]) == nil)
        #expect(try ServerEnvironment.forced(executionMode: "kubernetes", managedOnly: false, in: [local, pod]) == "k")
        #expect(try ServerEnvironment.forced(executionMode: nil, managedOnly: true, in: [local, pod]) == "k")
        #expect(throws: ServerEnvironment.NoEnvironment.self) { try ServerEnvironment.forced(executionMode: "kubernetes", managedOnly: false, in: [local]) }
    }

    // MARK: Company and money

    @Test func amountsAreReadExactly() {
        #expect(MoneyText.cents("12.50") == 1250)
        #expect(MoneyText.cents("12,5") == 1250)
        #expect(MoneyText.cents("1,250.00") == nil)
        #expect(MoneyText.cents("-5") == nil)
        #expect(MoneyText.cents("") == nil)
        #expect(MoneyText.text(1205) == "12.05")
    }

    @Test func aBudgetSendsEveryField() async throws {
        ok("POST /api/companies/c1/budget")
        try await client.setBudget(companyId: "c1", scopeType: "agent", scopeId: "a1", windowKind: "calendar_month_utc", BudgetDraft(amount: "250", warnPercent: 70, hardStop: false, notify: true))
        let sent = try body("POST", "/api/companies/c1/budgets/policies")
        #expect(sent["amount"] == .number(25_000))
        #expect(sent["warnPercent"] == .number(70))
        #expect(sent["hardStopEnabled"] == .bool(false))
        try await client.resolveBudgetIncident(companyId: "c1", id: "i1", raiseTo: nil)
        #expect(try body("POST", "/api/companies/c1/budget-incidents/i1/resolve") == ["action": .string("keep_paused")])
    }

    @Test func aMoneyRefusalSaysWhy() async {
        transport.on("POST /api/companies/c1/budgets/policies", json: #"{"error":"Above the operator's limit of $500.","code":"budget_above_operator_ceiling"}"#, status: 403)
        await #expect(throws: GSAMError.server(status: 403, message: "Above the operator's limit of $500.")) {
            try await client.setBudget(companyId: "c1", scopeType: "company", scopeId: "c1", windowKind: "calendar_month_utc", BudgetDraft(amount: "900"))
        }
    }

    // MARK: Profile, support, secrets

    @Test func savingANameKeepsThePhoto() async throws {
        ok("PATCH /api/auth/profile", #"{"id":"u1","name":"Jo"}"#)
        _ = try await client.updateProfile(name: "Jo", image: "/api/assets/a/content")
        #expect(try body("PATCH", "/api/auth/profile") == ["name": .string("Jo"), "image": .string("/api/assets/a/content")])
    }

    @Test func onlyAFaultCanBeUrgent() async throws {
        ok("POST /api/companies/c1/client-support/tickets", #"{"id":"t","kind":"upgrade","title":"T","summary":"","priority":"P3","status":"queued","createdAt":"2026-12-01T00:00:00.000Z"}"#)
        _ = try await client.openSupportTicket(companyId: "c1", SupportDraft(kind: "upgrade", title: "T", priority: "P1"))
        #expect(try body("POST", "/api/companies/c1/client-support/tickets")["priority"] == .string("P3"))
        #expect(SupportDraft(title: " ").problem != nil)
        #expect(SupportDraft(title: "T", summary: String(repeating: "x", count: 4001)).problem != nil)
    }

    @Test func aSecretIsSentOnceAndNeverRead() async throws {
        ok("POST /api/companies/c1/secrets")
        try await client.addSecret(companyId: "c1", SecretDraft(name: "Key", value: " v ", about: ""))
        #expect(try body("POST", "/api/companies/c1/secrets") == ["name": .string("Key"), "value": .string(" v "), "description": .null])
    }

    @Test func aPersonsOwnKeyIsAddedThenReplaced() async throws {
        let path = "/api/companies/c1/me/user-secrets"
        ok("POST \(path)")
        ok("PATCH \(path)")
        var entry = PersonalKey(definition: PersonalKeyKind(id: "d1", key: "K", name: "K"))
        #expect(entry.missing && entry.state == "Not added")
        try await client.savePersonalKey(companyId: "c1", entry, value: " v ")
        #expect(try body("POST", path) == ["definitionId": .string("d1"), "value": .string(" v ")])

        entry.secret = PersonalKey.Mine(id: "s1", status: "active")
        #expect(!entry.missing)
        try await client.savePersonalKey(companyId: "c1", entry, value: "w")
        #expect(try body("POST", "\(path)/s1/rotate") == ["value": .string("w")])
        #expect(!transport.sent.contains { $0.httpMethod == "PATCH" })

        // One that was off comes back on with its new value.
        entry.secret?.status = "disabled"
        #expect(entry.missing)
        try await client.savePersonalKey(companyId: "c1", entry, value: "x")
        #expect(try body("PATCH", "\(path)/s1") == ["status": .string("active")])

        #expect(PersonalKeyDraft(name: " Café API-key 2 ").key == "CAFE_API_KEY_2")
        #expect(!PersonalKeyDraft(name: "!!").ready)
        #expect(await PersonalKeysView.summary([entry]) == "1 key still needs you.")
    }

    @Test func anUpdatesAddressMustBeHTTPS() {
        #expect(OutboundDraft(name: "S", url: "https://hooks.example/x").ready)
        #expect(!OutboundDraft(name: "S", url: "http://hooks.example/x").ready)
        #expect(!OutboundDraft(name: "S", url: "https://").ready)
        #expect(!OutboundDraft(name: "S", url: "https://hooks.example/x", events: []).ready)
    }

    // MARK: Password and two-step

    @MainActor
    private func flow(_ purpose: PasswordFlow.Purpose, _ answer: FakeAuthenticator) -> PasswordFlow {
        PasswordFlow(purpose: purpose, client: client, email: "jo@example.com", gate: SensitiveGate(authenticator: answer))
    }

    @MainActor
    @Test func changingThePasswordForgetsEveryPassword() async throws {
        ok("POST /api/auth/")
        let flow = flow(.changePassword, FakeAuthenticator(.approved))
        flow.password = "old password 1"
        flow.newPassword = "a new password 2"
        flow.newPasswordAgain = "a new password 2"
        await flow.next()
        #expect(flow.step == .done)
        #expect(flow.password.isEmpty && flow.newPassword.isEmpty && flow.newPasswordAgain.isEmpty)
        #expect(try body("POST", "/api/auth/change-password")["revokeOtherSessions"] == .bool(true))
        // The app's own key never goes with a password, and the short sign-in ends.
        #expect(transport.sent.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil })
        #expect(transport.sent.last?.url?.path() == "/api/auth/sign-out")
    }

    @MainActor
    @Test func aWrongPasswordIsClearedAndSaid() async {
        transport.on("POST /api/auth/sign-in/email", json: #"{"message":"Invalid email or password"}"#, status: 401)
        ok("POST /api/auth/sign-out")
        let flow = flow(.turnOffTwoStep, FakeAuthenticator(.approved))
        flow.password = "wrong"
        await flow.next()
        #expect(flow.step == .password)
        #expect(flow.password.isEmpty)
        #expect(flow.error == "Invalid email or password")
    }

    @MainActor
    @Test func noFaceIDNoPasswordSent() async {
        let flow = flow(.turnOffTwoStep, FakeAuthenticator(.cancelled))
        flow.password = "right"
        await flow.next()
        #expect(transport.sent.isEmpty)
    }

    /// Every step of two-step sign-in, on and off. `TEST_RUNNER_GSAM_SHOTS=<folder>` also
    /// saves each page as a picture: the demo app stops at the phone's own passcode.
    @MainActor
    @Test func twoStepGoesThroughItsSteps() async throws {
        transport.on("POST /api/auth/sign-in/email", json: #"{"twoFactorRedirect":true}"#)
        transport.on("POST /api/auth/two-factor/enable", json: #"{"totpURI":"otpauth://totp/GSAM:jo?secret=MADEUPKEY234567&issuer=GSAM","backupCodes":["demo1-aaaaa","demo2-bbbbb","demo3-ccccc"]}"#)
        ok("POST /api/auth/")
        let flow = flow(.turnOnTwoStep, FakeAuthenticator(.approved))
        flow.password = "right"
        await flow.next()
        #expect(flow.step == .code)
        try await shoot(flow, "two-code")
        flow.usesBackupCode = true
        try await shoot(flow, "two-backup-code")
        flow.usesBackupCode = false
        flow.code = "123 456"
        await flow.next()
        guard case let .setUp(key) = flow.step else { Issue.record("no key step"); return }
        #expect(key.secret == "MADEUPKEY234567" && flow.password.isEmpty)
        try await shoot(flow, "two-key")
        flow.code = "123456"
        await flow.next()
        #expect(flow.step == .done && flow.backupCodes == key.backupCodes)
        try await shoot(flow, "two-backup-codes")
        flow.leave()
        #expect(flow.backupCodes.isEmpty)
    }

    @MainActor
    private func shoot(_ flow: PasswordFlow, _ name: String) async throws {
        guard let folder = ProcessInfo.processInfo.environment["GSAM_SHOTS"] else { return }
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        // Only the drawing: the page's own `onDisappear` would end the flow.
        let page = NavigationStack { SettingsScroll { PasswordFlowForm(flow: flow).steps }.settingsPage("Two-step sign-in") }
        window.rootViewController = UIHostingController(rootView: page)
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        try await Task.sleep(for: .seconds(1))
        let image = UIGraphicsImageRenderer(size: window.bounds.size).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try #require(image.jpegData(compressionQuality: 0.9)).write(to: URL(filePath: folder).appending(path: "\(name).jpg"))
    }
}
