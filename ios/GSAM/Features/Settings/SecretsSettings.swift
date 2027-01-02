import SwiftUI

// The company's secrets. A value goes one way: typed, sent, cleared. The
// server never gives one back.

struct CompanySecret: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let key: String
    let name: String
    var status: String? = nil
    var scope: String? = nil
    var managedMode: String? = nil
    var description: String? = nil
    var latestVersion: Int? = nil
    var referenceCount: Int? = nil
    var lastRotatedAt: Date? = nil
}

struct SecretDraft: Equatable {
    var name = ""
    var value = ""
    var about = ""
    var ready: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !value.isEmpty }
}

extension GSAMClient {
    func secrets(companyId: String) async throws -> [CompanySecret] { try await send("GET", "/api/companies/\(companyId)/secrets") }

    /// For a page that only picks from them: none for someone who may not see them.
    /// A lost connection still fails, or a saved secret would read as removed.
    func secretsToPick(companyId: String) async throws -> [CompanySecret] {
        do { return try await secrets(companyId: companyId) } catch let error as GSAMError where error.isFeatureOff { return [] }
    }

    func addSecret(companyId: String, _ draft: SecretDraft) async throws {
        let about = draft.about.trimmingCharacters(in: .whitespacesAndNewlines)
        try await change("POST", "/api/companies/\(companyId)/secrets", [
            "name": .string(draft.name.trimmingCharacters(in: .whitespacesAndNewlines)), "value": .string(draft.value),
            "description": about.isEmpty ? .null : .string(about),
        ])
    }

    func replaceSecret(id: String, value: String) async throws { try await change("POST", "/api/secrets/\(id)/rotate", ["value": .string(value)]) }
    func updateSecret(id: String, _ fields: [String: JSONValue]) async throws { try await change("PATCH", "/api/secrets/\(id)", fields) }
    func deleteSecret(id: String) async throws { try await change("DELETE", "/api/secrets/\(id)") }
}

struct SecretsSettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.secrets(companyId: company) } content: { secrets, reload in
                    NewSecretForm(client: client, companyId: company, reload: reload)
                    let shown = secrets.filter { $0.status != "deleted" && $0.scope != "user" }
                    if shown.isEmpty {
                        SettingsSection { Text("No secrets yet.").foregroundStyle(GS.mutedForeground) }
                    }
                    ForEach(shown) { SecretCard(client: client, secret: $0, reload: reload) }
                }
            }
        }
        .settingsPage("Secrets")
    }
}

private struct NewSecretForm: View {
    let client: GSAMClient
    let companyId: String
    let reload: () async -> Void
    @State private var editor = SettingsEditor(SecretDraft())

    var body: some View {
        SettingsSection {
            SettingsField(title: "Name", text: $editor.draft.name, prompt: "Such as Weather API key")
                .autocorrectionDisabled()
            SecureField("Value", text: $editor.draft.value).textContentType(.oneTimeCode).privacySensitive()
            SettingsField(title: "What it is for", text: $editor.draft.about, prompt: "Optional")
            SettingsSaveRow(editor: editor, title: "Add the secret", valid: editor.draft.ready) { draft in
                try await client.addSecret(companyId: companyId, draft)
                await reload()
            }
            .onChange(of: editor.phase) { _, phase in if phase == .saved { editor.reset(to: SecretDraft()) } }
        } header: {
            Text("Add a secret")
        } footer: {
            Text("The value goes to your server and cannot be read again, here or on the website.")
        }
        .onDisappear { editor.draft.value = "" }
    }
}

private struct SecretCard: View {
    let client: GSAMClient
    let secret: CompanySecret
    let reload: () async -> Void
    @State private var value = SettingsEditor("")
    @State private var runner = SettingsRunner()

    private var active: Bool { secret.status ?? "active" == "active" }
    /// Kept in another vault: only its address is here.
    private var external: Bool { secret.managedMode == "external_reference" }

    var body: some View {
        SettingsSection {
            SettingsFact(title: secret.name, detail: [secret.key, secret.description, used].compactMap { $0 }.joined(separator: " · "),
                         value: active ? nil : "Off")
            if external {
                Text("Its value is kept in another vault, so change it there.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            } else {
                SettingsFold("Replace the value") {
                    VStack(alignment: .leading, spacing: GS.Space.m) {
                        SecureField("New value", text: $value.draft).textContentType(.oneTimeCode).privacySensitive()
                        SettingsSaveRow(editor: value, title: "Replace", valid: !value.draft.isEmpty) { typed in
                            guard await runner.gate.allow("Replace \(secret.name)") else { throw CancelledByPerson() }
                            try await client.replaceSecret(id: secret.id, value: typed)
                            await reload()
                        }
                        .onChange(of: value.phase) { _, phase in if phase == .saved { value.reset(to: "") } }
                    }
                    .padding(.top, GS.Space.s)
                }
            }
            SettingsSwitch(title: "On", detail: "Off: nothing can use it", isOn: active, runner: runner, sensitive: true) { on in
                try await client.updateSecret(id: secret.id, ["status": .string(on ? "active" : "disabled")])
                await reload()
            }
            SettingsActionButton(title: "Delete", runner: runner, role: .destructive, question: "Delete \(secret.name)?",
                                 message: used.map { "\($0). It stops working there at once and cannot be brought back." } ?? "It cannot be brought back.", sensitive: true) {
                try await client.deleteSecret(id: secret.id)
                await reload()
            }
        }
        .settingsErrors(runner)
        .onDisappear { value.reset(to: "") }
    }

    private var used: String? {
        guard let count = secret.referenceCount, count > 0 else { return nil }
        return "Used in \(count) \(count == 1 ? "place" : "places")"
    }
}

/// Face ID was cancelled: the typed value stays.
struct CancelledByPerson: LocalizedError { var errorDescription: String? { "Not changed." } }
