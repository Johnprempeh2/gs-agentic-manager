import Observation
import SwiftUI

// Mailboxes: accounts agents may read, and save drafts in when allowed.
// Nothing here sends mail. Same endpoints as the website's page.

struct Mailbox: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    var label: String
    var address: String
    var host: String? = nil
    /// `imap` (an app password), `google` or `microsoft` (their sign-in).
    var provider: String = "imap"
    /// `ok`, `failed` or `unknown`.
    var healthStatus: String? = nil
    var healthMessage: String? = nil
    var healthCheckedAt: Date? = nil
    var allAgents: Bool = false
    var agentIds: [String] = []
    var allowDrafts: Bool = false

    var access: ConnectorAccess { allAgents ? .everyone : ConnectorAccess(agentIds: Set(agentIds)) }
    var isBroken: Bool { healthStatus == "failed" }
    var usesSignIn: Bool { provider != "imap" }
}

/// A new mailbox as typed. The password leaves with the one request.
struct MailboxForm: Equatable {
    var address = ""
    var password = ""
    var label = ""
    var host = ""
    var port = "993"
    var secure = true
    var username = ""
    var access = ConnectorAccess(agentIds: [])

    struct Preset: Equatable, Sendable {
        let host: String
        let help: String
        var page: String?
    }

    /// Where the common providers keep their mail, and which password they take.
    static func preset(_ address: String) -> Preset? {
        switch address.tidy.lowercased().split(separator: "@", omittingEmptySubsequences: false).last.map(String.init) ?? "" {
        case "gmail.com", "googlemail.com":
            Preset(host: "imap.gmail.com", help: "Google needs an app password, not your usual one. Turn on 2-Step Verification first.", page: "https://myaccount.google.com/apppasswords")
        case "icloud.com", "me.com", "mac.com":
            Preset(host: "imap.mail.me.com", help: "Apple needs an app-specific password, not your usual one.", page: "https://account.apple.com/account/manage")
        case "yahoo.com", "yahoo.co.uk":
            Preset(host: "imap.mail.yahoo.com", help: "Yahoo needs an app password, not your usual one.", page: "https://login.yahoo.com/account/security")
        case "outlook.com", "hotmail.com", "live.com":
            Preset(host: "outlook.office365.com", help: "Microsoft refuses passwords for most accounts. If this fails, add it with the Microsoft sign-in instead.")
        default: nil
        }
    }

    var preset: Preset? { Self.preset(address) }
    var server: String { host.tidy.isEmpty ? preset?.host ?? "" : host.tidy }

    var problem: String? {
        if address.tidy.wholeMatch(of: /[^\s@]+@[^\s@]+\.[^\s@]+/) == nil { return "Enter the full email address." }
        if server.wholeMatch(of: /[A-Za-z0-9.-]+/) == nil { return "Enter the mail server's name, such as imap.example.com." }
        guard let number = Int(port.tidy), (1 ... 65535).contains(number) else { return "The port is a number, usually 993." }
        return password.isEmpty ? "Enter the app password." : nil
    }

    func body(key: UUID) -> [String: JSONValue] {
        [
            "label": .string(String((label.tidy.isEmpty ? address.tidy : label.tidy).prefix(120))), "address": .string(address.tidy), "host": .string(server),
            "port": .number(Double(port.tidy) ?? 993), "secure": .bool(secure), "username": .string(username.tidy.isEmpty ? address.tidy : username.tidy),
            "password": .string(password), "idempotencyKey": .string(key.uuidString.lowercased()),
        ].merging(access.agentFields) { first, _ in first }
    }
}

extension ConnectorAccess {
    /// Every agent or a list, as the mail endpoints take it.
    var agentFields: [String: JSONValue] { ["allAgents": .bool(self == .everyone), "agentIds": .strings((agentIds ?? []).sorted())] }
}

extension GSAMClient {
    func mailboxes(companyId: String) async throws -> [Mailbox] { try await send("GET", "/api/companies/\(companyId)/mailboxes") }

    func addMailbox(companyId: String, _ form: MailboxForm, key: UUID) async throws -> Mailbox {
        try await send("POST", "/api/companies/\(companyId)/mailboxes", rawBody: try JSONEncoder().encode(form.body(key: key)))
    }

    func changeMailbox(companyId: String, id: String, _ what: String, _ fields: [String: JSONValue]) async throws {
        let _: Ignored = try await send("PUT", "/api/companies/\(companyId)/mailboxes/\(id)/\(what)", rawBody: try JSONEncoder().encode(fields))
    }

    func checkMailbox(companyId: String, id: String) async throws {
        let _: Ignored = try await send("POST", "/api/companies/\(companyId)/mailboxes/\(id)/test")
    }

    func removeMailbox(companyId: String, id: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/companies/\(companyId)/mailboxes/\(id)")
    }
}

@MainActor
@Observable
final class MailboxesModel {
    private(set) var mailboxes: LoadState<[Mailbox]> = .loading
    private(set) var agents: [Agent] = []
    /// Google's and Microsoft's sign-in can end in the app; nil until the server was asked.
    private(set) var signsInHere: Bool?
    private(set) var working = false
    var form = MailboxForm()
    var error: String?
    /// How the last check went.
    var note: String?
    let client: GSAMClient
    let companyId: String
    let gate: SensitiveGate
    /// The server adds a mailbox once per key, so a lost answer can be asked again.
    private var attempt: (address: String, key: UUID)?

    init(client: GSAMClient, companyId: String, gate: SensitiveGate = SensitiveGate()) {
        self.client = client
        self.companyId = companyId
        self.gate = gate
    }

    var all: [Mailbox] { if case let .loaded(all) = mailboxes { all } else { [] } }
    func mailbox(_ id: String) -> Mailbox? { all.first { $0.id == id } }

    func load() async {
        async let agents = try? client.agents(companyId: companyId)
        async let signsInHere = client.handsSignInsBack()
        do { mailboxes = .loaded(try await client.mailboxes(companyId: companyId)) } catch {
            // What was on screen stays.
            if all.isEmpty { mailboxes = .failed(message: ConnectorProblem.text(error)) }
        }
        if let agents = await agents { self.agents = agents.filter { $0.status != "terminated" } }
        self.signsInHere = await signsInHere ?? self.signsInHere
    }

    func add() async -> Bool {
        guard form.problem == nil, !working else { return false }
        let sent = form
        // Out of the form before the request goes.
        form.password = ""
        if attempt?.address != sent.address { attempt = (sent.address, UUID()) }
        let key = attempt?.key ?? UUID()
        let added = await run(hiding: [sent.password]) { [self] in _ = try await client.addMailbox(companyId: companyId, sent, key: key) }
        if added {
            form = MailboxForm()
            attempt = nil
        }
        return added
    }

    func setAccess(_ id: String, _ access: ConnectorAccess) async {
        await run { [self] in try await client.changeMailbox(companyId: companyId, id: id, "agents", access.agentFields) }
    }

    func setDrafts(_ id: String, _ on: Bool) async {
        await run { [self] in try await client.changeMailbox(companyId: companyId, id: id, "drafts", ["allowDrafts": .bool(on)]) }
    }

    func check(_ id: String) async {
        note = nil
        if await run({ [self] in try await client.checkMailbox(companyId: companyId, id: id) }) { note = "It works." }
    }

    func remove(_ mailbox: Mailbox) async -> Bool {
        guard await gate.allow("Remove \(mailbox.label)") else { return false }
        return await run { [self] in try await client.removeMailbox(companyId: companyId, id: mailbox.id) }
    }

    /// Every change is read back, also after a failure: a failed check changes the mailbox's state.
    @discardableResult
    private func run(hiding secrets: [String] = [], _ body: () async throws -> Void) async -> Bool {
        working = true
        error = nil
        defer { working = false }
        var worked = true
        do { try await body() } catch {
            self.error = ConnectorProblem.text(error, hiding: secrets)
            worked = false
        }
        if let now = try? await client.mailboxes(companyId: companyId) { mailboxes = .loaded(now) }
        return worked
    }
}

struct MailboxesView: View {
    @State var model: MailboxesModel
    let context: SettingsContext
    @State private var adding = false
    @State private var signingIn: MailProvider?

    var body: some View {
        SettingsScroll {
            switch model.mailboxes {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message):
                SettingsSection {
                    Text(message).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await model.load() } }
                }
            case let .loaded(all):
                if all.isEmpty {
                    GSEmptyState(title: "No mailboxes yet", symbol: "envelope.badge", message: "Add one so your agents can search and read it. They never send from it.")
                        .frame(maxWidth: .infinity)
                }
                SettingsSection {
                    ForEach(all) { mailbox in
                        NavigationLink { MailboxView(model: model, id: mailbox.id, context: context) } label: {
                            SettingsChevron { MailboxRow(mailbox: mailbox, agents: model.agents) }
                        }
                        .buttonStyle(.plain)
                    }
                }
                SettingsSection {
                    Button { adding = true } label: {
                        SettingsLabel(title: "Add a mailbox", symbol: "plus.circle", subtitle: "With an app password")
                    }
                    .buttonStyle(.plain)
                    switch model.signsInHere {
                    case true?:
                        ForEach(MailProvider.allCases) { provider in
                            Button { signingIn = provider } label: { SettingsLabel(title: "Sign in with \(provider.name)", symbol: "person.badge.key", subtitle: provider.mail) }
                                .buttonStyle(.plain)
                        }
                    case false?:
                        WebSettingsRow(title: "Sign in with Google or Microsoft", symbol: "person.badge.key", url: context.webURL(path: "/{p}/apps/mailboxes"),
                                       subtitle: MailProvider.olderServer)
                    case nil: EmptyView()
                    }
                } footer: {
                    Text("Agents read these mailboxes, and save drafts when you allow it. They never send, move or delete mail.")
                }
            }
        }
        .settingsPage("Mailboxes")
        .gsRefreshable { await model.load() }
        .task { await model.load() }
        .sheet(item: $signingIn, onDismiss: { Task { await model.load() } }) { provider in
            MailboxSignInPage(model: MailboxSignInModel(provider: provider, client: model.client, companyId: model.companyId), agents: model.agents)
        }
        .sheet(isPresented: $adding, onDismiss: { model.form.password = ""; model.error = nil }) { AddMailbox(model: model) }
        #if DEBUG
        .task { if DemoMode.opensConnect == "mailbox" { DemoMode.opensConnect = nil; adding = true } }
        #endif
    }
}

private struct MailboxRow: View {
    let mailbox: Mailbox
    let agents: [Agent]

    var body: some View {
        SettingsLabel(title: mailbox.label, symbol: mailbox.isBroken ? "exclamationmark.triangle" : "envelope",
                      subtitle: [mailbox.label == mailbox.address ? nil : mailbox.address, mailbox.isBroken ? "Needs attention" : who].compactMap(\.self).joined(separator: "\n"))
            .accessibilityElement(children: .combine)
    }

    private var who: String {
        if mailbox.allAgents { return "Every agent" }
        let names = agents.filter { mailbox.agentIds.contains($0.id) }.map(\.name)
        return mailbox.agentIds.isEmpty ? "No agents yet" : names.isEmpty ? "\(mailbox.agentIds.count) agents" : names.formatted(.list(type: .and))
    }
}

private struct MailboxView: View {
    let model: MailboxesModel
    let id: String
    let context: SettingsContext
    @State private var removing = false
    @State private var signingIn = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        SettingsScroll {
            if let mailbox = model.mailbox(id) {
                SettingsSection {
                    SettingsLabel(title: mailbox.address, symbol: "envelope", subtitle: mailbox.host)
                    if mailbox.isBroken { Text(mailbox.healthMessage ?? "The last check failed.").foregroundStyle(GS.destructive) }
                    Button { Task { await model.check(id) } } label: {
                        HStack {
                            SettingsLabel(title: "Check the connection", symbol: "stethoscope", subtitle: model.note ?? checked(mailbox))
                            if model.working { ProgressView() }
                        }
                    }
                    .buttonStyle(.plain)
                    if mailbox.usesSignIn, mailbox.isBroken {
                        if model.signsInHere == true, MailProvider(rawValue: mailbox.provider) != nil {
                            Button { signingIn = true } label: { SettingsLabel(title: "Sign in again", symbol: "person.badge.key") }.buttonStyle(.plain)
                        } else if model.signsInHere == false {
                            WebSettingsRow(title: "Sign in again", symbol: "person.badge.key", url: context.webURL(path: "/{p}/apps/mailboxes"), subtitle: MailProvider.olderServer)
                        }
                    }
                } footer: {
                    if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
                    else if mailbox.isBroken, !mailbox.usesSignIn { Text("If the password changed, remove this mailbox and add it again with the new one.") }
                }
                SettingsSection {
                    Toggle(isOn: Binding(get: { mailbox.allowDrafts }, set: { on in Task { await model.setDrafts(id, on) } })) {
                        SettingsLabel(title: "Agents may save drafts", symbol: "square.and.pencil")
                    }
                } footer: {
                    Text("Drafts land in this mailbox's Drafts folder for you to check and send. Agents never send mail from it.")
                }
                SettingsSection("Agents that read it") {
                    AccessPicker(access: Binding(get: { mailbox.access }, set: { access in Task { await model.setAccess(id, access) } }), agents: model.agents)
                }
                SettingsSection {
                    Button("Remove \(mailbox.label)", role: .destructive) { removing = true }.foregroundStyle(GS.destructive)
                } footer: { Text("Agents lose it at once and its password is deleted here. The mail itself stays where it is.") }
            }
        }
        .disabled(model.working)
        .settingsPage(model.mailbox(id)?.label ?? "Mailbox")
        .onAppear { model.error = nil; model.note = nil }
        .sheet(isPresented: $signingIn, onDismiss: { Task { await model.load() } }) {
            if let mailbox = model.mailbox(id), let provider = MailProvider(rawValue: mailbox.provider) {
                MailboxSignInPage(model: MailboxSignInModel(provider: provider, mailbox: mailbox, client: model.client, companyId: model.companyId), agents: model.agents)
            }
        }
        .confirmationDialog("Remove \(model.mailbox(id)?.label ?? "this mailbox")?", isPresented: $removing, titleVisibility: .visible) {
            Button("Remove", role: .destructive) { Task { if let mailbox = model.mailbox(id), await model.remove(mailbox) { dismiss() } } }
        } message: { Text("You can add it again later.") }
    }

    private func checked(_ mailbox: Mailbox) -> String? {
        mailbox.healthCheckedAt.map { "Checked \($0.formatted(.relative(presentation: .named)))" }
    }
}

private struct AddMailbox: View {
    @Bindable var model: MailboxesModel
    @State private var showsServer = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    NamedField(label: "Email address") { TextField("name@example.com", text: $model.form.address).keyboardType(.emailAddress) }
                    NamedField(label: "App password") { SecureField("Paste it here", text: $model.form.password) }
                    if let page = model.form.preset?.page { ProviderLink(title: "Make an app password", address: page) }
                } footer: {
                    Text("\(model.form.preset.map { $0.help + " " } ?? "")Sent once to your GSAM server, which signs in to check it, then keeps it in its vault.")
                }
                let known = model.form.preset != nil
                SettingsSection {
                    if known { Toggle("Change the server details", isOn: $showsServer) }
                    if !known || showsServer {
                        NamedField(label: "Mail server (IMAP)") { TextField(model.form.preset?.host ?? "imap.example.com", text: $model.form.host).keyboardType(.URL) }
                        NamedField(label: "Port") { TextField("993", text: $model.form.port).keyboardType(.numberPad) }
                        NamedField(label: "Username") { TextField(model.form.address.isEmpty ? "Usually the address" : model.form.address, text: $model.form.username) }
                        Toggle("Encrypted connection (TLS)", isOn: $model.form.secure)
                        if !model.form.secure {
                            Label { Text("Without it, the password and the mail travel where others on the network can read them. Only use this on a network you trust.") } icon: {
                                Image(systemName: "exclamationmark.triangle").foregroundStyle(GS.status("todo"))
                            }
                            .font(GS.font(.footnote))
                        }
                    }
                } header: { Text("Server") }
                SettingsSection {
                    NamedField(label: "Name") { TextField(model.form.address.isEmpty ? "For example: Support" : model.form.address, text: $model.form.label) }
                    AccessPicker(access: $model.form.access, agents: model.agents)
                } header: { Text("Name and agents") } footer: { Text("The agents you choose can read all of its mail. They cannot send from it.") }
                SettingsSection {
                    Button { Task { if await model.add() { dismiss() } } } label: {
                        HStack(spacing: GS.Space.s) {
                            if model.working { ProgressView().tint(GS.primaryForeground) }
                            Text(model.working ? "Signing in…" : "Add mailbox")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                    .disabled(model.form.problem != nil || model.working)
                } footer: {
                    if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
                    else if let problem = model.form.problem { Text(problem) }
                }
            }
            .settingsPage("Add a mailbox")
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .interactiveDismissDisabled(model.working)
    }
}

/// A text field with its name above it.
struct NamedField<Field: View>: View {
    let label: String
    @ViewBuilder let field: () -> Field

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Text(label).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
            field().plainTyping().accessibilityLabel(label)
        }
    }
}
