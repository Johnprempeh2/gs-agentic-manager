import SwiftUI

/// Every connector the company has, needs-attention first, with search.
struct ConnectorsView: View {
    @State var model: ConnectorsModel
    let context: SettingsContext
    @State private var showsAccess = false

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
                    Button { showsAccess = true } label: {
                        SettingsChevron { SettingsLabel(title: "Agent access to apps", symbol: "lock.square.stack") }
                    }
                    .buttonStyle(.plain)
                } footer: {
                    Text("Keys go straight to your GSAM server. They are never saved on this device.")
                }
            }
        }
        .searchable(text: $model.query, prompt: "Search connectors")
        .settingsPage("Connectors")
        .gsRefreshable { await model.load() }
        .navigationDestination(isPresented: $showsAccess) {
            if let client = context.client, let companyId = context.companyId { AgentAccessView(client: client, companyId: companyId) }
        }
        .task {
            await model.load()
            #if DEBUG
            if DemoMode.opensConnect == "access" { DemoMode.opensConnect = nil; showsAccess = true }
            #endif
        }
    }

    @ViewBuilder
    private func summary(_ all: [Connector]) -> some View {
        let counts = Dictionary(grouping: all, by: \.state).mapValues(\.count)
        if !all.isEmpty {
            GSAdaptiveStack(spacing: GS.Space.s) {
                ForEach([Connector.State.connected, .needsAttention, .off], id: \.self) { state in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(counts[state] ?? 0)").font(GS.font(size: 24, .bold, relativeTo: .title2)).foregroundStyle(ConnectorRow.color(state))
                        Text(state.label).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .padding(GS.Space.m)
                    .gsGlass(cornerRadius: GS.Radius.card)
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
    @State private var confirmingDisconnect = false
    @State private var revoking: ConnectorGrants.Grant?
    @State private var agentNames: [String: String] = [:]
    @State private var signIn: ProviderSignIn?
    @State private var settingUp = false
    @State private var renaming = false
    @State private var newName = ""
    @State private var limiting: ConnectorGrants.Grant?
    @State private var showsPermissions = false

    var body: some View {
        SettingsScroll {
            Group {
                VStack(spacing: 10) {
                    ConnectorTile(name: model.connector.name, logo: model.logo, size: 64)
                    Text(model.connector.name).font(GS.font(.title3, .bold)).multilineTextAlignment(.center)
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

            if model.connector.isDraft {
                draft
            } else {
                if let signIn, signIn.outcome != .connected { SignInProgress(signIn: signIn, appName: model.app?.name ?? model.connector.name) }
                if let bot = model.bot, ChatBot.providers.contains(bot.provider), let client = context.client, let companyId = context.companyId {
                    ChatBotSettings(model: ChatBotModel(provider: bot.provider, appName: model.app?.name ?? model.connector.name, fields: [], bot: bot, client: client, companyId: companyId),
                                    canChange: model.canConfigure, replaceKey: model.app == nil ? nil : { settingUp = true }, changed: { Task { await model.load() } })
                        // The app's name arrives with the catalog.
                        .id("\(bot.id) \(bot.status) \(model.app?.name ?? "")")
                } else if model.connector.isMailInbox, let client = context.client, let companyId = context.companyId {
                    AgentInboxSettings(model: AgentInboxModel(connectionId: model.connector.id, client: client, companyId: companyId),
                                       agentNames: agentNames, canChange: model.canConfigure, changed: { Task { await model.load() } })
                } else {
                    health
                    if model.connector.isMailAccount, model.canConfigure, model.app != nil {
                        SettingsSection {
                            Button { settingUp = true } label: {
                                SettingsLabel(title: "Give an agent an address", symbol: "envelope.badge", subtitle: "Each address shows as its own connector")
                            }
                            .buttonStyle(.plain)
                        } footer: { Text("Disconnecting this key also stops the addresses made with it.") }
                    }
                    agents
                }
            }

            // A bot or address has keys, not a sign-in; who may write to it is above.
            if !model.connector.isChatBot, !model.connector.isMailInbox, let grants = model.grants?.grants, !grants.isEmpty {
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
                            if grant.capabilities?.canEditAudience == true, model.grants?.members?.isEmpty == false {
                                Button("People") { limiting = grant }.buttonStyle(.borderless)
                                    .accessibilityHint("Chooses who may use this sign-in")
                            }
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

            if model.canConfigure, !model.connector.isDraft {
                SettingsSection {
                    Button("Rename") { newName = model.connector.name; renaming = true }
                    Button("Disconnect \(model.connector.name)", role: .destructive) { confirmingDisconnect = true }
                } footer: {
                    Text("\(model.connector.isChatBot ? "The bot stops answering" : model.connector.isMailInbox ? "Email to this address no longer reaches the agent" : "Agents lose access") at once. The server keeps a record in the activity log.")
                }
            }
        }
        .settingsPage(model.connector.name)
        .confirmationDialog(model.connector.isDraft ? "Remove this unfinished setup?" : "Disconnect \(model.connector.name)?", isPresented: $confirmingDisconnect, titleVisibility: .visible) {
            Button(model.connector.isDraft ? "Remove" : "Disconnect", role: .destructive) { Task { await model.disconnect() } }
        } message: {
            Text(model.connector.isDraft ? "Nothing uses it yet. You can start again any time." : model.connector.isChatBot ? "It stops answering and its keys are deleted. You can set up a new one later." : "Every agent using it stops. You can connect it again later.")
        }
        .alert("Rename", isPresented: $renaming) {
            TextField("Name", text: $newName)
            Button("Save") { Task { await model.rename(newName) } }
            Button("Cancel", role: .cancel) {}
        }
        .sheet(isPresented: $settingUp, onDismiss: { Task { await model.load() } }) {
            if let app = model.app, let client = context.client, let companyId = context.companyId {
                ConnectSheet(app: app, client: client, companyId: companyId, context: context, existing: model.connector)
            }
        }
        .sheet(item: $limiting) { grant in
            AudienceSheet(people: model.grants?.members ?? [], chosen: Set((grant.members ?? []).filter { $0.source != "team" }.map(\.subjectId)), hasTeams: grant.teamIds?.isEmpty == false) { ids in
                Task { await model.setAudience(grant, userIds: ids) }
            }
        }
        .onChange(of: signIn?.outcome) { if signIn?.outcome == .connected { Task { await model.load() } } }
        .confirmationDialog("Remove this sign-in?", isPresented: Binding(get: { revoking != nil }, set: { if !$0 { revoking = nil } }), titleVisibility: .visible, presenting: revoking) { grant in
            Button("Remove", role: .destructive) { Task { await model.revoke(grant) } }
        }
        .navigationDestination(isPresented: $showsPermissions) {
            if let client = context.client, let companyId = context.companyId {
                ConnectorPermissionsView(connector: model.connector, client: client, companyId: companyId)
            }
        }
        .onChange(of: model.disconnected) { if model.disconnected { dismiss() } }
        .task {
            await model.load()
            if let client = context.client, let id = context.companyId,
               let agents = try? await client.agents(companyId: id) {
                agentNames = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a })
            }
            #if DEBUG
            if DemoMode.opensConnect == "permissions" { DemoMode.opensConnect = nil; showsPermissions = true }
            if DemoMode.opensConnect == "draft" { DemoMode.opensConnect = nil; settingUp = true }
            #endif
        }
    }

    /// Started and not finished: carry on, or clear it away.
    private var draft: some View {
        SettingsSection {
            if model.app != nil {
                Button { settingUp = true } label: {
                    Text("Finish setting up").frame(maxWidth: .infinity)
                }
                .buttonStyle(GSPrimaryButtonStyle())
            } else if !model.loaded {
                ProgressView().frame(maxWidth: .infinity)
            } else if model.connector.isChannel {
                loadAgain
            }
            if model.canConfigure {
                Button("Remove", role: .destructive) { confirmingDisconnect = true }.disabled(model.working)
            }
        } footer: {
            if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
            else { Text("Agents cannot use it until the setup is finished.") }
        }
    }

    private var health: some View {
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
            fix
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
    }

    /// Signing in again, or a new key, whether or not it is broken: a key
    /// that is about to run out is replaced before it stops.
    @ViewBuilder
    private var fix: some View {
        if model.connector.isMailAccount {
            EmptyView()
        } else if model.connector.isChannel {
            // Its own page is shown instead of this one, unless it did not load.
            if model.loaded { loadAgain }
        } else if model.canReconnect {
            if model.connector.isOAuth, !model.connector.isAI {
                Button { Task { await signInAgain() } } label: {
                    SettingsLabel(title: "Sign in again", symbol: "arrow.triangle.2.circlepath")
                }
                .disabled(signIn?.checking == true)
                if model.method?.takesOwnApp == true, model.canConfigure {
                    Button { settingUp = true } label: {
                        SettingsLabel(title: "Change the sign-in app", symbol: "key", subtitle: "A new client ID or secret")
                    }
                }
            } else if model.app != nil {
                Button { settingUp = true } label: {
                    SettingsLabel(title: model.connector.authKind == "none" ? "Set it up again" : "Replace the key", symbol: "key")
                }
            }
        }
    }

    private var loadAgain: some View {
        Button { Task { await model.load() } } label: {
            SettingsLabel(title: "Load its settings again", symbol: "arrow.clockwise", subtitle: "They did not arrive from your server")
        }
    }

    private var agents: some View {
        SettingsSection {
            if let installs = model.installs?.installs {
                if installs.contains(where: { $0.targetType == "company" }) {
                    Label("Every agent", systemImage: "person.3")
                } else if installs.isEmpty {
                    Text("No agents yet").foregroundStyle(GS.mutedForeground)
                } else {
                    ForEach(installs, id: \.targetId) { install in
                        let name = agentNames[install.targetId] ?? "An agent"
                        HStack(spacing: 12) {
                            Avatar(name: name, who: install.targetId, size: 32)
                            Text(name)
                        }
                    }
                }
            } else {
                Text("Only people who manage connectors see this.").foregroundStyle(GS.mutedForeground)
            }
            if !model.connector.isChannel {
                Button { showsPermissions = true } label: {
                    SettingsChevron { SettingsLabel(title: "Choose agents and actions", symbol: "slider.horizontal.3") }
                }
                .buttonStyle(.plain)
            }
        } header: {
            Text("Agents that use it")
        }
    }

    private func signInAgain() async {
        guard let client = context.client, let companyId = context.companyId else { return }
        let next = ProviderSignIn(connector: model.connector, client: client, companyId: companyId)
        signIn = next
        await next.start()
    }

    private func grantTitle(_ grant: ConnectorGrants.Grant) -> String {
        switch grant.kind {
        case "organization": "Shared with the company"
        case "agent": "\(grant.subjectAgentId.flatMap { agentNames[$0] } ?? "An agent")'s own sign-in"
        default: grant.subjectUserId == model.grants?.currentUserId ? "Your own sign-in" : "A teammate's own sign-in"
        }
    }
}

/// Who may use a shared sign-in. Nobody ticked means everyone.
private struct AudienceSheet: View {
    let people: [ConnectorGrants.Person]
    @State var chosen: Set<String>
    /// Shared with teams too, which stay as they are.
    let hasTeams: Bool
    let save: (Set<String>) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    ForEach(people) { person in
                        Toggle(person.label, isOn: Binding(get: { chosen.contains(person.userId) }, set: { if $0 { chosen.insert(person.userId) } else { chosen.remove(person.userId) } }))
                    }
                } footer: {
                    Text(hasTeams ? "Agents working for these people, and for the teams it is shared with, use this sign-in."
                        : chosen.isEmpty ? "Nobody is ticked, so everyone in the company may use it." : "Only agents working for these people use this sign-in.")
                }
            }
            .settingsPage("Who may use it")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { save(chosen); dismiss() } }
            }
        }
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
            WSChips(chips: [WSChips.Chip(id: "", label: "All")] + all.categories.map { key in
                WSChips.Chip(id: key, label: ConnectorCatalog.categoryNames[key] ?? key.capitalized)
            }, selection: Binding(get: { category ?? "" }, set: { category = $0.isEmpty ? nil : $0 }))
            .padding(.horizontal, -GS.Space.margin)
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
                #if DEBUG
                if let slug = DemoMode.opensConnect { DemoMode.opensConnect = nil; connecting = all.apps.first { $0.slug == slug } }
                #endif
            } catch {
                catalog = .failed(message: ConnectorProblem.text(error))
            }
        }
    }
}
