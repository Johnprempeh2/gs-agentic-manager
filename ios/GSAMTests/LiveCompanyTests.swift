import Foundation
import Testing
@testable import GSAM

/// Export, import and delete against the same throwaway server
/// (`LiveServerTests.swift`). Every value here is invented.
extension LiveServerTests {
    private struct Made: Decodable { let id: String }

    /// A company with an agent that holds secrets, a skill, a project and a task with a comment.
    private func fullCompany(_ name: String) async throws -> (LivePerson, String, agent: String) {
        let (owner, company) = try await LiveServer.shared.newCompany(name)
        let client = owner.client
        let agent = try await hire(client, company, "Fern", env: [
            "MAIL_TOKEN": .object(["type": .string("plain"), "value": .string("invented-mail-token")]),
            "DATABASE_URL": .object(["type": .string("plain"), "value": .string("postgres://me:invented-password@db.test/x")]),
        ])
        try await client.addSecret(companyId: company, SecretDraft(name: "VAULT_THING", value: "invented-vault-value"))
        _ = try await client.addSkill(companyId: company, SkillDraft(name: "Brief writer", about: "Writes briefs"))
        try await client.change("POST", "/api/companies/\(company)/projects", ["name": .string("Spring fair")])
        let task: Made = try await client.change("POST", "/api/companies/\(company)/issues", ["title": .string("Book the venue"), "description": .string("Somewhere dry.")])
        _ = try await client.postComment(issueId: task.id, body: "Tried the old hall.", clientRequestId: UUID().uuidString)
        return (owner, company, agent)
    }

    private func agents(_ client: GSAMClient, _ company: String) async throws -> [JSONValue] {
        try await client.send("GET", "/api/companies/\(company)/agents")
    }

    private func export(_ client: GSAMClient, _ company: String, _ parts: Set<PackagePart>, values: Bool = false) async throws -> ChatUpload {
        let shown = try await client.exportPreview(companyId: company, parts: parts)
        let file = try await client.exportFile(companyId: company, parts: parts, paths: shown.paths(for: parts), includingValues: values)
        defer { ExportFile.sweep() }
        return ChatUpload(data: try Data(contentsOf: file.url), filename: file.url.lastPathComponent, contentType: "application/zip")
    }

    @Test func exportsAndImportsACompany() async throws {
        let (owner, company, fern) = try await fullCompany("Export")
        let client = owner.client

        // What is shown before the file is made.
        let usual = try await client.exportPreview(companyId: company, parts: PackagePart.usual)
        #expect(usual.count(.agents) == 1 && usual.count(.projects) == 1 && usual.count(.skills) >= 1 && usual.count(.tasks) == 0)
        #expect(usual.manifest.envInputs?.first { $0.key == "MAIL_TOKEN" }?.hasValue == false)
        #expect(usual.manifest.envInputs?.first { $0.key == "DATABASE_URL" }?.hasValue == true)

        // No secret in any of them, and the values only when asked for.
        func holds(_ file: ChatUpload, _ text: String) -> Bool { file.data.range(of: Data(text.utf8)) != nil }
        let all = Set(PackagePart.allCases)
        let file = try await export(client, company, all)
        let withValues = try await export(client, company, all, values: true)
        for secret in ["invented-mail-token", "invented-password", "invented-vault-value"] { #expect(!holds(file, secret) && !holds(withValues, secret), "\(secret)") }
        #expect(!holds(file, "db.test") && holds(withValues, "db.test/x"))
        #expect(holds(file, "Tried the old hall.") && holds(file, "Somewhere dry."))
        let agentsOnly = try await export(client, company, [.agents])
        #expect(!holds(agentsOnly, "Spring fair") && !holds(agentsOnly, "Somewhere dry.") && !holds(agentsOnly, "Writes briefs"))

        // Into a new company, everything paused.
        let new = ImportChoices(newName: "Test Import")
        let preview = try await client.importPreview(file, new)
        #expect(preview.errors.isEmpty && preview.plan.companyAction == "create")
        #expect(preview.agents.map(\.kind) == [.new] && preview.projects.map(\.kind) == [.new] && preview.plan.issuePlans.contains { $0.plannedTitle == "Book the venue" })
        #expect(preview.toFillIn.contains { $0.key == "MAIL_TOKEN" })
        let made = try await client.importCompany(file, new)
        #expect(made.company.id != company && made.company.name == "Test Import")
        #expect(try await agents(client, made.company.id).map { $0["status"]?.string } == ["paused"])

        // Into the same one: both are kept, and the company stays as it is.
        try await client.updateAgent(id: fern, ["title": .string("Mine")])
        for clash in ["rename", "skip"] {
            let again = ImportChoices(into: company, tasks: false, clash: clash)
            let shown = try await client.importPreview(file, again)
            let have = try await client.skills(companyId: company)
            #expect(shown.plan.companyAction == "none" && !(shown.agents + shown.projects + shown.skills(have: have, clash: clash)).contains { $0.kind == .overwritten || $0.kind == .new })
            _ = try await client.importCompany(file, again)
            let now = try await agents(client, company)
            #expect(now.count == 2, "\(clash)")
            #expect(now.first { $0["id"]?.string == fern }?["title"]?.string == "Mine")
        }
        #expect(try await client.companyDetail(id: company).name == "Test Export")

        // Only when asked: overwritten, as the preview said.
        let over = ImportChoices(into: company, tasks: false, clash: "replace", replacesDetails: true)
        try await client.change("PATCH", "/api/companies/\(company)", ["name": .string("Test Renamed")])
        let shown = try await client.importPreview(file, over)
        #expect(shown.plan.companyAction == "update" && shown.agents.map(\.kind) == [.overwritten] && shown.projects.map(\.kind) == [.overwritten])
        _ = try await client.importCompany(file, over)
        #expect(try await client.companyDetail(id: company).name == "Test Export")
        #expect(try await agents(client, company).first { $0["id"]?.string == fern }?["title"]?.string != "Mine")

        // In parts, as a large file goes; the same file a second time is refused with the reason.
        let parts = ImportChoices(newName: "Test Parts")
        #expect(try await client.importPreview(file, parts, partsAbove: 0, partSize: 1000).plan.companyAction == "create")
        #expect(try await client.importCompany(file, parts, partsAbove: 0, partSize: 1000).company.name == "Test Parts")
        do { _ = try await client.importPreview(file, parts, partsAbove: 0, partSize: 1000); Issue.record("imported twice") } catch {
            #expect(settingsReason(error).contains("already imported into Test Parts"), "\(settingsReason(error))")
        }

        // Half a file changes nothing.
        let before = try await client.companies().count
        let half = ChatUpload(data: file.data.prefix(file.data.count / 2), filename: "half.zip", contentType: "application/zip")
        await #expect(throws: (any Error).self) { _ = try await client.importPreview(half, new) }
        await #expect(throws: (any Error).self) { _ = try await client.importCompany(half, new) }
        #expect(try await client.companies().count == before)
    }

    @Test func onlyManagersExportAndImport() async throws {
        let (owner, company, _) = try await fullCompany("Doors")
        let file = try await export(owner.client, company, PackagePart.usual)
        let rows: Set = ["export", "import", "deleteCompany"]
        func person(_ name: String, _ role: MemberRole) async throws -> GSAMClient {
            let person = try await LiveServer.shared.newPerson(name)
            try await person.accept(try await owner.client.createInvite(companyId: company, role: role))
            return person.client
        }

        let admin = try await person("Ada Admin", .admin)
        #expect(rows.intersection(SettingsCatalog.visible(access: try await admin.settingsAccess(), companyId: company).map(\.id)) == ["export", "import"])
        #expect(try await admin.exportPreview(companyId: company, parts: []).count(.agents) == 1)
        // Making a company is for the server's operators.
        await #expect(throws: GSAMError.forbidden) { _ = try await admin.importPreview(file, ImportChoices()) }
        #expect(try await admin.importPreview(file, ImportChoices(into: company)).errors.isEmpty)

        let viewer = try await person("Vic Viewer", .viewer)
        let worker = try await person("Wes Worker", .operator)
        let stranger = try await LiveServer.shared.newPerson("Sid Stranger").client
        for (name, client) in [("viewer", viewer), ("operator", worker), ("stranger", stranger)] {
            #expect(rows.isDisjoint(with: SettingsCatalog.visible(access: try await client.settingsAccess(), companyId: company).map(\.id)), "\(name)")
            await #expect(throws: GSAMError.forbidden, "\(name)") { _ = try await client.exportPreview(companyId: company, parts: []) }
            await #expect(throws: GSAMError.forbidden, "\(name)") { _ = try await client.exportCompany(companyId: company, parts: [], paths: ["README.md"]) }
            await #expect(throws: GSAMError.forbidden, "\(name)") { _ = try await client.importPreview(file, ImportChoices()) }
            await #expect(throws: (any Error).self, "\(name)") { try await client.deleteCompany(id: company) }
        }
        for client in [viewer, stranger] {
            await #expect(throws: GSAMError.forbidden) { _ = try await client.importPreview(file, ImportChoices(into: company)) }
        }
        // The app never offers it, but the server lets anyone who may write import
        // into their company, and overwrite it. This starts failing once it is closed.
        await withKnownIssue("the server lets an operator import into an existing company") {
            await #expect(throws: GSAMError.forbidden) { _ = try await worker.importPreview(file, ImportChoices(into: company)) }
        }
        #expect(try await owner.client.companyDetail(id: company).name == "Test Doors")
    }

    @Test func deletesACompanyOnlyWhereAllowed() async throws {
        let (operator_, company, _) = try await fullCompany("Delete")
        let (_, kept) = try await LiveServer.shared.newCompany("Kept")
        let owner = try await LiveServer.shared.newPerson("Orla Owner")
        try await owner.accept(try await operator_.client.createInvite(companyId: company, role: .owner))
        let admin = try await LiveServer.shared.newPerson("Abe Admin")
        try await admin.accept(try await operator_.client.createInvite(companyId: company, role: .admin))
        do { try await admin.client.deleteCompany(id: company); Issue.record("an admin deleted it") } catch {
            #expect(settingsReason(error).contains("Owner role required"), "\(settingsReason(error))")
        }

        let hidden = await owner.client.hiddenSettings()
        let offered = SettingsCatalog.visible(access: try await owner.client.settingsAccess(), companyId: company, hidden: hidden).contains { $0.id == "deleteCompany" }
        let allowed = try await owner.client.serverHealth().features?["companyDeletionEnabled"]?.bool == true
        #expect(offered == allowed)
        if allowed {
            try await owner.client.deleteCompany(id: company)
            #expect(try await owner.client.companies().isEmpty)
            #expect(try await operator_.client.companies().contains { $0.id == kept })
            await #expect(throws: (any Error).self) { _ = try await operator_.client.companyDetail(id: company) }
        } else {
            for client in [owner.client, operator_.client] {
                do { try await client.deleteCompany(id: company); Issue.record("deleted") } catch {
                    #expect(settingsReason(error).contains("disabled on this server"), "\(settingsReason(error))")
                }
            }
            #expect(try await operator_.client.companyDetail(id: company).name == "Test Delete")
        }
    }
}
