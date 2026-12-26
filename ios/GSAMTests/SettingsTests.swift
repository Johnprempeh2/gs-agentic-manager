import Foundation
import Testing
@testable import GSAM

@Suite struct SettingsTests {
    static func access(role: String?, instanceAdmin: Bool = false) throws -> SettingsAccess {
        let membership = role.map { #"[{"companyId":"c1","membershipRole":"\#($0)","status":"active"}]"# } ?? "[]"
        let json = #"{"user":{"id":"u1","name":"John","email":"j@example.com"},"userId":"u1","companyIds":["c1"],"isInstanceAdmin":\#(instanceAdmin),"memberships":\#(membership),"source":"board_key","keyId":"k1"}"#
        return try GSAMClient.decoder.decode(SettingsAccess.self, from: Data(json.utf8))
    }

    static func ids(_ access: SettingsAccess, hidden: Set<String> = []) -> Set<String> {
        Set(SettingsCatalog.visible(access: access, companyId: "c1", hidden: hidden).map(\.id))
    }

    // MARK: Search

    @Test func searchFindsSettingsByTheirWords() throws {
        let all = SettingsCatalog.visible(access: try Self.access(role: "owner", instanceAdmin: true), companyId: "c1")
        #expect(SettingsCatalog.search("quiet hours", in: all).map(\.id) == ["notifications"])
        #expect(SettingsCatalog.search("2FA", in: all).map(\.id) == ["security", "serverSecurity"])
        #expect(SettingsCatalog.search("changelog", in: all).map(\.id) == ["updateLog"])
        #expect(SettingsCatalog.search("gmail", in: all).map(\.id) == ["connectors"])
        #expect(SettingsCatalog.search("  ", in: all).count == all.count)
        #expect(SettingsCatalog.search("add widget", in: all).map(\.id) == ["widgets"])
        #expect(SettingsCatalog.search("zebra crossing", in: all).isEmpty)
    }

    @Test func searchNeverFindsWhatTheRoleHides() throws {
        let viewer = SettingsCatalog.visible(access: try Self.access(role: "viewer"), companyId: "c1")
        #expect(SettingsCatalog.search("secrets", in: viewer).isEmpty)
        #expect(SettingsCatalog.search("plugins", in: viewer).isEmpty)
    }

    @Test func everyRowHasAUniqueId() {
        let ids = SettingsCatalog.all.map(\.id)
        #expect(Set(ids).count == ids.count)
    }

    // MARK: Roles, from the server's answer

    @Test func aViewerSeesNoChangesTheyCannotMake() throws {
        let ids = Self.ids(try Self.access(role: "viewer"))
        #expect(ids.contains("notifications"))
        #expect(ids.contains("connectors"))
        #expect(!ids.contains("addConnector"))
        #expect(!ids.contains("members"))
        #expect(!ids.contains("secrets"))
        #expect(!ids.contains("lead"))
        #expect(!ids.contains("plugins"))
    }

    @Test func anOperatorMayAddConnectorsButNotManagePeople() throws {
        let ids = Self.ids(try Self.access(role: "operator"))
        #expect(ids.contains("addConnector"))
        #expect(!ids.contains("members"))
        // "member" is the old name for operator.
        #expect(Self.ids(try Self.access(role: "member")) == ids)
    }

    @Test func ownersAndAdminsManageTheCompanyNotTheServer() throws {
        for role in ["owner", "admin"] {
            let ids = Self.ids(try Self.access(role: role))
            #expect(ids.contains("members"))
            #expect(ids.contains("secrets"))
            #expect(ids.contains("lead"))
            #expect(!ids.contains("plugins"))
            #expect(!ids.contains("instanceAccess"))
        }
    }

    @Test func instanceAdminsSeeTheServerSettings() throws {
        let ids = Self.ids(try Self.access(role: nil, instanceAdmin: true))
        #expect(ids.contains("plugins"))
        #expect(ids.contains("instanceAccess"))
        #expect(ids.contains("members"))
    }

    @Test func noMembershipInThisCompanyMeansReadOnly() throws {
        let access = try Self.access(role: "owner")
        #expect(access.canManageCompany("c1"))
        #expect(!access.canManageCompany("c2"))
        #expect(!access.canWrite("c2"))
        #expect(!SettingsAccess.none.canWrite("c1"))
    }

    @Test func theOperatorCanHideSettings() throws {
        let ids = Self.ids(try Self.access(role: "owner", instanceAdmin: true), hidden: ["company.members", "instance.plugins"])
        #expect(!ids.contains("members"))
        #expect(!ids.contains("plugins"))
        #expect(ids.contains("secrets"))
    }

    @Test func readsWhoIsSignedInFromTheServer() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cli-auth/me", json: #"{"userId":"u1","companyIds":["c1"],"memberships":[{"companyId":"c1","membershipRole":"admin","status":"active"}],"isInstanceAdmin":false}"#)
        transport.on("GET /api/health", json: #"{"status":"ok","hiddenSettings":["company.secrets"]}"#)
        transport.on("GET /api/instance/settings/experimental", json: #"{"enablePipelines":true}"#)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)
        let access = try await client.settingsAccess()
        #expect(access.role(in: "c1") == "admin")
        #expect(access.canManageCompany("c1"))
        #expect(await client.hiddenSettings() == ["company.secrets", "feature.companyDeletion"])
    }

    // MARK: Web fallbacks stay on the signed-in server

    /// No row opens the website today; this one stands in for the next.
    private static let webRow = SettingsItem(id: "made-up", group: .connectors, title: "Made up", symbol: "globe", destination: .web("/{p}/apps/made-up"))

    @Test func everyWebFallbackOpensOnTheSignedInServer() throws {
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: FakeTransport())
        let company = Company(id: "c1", name: "Greatstone", issuePrefix: "GRE")
        let context = SettingsContext(client: client, company: company, access: try Self.access(role: "owner", instanceAdmin: true))
        for item in SettingsCatalog.all.filter(\.opensOnWeb) + [Self.webRow] {
            let url = try #require(context.webURL(item), "\(item.id)")
            #expect(url.scheme == "https", "\(item.id)")
            #expect(url.host() == Fixtures.baseURL.host(), "\(item.id)")
            #expect(url.port == Fixtures.baseURL.port, "\(item.id)")
            #expect(url.path().hasPrefix("/GRE/"), "\(item.id)")
        }
    }

    @Test func aWebPathCannotLeaveTheServer() {
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: FakeTransport())
        #expect(client.settingsWebURL("https://evil.example/GRE/apps") == nil)
        #expect(client.settingsWebURL("//evil.example/GRE/apps") == nil)
        #expect(client.settingsWebURL("javascript:alert(1)") == nil)
        #expect(client.settingsWebURL("/GRE/apps")?.absoluteString == "https://gsam.example.ts.net:3100/GRE/apps")
    }

    @Test func noPrefixMeansNoCompanyPage() {
        #expect(Self.webRow.webPath(prefix: nil) == nil)
        #expect(Self.webRow.webPath(prefix: "GRE") == "/GRE/apps/made-up")
    }

    // MARK: Native saves go to the website's endpoints

    @Test func companyAndBudgetChangesUseTheServersEndpoints() async throws {
        let transport = FakeTransport()
        transport.on("PATCH /api/companies/c1/budgets", json: "{}")
        transport.on("PATCH /api/companies/c1", json: #"{"id":"c1","name":"New name","requireBoardApprovalForNewAgents":true}"#)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)

        let saved = try await client.updateCompany(id: "c1", ["name": .string("New name")])
        #expect(saved.name == "New name")
        try await client.setCompanyBudget(id: "c1", cents: 250_000)

        let budget = try #require(transport.sent.last)
        #expect(budget.url?.path() == "/api/companies/c1/budgets")
        let body = try JSONSerialization.jsonObject(with: budget.httpBody ?? Data()) as? [String: Int]
        #expect(body == ["budgetMonthlyCents": 250_000])
    }

    @MainActor
    @Test func theSensitiveGateNeedsTheOwner() async {
        #expect(await SensitiveGate(authenticator: FakeAuthenticator(.approved)).allow("x"))
        #expect(await SensitiveGate(authenticator: FakeAuthenticator(.unavailable)).allow("x"))
        #expect(await SensitiveGate(authenticator: FakeAuthenticator(.failed)).allow("x") == false)
        #expect(await SensitiveGate(authenticator: FakeAuthenticator(.cancelled)).allow("x") == false)
    }
}

@Suite struct UpdateLogTests {
    @Test func newestFirstWithNoBuildTwice() {
        let ends = UpdateLog.all.map(\.builds.upperBound)
        #expect(ends == ends.sorted(by: >))
        var seen = Set<Int>()
        for entry in UpdateLog.all {
            for build in entry.builds {
                #expect(seen.insert(build).inserted, "build \(build) appears twice")
            }
        }
    }

    @Test func coversEveryBuildFromOneToTheLatest() {
        let covered = Set(UpdateLog.all.flatMap { Array($0.builds) })
        #expect(covered == Set(1...UpdateLog.all[0].builds.upperBound))
        #expect(UpdateLog.all[0].builds.upperBound >= 78)
    }

    @Test func everyWhatsNewBuildIsInTheLog() {
        for build in Set(WhatsNew.all.map(\.build)) {
            #expect(UpdateLog.all.contains { $0.contains(build) }, "What's new build \(build) is missing from the update log")
        }
    }

    @Test func everyEntryIsComplete() {
        for entry in UpdateLog.all {
            #expect(!entry.headline.isEmpty)
            #expect(!entry.changes.isEmpty, "\(entry.label)")
            #expect(!entry.tags.isEmpty, "\(entry.label)")
            #expect(entry.day != nil, "\(entry.label)")
            #expect(!entry.headline.contains("iPhone"), "\(entry.label)")
            #expect(!entry.changes.contains { $0.contains("iPhone") }, "\(entry.label)")
            // Another company's lead has another name.
            #expect(!(entry.changes + [entry.headline]).contains { $0.contains("Everest") }, "\(entry.label)")
        }
    }

    @Test func searchAndTagFilter() {
        #expect(UpdateLog.filtered("", tag: nil).count == UpdateLog.all.count)
        let pinned = UpdateLog.filtered("pin", tag: nil)
        #expect(pinned.contains { $0.builds == 78...78 })
        let voice = UpdateLog.filtered("", tag: .voice)
        #expect(!voice.isEmpty)
        #expect(voice.allSatisfy { $0.tags.contains(.voice) })
        #expect(UpdateLog.filtered("calls silent", tag: .voice).map(\.id) == [43])
        #expect(UpdateLog.filtered("calls silent", tag: .widgets).isEmpty)
        #expect(UpdateLog.filtered("Builds 9–13", tag: nil).map(\.id) == [13])
    }

    @Test func earlyBuildsReadAsARange() {
        #expect(UpdateLog.all.last?.label == "Builds 1–8")
        #expect(UpdateLog.all[0].label == "Build 172")
    }
}
