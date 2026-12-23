import Foundation
import Testing
@testable import GSAM

/// Export, import and delete: what goes in the file, what would be
/// overwritten, and who is offered each.
@MainActor
@Suite struct CompanyPackageTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport) }

    // MARK: Who sees them

    @Test func rowsFollowTheRoleAndTheServer() throws {
        func rows(_ role: String, instanceAdmin: Bool = false, _ health: String) throws -> Set<String> {
            let hidden = try JSONDecoder().decode(ServerHealth.self, from: Data(health.utf8)).hides
            let shown = SettingsCatalog.visible(access: try SettingsTests.access(role: role, instanceAdmin: instanceAdmin), companyId: "c1", hidden: hidden)
            return Set(shown.map(\.id)).intersection(["export", "import", "deleteCompany"])
        }
        let on = #"{"features":{"companyDeletionEnabled":true}}"#
        #expect(try rows("owner", on) == ["export", "import", "deleteCompany"])
        #expect(try rows("admin", on) == ["export", "import"])
        #expect(try rows("admin", instanceAdmin: true, on) == ["export", "import", "deleteCompany"])
        #expect(try rows("operator", on).isEmpty)
        #expect(try rows("viewer", on).isEmpty)
        // Off, or not said: not offered. A cloud server takes no imports.
        #expect(try rows("owner", #"{"features":{"companyDeletionEnabled":false}}"#) == ["export", "import"])
        #expect(try rows("owner", "{}") == ["export", "import"])
        #expect(try rows("owner", #"{"cloud":{"managedBy":"x"},"hiddenSettings":["company.export"]}"#).isEmpty)
    }

    // MARK: What goes in the file

    private func package() throws -> CompanyPackage {
        try JSONDecoder().decode(CompanyPackage.self, from: Data(#"""
        {"rootPath":"fern","manifest":{"agents":[{"slug":"a","name":"A"}],
         "issues":[{"slug":"t","title":"T","path":"tasks/t/TASK.md","attachments":[{"sha256":"aa"}]},{"slug":"r","title":"R","path":"tasks/r/TASK.md","recurring":true}],
         "embeddedAssets":[{"sha256":"bb","ownedBy":["agents"]},{"sha256":"cc","ownedBy":["tasks"]},{"sha256":"dd","ownedBy":["something new"]}]},
         "files":{"README.md":"# é","images/logo.png":{"encoding":"base64","data":"AAEC"},"agents/a/AGENTS.md":"a","projects/p/PROJECT.md":"p","skills/s/SKILL.md":"s","tasks/t/TASK.md":"t","tasks/t/documents/plan.md":"d","tasks/r/TASK.md":"r","blobs/aa":"x","blobs/bb":"x","blobs/cc":"x","blobs/dd":"x","blobs/ee":"x"},
         "warnings":[]}
        """#.utf8))
    }

    @Test func onlyTheChosenPartsGo() throws {
        let package = try package()
        let always = ["README.md", "blobs/dd", "images/logo.png"]
        #expect(package.paths(for: []) == always)
        // Attachments alone bring nothing: they belong to tasks.
        #expect(package.paths(for: [.attachments]) == always)
        #expect(package.paths(for: [.agents]) == ["README.md", "agents/a/AGENTS.md", "blobs/bb", "blobs/dd", "images/logo.png"])
        #expect(package.paths(for: [.tasks]) == ["README.md", "blobs/cc", "blobs/dd", "images/logo.png", "tasks/t/TASK.md", "tasks/t/documents/plan.md"])
        #expect(package.paths(for: [.routines, .attachments]) == ["README.md", "blobs/dd", "blobs/ee", "images/logo.png", "tasks/r/TASK.md"])
        #expect(package.paths(for: Set(PackagePart.allCases)).count == package.files.count)
        #expect(package.count(.tasks) == 1 && package.count(.routines) == 1 && package.count(.agents) == 1)
    }

    @Test func noSecretLeavesInTheSettingsFile() {
        let yaml = #"""
        agents:
          mica:
            adapter:
              config:
                model: "opus"
                apiKey: "sk-made-up"
                headers:
                  Authorization: "Bearer made-up"
                maxTokens: 400
                secretRef:
                  type: "secret_ref"
                  secretId: "s1"
            inputs:
              env:
                DATABASE_URL:
                  kind: "plain"
                  default: "postgres://me:hunter2@db.example/x"
                  description: "Optional default for DATABASE_URL"
        projects:
          site:
            workspaces:
              main:
                key: "main"
                repoUrl: "https://me:ghp_madeup@github.com/x/y"
                default: "stays"
        tasks:
          t:
            comments:
              -
                body: "See https://example.com/a: b@c"
                authorType: "user"
        """#
        let clean = PackageScrub.settings(yaml, includingValues: false)
        for secret in ["sk-made-up", "Bearer", "hunter2", "ghp_madeup", "postgres"] { #expect(!clean.contains(secret), "\(secret)") }
        for kept in [#"model: "opus""#, "maxTokens: 400", #"secretId: "s1""#, #"key: "main""#, #"default: "stays""#, "https://github.com/x/y", #"authorType: "user""#, "https://example.com/a: b@c", "DATABASE_URL:", #"kind: "plain""#] {
            #expect(clean.contains(kept), "\(kept)")
        }
        // Asked for: the address goes, still without its password.
        let with = PackageScrub.settings(yaml, includingValues: true)
        #expect(with.contains("postgres://db.example/x") && !with.contains("hunter2") && !with.contains("sk-made-up"))
    }

    @Test func theFileIsAZipAndIsDeleted() throws {
        let data = try package().zipped(includingValues: false)
        #expect(data.starts(with: [0x50, 0x4B, 0x03, 0x04]))
        // The end record's count and sizes point at the index.
        let end = data.suffix(22)
        func number(_ at: Int, _ bytes: Int) -> Int { (0 ..< bytes).reduce(0) { $0 | Int(end[end.startIndex + at + $1]) << (8 * $1) } }
        #expect(number(10, 2) == 13 && number(16, 4) + number(12, 4) + 22 == data.count)
        #expect(data.range(of: Data("fern/README.md# é".utf8)) != nil)

        let file = try ExportFile(data, name: "../Fern & Co")
        #expect(file.url.deletingLastPathComponent().standardizedFileURL == ExportFile.folder.standardizedFileURL)
        #expect(try Data(contentsOf: file.url) == data)
        ExportFile.sweep()
        #expect(!FileManager.default.fileExists(atPath: file.url.path()))
    }

    // MARK: Import

    private static func preview(agent action: String, existing: String?, company: String = "none") -> String {
        #"{"targetCompanyName":"Fern","plan":{"companyAction":"\#(company)","agentPlans":[{"slug":"a","action":"\#(action)","plannedName":"A 2"\#(existing.map { #","existingAgentId":"\#($0)""# } ?? "")}],"projectPlans":[],"issuePlans":[]},"manifest":{"agents":[{"slug":"a","name":"A","adapterType":"gone"}],"skills":[{"slug":"s","key":"x/s","name":"S"}]},"warnings":[],"errors":[]}"#
    }

    private func model(_ choices: ImportChoices, face: FakeAuthenticator = .init(.approved)) -> ImportModel {
        let model = ImportModel(client: client, choices: choices, gate: SensitiveGate(authenticator: face))
        model.choose(name: "fern.zip", data: Data([0x50, 0x4B, 0x03, 0x04, 1]))
        return model
    }

    private func sent(_ path: String) -> [URLRequest] { transport.sent.filter { $0.httpMethod == "POST" && $0.url?.path() == path } }

    @Test func nothingIsOverwrittenUnlessChosen() async throws {
        let usual = ImportChoices(into: "c1")
        #expect(!usual.overwrites && usual.startsPaused)
        #expect(usual.fields["collisionStrategy"] == .string("rename"))
        // The server would overwrite the company's own details whatever the clash rule.
        #expect(usual.fields["include"]?["company"]?.bool == false)
        #expect(ImportChoices().fields["include"]?["company"]?.bool == true && ImportChoices().fields["target"]?["mode"]?.string == "new_company")

        transport.on("GET /api/adapters", json: #"[{"type":"codex_local"},{"type":"claude_local"},{"type":"gone","disabled":true}]"#)
        transport.on("GET /api/companies/c1/skills", json: #"[{"id":"1","name":"S","key":"other","slug":"s"}]"#)
        transport.on("POST /api/companies/import/preview", json: Self.preview(agent: "create", existing: "a1"))
        let model = model(usual)
        #expect(!model.ready)
        await model.look()
        #expect(model.error == nil && model.ready && model.overwritten.isEmpty)
        #expect(model.preview?.agents.first?.words == "New, as A 2. Yours stays as it is.")
        #expect(model.skills.map(\.kind) == [.renamed("")])
        #expect(model.choices.adapters == ["a": "claude_local"])
        #expect(model.warning?.message == "Nothing you already have is overwritten.")
        // Any other choice: read it again first.
        model.choices.clash = "skip"
        #expect(model.preview == nil && !model.ready)
        await model.start()
        #expect(sent("/api/companies/import").isEmpty)
    }

    @Test func overwritingNamesEverythingAndLooksAgain() async throws {
        transport.on("GET /api/adapters", json: "[]")
        transport.on("GET /api/companies/c1/skills", json: #"[{"id":"1","name":"S","key":"x/s"}]"#)
        transport.on("POST /api/companies/import/preview", .init(body: Self.preview(agent: "create", existing: nil, company: "update")), .init(body: Self.preview(agent: "update", existing: "a1", company: "update")))
        transport.on("POST /api/companies/import", json: #"{"job":{"id":"j1","status":"running"}}"#)
        transport.on("GET /api/companies/import/jobs/j1", json: #"{"job":{"id":"j1","status":"succeeded","importResult":{"company":{"id":"c1","name":"Fern"},"agents":[{"action":"updated"},{"action":"skipped"}],"warnings":[]}}}"#)
        let model = model(ImportChoices(into: "c1", clash: "replace", replacesDetails: true))
        await model.look()
        #expect(model.overwritten == ["the company's name, description, logo and hiring approval", "S"])
        // Someone added an A since: it would be overwritten unseen, so it stops.
        await model.start()
        #expect(model.error?.contains("nothing was imported") == true && sent("/api/companies/import").isEmpty)
        #expect(model.overwritten.contains("A") && model.warning?.message.contains("cannot be undone") == true)
        model.error = nil
        await model.start()
        guard case let .done(result) = model.phase else { Issue.record("\(model.error ?? "not done")"); return }
        #expect(result.words == "Brought in 1 agent.")
        #expect(sent("/api/companies/import").count == 1 && sent("/api/companies/import").first?.url?.query() == "async=1")
    }

    @Test func withoutFaceIDNothingIsImported() async {
        transport.on("GET /api/adapters", json: "[]")
        transport.on("POST /api/companies/import/preview", json: Self.preview(agent: "create", existing: nil, company: "create"))
        for face in [FakeAuthenticator(.failed), FakeAuthenticator(.cancelled)] {
            let model = model(ImportChoices(), face: face)
            await model.look()
            #expect(model.ready)
            await model.start()
            #expect(model.phase == .idle)
        }
        #expect(sent("/api/companies/import").isEmpty)
    }

    @Test func otherFilesAreRefusedOnThePhone() {
        let model = ImportModel(client: client, choices: ImportChoices())
        model.choose(name: "photo.jpg", data: Data([0x50, 0x4B, 0x03, 0x04]))
        #expect(model.file == nil && model.error != nil)
        model.error = nil
        model.choose(name: "not really.zip", data: Data("hello".utf8))
        #expect(model.file == nil && model.error != nil)
    }

    @Test func aFailedImportSaysSo() async throws {
        transport.on("GET /api/companies/import/jobs/bad", json: #"{"job":{"id":"bad","status":"failed","error":{"message":"No such adapter."}}}"#)
        transport.on("GET /api/companies/import/jobs/lost", json: #"{"error":"Import job not found"}"#, status: 404)
        for id in ["bad", "lost"] { await #expect(throws: ImportStopped.self) { _ = try await client.finishedImport(id) } }
    }

    // MARK: Delete

    @Test func deletingNeedsTheExactName() async throws {
        #expect(DeleteCompanyView.matches(" Fern & Co ", "Fern & Co"))
        for wrong in ["", "fern & co", "Fern", "Fern & Co."] { #expect(!DeleteCompanyView.matches(wrong, "Fern & Co"), "\(wrong)") }
        transport.on("DELETE /api/companies/c1", json: #"{"error":"Company deletion is disabled on this server","code":"company_deletion_disabled"}"#, status: 403)
        do { try await client.deleteCompany(id: "c1"); Issue.record("deleted") } catch {
            #expect(settingsReason(error).contains("disabled on this server"))
        }
    }
}
