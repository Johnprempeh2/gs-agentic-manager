import SwiftUI

// "What needs a key": integrations waiting on a key that is pasted on the
// computer that runs GSAM. Values are never sent here, only whether one is set.

struct KeysNeeded: Decodable, Equatable, Sendable {
    struct Variable: Decodable, Equatable, Sendable { let name: String; let set: Bool }
    struct Item: Decodable, Equatable, Identifiable, Sendable {
        struct Page: Decodable, Equatable, Sendable { let url: String; let label: String }
        let id: String
        let name: String
        let unlocks: String
        let state: String
        let variables: [Variable]
        let howToGet: String
        var getKey: Page? = nil
        var note: String? = nil

        var stateLabel: String { ["ready": "Key in place", "needs_key": "Waiting for a key", "sign_in": "Needs a sign-in", "not_built": "Not built yet"][state] ?? state }
    }
    let envFile: String
    let items: [Item]

    var waiting: Int { items.filter { $0.state != "ready" }.count }

    /// Empty lines to fill in, for whoever looks after the server.
    var lines: String {
        items.filter { $0.state == "needs_key" }.flatMap { item in ["# \(item.name)"] + item.variables.filter { !$0.set }.map { "\($0.name)=" } }.joined(separator: "\n")
    }
}

extension GSAMClient {
    func keysNeeded(companyId: String) async throws -> KeysNeeded { try await send("GET", "/api/companies/\(companyId)/integration-keys") }
}

struct KeysNeededView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.keysNeeded(companyId: company) } content: { keys, _ in
                    SettingsSection {
                        Text(keys.waiting == 0 ? "Everything here has what it needs." : "\(keys.waiting) \(keys.waiting == 1 ? "integration is" : "integrations are") waiting.")
                        if !keys.lines.isEmpty {
                            ShareLink("Send the lines to fill in", item: keys.lines)
                        }
                    } footer: {
                        if !keys.lines.isEmpty { Text("Keys go in \(keys.envFile) on the computer that runs GSAM: one after each equals sign, then restart GSAM. If someone else looks after it, send them the lines. Never send a key itself this way.") }
                    }
                    ForEach(keys.items) { item in
                        SettingsSection {
                            SettingsFact(title: item.name, detail: item.unlocks, value: item.stateLabel)
                            ForEach(item.variables, id: \.name) { variable in
                                Label(variable.name, systemImage: variable.set ? "checkmark.circle.fill" : "circle.dashed").font(.callout.monospaced())
                                    .accessibilityLabel("\(variable.name), \(variable.set ? "set" : "missing")")
                            }
                            if item.state != "ready" {
                                Text(item.howToGet).foregroundStyle(GS.mutedForeground)
                                if let page = item.getKey, let url = URL(string: page.url), url.scheme == "https" { Link(page.label, destination: url) }
                            }
                        } footer: {
                            if let note = item.note { Text(note) }
                        }
                    }
                }
            }
        }
        .settingsPage("What needs a key")
    }
}
