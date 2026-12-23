import SwiftUI

// The company's skills: what each says, a new one, and removing one.

struct CompanySkill: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    var description: String? = nil
    var editable: Bool? = nil
    var editableReason: String? = nil
    var attachedAgentCount: Int? = nil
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
                SettingsLoad { try await client.skill(companyId: company, id: skillId) } content: { skill, _ in
                    let canEdit = context.canWrite && skill.editable != false
                    SettingsSection {
                        SettingsFact(title: skill.name, detail: skill.description)
                        SettingsLink(value: .skillText(skill.id, skill.name, editable: canEdit)) {
                            SettingsLabel(title: canEdit ? "Edit what it says" : "Read what it says", symbol: "doc.text")
                        }
                        if canEdit {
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
