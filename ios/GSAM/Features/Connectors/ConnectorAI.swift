import Observation
import SwiftUI

/// An AI login for agents to run on: an API key, or a Claude subscription by
/// the token `claude setup-token` prints. Same endpoint as the website's
/// (`POST …/ai-connections`); a repair names the connection it renews.
@MainActor
@Observable
final class AIConnectModel {
    let app: ConnectorCatalog.App
    let provider: String
    let isToken: Bool
    let client: GSAMClient
    let companyId: String
    let canShare: Bool
    private(set) var existing: Connector?

    /// Cleared the moment it is sent.
    var secret = ""
    var name: String
    var personal: Bool
    var access: ConnectorAccess
    private(set) var sending = false
    private(set) var connected: Connector?
    var error: String?

    init(app: ConnectorCatalog.App, method: ConnectorCatalog.Method, existing: Connector?, client: GSAMClient, companyId: String, canShare: Bool) {
        self.app = app
        provider = method.ai?.provider ?? app.slug
        isToken = method.ai?.method == "subscription"
        self.existing = existing
        self.client = client
        self.companyId = companyId
        self.canShare = canShare
        name = existing?.name ?? app.name
        personal = existing?.isPersonal ?? !canShare
        access = canShare ? .everyone : ConnectorAccess(agentIds: [])
    }

    var ready: Bool { !secret.tidy.isEmpty && !name.tidy.isEmpty && !sending }

    func submit() async {
        guard ready else { return }
        sending = true
        error = nil
        defer { sending = false }
        let key = secret.tidy
        secret = ""
        do {
            // A renewal keeps the agents it has.
            if let existing {
                let installs = try await client.connectorInstalls(id: existing.id).installs
                access = ConnectorPermissionsModel.access(profile: nil, installs: installs)
            }
            var body: [String: JSONValue] = [
                "provider": .string(provider), "method": .string(isToken ? "subscription" : "api_key"),
                "name": .string(name.tidy), "ownership": .string(personal ? "personal" : "shared"),
                "agentIds": .strings((access.agentIds ?? []).sorted()), "allAgents": .bool(access == .everyone),
                isToken ? "setupToken" : "apiKey": .string(key),
            ]
            if let existing { body["connectionId"] = .string(existing.id) }
            struct Answer: Decodable { let connectionId: String }
            let answer: Answer = try await client.send("POST", "/api/companies/\(companyId)/ai-connections", rawBody: try JSONEncoder().encode(body))
            connected = try await client.connector(id: answer.connectionId)
        } catch {
            self.error = ConnectorProblem.text(error, hiding: [key])
        }
    }
}

struct AISetup: View {
    @State var model: AIConnectModel
    let method: ConnectorCatalog.Method
    let agents: [Agent]
    let close: () -> Void

    var body: some View {
        if let connector = model.connected {
            ConnectedCard(connector: connector, client: model.client, companyId: model.companyId, close: close)
        } else {
            SettingsSection {
                if model.isToken {
                    StepList(steps: ["On a computer with Claude Code, open Terminal and run the command below.", "Sign in with the Claude account that has the subscription.", "Copy the whole token it prints. It starts with sk-ant-oat."])
                    CopyRow(title: "Command", value: "claude setup-token")
                } else if let keys = method.consoleLinks?.keys {
                    ProviderLink(title: "Get a key", address: keys)
                }
                SecureField(model.isToken ? "Token" : "API key", text: $model.secret).plainTyping()
            } header: { Text(model.isToken ? "Claude subscription" : "Key") } footer: {
                Text("Sent once to your GSAM server, which keeps it in its vault. Never saved on this device.")
            }
            if model.existing == nil {
                SettingsSection {
                    if model.canShare { GSPicker("Whose login", selection: $model.personal, options: [.init(false, "The company's"), .init(true, "Only mine")]) }
                    TextField("Name", text: $model.name)
                    AccessPicker(access: $model.access, agents: agents, mayShareWithAll: model.canShare)
                } header: { Text("Who uses it") }
            }
            SettingsSection {
                Button { Task { await model.submit() } } label: {
                    HStack(spacing: GS.Space.s) {
                        if model.sending { ProgressView().tint(GS.primaryForeground) }
                        Text(model.sending ? "Checking…" : "Connect")
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(!model.ready)
            } footer: {
                if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
                else if !model.ready, !model.sending { Text(model.name.tidy.isEmpty ? "Give it a name first." : "Paste the \(model.isToken ? "token" : "key") first.") }
            }
        }
    }
}
