import Observation
import SwiftUI

// A mailbox linked by Google's or Microsoft's own sign-in, through the
// company's own app there. Same endpoints as the website's page.

enum MailProvider: String, CaseIterable, Identifiable, Sendable {
    case google, microsoft
    var id: String { rawValue }
    var name: String { self == .google ? "Google" : "Microsoft" }
    var mail: String { self == .google ? "Gmail and Google Workspace" : "Outlook and Microsoft 365" }
    static let olderServer = "Your GSAM server is older and cannot send this sign-in back to the app, so it finishes on the website"

    /// Where the company makes its app, and how.
    var console: String { self == .google ? "https://console.cloud.google.com/apis/credentials" : "https://entra.microsoft.com" }
    var steps: [String] {
        switch self {
        case .google: [
            "In Google Cloud, open **Credentials** and create an **OAuth client ID** of the type **Web application**.",
            "Add the redirect address below to its **Authorised redirect URIs**.",
            "On the consent screen, add the scope **https://mail.google.com/**. Choose **Internal** for a Google Workspace; an External app in Testing signs out after 7 days.",
            "Copy the client ID and the client secret.",
        ]
        case .microsoft: [
            "In Microsoft Entra, open **App registrations** and make a new one. An admin of your Microsoft 365 must do this.",
            "Under **Authentication**, add a **Web** platform with the redirect address below.",
            "Under **API permissions**, add the delegated permissions **IMAP.AccessAsUser.All**, **offline_access**, **openid** and **email**.",
            "Under **Certificates & secrets**, make a client secret and copy its **Value**. Then copy the client ID and the tenant ID from **Overview**.",
        ]
        }
    }
}

/// The company's app at the provider. The server never gives its secret back.
struct MailboxSignInApp: Decodable, Equatable, Sendable {
    let provider: String
    var configured: Bool
    var clientId: String?
    var tenant: String?
    let redirectUri: String
}

extension GSAMClient {
    func mailboxSignInApps(companyId: String) async throws -> [MailboxSignInApp] { try await send("GET", "/api/companies/\(companyId)/mailbox-oauth/apps") }

    func saveMailboxSignInApp(companyId: String, provider: MailProvider, clientId: String, secret: String, tenant: String) async throws {
        var body = ["clientId": clientId, "clientSecret": secret]
        if provider == .microsoft, !tenant.isEmpty { body["tenant"] = tenant }
        let _: Ignored = try await send("PUT", "/api/companies/\(companyId)/mailbox-oauth/apps/\(provider.rawValue)", body: body)
    }

    func startMailboxSignIn(companyId: String, provider: MailProvider, label: String, access: ConnectorAccess) async throws -> OAuthStart {
        var body = access.agentFields.merging(["provider": .string(provider.rawValue)]) { first, _ in first }
        if !label.isEmpty { body["label"] = .string(String(label.prefix(120))) }
        return try await send("POST", "/api/companies/\(companyId)/mailbox-oauth/start", rawBody: try JSONEncoder().encode(body))
    }
}

@MainActor
@Observable
final class MailboxSignIn: BrowserSignIn {
    let provider: MailProvider
    let label: String
    let access: ConnectorAccess
    /// The broken mailbox this is for; nil adds one.
    let mailbox: Mailbox?
    /// Which mailbox the person signed in to.
    private(set) var address: String?
    @ObservationIgnored private var before: [Mailbox] = []

    init(provider: MailProvider, label: String, access: ConnectorAccess, mailbox: Mailbox? = nil, client: GSAMClient, companyId: String, pause: Duration = .seconds(2)) {
        self.provider = provider
        self.label = label
        self.access = access
        self.mailbox = mailbox
        super.init(client: client, companyId: companyId, pause: pause)
    }

    override var callbackPath: String { ConnectorOAuth.mailboxCallbackPath }

    override func freshPage() async throws -> OAuthStart {
        try await client.startMailboxSignIn(companyId: companyId, provider: provider, label: label, access: access)
    }

    override func remember() async throws { before = try await client.mailboxes(companyId: companyId) }

    /// A browser signed in to GSAM finishes by itself; the list then shows it.
    override func ask() async throws -> Outcome? {
        let now = try await client.mailboxes(companyId: companyId)
        let landed = now.first { one in
            guard one.provider == provider.rawValue, !one.isBroken else { return false }
            guard let old = before.first(where: { $0.id == one.id }) else { return true }
            return one.id == mailbox?.id && old.isBroken
        }
        guard let landed else { return nil }
        address = landed.address
        return .connected
    }

    override func read(_ reply: URLComponents, denied: Bool) -> Outcome? {
        let said = Dictionary((reply.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { first, _ in first })
        if let address = said["mailboxConnected"] {
            self.address = address
            return .connected
        }
        return said["mailboxError"].map { denied ? .denied : .failed(String($0.prefix(500))) }
    }
}

/// The page before the sign-in: the company's app, then who may read the mail.
@MainActor
@Observable
final class MailboxSignInModel {
    let provider: MailProvider
    let mailbox: Mailbox?
    let client: GSAMClient
    let companyId: String
    private(set) var app: MailboxSignInApp?
    var clientId = ""
    /// Here only until it is sent.
    var clientSecret = ""
    var tenant = ""
    var label: String
    var access: ConnectorAccess
    var changesApp = false
    private(set) var working = false
    var error: String?
    private(set) var signIn: MailboxSignIn?

    init(provider: MailProvider, mailbox: Mailbox? = nil, client: GSAMClient, companyId: String) {
        self.provider = provider
        self.mailbox = mailbox
        self.client = client
        self.companyId = companyId
        label = mailbox?.label ?? ""
        access = mailbox?.access ?? ConnectorAccess(agentIds: [])
    }

    var needsApp: Bool { app?.configured == false || changesApp }

    /// The first thing still missing or wrong; nil when it can go on.
    var problem: String? {
        guard needsApp else { return nil }
        if clientId.tidy.isEmpty { return "Paste the client ID." }
        if clientId.tidy.count > 200 { return "That is too long for a client ID." }
        if clientSecret.tidy.isEmpty { return "Paste the client secret." }
        if provider == .microsoft, !tenant.tidy.isEmpty, tenant.tidy.wholeMatch(of: /[A-Za-z0-9.-]{1,100}/) == nil { return "The tenant is an ID or a domain, such as fernway.example." }
        return nil
    }

    func load() async {
        error = nil
        do {
            app = try await client.mailboxSignInApps(companyId: companyId).first { $0.provider == provider.rawValue }
            clientId = app?.clientId ?? ""
            tenant = app?.tenant ?? ""
            if app == nil { error = "This server does not offer \(provider.name)'s sign-in." }
        } catch { self.error = ConnectorProblem.text(error) }
    }

    func submit() async {
        guard app != nil, problem == nil, !working else { return }
        working = true
        error = nil
        defer { working = false }
        if needsApp {
            let secret = clientSecret.tidy
            // Out of the form before the request goes.
            clientSecret = ""
            do {
                try await client.saveMailboxSignInApp(companyId: companyId, provider: provider, clientId: clientId.tidy, secret: secret, tenant: tenant.tidy)
                app?.configured = true
                app?.clientId = clientId.tidy
                app?.tenant = tenant.tidy.isEmpty ? nil : tenant.tidy
                changesApp = false
            } catch {
                self.error = ConnectorProblem.text(error, hiding: [secret])
                return
            }
        }
        let next = MailboxSignIn(provider: provider, label: label.tidy, access: access, mailbox: mailbox, client: client, companyId: companyId)
        signIn = next
        await next.start()
    }

    /// Back to the form, to change the app or the agents.
    func change() { signIn = nil }
}

struct MailboxSignInPage: View {
    @State var model: MailboxSignInModel
    let agents: [Agent]
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsScroll {
                if let signIn = model.signIn {
                    if signIn.outcome == .connected { connected(signIn) } else {
                        SignInProgress(signIn: signIn, appName: model.provider.name)
                        if signIn.outcome != nil { SettingsSection { Button("Change the details") { model.change() } } }
                    }
                } else if model.app == nil {
                    SettingsSection {
                        if let error = model.error {
                            Text(error).foregroundStyle(GS.mutedForeground)
                            Button("Try again") { Task { await model.load() } }
                        } else { ProgressView().frame(maxWidth: .infinity) }
                    }
                } else { form }
            }
            .settingsPage("Sign in with \(model.provider.name)")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .interactiveDismissDisabled(model.working || model.signIn?.checking == true)
        .task { if model.app == nil { await model.load() } }
    }

    @ViewBuilder
    private var form: some View {
        if model.needsApp {
            SettingsSection {
                StepList(steps: model.provider.steps)
                CopyRow(title: "Redirect address", value: model.app?.redirectUri ?? "")
                ProviderLink(title: model.provider == .google ? "Open Google Cloud" : "Open Microsoft Entra", address: model.provider.console)
            } header: { Text("Your company's app") } footer: { Text("Made once for the whole company.") }
            SettingsSection {
                NamedField(label: "Client ID") { TextField("From \(model.provider.name)", text: $model.clientId) }
                NamedField(label: "Client secret") { SecureField("Paste it here", text: $model.clientSecret) }
                if model.provider == .microsoft { NamedField(label: "Tenant ID (optional)") { TextField("Any work or school account", text: $model.tenant) } }
                if model.app?.configured == true { Button("Keep the app it has") { model.changesApp = false; model.clientSecret = "" } }
            } header: { Text("Paste what it gives you") } footer: { Text("Sent once to your GSAM server, which keeps it in its vault. Never saved on this device.") }
        } else {
            SettingsSection {
                SettingsLabel(title: "Your company's app is set up", symbol: "checkmark.seal", subtitle: model.app?.clientId)
                Button("Use another app") { model.changesApp = true }
            }
        }
        if model.mailbox == nil {
            SettingsSection {
                NamedField(label: "Name (optional)") { TextField("For example: Support", text: $model.label) }
                AccessPicker(access: $model.access, agents: agents)
            } header: { Text("Name and agents") } footer: { Text("The agents you choose can read all of its mail. They cannot send from it.") }
        }
        SettingsSection {
            Button { Task { await model.submit() } } label: {
                HStack(spacing: GS.Space.s) {
                    if model.working { ProgressView().tint(GS.primaryForeground) }
                    Text("Sign in with \(model.provider.name)")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(model.problem != nil || model.working)
        } footer: {
            if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
            else if let problem = model.problem { Text(problem) }
            else if let mailbox = model.mailbox { Text("Choose \(mailbox.address) on \(model.provider.name)'s page. Another account would be added as a new mailbox.") }
            else { Text("Choose the mailbox on \(model.provider.name)'s page. It closes by itself when it is done.") }
        }
    }

    private func connected(_ signIn: MailboxSignIn) -> some View {
        SettingsSection {
            Label("\(signIn.address ?? "The mailbox") is connected", systemImage: "checkmark.circle.fill").font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
            if let old = signIn.mailbox, let address = signIn.address, address.lowercased() != old.address.lowercased() {
                Text("That is another account, so it was added as a new mailbox. \(old.address) still needs its own sign-in.").foregroundStyle(GS.mutedForeground)
            }
            Button("Done") { dismiss() }.font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
        }
        .accessibilityElement(children: .contain)
    }
}
