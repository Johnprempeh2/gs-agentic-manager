import AuthenticationServices
import SwiftUI

/// Every connector the company has, needs-attention first, with search.
struct ConnectorsView: View {
    @State var model: ConnectorsModel
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            switch model.connectors {
            case .loading:
                ProgressView().frame(maxWidth: .infinity)
            case let .failed(message):
                SettingsSection {
                    Text(message).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await model.load() } }
                }
            case let .loaded(all):
                if all.isEmpty {
                    GSEmptyState(title: "No connectors yet", symbol: "app.connected.to.app.below.fill",
                                 message: "Connect Gmail, Slack, Notion and more so your agents can work in them.")
                        .frame(maxWidth: .infinity)
                }
                summary(all)
                ForEach([Connector.State.needsAttention, .connected, .off], id: \.self) { state in
                    let rows = model.shown.filter { $0.state == state }
                    if !rows.isEmpty {
                        SettingsSection(state.label) {
                            ForEach(rows) { connector in
                                SettingsLink(value: SettingsRoute.connector(connector)) {
                                    ConnectorRow(connector: connector, logo: model.logo(connector))
                                }
                            }
                        }
                    }
                }
            }
            if context.canWrite {
                SettingsSection {
                    SettingsLink(value: SettingsRoute.connectorCatalog) {
                        SettingsLabel(title: "Add a connector", symbol: "plus.app")
                    }
                    WebSettingsRow(title: "Agent access to apps", symbol: "lock.square.stack", url: context.webURL(path: "/{p}/apps/access"))
                } footer: {
                    Text("Keys go straight to your GSAM server. They are never saved on this device.")
                }
            }
        }
        .searchable(text: $model.query, prompt: "Search connectors")
        .settingsPage("Connectors")
        .refreshable { await model.load() }
        .task { await model.load() }
    }

    @ViewBuilder
    private func summary(_ all: [Connector]) -> some View {
        let counts = Dictionary(grouping: all, by: \.state).mapValues(\.count)
        if !all.isEmpty {
            GSAdaptiveStack(spacing: 10) {
                ForEach([Connector.State.connected, .needsAttention, .off], id: \.self) { state in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(counts[state] ?? 0)").font(GS.font(size: 24, .bold, relativeTo: .title2)).foregroundStyle(ConnectorRow.color(state))
                        Text(state.label).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(12)
                    .gsGlass(cornerRadius: 18)
                    .accessibilityElement(children: .combine)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct ConnectorRow: View {
    let connector: Connector
    var logo: ConnectorLogo?

    static func color(_ state: Connector.State) -> Color {
        switch state {
        case .connected: GS.primary
        // The amber status token: system orange is 2:1 on the light background.
        case .needsAttention: GS.status("todo")
        case .off: GS.mutedForeground
        }
    }

    var body: some View {
        GSAdaptiveStack(spacing: 12) {
            ConnectorTile(name: connector.name, logo: logo ?? connector.logo)
            VStack(alignment: .leading, spacing: 2) {
                Text(connector.name).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                Text(connector.detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).gsLineLimit(2)
            }
            Spacer(minLength: 4)
            Image(systemName: connector.state.symbol)
                .foregroundStyle(Self.color(connector.state))
                .accessibilityLabel(connector.state.label)
        }
        .accessibilityElement(children: .combine)
    }
}

/// The brand's logo on a plate, as the website draws it; the app's initials
/// on a tile in its own colour when there is no logo or it has not loaded.
struct ConnectorTile: View {
    let name: String
    var logo: ConnectorLogo = .initials
    var size: CGFloat = 40
    @Environment(\.colorScheme) private var scheme
    @Environment(\.gsamClient) private var client
    @State private var loaded: UIImage?

    /// White by day; at night the muted fill, or white for a dark mark.
    static func plate(white: Bool) -> UIColor {
        white ? .white : GS.dynamicUI(light: 0xFFFFFF, dark: 0x1E211E)
    }

    private var remotePath: String? {
        guard case let .remote(light, dark) = logo else { return nil }
        return scheme == .dark ? dark ?? light : light
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.24, style: .continuous)
        Group {
            switch logo {
            case let .bundled(asset):
                mark(Image(asset), white: ConnectorLogo.whitePlate.contains(asset))
            case .remote:
                if let loaded { mark(Image(uiImage: loaded), white: false) } else { initials }
            case .initials:
                initials
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay(shape.strokeBorder(GS.border))
        .accessibilityHidden(true)
        .task(id: remotePath) {
            loaded = nil
            guard let remotePath else { return }
            loaded = await Self.image(remotePath, client: client)
        }
    }

    private func mark(_ image: Image, white: Bool) -> some View {
        image.resizable().scaledToFit()
            .padding(size * 0.17)
            .frame(width: size, height: size)
            .background(Color(uiColor: Self.plate(white: white)))
    }

    private var initials: some View {
        Text(String(name.split(separator: " ").prefix(2).compactMap(\.first)).uppercased())
            .font(.custom(GS.Weight.bold.rawValue, fixedSize: size * 0.36))
            .foregroundStyle(AvatarTint.ink(for: name))
            .frame(width: size, height: size)
            .background(AvatarTint.fill(for: name))
    }

    /// From this GSAM server with the app's sign-in, or from anywhere else
    /// over HTTPS with none. Only a picture iOS can decode (not SVG) shows.
    static func image(_ path: String, client: GSAMClient?) async -> UIImage? {
        if let client, SameServer.url(path, server: client.baseURL) != nil {
            return await AvatarCache.shared.image(path: path, client: client)
        }
        guard let url = URL(string: path), url.scheme == "https" else { return nil }
        if let cached = AvatarCache.shared.images.object(forKey: path as NSString) { return cached }
        guard let (data, response) = try? await URLSession.shared.data(from: url),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let image = await UIImage(data: data)?.byPreparingForDisplay()
        else { return nil }
        await AvatarCache.shared.keep(image, for: path)
        return image
    }
}

// MARK: - Detail

struct ConnectorDetailView: View {
    @State var model: ConnectorDetailModel
    let context: SettingsContext
    @Environment(\.dismiss) private var dismiss
    @Environment(\.webAuthenticationSession) private var webAuth
    @Environment(\.openSettingsWeb) private var openWeb
    @State private var confirmingDisconnect = false
    @State private var revoking: ConnectorGrants.Grant?
    @State private var agentNames: [String: String] = [:]

    var body: some View {
        SettingsScroll {
            Group {
                VStack(spacing: 10) {
                    ConnectorTile(name: model.connector.name, logo: model.logo, size: 64)
                    Text(model.connector.name).font(GS.font(.title3, .bold))
                    Label(model.connector.state.label, systemImage: model.connector.state.symbol)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(ConnectorRow.color(model.connector.state))
                    Text(model.connector.detail).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 16)
                .gsGlass(cornerRadius: 24, tint: ConnectorRow.color(model.connector.state).opacity(0.10))
            }

            SettingsSection {
                Button {
                    Task { await model.test() }
                } label: {
                    HStack {
                        SettingsLabel(title: "Test the connection", symbol: "stethoscope", subtitle: model.note)
                        if model.working { ProgressView() }
                    }
                }
                .disabled(model.working)
                if model.connector.state == .needsAttention, model.connector.isOAuth, model.canConfigure || model.connector.credentialPolicy == "per_user" {
                    Button { Task { await reconnect() } } label: {
                        SettingsLabel(title: "Sign in again", symbol: "arrow.triangle.2.circlepath")
                    }
                } else if model.connector.state == .needsAttention, model.canConfigure {
                    WebSettingsRow(title: "Fix it on the web", symbol: "wrench.and.screwdriver", url: permissionsURL)
                }
                if model.canConfigure {
                    Toggle(isOn: Binding(get: { model.connector.enabled && model.connector.pauseSuspendedAt == nil },
                                         set: { value in Task { await model.setEnabled(value) } })) {
                        SettingsLabel(title: "Agents may use it", symbol: "power", subtitle: "Turn off to pause it for everyone")
                    }
                    .disabled(model.working)
                }
            } footer: {
                if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
            }
            .foregroundStyle(GS.foreground)

            SettingsSection {
                if let installs = model.installs?.installs {
                    if installs.contains(where: { $0.targetType == "company" }) {
                        Label("Every agent", systemImage: "person.3")
                    } else if installs.isEmpty {
                        Text("No agents yet").foregroundStyle(GS.mutedForeground)
                    } else {
                        ForEach(installs, id: \.targetId) { install in
                            Label(agentNames[install.targetId] ?? "An agent", systemImage: "person.crop.circle")
                        }
                    }
                } else {
                    Text("Only people who manage connectors see this.").foregroundStyle(GS.mutedForeground)
                }
                WebSettingsRow(title: "Choose agents and actions", symbol: "slider.horizontal.3", url: permissionsURL)
            } header: {
                Text("Agents that use it")
            }

            if let grants = model.grants?.grants, !grants.isEmpty {
                SettingsSection {
                    ForEach(grants) { grant in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(grantTitle(grant)).font(GS.font(.body, .semibold))
                                if let account = grant.providerTenant?.name {
                                    Text(account).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                }
                            }
                            Spacer()
                            if grant.capabilities?.canRevoke == true {
                                Button("Remove", role: .destructive) { revoking = grant }
                                    .buttonStyle(.borderless)
                            }
                        }
                    }
                } header: {
                    Text("Whose sign-in")
                } footer: {
                    Text("Removing a sign-in stops everyone who uses it. Face ID confirms it.")
                }
            }

            if model.canConfigure {
                SettingsSection {
                    Button("Disconnect \(model.connector.name)", role: .destructive) { confirmingDisconnect = true }
                } footer: {
                    Text("Agents lose access at once. The server keeps a record in the activity log.")
                }
            }
        }
        .settingsPage(model.connector.name)
        .confirmationDialog("Disconnect \(model.connector.name)?", isPresented: $confirmingDisconnect, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) { Task { await model.disconnect() } }
        } message: {
            Text("Every agent using it stops. You can connect it again later.")
        }
        .confirmationDialog("Remove this sign-in?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible, presenting: revoking) { grant in
            Button("Remove", role: .destructive) { Task { await model.revoke(grant) } }
        }
        .onChange(of: model.disconnected) { if model.disconnected { dismiss() } }
        .task {
            await model.load()
            if let client = context.client, let id = context.companyId,
               let agents = try? await client.agents(companyId: id) {
                agentNames = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            }
        }
    }

    private var permissionsURL: URL? {
        context.webURL(path: "/{p}/apps/\(model.connector.id)/permissions")
    }

    private func grantTitle(_ grant: ConnectorGrants.Grant) -> String {
        switch grant.kind {
        case "organization": "Shared with the company"
        case "agent": "\(grant.subjectAgentId.flatMap { agentNames[$0] } ?? "An agent")'s own sign-in"
        default: grant.subjectUserId == model.grants?.currentUserId ? "Your own sign-in" : "A teammate's own sign-in"
        }
    }

    /// A fresh provider sign-in in the system browser session, then a fresh read.
    private func reconnect() async {
        guard let client = context.client else { return }
        do {
            let start = try await client.startOAuth(model.connector)
            if let url = ConnectorOAuth.safeSignInURL(start.authorizationUrl, handoff: start.handoff, server: client.baseURL) {
                _ = try? await webAuth.authenticate(using: url, callbackURLScheme: "gsam", preferredBrowserSession: .shared)
            } else if let url = permissionsURL {
                openWeb(url)
            }
        } catch {
            model.error = error.localizedDescription
        }
        await model.load()
    }
}

// MARK: - Catalog

struct ConnectorCatalogView: View {
    let client: GSAMClient
    let companyId: String
    let context: SettingsContext
    @State private var catalog: LoadState<[ConnectorCatalog.App]> = .loading
    @State private var all = ConnectorCatalog()
    @State private var query = ""
    @State private var category: String?
    @State private var connecting: ConnectorCatalog.App?

    var body: some View {
        SettingsScroll {
            SettingsSection {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("All", selected: category == nil) { category = nil }
                        ForEach(all.categories, id: \.self) { key in
                            chip(ConnectorCatalog.categoryNames[key] ?? key.capitalized, selected: category == key) {
                                category = category == key ? nil : key
                            }
                        }
                    }
                    .padding(.horizontal, 16)
                }
            }
            switch catalog {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message): Text(message).foregroundStyle(GS.mutedForeground)
            case .loaded:
                let apps = all.filtered(query, category: category)
                if apps.isEmpty { Text("No apps match.").foregroundStyle(GS.mutedForeground) }
                ForEach(apps) { app in
                    Button { connecting = app } label: {
                        HStack(spacing: 12) {
                            ConnectorTile(name: app.name, logo: app.logo)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(app.name).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                                Text(app.description).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).gsLineLimit(2)
                                    .multilineTextAlignment(.leading)
                            }
                            Spacer()
                            Image(systemName: "plus.circle.fill").foregroundStyle(GS.primary).accessibilityHidden(true)
                        }
                    }
                    .disabled(!app.available)
                    .accessibilityHint("Connects it")
                }
            }
        }
        .searchable(text: $query, prompt: "Search apps")
        .settingsPage("Add a connector")
        .sheet(item: $connecting) { app in
            ConnectSheet(app: app, client: client, companyId: companyId, context: context)
        }
        .task {
            do {
                all = try await client.connectorCatalog(companyId: companyId)
                catalog = .loaded(all.apps)
                ConnectorGallery.shared.keep(all, client: client, companyId: companyId)
            } catch {
                catalog = .failed(message: error.localizedDescription)
            }
        }
    }

    private func chip(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(GS.font(.subheadline, .semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .foregroundStyle(selected ? GS.primaryForeground : GS.foreground)
                .background(selected ? AnyShapeStyle(GS.primary) : AnyShapeStyle(GS.card), in: Capsule())
                .overlay(Capsule().strokeBorder(GS.border))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// Connect one app: choose how, type a key or sign in with the provider.
struct ConnectSheet: View {
    let app: ConnectorCatalog.App
    let client: GSAMClient
    let companyId: String
    let context: SettingsContext
    @Environment(\.dismiss) private var dismiss
    @Environment(\.webAuthenticationSession) private var webAuth
    @State private var methodKey: String?
    @State private var model: ConnectModel?
    @State private var webPage: WebPage?

    private var methods: [ConnectorCatalog.Method] { app.methods.filter { $0.purpose != "ai" } }
    private var method: ConnectorCatalog.Method? { methods.first { $0.key == methodKey } ?? methods.first }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    HStack(spacing: 14) {
                        ConnectorTile(name: app.name, logo: app.logo, size: 52)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(app.name).font(GS.font(.headline, .bold))
                            Text(app.description).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).gsLineLimit(3)
                                .multilineTextAlignment(.leading)
                        }
                    }
                }
                if methods.count > 1 {
                    Picker("How to connect", selection: Binding(get: { method?.key }, set: { methodKey = $0; model = nil })) {
                        ForEach(methods, id: \.key) { Text($0.label ?? ($0.auth == "oauth" ? "Sign in" : "API key")).tag(Optional($0.key)) }
                    }
                }
                if let method {
                    if method.connectsNatively, let model, model.method == method {
                        nativeForm(method, model: model)
                    } else {
                        SettingsSection {
                            WebSettingsRow(title: "Connect on the web", symbol: "safari",
                                           url: client.settingsWebURL("/\(context.company?.issuePrefix ?? "")/apps"),
                                           subtitle: "This app needs a few more steps than the phone offers.")
                        }
                    }
                    if !method.whenToUse.isEmpty {
                        SettingsSection { Text(method.whenToUse).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                    }
                }
            }
            .settingsPage("Connect \(app.name)")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .sheet(item: $webPage) { SafariView(url: $0.url).ignoresSafeArea() }
            .task(id: method?.key) {
                if let method, method.connectsNatively {
                    model = ConnectModel(app: app, method: method, client: client, companyId: companyId, canShare: context.canManage)
                }
            }
            .environment(\.openSettingsWeb) { url in webPage = WebPage(url: url) }
        }
    }


    @ViewBuilder
    private func nativeForm(_ method: ConnectorCatalog.Method, model: ConnectModel) -> some View {
        @Bindable var model = model
        if model.connectedId != nil, model.signInURL == nil, !model.needsWeb {
            SettingsSection {
                Label("\(app.name) is connected", systemImage: "checkmark.circle.fill").foregroundStyle(GS.primary)
                WebSettingsRow(title: "Choose agents and actions", symbol: "slider.horizontal.3",
                               url: context.webURL(path: "/{p}/apps/\(model.connectedId!)/permissions"))
                Button("Done") { dismiss() }
            } footer: {
                Text("No agent uses it until you choose which ones may.")
            }
        } else {
            if method.auth == "api_key" {
                SettingsSection {
                    ForEach(method.visibleFields, id: \.key) { field in
                        let binding = Binding(get: { model.values[field.key] ?? "" }, set: { model.values[field.key] = $0 })
                        if field.isSecret {
                            SecureField(field.placeholder ?? field.label, text: binding)
                                .textContentType(nil)
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                        } else {
                            TextField(field.placeholder ?? field.label, text: binding)
                                .textContentType(nil)
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                        }
                    }
                } header: {
                    Text("Key")
                } footer: {
                    Text("Sent once to your GSAM server, which keeps it in its vault. Never saved on this device.")
                }
            }
            if context.canManage {
                SettingsSection {
                    Toggle("Only me", isOn: $model.personal)
                } footer: {
                    Text(model.personal ? "Only your own sign-in. Teammates connect their own." : "Shared with the company. You choose which agents may use it next.")
                }
            }
            SettingsSection {
                Button {
                    Task {
                        await model.submit()
                        if let url = model.signInURL {
                            _ = try? await webAuth.authenticate(using: url, callbackURLScheme: "gsam", preferredBrowserSession: .shared)
                            model.signInURL = nil
                        } else if model.needsWeb, let id = model.connectedId, let url = context.webURL(path: "/{p}/apps/\(id)/permissions") {
                            webPage = WebPage(url: url)
                            model.needsWeb = false
                        }
                    }
                } label: {
                    HStack {
                        Text(method.auth == "oauth" ? "Sign in with \(app.name)" : "Connect")
                        if model.sending { Spacer(); ProgressView() }
                    }
                }
                .disabled(!model.ready || model.sending)
            } footer: {
                if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
                else if method.auth == "oauth" { Text("\(app.name)'s own sign-in page opens. GSAM never sees your password.") }
            }
        }
    }
}
