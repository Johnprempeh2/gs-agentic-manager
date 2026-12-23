import AuthenticationServices
import SwiftUI

/// Connect one app, continue an unfinished one, or set a broken one up again.
struct ConnectSheet: View {
    let app: ConnectorCatalog.App
    let client: GSAMClient
    let companyId: String
    let context: SettingsContext
    /// The draft or the broken connector this is about.
    var existing: Connector?
    @Environment(\.dismiss) private var dismiss
    @State private var methodKey: String?
    @State private var model: ConnectModel?
    @State private var agents: [Agent] = []
    @State private var others: [Connector] = []
    @State private var unfinished: Connector?
    @State private var catalog: ConnectorCatalog?
    @State private var ready = false
    @State private var webPage: WebPage?
    @State private var bots: [ChatBot] = []
    @State private var inbox: AgentInbox?

    /// A connector being repaired keeps the way it connects.
    private var fixedMethod: Bool { existing != nil && (existing?.isDraft == false || existing?.isChannel == true) }
    private var resumed: Connector? {
        existing ?? unfinished
    }
    private var method: ConnectorCatalog.Method? {
        let key = methodKey ?? resumed?.config?.connectionMethodKey
        return app.methods.first { $0.key == key }
            ?? (existing?.isChannel == true ? app.methods.first { $0.purpose == "channel" } : nil)
            ?? (fixedMethod ? app.methods.first { $0.auth == existing?.authKind } : nil) ?? app.bestMethod
    }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    GSAdaptiveStack(spacing: GS.Space.m) {
                        ConnectorTile(name: app.name, logo: app.logo, size: 52)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(app.name).font(GS.font(.headline, .bold))
                            Text(app.description).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                .multilineTextAlignment(.leading)
                        }
                    }
                }
                if !ready {
                    ProgressView().frame(maxWidth: .infinity)
                } else if let method {
                    if app.methods.count > 1, !fixedMethod {
                        SettingsSection("How to connect") {
                            ForEach(app.methods, id: \.key) { choice($0, chosen: $0.key == method.key) }
                        }
                        // Not while a sign-in is under way for the other one.
                        .disabled(model?.sending == true || model?.signIn != nil || model?.connected != nil)
                    }
                    steps(method).id(method.key)
                }
            }
            .settingsPage(existing?.isMailAccount == true ? "An agent's address" : existing == nil ? "Connect \(app.name)" : existing?.isDraft == true ? "Finish \(app.name)" : "Set up \(app.name) again")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
            .task { await prepare() }
            .task(id: ready ? method?.key : nil) { makeModel() }
            .sheet(item: $webPage) { SafariView(url: $0.url).ignoresSafeArea() }
            .environment(\.openSettingsWeb) { webPage = WebPage(url: $0) }
        }
        .interactiveDismissDisabled(model?.sending == true)
    }

    private func choice(_ method: ConnectorCatalog.Method, chosen: Bool) -> some View {
        Button { methodKey = method.key } label: {
            HStack(spacing: GS.Space.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(app.methodName(method)).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                    if !method.whenToUse.isEmpty { Text(method.whenToUse).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle").foregroundStyle(chosen ? GS.primary : GS.mutedForeground)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }

    private func prepare() async {
        guard !ready else { return }
        async let agents = try? client.agents(companyId: companyId)
        async let others = try? client.connectors(companyId: companyId)
        async let catalog = ConnectorGallery.shared.catalog(client: client, companyId: companyId)
        self.agents = (await agents ?? []).filter { $0.status != "terminated" }
        self.others = await others ?? []
        self.catalog = await catalog
        if app.methods.contains(where: { $0.purpose == "channel" }) { bots = (try? await client.chatBots(companyId: companyId)) ?? [] }
        if existing?.isMailInbox == true { inbox = try? await client.agentInboxes(companyId: companyId).first { $0.connectionId == existing?.id } }
        if existing == nil {
            if context.canManage { unfinished = try? await client.unfinished(app.slug, personal: false, companyId: companyId) }
            if unfinished == nil { unfinished = try? await client.unfinished(app.slug, personal: true, companyId: companyId) }
        }
        ready = true
    }

    @ViewBuilder
    private func steps(_ method: ConnectorCatalog.Method) -> some View {
        switch app.flow(method) {
        case let .unavailable(reason):
            SettingsSection {
                Label("This one cannot be set up from the app", systemImage: "iphone.slash").font(GS.font(.body, .semibold))
                Text(reason).foregroundStyle(GS.mutedForeground)
            }
        case let .chatBot(provider):
            let mine = bots.first { $0.connectionId == existing?.id && existing != nil }
            if !context.canManage {
                SettingsSection { Text("A chat bot works for the whole company, so an owner or admin sets it up.").foregroundStyle(GS.mutedForeground) }
            } else if existing != nil, mine == nil {
                SettingsSection { Text("This bot could not be loaded. Close this and try again.").foregroundStyle(GS.mutedForeground) }
            } else {
                ChatBotSetup(model: ChatBotModel(provider: provider, appName: app.name, fields: method.keyFields, bot: mine, client: client, companyId: companyId,
                                                 repairing: mine?.isFinished == true),
                             agents: agents, unfinished: mine == nil ? bots.filter { $0.provider == provider && !$0.isFinished } : [], close: { dismiss() })
            }
        case .agentMail:
            let accounts = others.filter { $0.isMailAccount && $0.state == .connected }
            if !context.canManage {
                SettingsSection { Text("Email for an agent works for the whole company, so an owner or admin sets it up.").foregroundStyle(GS.mutedForeground) }
            } else if existing?.isMailInbox == true, inbox == nil {
                SettingsSection { Text("This address could not be loaded. Close this and try again.").foregroundStyle(GS.mutedForeground) }
            } else {
                AgentMailSetup(model: AgentMailModel(accounts: accounts, account: existing?.isMailAccount == true ? existing : accounts.first { $0.id == existing?.config?.credentialConnectionId && existing != nil },
                                                     draft: inbox, client: client, companyId: companyId),
                               agents: agents, close: { dismiss() })
            }
        case .website:
            SettingsSection {
                WebSettingsRow(title: "Set it up on the website", symbol: "safari", url: context.webURL(path: "/{p}/apps"),
                               subtitle: "This one needs more steps than the app has today.")
            }
        case .aiKey, .aiToken:
            AISetup(model: AIConnectModel(app: app, method: method, existing: fixedMethod ? existing : nil, client: client, companyId: companyId, canShare: context.canManage),
                    method: method, agents: agents, close: { dismiss() })
        default:
            if let model, model.method == method {
                ConnectForm(model: model, agents: agents, close: { dismiss() })
            }
        }
    }

    /// The form's model, once what it starts from has loaded.
    private func makeModel() {
        guard ready, let method, model?.method != method else { return }
        model = ConnectModel(app: app, method: method, client: client, companyId: companyId,
                             canShare: catalog?.capabilities?.canCreateOrganizationGrant ?? context.canManage,
                             mayShareWithAll: catalog?.capabilities?.canSetCompanyInstall ?? context.canManage,
                             existing: resumed, others: others, catalog: catalog)
    }
}

/// The form for every app that connects by sign-in, key or address, and its result.
private struct ConnectForm: View {
    @Bindable var model: ConnectModel
    let agents: [Agent]
    let close: () -> Void
    @State private var showsMore = false

    private var app: ConnectorCatalog.App { model.app }
    private var method: ConnectorCatalog.Method { model.method }

    var body: some View {
        if let connector = model.connected {
            ConnectedCard(connector: connector, client: model.client, companyId: model.companyId, note: model.note, close: close)
        } else if let signIn = model.signIn {
            if signIn.outcome == .connected {
                ConnectedCard(connector: signIn.connector, client: model.client, companyId: model.companyId, note: model.note, close: close)
            } else {
                SignInProgress(signIn: signIn, appName: app.name)
            }
        } else {
            form
        }
    }

    @ViewBuilder
    private var form: some View {
        if model.isDraft {
            SettingsSection {
                Label("You started this before. It carries on from there.", systemImage: "arrow.uturn.forward.circle.fill")
                    .foregroundStyle(GS.foreground)
            }
        }
        if let needs = app.setupPrerequisite { PrerequisiteCard(needs: needs) }
        if model.flow == .ownApp || model.asksForClient { ownApp }
        guidance
        if case let .sharedSheets(email) = model.flow { sheets(email) }
        if model.flow == .serverURL { serverAddress }
        if model.flow == .key {
            SettingsSection {
                ForEach(method.keyFields, id: \.key) { ConnectorField(field: $0, text: $model.values[text: $0.key], saved: model.keepsSecrets) }
            } header: { Text("Key") } footer: { keyNote }
        }
        settings
        if !model.isRepair { owner }
        SettingsSection {
            Button { Task { await model.submit() } } label: {
                HStack(spacing: GS.Space.s) {
                    if model.sending { ProgressView().tint(GS.primaryForeground) }
                    Text(model.sending ? "Connecting…" : buttonTitle)
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(!model.ready)
        } footer: {
            if let error = model.error {
                Text(error).foregroundStyle(GS.destructive)
            } else if let problem = model.problem {
                Text(problem)
            } else if method.auth == "oauth" {
                Text("\(app.name)'s own sign-in page opens. GSAM never sees your password.")
            }
        }
    }

    private var buttonTitle: String {
        method.auth == "oauth" ? "Sign in with \(app.name)" : model.isRepair ? "Save and check" : "Connect"
    }

    private var keyNote: some View {
        Text("Sent once to your GSAM server, which keeps it in its vault. Never saved on this device.")
    }

    // MARK: Parts

    @ViewBuilder
    private var ownApp: some View {
        SettingsSection {
            if let guidance = method.guidanceMd { Text(LocalizedStringKey(guidance)) }
            if let console = method.consoleLinks?.register { ProviderLink(title: "Open \(app.name)'s app settings", address: console) }
            if let docs = method.consoleLinks?.docs ?? app.docsUrl { ProviderLink(title: "Read the provider's guide", address: docs) }
            CopyRow(title: "Redirect address", value: model.redirectAddress)
        } header: {
            Text("1. Register your own sign-in app")
        } footer: {
            Text("\(app.name) lets each company sign in through an app it registered. Create one\(method.consoleLinks?.register?.contains("cloud.google.com") == true ? " of the type “Web application”" : "") and add this redirect address exactly as it is.")
        }
        SettingsSection {
            clientFields
        } header: {
            Text("2. Paste what it gives you")
        } footer: {
            VStack(alignment: .leading, spacing: GS.Space.xs) {
                if model.knownClient != nil { Text("The client ID is the one another connector here already uses. The secret is never shown again, so paste it once more.") }
                keyNote
            }
        }
    }

    @ViewBuilder
    private var clientFields: some View {
        TextField("Client ID", text: $model.clientId).plainTyping()
        SecureField(model.keepsSecrets && !model.clientId.isEmpty ? "Client secret (blank keeps the saved one)" : "Client secret", text: $model.clientSecret).plainTyping()
    }

    @ViewBuilder
    private var guidance: some View {
        let own = model.flow == .ownApp || model.asksForClient
        SettingsSection {
            if !own, let guidance = method.guidanceMd, !guidance.isEmpty { Text(LocalizedStringKey(guidance)) }
            ForEach(method.warnings ?? [], id: \.self) { warning in
                Label { Text(warning) } icon: { Image(systemName: "exclamationmark.triangle").foregroundStyle(GS.status("todo")) }
            }
            if model.flow == .key, let keys = method.consoleLinks?.keys { ProviderLink(title: "Get a key", address: keys) }
            if !own, let docs = method.consoleLinks?.docs { ProviderLink(title: "Read the provider's guide", address: docs) }
        }
        .font(GS.font(.subheadline))
    }

    @ViewBuilder
    private func sheets(_ email: String) -> some View {
        SettingsSection {
            CopyRow(title: "Share each sheet with", value: email)
            TextField("Links to the sheets, one per line", text: $model.sheetLinks, axis: .vertical).lineLimit(3...).plainTyping()
        } header: { Text("Sheets") } footer: {
            Text("In Google Sheets, tap Share and add that address. Agents reach only the sheets listed here.")
        }
    }

    @ViewBuilder
    private var serverAddress: some View {
        if let guide = RemoteMCP.guide(app: app.slug, method: method.key) {
            SettingsSection {
                StepList(steps: guide.steps)
                ProviderLink(title: "Open \(app.name)", address: guide.dashboard)
            } header: { Text("In \(app.name)") }
            SettingsSection {
                // It can carry a token, so it types like a key.
                if guide.signsIn {
                    TextField(guide.placeholder, text: $model.address).plainTyping().keyboardType(.URL)
                } else {
                    SecureField(guide.placeholder, text: $model.address).plainTyping()
                }
                SettingsPicker("It also needs", selection: $model.remoteAuth) {
                    ForEach(RemoteMCP.Auth.allCases.filter { guide.signsIn || $0 != .auto }, id: \.self) { Text($0.label).tag($0) }
                }
                if model.remoteAuth == .bearer { SecureField("Token or key", text: $model.values[text: "authorization"]).plainTyping() }
                if model.remoteAuth == .headers {
                    ForEach($model.headers) { $header in
                        VStack(alignment: .leading, spacing: GS.Space.s) {
                            TextField("Header name", text: $header.name).plainTyping()
                            SecureField("Value", text: $header.value).plainTyping()
                        }
                    }
                    Button("Add another header", systemImage: "plus") { model.headers.append(.init()) }
                }
            } header: { Text("Server address") } footer: {
                Text(model.remoteAuth == .bearer || model.remoteAuth == .headers ? guide.keyHelp : guide.help)
            }
        }
    }

    @ViewBuilder
    private var settings: some View {
        let fields = method.settingFields.filter { $0.hidden != true }
        let main = fields.filter { $0.advanced != true }, more = fields.filter { $0.advanced == true }
        SettingsSection {
            ForEach(main, id: \.key) { ConnectorField(field: $0, text: $model.settings[text: $0.key]) }
        } header: { Text("Settings") }
        let optionalClient = method.takesOwnApp && !model.showsClient
        if !more.isEmpty || optionalClient {
            SettingsSection {
                Toggle("More options", isOn: $showsMore)
                if showsMore {
                    ForEach(more, id: \.key) { ConnectorField(field: $0, text: $model.settings[text: $0.key]) }
                    if optionalClient {
                        Text("Use your own sign-in app instead of the automatic one. Register this redirect address with it.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                        CopyRow(title: "Redirect address", value: model.redirectAddress)
                        clientFields
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var owner: some View {
        if !model.grantKinds.isEmpty {
            SettingsSection {
                if model.grantKinds.count > 1 {
                    GSPicker("Whose sign-in", selection: $model.personal, options: [.init(false, "The company's"), .init(true, "Only mine")])
                }
                if !model.isDraft { TextField("Name", text: $model.name) }
                AccessPicker(access: $model.access, agents: agents, mayShareWithAll: model.mayShareWithAll)
            } header: { Text("Who uses it") } footer: {
                Text(model.personal ? "Agents use it only when they work for you. Teammates connect their own." : "The chosen agents use it for everyone in the company.")
            }
        }
    }
}

// MARK: - Shared pieces

extension View {
    /// For keys, ids and addresses: no autofill, capitals or corrections.
    func plainTyping() -> some View {
        textContentType(nil).autocorrectionDisabled().textInputAutocapitalization(.never)
    }
}

extension Dictionary where Key == String, Value == String {
    /// A missing answer reads as empty text, for form fields.
    subscript(text key: String) -> String {
        get { self[key] ?? "" }
        set { self[key] = newValue }
    }
}

/// One field of any type the gallery uses.
struct ConnectorField: View {
    let field: ConnectorCatalog.Field
    @Binding var text: String
    /// A secret is already on the server and may stay.
    var saved = false

    private var label: String { field.required == true || field.type == "checkbox" ? field.label : "\(field.label) (optional)" }
    private var prompt: String { saved ? "Leave blank to keep the saved one" : field.placeholder ?? "" }

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            switch field.type {
            case "checkbox":
                Toggle(field.label, isOn: Binding(get: { text == "true" }, set: { text = $0 ? "true" : "false" }))
            case "select":
                SettingsPicker(field.label, selection: $text) {
                    if field.required != true || text.isEmpty { Text("Choose").tag("") }
                    ForEach(field.options ?? [], id: \.value) { Text($0.label ?? $0.value).tag($0.value) }
                }
            case "datetime":
                if let date = ISO8601.parse(text) {
                    DatePicker(field.label, selection: Binding(get: { date }, set: { text = $0.ISO8601Format() }))
                    if field.required != true { Button("Clear") { text = "" } }
                } else {
                    Button("Set \(field.label.lowercased())") { text = Date.now.ISO8601Format() }
                }
            default:
                Text(label).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                Group {
                    if field.type == "textarea" {
                        TextField(prompt, text: $text, axis: .vertical).lineLimit(2 ... 8)
                    } else if field.isSecret {
                        SecureField(prompt, text: $text)
                    } else {
                        TextField(prompt, text: $text)
                    }
                }
                .plainTyping()
                .accessibilityLabel(label)
            }
            if let help = field.helperMd {
                Text(LocalizedStringKey(help)).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
            }
        }
    }
}

/// A value to paste somewhere else, with Copy.
struct CopyRow: View {
    let title: String
    let value: String
    /// A secret: copied for this device only, and gone after ten minutes.
    var secret = false
    @State private var copied = false

    var body: some View {
        GSAdaptiveStack(spacing: GS.Space.m) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground)
                Text(value).font(.system(.footnote, design: .monospaced)).foregroundStyle(GS.foreground).textSelection(.enabled)
                    .lineLimit(value.count > 200 ? 4 : nil)
                    // No language, so no hyphen is added where it wraps.
                    .typesettingLanguage(.init(identifier: "zxx"))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc") {
                if secret {
                    UIPasteboard.general.setItems([[UIPasteboard.typeAutomatic: value]], options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(600)])
                } else {
                    UIPasteboard.general.string = value
                }
                copied = true
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primary)
            .buttonStyle(.plain)
            .frame(minHeight: GS.Size.control)
            .accessibilityLabel(copied ? "Copied" : "Copy \(title.lowercased())")
        }
    }
}

/// A provider's page, in Safari, where the person is signed in and can come
/// back to this form as they left it.
struct ProviderLink: View {
    let title: String
    let address: String
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let url = URL(string: address), url.scheme == "https" {
            Button { openURL(url) } label: {
                HStack {
                    Text(title).foregroundStyle(GS.primary).multilineTextAlignment(.leading)
                    Spacer(minLength: GS.Space.s)
                    Image(systemName: "arrow.up.forward").foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens \(url.host() ?? "the page") in Safari")
        }
    }
}

struct StepList: View {
    let steps: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                HStack(alignment: .firstTextBaseline, spacing: GS.Space.s) {
                    Text("\(index + 1).").font(GS.font(.subheadline, .bold)).foregroundStyle(GS.primary)
                    Text(LocalizedStringKey(step)).font(GS.font(.subheadline))
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.vertical, GS.Space.xs)
    }
}

private struct PrerequisiteCard: View {
    let needs: ConnectorCatalog.App.Prerequisite

    var body: some View {
        SettingsSection {
            Label { Text(needs.title).font(GS.font(.body, .semibold)) } icon: { Image(systemName: "hourglass").foregroundStyle(GS.status("todo")) }
            Text(needs.description).font(GS.font(.subheadline))
            if let steps = needs.steps { StepList(steps: steps) }
            ProviderLink(title: needs.actionLabel, address: needs.actionUrl)
        } header: { Text("Before you start") } footer: {
            Text("The sign-in only works once this is done. You can fill in the rest now and come back.")
        }
    }
}

/// Every agent, or the ones ticked.
struct AccessPicker: View {
    @Binding var access: ConnectorAccess
    let agents: [Agent]
    var mayShareWithAll = true
    /// Nil: any agent may be ticked.
    var editable: Set<String>?

    var body: some View {
        if mayShareWithAll || access == .everyone {
            Toggle("Every agent", isOn: Binding(get: { access == .everyone }, set: { access = $0 ? .everyone : ConnectorAccess(agentIds: []) }))
                .disabled(!mayShareWithAll)
        }
        if let chosen = access.agentIds {
            ForEach(agents) { agent in
                Button {
                    access.agentIds = chosen.symmetricDifference([agent.id])
                } label: {
                    HStack(spacing: GS.Space.m) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(agent.name).foregroundStyle(GS.foreground)
                            if let title = agent.title { Text(title).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                        }
                        Spacer()
                        Image(systemName: chosen.contains(agent.id) ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(chosen.contains(agent.id) ? GS.primary : GS.mutedForeground)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(editable.map { !$0.contains(agent.id) } ?? false)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(chosen.contains(agent.id) ? .isSelected : [])
            }
        }
    }
}

/// Connected: what is next.
struct ConnectedCard: View {
    let connector: Connector
    let client: GSAMClient
    let companyId: String
    var note: String?
    let close: () -> Void

    var body: some View {
        SettingsSection {
            Label("\(connector.name) is connected", systemImage: "checkmark.circle.fill")
                .font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
            NavigationLink {
                ConnectorPermissionsView(connector: connector, client: client, companyId: companyId)
            } label: {
                SettingsChevron { SettingsLabel(title: "Agents and actions", symbol: "slider.horizontal.3", subtitle: "Who may use it, and what for") }
            }
            .buttonStyle(.plain)
            Button("Done", action: close).font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
        } footer: {
            if let note { Text(note) }
        }
        .accessibilityElement(children: .contain)
    }
}

/// While the provider's page is open and after it closes: never a dead end.
struct SignInProgress: View {
    let signIn: BrowserSignIn
    let appName: String
    @State private var gsamPage: WebPage?
    @Environment(\.webAuthenticationSession) private var browser

    var body: some View {
        SettingsSection {
            if signIn.checking || signIn.page != nil {
                HStack(spacing: GS.Space.m) {
                    ProgressView()
                    Text(signIn.checking ? "Checking the sign-in…" : "Waiting for \(appName)…")
                }
                .accessibilityElement(children: .combine)
            } else if let words = Self.words(signIn.outcome, appName: appName, comesBack: signIn.comesBack) {
                Label { Text(words.title).font(GS.font(.body, .semibold)) } icon: {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(GS.status("todo"))
                }
                Text(words.next).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                if signIn.outcome == .unknown { Button("Check again") { Task { await signIn.checkAgain() } } }
                Button("Try the sign-in again") { Task { await signIn.start() } }
                if signIn.outcome == .notFinished, !signIn.comesBack, let url = signIn.client.settingsWebURL("/auth") {
                    Button("Sign in to GSAM first") { gsamPage = WebPage(url: url) }
                }
            }
        } header: { Text("Sign in with \(appName)") }
        // Only this session can receive the answer. Its own task: closing the page must not cancel it.
        .onChange(of: signIn.page, initial: true) {
            guard signIn.page != nil else { return }
            Task { await signIn.present { try await browser.authenticate(using: $0, callbackURLScheme: "gsam", preferredBrowserSession: .shared) } }
        }
        .sheet(item: $gsamPage) { SafariView(url: $0.url).ignoresSafeArea() }
    }

    /// What happened, and what to do next.
    static func words(_ outcome: BrowserSignIn.Outcome?, appName: String, comesBack: Bool = false) -> (title: String, next: String)? {
        switch outcome {
        case nil, .connected: nil
        case .denied: ("\(appName) was not allowed", "The sign-in page said no. Try again and allow the access it asks for, or use another account.")
        case let .failed(why): ("The sign-in did not work", "\(why) Check the client ID, the secret and the redirect address if you registered your own app, then try again.")
        case .notFinished where comesBack: ("The sign-in was not finished", "The page closed before \(appName) sent an answer. Try again, and wait until it closes by itself.")
        case .notFinished: ("The sign-in was not finished", "The page closed before \(appName) sent an answer. Try again. If the last page asked for your GSAM login, sign in to GSAM first; the server needs it to accept the answer.")
        case .unknown: ("GSAM could not be asked", "It may have worked. Check your connection, then check again before you sign in a second time.")
        case let .blocked(server?): ("The app did not open this sign-in", "Your server sends sign-ins back to \(server), but this app is signed in at another address. Sign out of the app and sign in at \(server), then try again.")
        case .blocked(nil): ("The app did not open this sign-in", "Its address would not come straight back to your GSAM server, so it is not safe to open. Ask whoever runs the server to check its public address.")
        }
    }
}
