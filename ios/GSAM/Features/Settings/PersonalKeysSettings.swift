import SwiftUI

// Keys each person adds for themselves. Agents use the one that belongs to the
// person they are working for. Like the company's secrets, a value goes one
// way: typed, sent, cleared.

struct PersonalKeyKind: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let key: String
    let name: String
    var description: String? = nil
    var usageGuidance: String? = nil
    var status: String? = nil
    var managedMode: String? = nil

    var active: Bool { (status ?? "active") == "active" }
    /// Kept in another vault: only its address is sent.
    var external: Bool { managedMode == "external_reference" }
}

struct PersonalKey: Decodable, Equatable, Identifiable, Sendable {
    struct Mine: Decodable, Equatable, Sendable {
        let id: String
        var status: String? = nil
    }

    let definition: PersonalKeyKind
    var secret: Mine? = nil

    var id: String { definition.id }
    var off: Bool { (secret?.status ?? "active") != "active" }
    var missing: Bool { definition.active && (secret == nil || off) }

    var state: String {
        if !definition.active { return "Not in use" }
        if secret == nil { return "Not added" }
        return off ? "Off" : "Added"
    }
}

struct PersonalKeyCount: Decodable, Equatable, Sendable {
    var configuredCount = 0
    var missingCount = 0
    var inactiveCount = 0

    var words: String {
        let everyone = configuredCount + missingCount + inactiveCount
        return "\(configuredCount) of \(everyone) \(everyone == 1 ? "person has" : "people have") added theirs"
    }
}

struct PersonalKeyDraft: Equatable {
    var name = ""
    var about = ""
    var help = ""

    /// The name agents' variables use: "Weather API key" is `WEATHER_API_KEY`.
    var key: String {
        let plain = name.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en")).uppercased()
        let words = plain.split { !($0.isASCII && ($0.isLetter || $0.isNumber)) }
        return String(words.joined(separator: "_").prefix(120))
    }

    var ready: Bool { !key.isEmpty && name.count <= 160 && about.count <= 500 && help.count <= 1000 }
}

extension GSAMClient {
    func personalKeys(companyId: String) async throws -> [PersonalKey] { try await send("GET", "/api/companies/\(companyId)/me/user-secrets") }

    func savePersonalKey(companyId: String, _ entry: PersonalKey, value: String) async throws {
        let field = entry.definition.external ? "externalRef" : "value"
        let path = "/api/companies/\(companyId)/me/user-secrets"
        guard let mine = entry.secret else {
            return try await change("POST", path, ["definitionId": .string(entry.id), field: .string(value)])
        }
        try await change("POST", "\(path)/\(mine.id)/rotate", [field: .string(value)])
        // A new value alone leaves one that is off, off.
        if entry.off { try await change("PATCH", "\(path)/\(mine.id)", ["status": .string("active")]) }
    }

    func removePersonalKey(companyId: String, id: String) async throws { try await change("DELETE", "/api/companies/\(companyId)/me/user-secrets/\(id)") }

    func personalKeyCount(companyId: String, id: String) async throws -> PersonalKeyCount {
        try await send("GET", "/api/companies/\(companyId)/user-secret-definitions/\(id)/coverage")
    }

    func askForPersonalKey(companyId: String, _ draft: PersonalKeyDraft) async throws {
        func text(_ value: String) -> JSONValue {
            let value = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return value.isEmpty ? .null : .string(value)
        }
        try await change("POST", "/api/companies/\(companyId)/user-secret-definitions", [
            "key": .string(draft.key), "name": text(draft.name), "description": text(draft.about), "usageGuidance": text(draft.help),
        ])
    }

    func setPersonalKeyKind(companyId: String, id: String, on: Bool) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/user-secret-definitions/\(id)", ["status": .string(on ? "active" : "disabled")])
    }

    func deletePersonalKeyKind(companyId: String, id: String) async throws {
        try await change("DELETE", "/api/companies/\(companyId)/user-secret-definitions/\(id)")
    }
}

struct PersonalKeysView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.personalKeys(companyId: company) } content: { keys, reload in
                    SettingsSection {
                        Text(Self.summary(keys)).foregroundStyle(keys.isEmpty ? GS.mutedForeground : GS.foreground)
                    } footer: {
                        Text("Agents use your key only when they work for you. Nobody can read it back, not even an admin.")
                    }
                    ForEach(keys) { PersonalKeyCard(client: client, companyId: company, entry: $0, canManage: context.canManage, reload: reload) }
                    if context.canManage { AskForKeyForm(client: client, companyId: company, reload: reload) }
                }
            }
        }
        .settingsPage("Your keys")
    }

    static func summary(_ keys: [PersonalKey]) -> String {
        let missing = keys.filter(\.missing).count
        if keys.isEmpty { return "Your company has not asked for any keys of your own." }
        if missing == 0 { return "You have added every key you need." }
        return missing == 1 ? "1 key still needs you." : "\(missing) keys still need you."
    }
}

private struct PersonalKeyCard: View {
    let client: GSAMClient
    let companyId: String
    let entry: PersonalKey
    let canManage: Bool
    let reload: () async -> Void
    @State private var value = SettingsEditor("")
    @State private var runner = SettingsRunner()
    @State private var count: PersonalKeyCount?

    private var kind: PersonalKeyKind { entry.definition }

    var body: some View {
        SettingsSection {
            SettingsFact(title: kind.name, detail: [kind.key, kind.description].compactMap { $0 }.joined(separator: " · "), value: entry.state)
            if let help = kind.usageGuidance, !help.isEmpty {
                Text(help).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            }
            if kind.active {
                VStack(alignment: .leading, spacing: GS.Space.m) {
                    if kind.external {
                        SettingsExactField(title: "Its address in your vault", text: $value.draft)
                    } else {
                        SecureField(entry.secret == nil ? "Your key" : "New key", text: $value.draft).textContentType(.oneTimeCode).privacySensitive()
                    }
                    SettingsSaveRow(editor: value, title: entry.secret == nil ? "Add my key" : "Replace my key",
                                    valid: !value.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) { typed in
                        guard await runner.gate.allow("Save your \(kind.name)") else { throw CancelledByPerson() }
                        try await client.savePersonalKey(companyId: companyId, entry, value: typed)
                        await refresh()
                    }
                    .onChange(of: value.phase) { _, phase in if phase == .saved { value.reset(to: "") } }
                }
            }
            if let mine = entry.secret {
                SettingsActionButton(title: "Remove my key", runner: runner, role: .destructive, question: "Remove your \(kind.name)?",
                                     message: "Agents that need it for your work stop until you add it again.", sensitive: true) {
                    try await client.removePersonalKey(companyId: companyId, id: mine.id)
                    await refresh()
                }
            }
            if canManage {
                SettingsFold("For everyone") {
                    VStack(alignment: .leading, spacing: GS.Space.m) {
                        if let count { Text(count.words).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                        SettingsSwitch(title: "In use", detail: "Off: agents can't use anyone's", isOn: kind.active, runner: runner, sensitive: true) { on in
                            try await client.setPersonalKeyKind(companyId: companyId, id: kind.id, on: on)
                            await refresh()
                        }
                        SettingsActionButton(title: "Stop asking for this key", runner: runner, role: .destructive, question: "Stop asking for \(kind.name)?",
                                             message: "Everyone's saved key is deleted and cannot be brought back.", sensitive: true) {
                            try await client.deletePersonalKeyKind(companyId: companyId, id: kind.id)
                            await reload()
                        }
                    }
                    .padding(.top, GS.Space.s)
                    .task { await readCount() }
                }
            }
        }
        .settingsErrors(runner)
        .onDisappear { value.reset(to: "") }
    }

    private func refresh() async {
        await reload()
        if count != nil { await readCount() }
    }

    private func readCount() async { count = (try? await client.personalKeyCount(companyId: companyId, id: kind.id)) ?? count }
}

private struct AskForKeyForm: View {
    let client: GSAMClient
    let companyId: String
    let reload: () async -> Void
    @State private var editor = SettingsEditor(PersonalKeyDraft())

    var body: some View {
        SettingsSection {
            SettingsField(title: "Name", text: $editor.draft.name, prompt: "Such as Weather API key").autocorrectionDisabled()
            SettingsField(title: "What it is for", text: $editor.draft.about, prompt: "Optional")
            SettingsField(title: "How to get one", text: $editor.draft.help, prompt: "Optional", lines: 1...4)
            SettingsSaveRow(editor: editor, title: "Ask everyone", valid: editor.draft.ready) { draft in
                try await client.askForPersonalKey(companyId: companyId, draft)
                await reload()
            }
            .onChange(of: editor.phase) { _, phase in if phase == .saved { editor.reset(to: PersonalKeyDraft()) } }
        } header: {
            Text("Ask everyone for a key")
        } footer: {
            Text(editor.draft.key.isEmpty ? "Each person adds their own here. You never see it." : "Agents' variables call it \(editor.draft.key).")
        }
    }
}
