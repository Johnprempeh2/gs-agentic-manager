import SwiftUI
import UserNotifications

enum AppearanceChoice: String, CaseIterable, Identifiable {
    case system, light, dark
    static let key = "gsam.appearance"
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

/// What every settings page needs: the client, the company and what the
/// signed-in person may change there.
struct SettingsContext {
    var client: GSAMClient?
    var company: Company?
    var access: SettingsAccess = .none
    /// The list of companies changed: read it again and show this one, or any.
    var companiesChanged: @MainActor (_ show: String?) async -> Void = { _ in }

    var companyId: String? { company?.id }
    var canManage: Bool { companyId.map(access.canManageCompany) ?? false }
    var canWrite: Bool { companyId.map(access.canWrite) ?? false }

    /// A website page for this company on the signed-in server.
    func webURL(_ item: SettingsItem) -> URL? {
        item.webPath(prefix: company?.issuePrefix).flatMap { client?.settingsWebURL($0) }
    }

    func webURL(path: String) -> URL? {
        let resolved = path.replacingOccurrences(of: "{p}", with: company?.issuePrefix ?? "")
        return client?.settingsWebURL(resolved)
    }
}

/// Settings: everything the website lets this person change, grouped like
/// iOS Settings and searchable. Everything edits here except the few rows
/// `SettingsWebTests` lists, which are marked "Opens on the web".
struct SettingsView: View {
    @Environment(\.account) private var account
    @Environment(\.gsamClient) private var client
    @Environment(\.dismiss) private var dismiss
    @AppStorage(ReportProblem.shakeKey) private var shakeToReport = true
    @AppStorage(MeetingsModel.showKey) private var showsMeetings = true
    @State private var path: [SettingsRoute] = []
    @State private var query = ""
    @State private var companies: [Company] = []
    @State private var companyId: String?
    @State private var access = SettingsAccess.none
    @State private var hidden: Set<String> = []
    @State private var alerts: UNAuthorizationStatus = .notDetermined
    @State private var checking = false
    @State private var checkResult: String?
    @State private var webPage: WebPage?
    @State private var confirmingSignOut = false
    @State private var showsTour = false
    /// Pages to open once the company is known (a `gsam://settings/…` link); emptied then, or Back would open them again.
    @State private var startPath: [SettingsRoute]

    init(startPath: [SettingsRoute] = []) {
        _startPath = State(initialValue: startPath)
    }

    /// The pages a settings link's section opens.
    static func path(forSection section: String?) -> [SettingsRoute] {
        switch section {
        case FirstRun.addConnectorSection: [.connectors, .connectorCatalog]
        // A section is a row's id in the catalog, such as `hire` or `members`.
        default: SettingsCatalog.all.first { $0.id == section }.flatMap { if case let .page(route) = $0.destination { [route] } else { nil } } ?? []
        }
    }

    private var context: SettingsContext {
        SettingsContext(client: client, company: companies.first { $0.id == companyId }, access: access) { show in
            // Also who may do what there: an importer owns the new company.
            async let access = try? client?.settingsAccess()
            let companies = (try? await client?.companies()) ?? self.companies.filter { $0.id != companyId || show != nil }
            if let access = await access { self.access = access }
            self.companies = companies
            companyId = companies.first { $0.id == show }?.id ?? companies.first?.id
            path = []
        }
    }

    private var items: [SettingsItem] {
        SettingsCatalog.visible(access: access, companyId: companyId, hidden: hidden)
    }

    var body: some View {
        NavigationStack(path: $path) {
            SettingsScroll {
                header

                if query.trimmingCharacters(in: .whitespaces).isEmpty {
                    groupedSections
                } else {
                    searchResults
                }

                SettingsSection {
                    // Nothing to lose in the sample company, so nothing to confirm.
                    Button(role: .destructive) { if SampleCompany.isOpen { leave() } else { confirmingSignOut = true } } label: {
                        Text(SampleCompany.isOpen ? "Leave the sample company" : "Sign out").font(GS.font(.body, .semibold)).frame(maxWidth: .infinity)
                    }
                        .confirmationDialog("Sign out of GSAM on this device?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
                            Button("Sign out", role: .destructive, action: leave)
                        }
                } footer: {
                    Text("GSAM \(Self.version) · by Greatstone")
                        .frame(maxWidth: .infinity)
                        .padding(.top, GS.Space.m)
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search settings")
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .navigationDestination(for: SettingsRoute.self) { route in
                destination(route)
            }
            .fullScreenCover(isPresented: $showsTour) {
                TourView { showsTour = false }
            }
            .sheet(item: $webPage) { page in
                SafariView(url: page.url).ignoresSafeArea()
            }
            .task { await load() }
        }
        .environment(\.openSettingsWeb) { url in webPage = WebPage(url: url) }
        .environment(\.openInApp) { link in
            dismiss()
            NotificationRouter.shared.pendingLink = link
        }
        .presentationDragIndicator(.visible)
    }

    private func leave() {
        dismiss()
        account.signOut()
    }

    // MARK: Header

    private var header: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
                GreatstoneMark(height: 26)
                VStack(alignment: .leading, spacing: 0) {
                    Text("GREATSTONE")
                        .font(GS.font(.caption2, .bold))
                        .tracking(2.4)
                        .foregroundStyle(GS.primary)
                        // A wordmark: it shrinks rather than break mid-word (VoiceOver reads the label below).
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                    Text("Agentic Manager")
                        .font(GS.font(.caption, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
                Spacer()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Greatstone Agentic Manager")

            SettingsLink(value: SettingsRoute.profile) {
                GSAdaptiveStack(spacing: 14) {
                    Avatar(name: access.user?.name ?? account.name ?? "?", who: access.user?.id, size: 52)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(access.user?.name ?? account.name ?? "Signed in")
                            .font(GS.font(.headline, .bold))
                            .foregroundStyle(GS.foreground)
                        if let email = access.user?.email ?? account.email {
                            Text(email).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                        }
                        if let host = account.host, !SampleCompany.isOpen {
                            Label(host, systemImage: "lock.shield")
                                .font(GS.font(.caption))
                                .foregroundStyle(GS.mutedForeground)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens your profile")

            if let company = context.company {
                GSAdaptiveStack {
                    GSAdaptiveStack(spacing: GS.Space.s) {
                        if Faces.shared.path(company.id) == nil { Image(systemName: "building.2").accessibilityHidden(true) } else { CompanyLogo(id: company.id, name: company.name) }
                        Text(company.shownName)
                    }
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    Spacer()
                    if let role = access.role(in: company.id) ?? (access.instanceAdmin ? "operator" : nil) {
                        Text(access.instanceAdmin && role != "owner" ? "Instance admin" : role.capitalized)
                            .font(GS.font(.caption, .semibold))
                            .padding(.horizontal, 10)
                            .padding(.vertical, 4)
                            .background(GS.limeWash, in: Capsule())
                            .foregroundStyle(GS.foreground)
                    }
                    if companies.count > 1 {
                        Menu {
                            Picker("Company", selection: $companyId) {
                                ForEach(companies) { Text($0.name).tag(Optional($0.id)) }
                            }
                        } label: {
                            Image(systemName: "chevron.up.chevron.down")
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .accessibilityLabel("Switch company")
                        .accessibilityInputLabels(["Switch company", "Company"])
                    }
                }
            }
        }
        .padding(GS.Space.l)
        .gsGlass(cornerRadius: GS.Radius.card, tint: GS.primary.opacity(0.10))
    }

    // MARK: Groups

    @ViewBuilder
    private var groupedSections: some View {
        ForEach(SettingsItem.Group.allCases, id: \.self) { group in
            let rows = items.filter { $0.group == group }
            if !rows.isEmpty {
                SettingsSection {
                    if group == .you { youRows(rows) } else { ForEach(rows) { row($0) } }
                } header: {
                    Text(group.rawValue)
                } footer: {
                    footer(for: group)
                }
            }
        }
    }

    /// The You rows that `youRows` draws in its own way or place; every other row follows them.
    static let placedRows: Set<String> = ["profile", "personalKeys", "notifications", "appearance", "shake", "whatsnew"]

    /// You: the quick switches stay right here, as before.
    @ViewBuilder
    private func youRows(_ rows: [SettingsItem]) -> some View {
        ForEach(rows.filter { ["profile", "personalKeys", "notifications"].contains($0.id) }) { row($0) }
        if !SampleCompany.isOpen { alertsRow }
        ForEach(rows.filter { $0.id == "appearance" }) { row($0) }
        Toggle(isOn: $showsMeetings) {
            SettingsLabel(title: "Show meetings on Today", symbol: "calendar")
        }
        if !SampleCompany.isOpen {
            Toggle(isOn: $shakeToReport) {
                SettingsLabel(title: "Shake to report", symbol: "iphone.gen3.radiowaves.left.and.right")
            }
        }
        ForEach(rows.filter { !Self.placedRows.contains($0.id) }) { row($0) }
        WhatsNewSettingsRow { dismiss() }
    }

    @ViewBuilder
    private var alertsRow: some View {
        switch alerts {
        case .authorized, .provisional, .ephemeral:
            Button {
                Task {
                    checking = true
                    let count = await DecisionAlerts.check()
                    checking = false
                    checkResult = count == 0 ? "Nothing new" : "\(count) new"
                }
            } label: {
                HStack {
                    SettingsLabel(title: "Check for decisions now", symbol: "bell.badge.fill",
                                  subtitle: RemotePush.serverDelivers ? "Alerts are instant" : "Alerts are checked in the background")
                    Spacer()
                    if checking { ProgressView() } else if let checkResult { Text(checkResult).foregroundStyle(GS.mutedForeground) }
                }
            }
            .foregroundStyle(GS.foreground)
        case .denied:
            Button {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { UIApplication.shared.open(url) }
            } label: {
                SettingsLabel(title: "Alerts are off in iOS Settings", symbol: "bell.slash", subtitle: "Open iOS Settings")
            }
            .foregroundStyle(GS.foreground)
        default:
            Button {
                Task {
                    _ = await DecisionAlerts.requestPermission()
                    await RemotePush.start()
                    alerts = await DecisionAlerts.permission()
                    await DecisionAlerts.check()
                }
            } label: {
                SettingsLabel(title: "Turn on decision alerts", symbol: "bell.badge")
            }
            .foregroundStyle(GS.foreground)
        }
    }

    @ViewBuilder
    private func footer(for group: SettingsItem.Group) -> some View {
        switch group {
        case .you: if !SampleCompany.isOpen { Text("Report a problem sends your lead a task with a screenshot and the app's details.") }
        case .connectors: Text("Keys go straight to your GSAM server. They are never saved on this device.")
        case .server: Text("Settings for the whole GSAM server. Only its operators see these.")
        default: EmptyView()
        }
    }

    // MARK: Search

    @ViewBuilder
    private var searchResults: some View {
        let found = SettingsCatalog.search(query, in: items)
        if found.isEmpty {
            SettingsSection {
                Text("No settings match \u{201C}\(query)\u{201D}.")
                    .foregroundStyle(GS.mutedForeground)
            }
        } else {
            ForEach(SettingsItem.Group.allCases, id: \.self) { group in
                let rows = found.filter { $0.group == group }
                if !rows.isEmpty {
                    SettingsSection(group.rawValue) { ForEach(rows) { row($0) } }
                }
            }
        }
    }

    // MARK: Rows

    @ViewBuilder
    private func row(_ item: SettingsItem) -> some View {
        switch item.destination {
        case let .page(route):
            SettingsLink(value: route) {
                SettingsLabel(title: item.title, symbol: item.symbol, subtitle: item.subtitle)
            }
        case .web:
            if let url = context.webURL(item) {
                Button {
                    webPage = WebPage(url: url)
                } label: {
                    SettingsLabel(title: item.title, symbol: item.symbol, subtitle: item.subtitle, opensOnWeb: true)
                }
                .foregroundStyle(GS.foreground)
            }
        case let .action(action):
            Button {
                perform(action)
            } label: {
                SettingsLabel(title: item.title, symbol: item.symbol, subtitle: item.subtitle, opensOnWeb: action == .openWebsite)
            }
            .foregroundStyle(GS.foreground)
        }
    }

    private func perform(_ action: SettingsAction) {
        switch action {
        case .reportProblem: ReportProblem.shared.open()
        case .tour: showsTour = true
        case .openWebsite:
            if let url = account.webURL { webPage = WebPage(url: url) }
        }
    }

    // MARK: Pages

    @ViewBuilder
    private func destination(_ route: SettingsRoute) -> some View {
        switch route {
        case .profile: ProfileSettingsView(context: context)
        case .notifications: NotificationSettingsView()
        case .appearance: AppearanceSettingsView(company: context.company)
        case .shareLook: ShareLookView()
        case .widgets: WidgetsSettingsView()
        case .siri: SiriSettingsView()
        case .anotherDevice: AnotherDeviceView(context: context)
        case .problems: ProblemsSettingsView()
        case .whatsNew: WhatsNewList { dismiss() }
        case .company: CompanySettingsView(context: context)
        case .lead: LeadSettingsView(context: context)
        case .stopCompany: CompanyStopSettingsView(context: context)
        case .exportCompany: ExportCompanyView(context: context)
        case .importCompany: ImportCompanyView(context: context)
        case .deleteCompany: DeleteCompanyView(context: context)
        case .members: MembersSettingsView(context: context)
        case let .member(id): MemberSettingsView(context: context, memberId: id)
        case .invites: InvitesSettingsView(context: context)
        case .secrets: SecretsSettingsView(context: context)
        case .personalKeys: PersonalKeysView(context: context)
        case .integrations: IntegrationsSettingsView(context: context)
        case .skills: SkillsSettingsView(context: context)
        case let .skill(id): SkillSettingsView(context: context, skillId: id)
        case let .skillText(id, name, editable):
            if let client, let companyId {
                SettingsFileEditor(title: name, canEdit: editable) { try await client.skillText(companyId: companyId, id: id) } write: {
                    try await client.saveSkillText(companyId: companyId, id: id, $0)
                }
            }
        case .agents: AgentsSettingsView(context: context)
        case let .agentSetup(id): AgentSetupView(context: context, agentId: id)
        case let .agentInstructions(id): AgentInstructionsView(context: context, agentId: id)
        case let .agentFile(id, file, editable):
            if let client {
                SettingsFileEditor(title: file, canEdit: editable, note: editable ? "Used from the agent's next piece of work." : nil) {
                    try await client.instructionsFile(agentId: id, path: file)
                } write: {
                    try await client.saveInstructionsFile(agentId: id, path: file, content: $0)
                }
            }
        case .hire: HireAgentView(context: context)
        case .budgets: BudgetsSettingsView(context: context)
        case .costs: CostsSettingsView(context: context)
        case .billing: BillingSettingsView(context: context)
        case .security: SecuritySettingsView(context: context)
        case let .password(purpose): PasswordFlowView(purpose: purpose, context: context)
        case .signInHistory: SignInHistoryView(context: context)
        case .support: SupportSettingsView(context: context)
        case .about: AboutSettingsView(context: context, webPage: $webPage)
        case .updateLog: UpdateLogView { dismiss() }
        case let .server(section): ServerSettingsView(context: context, section: section)
        case .instanceAccess: InstanceAccessView(context: context)
        case let .instancePerson(id): InstancePersonView(context: context, userId: id)
        case let .agentVariables(id): AgentVariablesView(context: context, agentId: id)
        case let .agentTiming(id): AgentTimingView(context: context, agentId: id)
        case let .agentPermissions(id): AgentPermissionsView(context: context, agentId: id)
        case .pipelineAccess: PipelineAccessView(context: context)
        case let .agentPipelines(id): AgentPipelinesView(context: context, agentId: id)
        case .keysNeeded: KeysNeededView(context: context)
        case let .skillVersions(id, name, editable): SkillVersionsView(context: context, skillId: id, name: name, editable: editable)
        case .routines: RoutinesView(context: context)
        case let .routine(id): RoutineView(context: context, routineId: id)
        case .environments: EnvironmentsView(context: context)
        case let .environment(id): EnvironmentView(context: context, environmentId: id)
        case .plugins: PluginsView(context: context)
        case let .plugin(id): PluginView(context: context, pluginId: id)
        case .adapters: AdaptersView(context: context)
        case .experimental: ExperimentalSettingsView(context: context)
        case .connectors: connectorsPage
        case .connectorCatalog: catalogPage
        case .agentAccess:
            if let client, let companyId { AgentAccessView(client: client, companyId: companyId) } else { ProgressView() }
        case .mailboxes:
            if let client, let companyId { MailboxesView(model: MailboxesModel(client: client, companyId: companyId), context: context) } else { ProgressView() }
        case let .connector(connector):
            if let client { ConnectorDetailView(model: ConnectorDetailModel(connector: connector, client: client, companyId: companyId), context: context) }
        }
    }

    @ViewBuilder
    private var connectorsPage: some View {
        if let client, let companyId {
            ConnectorsView(model: ConnectorsModel(client: client, companyId: companyId), context: context)
        } else {
            ProgressView()
        }
    }

    @ViewBuilder
    private var catalogPage: some View {
        if let client, let companyId {
            ConnectorCatalogView(client: client, companyId: companyId, context: context)
        } else {
            ProgressView()
        }
    }

    // MARK: Loading

    private func load() async {
        alerts = await DecisionAlerts.permission()
        guard let client else { return }
        async let companies = try? client.companies()
        async let access = try? client.settingsAccess()
        async let hidden = client.hiddenSettings()
        // Read again each time a page closes: one that fails keeps what is on screen.
        if let companies = await companies { self.companies = companies }
        if let access = await access { self.access = access }
        self.hidden = await hidden
        guard !Task.isCancelled else { return }
        if companyId == nil { companyId = self.companies.first?.id }
        if !startPath.isEmpty { path = startPath; startPath = [] }
        #if DEBUG
        if !Task.isCancelled, let page = DemoMode.settingsPage {
            DemoMode.settingsPage = nil
            path = page
        }
        #endif
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    }
}

// MARK: - Shared pieces

/// The settings row label: an emerald tile, the title, an optional line and,
/// for website pages, a small "Opens on the web" hint.
struct SettingsLabel: View {
    let title: String
    let symbol: String
    var subtitle: String? = nil
    var opensOnWeb = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(spacing: GS.Space.m) {
            // At the largest text sizes the words need the room: beside the picture, long ones broke in the middle.
            if !typeSize.isAccessibilitySize { SettingsIcon(symbol: symbol).settingsPicture(width: SettingsIcon.size) }
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(GS.foreground)
                if let subtitle {
                    Text(subtitle).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
                if opensOnWeb {
                    Label("Opens on the web", systemImage: "arrow.up.forward.app")
                        .font(GS.font(.caption2, .medium))
                        .foregroundStyle(GS.mutedForeground)
                        .labelStyle(.titleAndIcon)
                }
            }
            // A button label centres wrapped lines; settings rows read left-aligned.
            .multilineTextAlignment(.leading)
            Spacer(minLength: 0)
            if opensOnWeb {
                Image(systemName: "arrow.up.forward")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(opensOnWeb ? "Opens on the web" : "")
    }
}

/// An iOS Settings style tile in the brand colours.
struct SettingsIcon: View {
    /// The tile's usual side.
    static let size: CGFloat = 30
    let symbol: String
    var size: CGFloat = SettingsIcon.size

    var body: some View {
        // A wide picture, such as three people, is drawn smaller to stay inside its tile.
        ViewThatFits(in: .horizontal) {
            ForEach([0.5, 0.45, 0.4, 0.35], id: \.self) { scale in
                Image(systemName: symbol).font(.system(size: size * scale, weight: .semibold))
            }
        }
        .frame(width: size * 0.8)
        .dynamicTypeSize(.large)
        .foregroundStyle(GS.primaryForeground)
        .frame(width: size, height: size)
        .background(
            LinearGradient(colors: [GS.primary, GS.primary.opacity(0.78)], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: size * 0.26, style: .continuous)
        )
        .accessibilityHidden(true)
    }
}

private struct OpenSettingsWebKey: EnvironmentKey {
    static let defaultValue: @MainActor (URL) -> Void = { _ in }
}

private struct OpenInAppKey: EnvironmentKey {
    static let defaultValue: @MainActor (DeepLink) -> Void = { _ in }
}

extension EnvironmentValues {
    /// Opens a website page in the in-app Safari sheet over Settings.
    var openSettingsWeb: @MainActor (URL) -> Void {
        get { self[OpenSettingsWebKey.self] }
        set { self[OpenSettingsWebKey.self] = newValue }
    }

    /// Closes Settings and opens an app screen.
    var openInApp: @MainActor (DeepLink) -> Void {
        get { self[OpenInAppKey.self] }
        set { self[OpenInAppKey.self] = newValue }
    }
}

/// A row that opens one website page, with the hint.
struct WebSettingsRow: View {
    let title: String
    let symbol: String
    let url: URL?
    var subtitle: String? = nil
    @Environment(\.openSettingsWeb) private var openWeb

    var body: some View {
        if let url {
            Button { openWeb(url) } label: {
                SettingsLabel(title: title, symbol: symbol, subtitle: subtitle, opensOnWeb: true)
            }
            .foregroundStyle(GS.foreground)
        }
    }
}

extension View {
    /// The settings page look: Montserrat on the brand background.
    func settingsPage(_ title: String) -> some View {
        font(GS.font(.body))
            .tint(GS.primary)
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Greatstone containers (no plain grouped lists)

/// A settings page: a scroll of glass cards over the person's background.
struct SettingsScroll<Content: View>: View {
    /// False for a page whose last card scrolls by itself, under parts that stay in view.
    var scrolls = true
    @ViewBuilder var content: Content

    var body: some View {
        Group {
            if scrolls {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: GS.Space.section) { content }
                        .padding(.horizontal, GS.Space.margin)
                        // iPad: a readable column (the chat's 712pt), centred; a phone is narrower.
                        .frame(maxWidth: ChatLayout.columnWidth)
                        .frame(maxWidth: .infinity)
                        .padding(.top, GS.Space.s)
                        .padding(.bottom, GS.Space.xxl)
                }
                .scrollDismissesKeyboard(.interactively)
                // Several of these pages sit above the tab bar: nothing may read through it.
                .gsScrollEdgeFade()
            } else {
                VStack(alignment: .leading, spacing: GS.Space.l) { content }
                    .padding(.horizontal, GS.Space.margin)
                    .padding(.vertical, GS.Space.s)
                    .frame(maxWidth: ChatLayout.columnWidth)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
        }
        // A row that sets no font of its own would fall back to the system's.
        .font(GS.font(.body))
        .background { AuroraBackground().overlay { Backdrop(strength: 0.45) }.ignoresSafeArea() }
    }
}

/// How far a row's picture pushes its text in; nothing for a plain row.
private struct SettingsTextInset: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}

extension View {
    /// Says a row starts with a picture this wide, so its divider clears it.
    func settingsPicture(width: CGFloat) -> some View {
        preference(key: SettingsTextInset.self, value: width + GS.Space.m)
    }
}

/// One group of rows on a glass card, with a Montserrat header and footer.
/// Rows are padded and divided here; an empty group draws nothing.
struct SettingsSection<Content: View, Header: View, Footer: View>: View {
    let content: Content
    let header: Header
    let footer: Footer

    init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header, @ViewBuilder footer: () -> Footer) {
        self.content = content()
        self.header = header()
        self.footer = footer()
    }

    var body: some View {
        // The style goes on the content: set on a row below, it never reaches the button.
        Group(subviews: content.buttonStyle(SettingsRowButtonStyle())) { rows in
            if !rows.isEmpty {
                // The shared section header's look, lined up with the rows' text.
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    header
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                        .textCase(nil)
                        .gsOffLines()
                        .padding(.horizontal, GS.Space.l)
                        .accessibilityAddTraits(.isHeader)
                    VStack(spacing: 0) {
                        ForEach(rows.indices, id: \.self) { index in
                            rows[index]
                                .padding(.vertical, GS.Space.s)
                                .frame(maxWidth: .infinity, minHeight: GS.Size.row, alignment: .leading)
                                .padding(.horizontal, GS.Space.l)
                                // The divider starts where this row's text does.
                                .overlayPreferenceValue(SettingsTextInset.self, alignment: .bottom) { inset in
                                    if index < rows.count - 1 {
                                        Divider().overlay(GS.border).padding(.leading, GS.Space.l + inset)
                                    }
                                }
                        }
                    }
                    .gsGlass(cornerRadius: GS.Radius.card)
                    footer
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .gsOffLines()
                        .padding(.horizontal, GS.Space.l)
                }
            }
        }
    }
}

/// A plain button that is a row of its own answers a tap anywhere in the row,
/// not only on its words. One beside something else sets `.borderless`.
private struct SettingsRowButtonStyle: PrimitiveButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button(role: configuration.role, action: configuration.trigger) {
            configuration.label
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        // The row's own padding already sits above and below.
        .padding(.vertical, -GS.Space.s)
    }
}

extension SettingsSection where Header == EmptyView, Footer == EmptyView {
    init(@ViewBuilder content: () -> Content) {
        self.init(content: content, header: { EmptyView() }, footer: { EmptyView() })
    }
}

extension SettingsSection where Footer == EmptyView {
    init(@ViewBuilder content: () -> Content, @ViewBuilder header: () -> Header) {
        self.init(content: content, header: header, footer: { EmptyView() })
    }
}

extension SettingsSection where Header == EmptyView {
    init(@ViewBuilder content: () -> Content, @ViewBuilder footer: () -> Footer) {
        self.init(content: content, header: { EmptyView() }, footer: footer)
    }
}

extension SettingsSection where Header == Text, Footer == EmptyView {
    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.init(content: content, header: { Text(title) }, footer: { EmptyView() })
    }
}

/// A row that opens a settings page, with the chevron.
struct SettingsLink<Label: View>: View {
    let value: SettingsRoute
    @ViewBuilder var label: Label

    var body: some View {
        NavigationLink(value: value) { SettingsChevron { label } }
            .buttonStyle(.plain)
    }
}

/// The label of a row that opens a page: the label, then the chevron. For a
/// `NavigationLink` outside Settings' own routes, with `.buttonStyle(.plain)`.
struct SettingsChevron<Label: View>: View {
    @ViewBuilder var label: Label

    var body: some View {
        HStack(spacing: 8) {
            label.frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(GS.mutedForeground)
                .accessibilityHidden(true)
        }
        .contentShape(Rectangle())
    }
}

/// A choice on a settings card as a Form shows it: the title left, the menu
/// with the current value right. (A bare Picker off a Form hides its title.)
struct SettingsPicker<Value: Hashable, Options: View>: View {
    let title: String
    @Binding var selection: Value
    /// The chosen value's word, for options with an icon: iOS jams that icon against it.
    let current: String?
    @ViewBuilder var options: Options
    @Environment(\.isEnabled) private var isEnabled

    init(_ title: String, selection: Binding<Value>, current: String? = nil, @ViewBuilder options: () -> Options) {
        self.title = title
        self.current = current
        _selection = selection
        self.options = options()
    }

    /// The whole row opens the menu, not only its value. A menu picker writes its value in the
    /// system's font and nothing changes that, so the button is ours.
    var body: some View {
        Menu {
            Picker(title, selection: $selection) { options }.pickerStyle(.inline).labelsHidden()
        } label: {
            // A value too long for the line goes under its title.
            ViewThatFits(in: .horizontal) {
                HStack { name; Spacer(minLength: GS.Space.s); value.fixedSize() }
                VStack(alignment: .leading, spacing: 0) { name; value }
            }
            .font(GS.font(.body)).foregroundStyle(GS.foreground).multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
            .contentShape(Rectangle())
        }
        .accessibilityLabel { value in Text(title); value }
    }

    private var name: some View { Text(title).accessibilityHidden(true) }

    private var value: some View {
        HStack(spacing: GS.Space.xs) {
            if let current { Text(current) } else {
                Group(subviews: options) { all in all.first { $0.containerValues.tag(for: Value.self) == selection } }
            }
            Image(systemName: "chevron.up.chevron.down")
                .font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary).accessibilityHidden(true)
        }
        .opacity(isEnabled ? 1 : 0.5)
    }
}
