import SwiftUI

// The company's skills: what each says, a new one, and removing one.

struct CompanySkill: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    var key: String? = nil
    var slug: String? = nil
    var description: String? = nil
    var editable: Bool? = nil
    var editableReason: String? = nil
    var attachedAgentCount: Int? = nil
    var sharingScope: String? = nil
}

struct SkillVersion: Decodable, Equatable, Identifiable, Sendable {
    struct File: Decodable, Equatable, Sendable { let path: String; let content: String }
    let id: String
    let revisionNumber: Int
    var label: String? = nil
    var createdAt: Date? = nil
    let fileInventory: [File]
}

struct SkillDraft: Equatable { var name = ""; var about = "" }

extension GSAMClient {
    func skills(companyId: String) async throws -> [CompanySkill] { try await send("GET", "/api/companies/\(companyId)/skills") }
    func skill(companyId: String, id: String) async throws -> CompanySkill { try await send("GET", "/api/companies/\(companyId)/skills/\(id)") }

    func skillText(companyId: String, id: String) async throws -> String {
        struct File: Decodable { let content: String }
        let file: File = try await send("GET", "/api/companies/\(companyId)/skills/\(id)/files", query: ["path": "SKILL.md"])
        return file.content
    }

    func saveSkillText(companyId: String, id: String, _ text: String) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/skills/\(id)/files", ["path": .string("SKILL.md"), "content": .string(text)])
    }

    func addSkill(companyId: String, _ draft: SkillDraft) async throws -> CompanySkill {
        let about = draft.about.trimmingCharacters(in: .whitespacesAndNewlines)
        return try await change("POST", "/api/companies/\(companyId)/skills", [
            "name": .string(draft.name.trimmingCharacters(in: .whitespacesAndNewlines)), "description": about.isEmpty ? .null : .string(about),
        ])
    }

    /// `private` (only you) or `company`.
    func shareSkill(companyId: String, id: String, scope: String) async throws { try await change("PATCH", "/api/companies/\(companyId)/skills/\(id)", ["sharingScope": .string(scope)]) }

    func skillVersions(companyId: String, id: String) async throws -> [SkillVersion] { try await send("GET", "/api/companies/\(companyId)/skills/\(id)/versions") }

    /// Puts that version's files back and saves them as a new one: nothing in the history is rewritten.
    func restoreSkill(companyId: String, id: String, to version: SkillVersion) async throws {
        for file in version.fileInventory {
            try await change("PATCH", "/api/companies/\(companyId)/skills/\(id)/files", ["path": .string(file.path), "content": .string(file.content)])
        }
        try await change("POST", "/api/companies/\(companyId)/skills/\(id)/versions", ["label": .string("Restore of v\(version.revisionNumber)")])
    }

    func deleteSkill(companyId: String, id: String) async throws { try await change("DELETE", "/api/companies/\(companyId)/skills/\(id)") }
}

struct SkillsSettingsView: View {
    let context: SettingsContext
    @State private var editor = SettingsEditor(SkillDraft())

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.skills(companyId: company) } content: { skills, reload in
                    SettingsSection {
                        if skills.isEmpty { Text("No skills yet.").foregroundStyle(GS.mutedForeground) }
                        ForEach(skills) { skill in
                            SettingsLink(value: .skill(skill.id)) {
                                SettingsFact(title: skill.name, detail: skill.description, value: skill.attachedAgentCount.map { $0 == 1 ? "1 agent" : "\($0) agents" })
                            }
                        }
                    } footer: {
                        Text("A skill is a set of instructions agents can pick up when they need it.")
                    }
                    if context.canWrite {
                        SettingsSection("Add a skill") {
                            SettingsField(title: "Name", text: $editor.draft.name)
                            SettingsField(title: "When to use it", text: $editor.draft.about, lines: 2...5)
                            SettingsSaveRow(editor: editor, title: "Add", valid: !editor.draft.name.trimmingCharacters(in: .whitespaces).isEmpty) { draft in
                                _ = try await client.addSkill(companyId: company, draft)
                                await reload()
                            }
                            .onChange(of: editor.phase) { _, phase in if phase == .saved { editor.reset(to: SkillDraft()) } }
                        }
                    }
                }
            }
        }
        .settingsPage("Skills")
    }
}

struct SkillSettingsView: View {
    let context: SettingsContext
    let skillId: String
    @State private var runner = SettingsRunner()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.skill(companyId: company, id: skillId) } content: { skill, reload in
                    let canEdit = context.canWrite && skill.editable != false
                    SettingsSection {
                        SettingsFact(title: skill.name, detail: skill.description)
                        SettingsLink(value: .skillText(skill.id, skill.name, editable: canEdit)) {
                            SettingsLabel(title: canEdit ? "Edit what it says" : "Read what it says", symbol: "doc.text")
                        }
                        SettingsLink(value: .skillVersions(skill.id, skill.name, editable: canEdit)) { SettingsLabel(title: "Past versions", symbol: "clock.arrow.circlepath") }
                        if canEdit {
                            SettingsChoice(title: "Who can see it", value: skill.sharingScope == "private" ? "private" : "company",
                                           options: [("company", "Everyone in the company"), ("private", "Only you")], runner: runner) { scope in
                                try await client.shareSkill(companyId: company, id: skill.id, scope: scope)
                                await reload()
                            }
                            SettingsActionButton(title: "Delete this skill", runner: runner, role: .destructive, question: "Delete \(skill.name)?",
                                                 message: "Agents that use it lose it. This cannot be undone.", sensitive: true) {
                                try await client.deleteSkill(companyId: company, id: skill.id)
                                dismiss()
                            }
                        }
                    } footer: {
                        if skill.editable == false { Text(skill.editableReason ?? "This skill comes from outside the company, so it is read-only.") }
                    }
                    .settingsErrors(runner)
                }
            }
        }
        .settingsPage("Skill")
    }
}

struct SkillVersionsView: View {
    let context: SettingsContext
    let skillId: String
    let name: String
    let editable: Bool
    @State private var runner = SettingsRunner()
    @State private var reading: String?

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.skillVersions(companyId: company, id: skillId).sorted { $0.revisionNumber > $1.revisionNumber } } content: { versions, reload in
                    if versions.isEmpty { SettingsSection { Text("No past versions yet.").foregroundStyle(GS.mutedForeground) } }
                    ForEach(versions) { version in
                        SettingsSection {
                            SettingsFact(title: "Version \(version.revisionNumber)", detail: version.label, value: version.createdAt?.formatted(date: .abbreviated, time: .shortened))
                            Button(reading == version.id ? "Hide what it said" : "Read what it said") { reading = reading == version.id ? nil : version.id }
                            if reading == version.id {
                                ForEach(version.fileInventory, id: \.path) { file in
                                    VStack(alignment: .leading, spacing: GS.Space.xs) {
                                        Text(file.path).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground)
                                        Text(file.content).font(.callout.monospaced()).textSelection(.enabled)
                                    }
                                }
                            }
                            if editable, version.id != versions.first?.id {
                                SettingsActionButton(title: "Go back to version \(version.revisionNumber)", runner: runner, question: "Go back to version \(version.revisionNumber)?",
                                                     message: "\(name) says this again, saved as a new version. The versions since are kept, but any changes made after the newest one are replaced.") {
                                    try await client.restoreSkill(companyId: company, id: skillId, to: version)
                                    await reload()
                                }
                            }
                        }
                    }
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Past versions")
    }
}
