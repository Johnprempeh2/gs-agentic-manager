import SwiftUI

// Named values handed to agents while they work: typed here, or taken from
// the company's secrets. Shared by an agent's setup and by environments.

struct EnvVariable: Equatable, Identifiable {
    enum Source: String, CaseIterable { case text = "Typed here", secret = "Company secret", personal = "Each person's secret" }

    /// What the server shows in place of a typed value; sent back unchanged it keeps the value.
    static let hidden = "***REDACTED***"

    let id = UUID()
    var name = ""
    var source = Source.text
    var text = ""
    var secretId = ""
    var key = ""
    /// As the server had it, so a row nobody touched goes back exactly the same.
    private(set) var saved: Saved?

    struct Saved: Equatable { let name: String; let binding: JSONValue }

    var isHidden: Bool { source == .text && text == Self.hidden }

    static func rows(_ value: JSONFields?) -> [EnvVariable] {
        (value ?? [:]).sorted { $0.key < $1.key }.map { name, binding in
            var row = EnvVariable(name: name)
            switch binding["type"]?.string {
            case "secret_ref": row.source = .secret; row.secretId = binding["secretId"]?.string ?? ""
            case "user_secret_ref": row.source = .personal; row.key = binding["key"]?.string ?? ""
            default: row.text = binding.string ?? binding["value"]?.string ?? ""
            }
            row.saved = Saved(name: name, binding: binding)
            return row
        }
    }

    private var sameValue: Bool {
        guard let saved, let old = EnvVariable.rows([saved.name: saved.binding]).first else { return false }
        return old.source == source && old.text == text && old.secretId == secretId && old.key == key
    }

    private var binding: JSONValue {
        if sameValue, let saved { return saved.binding }
        return switch source {
        case .text: .object(["type": .string("plain"), "value": .string(text)])
        case .secret: .object(["type": .string("secret_ref"), "secretId": .string(secretId), "version": .string("latest")])
        case .personal: .object(["type": .string("user_secret_ref"), "key": .string(key.trimmingCharacters(in: .whitespaces)), "version": .string("latest"), "required": .bool(true)])
        }
    }

    static func value(_ rows: [EnvVariable]) -> JSONValue {
        .object(Dictionary(rows.map { ($0.name.trimmingCharacters(in: .whitespaces), $0.binding) }, uniquingKeysWith: { $1 }))
    }

    /// Why these cannot be saved yet, in the first row it is true of.
    static func problem(_ rows: [EnvVariable]) -> String? {
        var seen = Set<String>()
        for row in rows {
            let name = row.name.trimmingCharacters(in: .whitespaces)
            if name.isEmpty { return "Give every variable a name, or remove it." }
            if name.range(of: "^[A-Za-z_][A-Za-z0-9_]*$", options: .regularExpression) == nil { return "\(name): use letters, numbers and _ only, not starting with a number." }
            if !seen.insert(name).inserted { return "\(name) is there twice." }
            if row.source == .secret, row.secretId.isEmpty { return "Choose a secret for \(name)." }
            if row.source == .personal, row.key.trimmingCharacters(in: .whitespaces).isEmpty { return "Say which secret \(name) uses." }
            // The server finds a hidden value by its name, so a new name needs the value again.
            if row.isHidden, row.saved?.name != name { return "Type \(name)'s value again, because its name changed." }
        }
        return nil
    }

    /// A name that usually holds a password or key (`SENSITIVE_ENV_KEY_RE`).
    var looksSecret: Bool {
        source == .text && !text.isEmpty && !isHidden
            && name.range(of: "api[-_]?key|access[-_]?token|auth(_?token)?|bearer|secret|passwd|password|credential|jwt|private[-_]?key|cookie|connectionstring|_token$",
                          options: [.regularExpression, .caseInsensitive]) != nil
    }
}

struct EnvVariablesSection: View {
    @Binding var rows: [EnvVariable]
    @Binding var secrets: [CompanySecret]
    let client: GSAMClient
    let companyId: String?
    let runner: SettingsRunner
    var title = "Variables"
    var note = "Added to agents' work here. Names starting GSAM_ are set by GSAM and may be replaced."

    var body: some View {
        SettingsSection {
            ForEach($rows) { $row in
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    SettingsExactField(title: "Name", text: $row.name)
                    SettingsPicker("Value from", selection: $row.source) {
                        ForEach(EnvVariable.Source.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    switch row.source {
                    case .text:
                        if row.isHidden { Text("The saved value is hidden. Type to replace it.").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                        SettingsExactField(title: "Value", text: Binding(get: { row.isHidden ? "" : row.text }, set: { row.text = $0 }))
                    case .secret:
                        SecretPicker(title: "Secret", secretId: $row.secretId, secrets: secrets)
                    case .personal:
                        SettingsExactField(title: "Name of each person's secret", text: $row.key)
                    }
                    if row.looksSecret, let companyId {
                        Text("This looks like a password or key. Kept as a secret, nobody can read it back.").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                        Button("Keep it as a secret") {
                            Task {
                                await runner.run("Keep as a secret") {
                                    let made: CompanySecret = try await client.change("POST", "/api/companies/\(companyId)/secrets", [
                                        "name": .string(row.name.trimmingCharacters(in: .whitespaces).lowercased()), "value": .string(row.text),
                                    ])
                                    secrets.append(made)
                                    row.source = .secret
                                    row.secretId = made.id
                                    row.text = ""
                                }
                            }
                        }
                        .disabled(runner.busy)
                    }
                    Button("Remove \(row.name.isEmpty ? "this variable" : row.name)", role: .destructive) { rows.removeAll { $0.id == row.id } }.multilineTextAlignment(.leading)
                }
                // One tap area each: a row of buttons would otherwise act as one.
                .buttonStyle(.borderless)
            }
            Button("Add a variable", systemImage: "plus") { rows.append(EnvVariable()) }
        } header: {
            Text(title)
        } footer: {
            Text(EnvVariable.problem(rows) ?? note)
        }
    }
}

/// One of the company's secrets by name; never its value.
struct SecretPicker: View {
    let title: String
    @Binding var secretId: String
    let secrets: [CompanySecret]
    var none = "Choose one"

    var body: some View {
        SettingsPicker(title, selection: $secretId) {
            Text(none).tag("")
            // Another company's, or one since removed: keep it rather than lose the link.
            if !secretId.isEmpty, !usable.contains(where: { $0.id == secretId }) { Text("Saved secret (not in this company's list)").tag(secretId) }
            ForEach(usable) { Text($0.name).tag($0.id) }
        }
    }

    private var usable: [CompanySecret] { secrets.filter { ($0.status ?? "active") == "active" && $0.scope != "user" } }
}
