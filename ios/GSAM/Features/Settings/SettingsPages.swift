import SwiftUI

// The native settings pages: simple fields that save to the same endpoints
// the website uses. The server checks every change again and logs it.

// MARK: - API

/// The company as its settings page reads it (`GET /api/companies/:id`).
struct CompanyDetail: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    var description: String? = nil
    var issuePrefix: String? = nil
    var status: String? = nil
    var requireBoardApprovalForNewAgents: Bool? = nil
    var budgetMonthlyCents: Int? = nil
    var spentMonthlyCents: Int? = nil
}

struct UserProfile: Decodable, Equatable, Sendable {
    let id: String
    var name: String? = nil
    var email: String? = nil
}

struct TwoStepStatus: Decodable, Equatable, Sendable {
    var enabled: Bool = false
    var available: Bool = false
    var required: Bool = false
}

struct WebSession: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var lastActiveAt: Date? = nil
    var userAgent: String? = nil
    var ipAddress: String? = nil
    var current: Bool? = nil

    /// "Safari on Mac", near enough, from the browser's own description.
    var deviceName: String {
        let agent = userAgent ?? ""
        let browser = agent.contains("Edg/") ? "Edge" : agent.contains("Chrome") ? "Chrome" : agent.contains("Firefox") ? "Firefox" : agent.contains("Safari") ? "Safari" : "A browser"
        let system = agent.contains("iPhone") ? "iPhone" : agent.contains("iPad") ? "iPad" : agent.contains("Mac OS") ? "Mac" : agent.contains("Windows") ? "Windows" : agent.contains("Android") ? "Android" : agent.contains("Linux") ? "Linux" : nil
        return system.map { "\(browser) on \($0)" } ?? browser
    }
}

struct WebSessions: Decodable, Sendable { var sessions: [WebSession] = [] }

/// A personal API key (`board-api-keys`). This app signs in with one.
struct BoardKey: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var name: String? = nil
    var createdAt: Date? = nil
    var lastUsedAt: Date? = nil
    var expiresAt: Date? = nil
    var revokedAt: Date? = nil
}

extension GSAMClient {
    func companyDetail(id: String) async throws -> CompanyDetail {
        try await send("GET", "/api/companies/\(id)")
    }

    /// Name, description or the hiring rule (owners and admins).
    func updateCompany(id: String, _ fields: [String: JSONValue]) async throws -> CompanyDetail {
        try await send("PATCH", "/api/companies/\(id)", rawBody: try JSONEncoder().encode(fields))
    }

    /// The company's monthly budget, through the budget endpoint so the
    /// server's spending ceiling applies.
    func setCompanyBudget(id: String, cents: Int) async throws {
        let _: Ignored = try await send("PATCH", "/api/companies/\(id)/budgets", rawBody: try JSONEncoder().encode(["budgetMonthlyCents": cents]))
    }

    func profile() async throws -> UserProfile {
        try await send("GET", "/api/auth/profile")
    }

    func updateProfile(name: String) async throws -> UserProfile {
        try await send("PATCH", "/api/auth/profile", body: ["name": name])
    }

    func twoStepStatus() async throws -> TwoStepStatus {
        try await send("GET", "/api/auth/two-step-status")
    }

    func webSessions() async throws -> [WebSession] {
        let list: WebSessions = try await send("GET", "/api/auth/sessions")
        return list.sessions
    }

    func revokeWebSession(id: String) async throws {
        let _: Ignored = try await send("POST", "/api/auth/sessions/\(id)/revoke")
    }

    func revokeOtherWebSessions() async throws {
        let _: Ignored = try await send("POST", "/api/auth/sessions/revoke-others")
    }

    func boardKeys() async throws -> [BoardKey] {
        try await send("GET", "/api/board-api-keys")
    }

    func revokeBoardKey(id: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/board-api-keys/\(id)")
    }
}

/// "$1,250" from cents.
func dollars(_ cents: Int?) -> String {
    ((Double(cents ?? 0)) / 100).formatted(.currency(code: "USD").precision(.fractionLength(0)))
}

// MARK: - You

struct ProfileSettingsView: View {
    let context: SettingsContext
    @State private var profile: LoadState<UserProfile> = .loading
    @State private var name = ""
    @State private var saving = false
    @State private var note: String?

    var body: some View {
        SettingsScroll {
            switch profile {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message): Text(message).foregroundStyle(GS.mutedForeground)
            case let .loaded(current):
                SettingsSection {
                    TextField("Name", text: $name)
                        .textContentType(.name)
                        .submitLabel(.done)
                        .onSubmit { Task { await save() } }
                    LabeledContent("Email", value: current.email ?? "—")
                } footer: {
                    Text(note ?? "Your name shows to your team and your agents. Change your email on the web.")
                }
                SettingsSection {
                    Button {
                        Task { await save() }
                    } label: {
                        HStack { Text("Save"); if saving { Spacer(); ProgressView() } }
                    }
                    .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty || name == current.name)
                }
                SettingsSection {
                    WebSettingsRow(title: "Photo and sign-in", symbol: "person.crop.square", url: context.webURL(path: "/{p}/company/settings/instance/profile"))
                }
            }
        }
        .settingsPage("Your profile")
        .task {
            guard let client = context.client else { return }
            do {
                let loaded = try await client.profile()
                name = loaded.name ?? ""
                profile = .loaded(loaded)
            } catch {
                profile = .failed(message: error.localizedDescription)
            }
        }
    }

    private func save() async {
        guard let client = context.client else { return }
        let trimmed = name.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, trimmed.count <= 120 else { return }
        saving = true
        defer { saving = false }
        do {
            profile = .loaded(try await client.updateProfile(name: trimmed))
            note = "Saved."
        } catch {
            note = error.localizedDescription
        }
    }
}

struct AppearanceSettingsView: View {
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue

    var body: some View {
        SettingsScroll {
            SettingsSection("Theme") {
                Picker("Theme", selection: $appearance) {
                    ForEach(AppearanceChoice.allCases) { Text($0.label).tag($0.rawValue) }
                }
                .pickerStyle(.segmented)
            }
            SettingsSection("Today") { MeetingsSettingsToggle() }
        }
        .settingsPage("Appearance")
    }
}

struct ProblemsSettingsView: View {
    @AppStorage(ReportProblem.shakeKey) private var shakeToReport = true

    var body: some View {
        SettingsScroll {
            SettingsSection {
                Button("Report a problem") { ReportProblem.shared.open() }
                Toggle("Shake to report", isOn: $shakeToReport)
            } footer: {
                Text("Sends your lead a task with a screenshot and the app's details. Shake the device anywhere to start one.")
            }
        }
        .settingsPage("Problems")
    }
}

// MARK: - Company

struct CompanySettingsView: View {
    let context: SettingsContext
    @State private var company: LoadState<CompanyDetail> = .loading
    @State private var name = ""
    @State private var details = ""
    @State private var saving = false
    @State private var error: String?

    var body: some View {
        SettingsScroll {
            switch company {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message): Text(message).foregroundStyle(GS.mutedForeground)
            case let .loaded(current): form(current)
            }
        }
        .settingsPage("Company")
        .alert("Not saved", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(error ?? "") }
        .task { await load() }
    }

    @ViewBuilder
    private func form(_ current: CompanyDetail) -> some View {
        SettingsSection {
            if context.canManage {
                TextField("Name", text: $name)
                TextField("Description", text: $details, axis: .vertical)
                    .lineLimit(2...6)
                Button {
                    Task { await save(["name": .string(name.trimmingCharacters(in: .whitespaces)), "description": .string(details)]) }
                } label: {
                    HStack { Text("Save"); if saving { Spacer(); ProgressView() } }
                }
                .disabled(saving || name.trimmingCharacters(in: .whitespaces).isEmpty
                          || (name == current.name && details == (current.description ?? "")))
            } else {
                LabeledContent("Name", value: current.name)
                if let description = current.description, !description.isEmpty {
                    Text(description).foregroundStyle(GS.mutedForeground)
                }
            }
            if let prefix = current.issuePrefix { LabeledContent("Task prefix", value: prefix) }
        } header: {
            Text("Organisation")
        } footer: {
            if !context.canManage { Text("Only owners and admins can change these.") }
        }

        SettingsSection {
            Toggle("Board approves new hires", isOn: Binding(
                get: { current.requireBoardApprovalForNewAgents ?? false },
                set: { value in Task { await save(["requireBoardApprovalForNewAgents": .bool(value)]) } }
            ))
            .disabled(!context.canManage || saving)
        } header: {
            Text("Hiring")
        } footer: {
            Text("When on, a new agent waits for a person to approve it.")
        }

        if context.canManage {
            SettingsSection {
                WebSettingsRow(title: "Logo and agent hours", symbol: "photo", url: context.webURL(path: "/{p}/company/settings"))
                WebSettingsRow(title: "Members and roles", symbol: "person.2", url: context.webURL(path: "/{p}/company/settings/members"))
                WebSettingsRow(title: "Pause or archive", symbol: "pause.octagon", url: context.webURL(path: "/{p}/company/settings"),
                               subtitle: "Stops every agent and connection")
            } header: {
                Text("More")
            }
        }
    }

    private func load() async {
        guard let client = context.client, let id = context.companyId else { return }
        do {
            let detail = try await client.companyDetail(id: id)
            name = detail.name
            details = detail.description ?? ""
            company = .loaded(detail)
        } catch {
            company = .failed(message: error.localizedDescription)
        }
    }

    private func save(_ fields: [String: JSONValue]) async {
        guard let client = context.client, let id = context.companyId else { return }
        saving = true
        defer { saving = false }
        do {
            let saved = try await client.updateCompany(id: id, fields)
            company = .loaded(saved)
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Agents

struct AgentsSettingsView: View {
    let context: SettingsContext
    @Environment(\.openInApp) private var openInApp
    @State private var agents: LoadState<[Agent]> = .loading

    var body: some View {
        SettingsScroll {
            switch agents {
            case .loading: ProgressView().frame(maxWidth: .infinity)
            case let .failed(message): Text(message).foregroundStyle(GS.mutedForeground)
            case let .loaded(list):
                SettingsSection {
                    ForEach(list) { agent in
                        Button {
                            if let prefix = context.company?.issuePrefix { openInApp(.open("/\(prefix)/agents/\(agent.id)")) }
                        } label: {
                            HStack(spacing: 12) {
                                Avatar(name: agent.name, imagePath: agent.avatarPath, size: 40, live: agent.isWorking)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(agent.name).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                                    Text([agent.title, agent.status.map { $0 == "running" ? "Working" : $0.capitalized }].compactMap { $0 }.joined(separator: " · "))
                                        .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                }
                                Spacer()
                                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(GS.mutedForeground)
                            }
                        }
                        .contextMenu {
                            if let url = context.webURL(path: "/{p}/agents/\(agent.id)/runtime") {
                                WebMenuButton(title: "How it runs (web)", url: url)
                            }
                            if let url = context.webURL(path: "/{p}/agents/\(agent.id)/instructions") {
                                WebMenuButton(title: "Instructions (web)", url: url)
                            }
                        }
                    }
                } footer: {
                    Text("Tap an agent for its profile: pause, chat, make lead and its budget. Long-press for its setup on the web.")
                }
                if context.canManage {
                    SettingsSection {
                        WebSettingsRow(title: "Hire an agent", symbol: "person.crop.circle.badge.plus", url: context.webURL(path: "/{p}/agents/new"))
                    }
                }
            }
        }
        .settingsPage("Agents")
        .task {
            guard let client = context.client, let id = context.companyId else { return }
            do { agents = .loaded(try await client.agents(companyId: id)) } catch { agents = .failed(message: error.localizedDescription) }
        }
    }
}

private struct WebMenuButton: View {
    let title: String
    let url: URL
    @Environment(\.openSettingsWeb) private var openWeb

    var body: some View {
        Button { openWeb(url) } label: { Label(title, systemImage: "arrow.up.forward.app") }
    }
}

// MARK: - Budgets

struct BudgetsSettingsView: View {
    let context: SettingsContext
    @State private var company: CompanyDetail?
    @State private var agents: [Agent] = []
    @State private var editing = false
    @State private var newBudget = ""
    @State private var error: String?
    @State private var loadError: String?

    var body: some View {
        SettingsScroll {
            if let loadError { Text(loadError).foregroundStyle(GS.mutedForeground) }
            if let company {
                SettingsSection {
                    BudgetMeter(title: "This month", spent: company.spentMonthlyCents, limit: company.budgetMonthlyCents)
                    if context.canManage {
                        Button("Change the monthly budget") {
                            newBudget = company.budgetMonthlyCents.map { String($0 / 100) } ?? ""
                            editing = true
                        }
                    }
                } header: {
                    Text("Company")
                } footer: {
                    Text("When spend reaches the budget, agents stop until a person raises it.")
                }
            }
            if !agents.isEmpty {
                SettingsSection("Agents") {
                    ForEach(agents.filter { ($0.budgetMonthlyCents ?? 0) > 0 || ($0.spentMonthlyCents ?? 0) > 0 }) { agent in
                        BudgetMeter(title: agent.name, spent: agent.spentMonthlyCents, limit: agent.budgetMonthlyCents)
                    }
                }
            }
            SettingsSection {
                WebSettingsRow(title: "Costs and incidents", symbol: "chart.bar.doc.horizontal", url: context.webURL(path: "/{p}/activity/costs"))
                WebSettingsRow(title: "Budget policies", symbol: "slider.horizontal.below.square.filled.and.square", url: context.webURL(path: "/{p}/activity/budgets"))
                WebSettingsRow(title: "Billing", symbol: "creditcard", url: context.webURL(path: "/{p}/billing"))
            }
        }
        .settingsPage("Budgets and spend")
        .alert("Monthly budget in dollars", isPresented: $editing) {
            TextField("Amount", text: $newBudget).keyboardType(.numberPad)
            Button("Save") { Task { await saveBudget() } }
            Button("Cancel", role: .cancel) {}
        }
        .alert("Not saved", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(error ?? "") }
        .task { await load() }
    }

    private func load() async {
        guard let client = context.client, let id = context.companyId else { return }
        do {
            async let detail = client.companyDetail(id: id)
            async let team = client.agents(companyId: id)
            company = try await detail
            agents = (try? await team) ?? []
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func saveBudget() async {
        guard let client = context.client, let id = context.companyId,
              let amount = Int(newBudget.filter(\.isNumber)), amount >= 0 else { return }
        do {
            try await client.setCompanyBudget(id: id, cents: amount * 100)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct BudgetMeter: View {
    let title: String
    let spent: Int?
    let limit: Int?

    private var fraction: Double {
        guard let limit, limit > 0 else { return 0 }
        return min(Double(spent ?? 0) / Double(limit), 1)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(title).font(GS.font(.body, .semibold))
                Spacer()
                Text(limit.map { "\(dollars(spent)) of \(dollars($0))" } ?? "\(dollars(spent)) · no limit")
                    .font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            if limit != nil {
                ProgressView(value: fraction)
                    .tint(fraction >= 1 ? GS.destructive : fraction >= 0.8 ? .orange : GS.primary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Security

struct SecuritySettingsView: View {
    let context: SettingsContext
    var gate = SensitiveGate()
    @State private var twoStep: TwoStepStatus?
    @State private var sessions: [WebSession] = []
    @State private var keys: [BoardKey] = []
    @State private var confirmingSession: WebSession?
    @State private var confirmingKey: BoardKey?
    @State private var confirmingAll = false
    @State private var error: String?

    var body: some View {
        SettingsScroll {
            AppLockSection()
            SettingsSection {
                HStack {
                    SettingsLabel(title: "Two-step sign-in", symbol: "lock.rotation",
                                  subtitle: twoStep.map { $0.enabled ? "On" : $0.required ? "Required by your server" : "Off" })
                }
                WebSettingsRow(title: twoStep?.enabled == true ? "Manage two-step sign-in" : "Set up two-step sign-in",
                               symbol: "qrcode", url: context.webURL(path: "/{p}/company/settings/instance/profile"),
                               subtitle: "Needs your password, so it opens on the web")
            } header: {
                Text("Two-step sign-in")
            }

            SettingsSection {
                if sessions.isEmpty {
                    Text("Not signed in on the website anywhere.").foregroundStyle(GS.mutedForeground)
                }
                ForEach(sessions) { session in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(session.deviceName).font(GS.font(.body, .semibold))
                            Text([session.lastActiveAt.map { "Active \($0.formatted(.relative(presentation: .named)))" }, session.ipAddress]
                                .compactMap { $0 }.joined(separator: " · "))
                                .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                        }
                        Spacer()
                        if session.current == true {
                            Text("This browser").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                        } else {
                            Button("Sign out", role: .destructive) { confirmingSession = session }
                                .buttonStyle(.borderless)
                        }
                    }
                }
                if sessions.count > 1 {
                    Button("Sign out of the website everywhere", role: .destructive) { confirmingAll = true }
                }
            } header: {
                Text("Website sign-ins")
            }

            SettingsSection {
                ForEach(keys.filter { $0.revokedAt == nil }) { key in
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(key.name ?? "API key").font(GS.font(.body, .semibold))
                            Text(key.lastUsedAt.map { "Used \($0.formatted(.relative(presentation: .named)))" } ?? "Not used yet")
                                .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                        }
                        Spacer()
                        if key.id == context.access.keyId {
                            Text("This device").font(GS.font(.caption, .semibold)).foregroundStyle(GS.primary)
                        } else {
                            Button("Revoke", role: .destructive) { confirmingKey = key }
                                .buttonStyle(.borderless)
                        }
                    }
                }
            } header: {
                Text("API keys")
            } footer: {
                Text("Keys sign in apps such as this one and the gsam command line. Revoking one signs that app out. To sign this device out, use Sign out.")
            }
        }
        .settingsPage("Sign-in and devices")
        .confirmationDialog("Sign out \(confirmingSession?.deviceName ?? "")?", isPresented: Binding(get: { confirmingSession != nil }, set: { if !$0 { confirmingSession = nil } }), titleVisibility: .visible, presenting: confirmingSession) { session in
            Button("Sign out", role: .destructive) { Task { await gated("Sign out \(session.deviceName)") { try await $0.revokeWebSession(id: session.id) } } }
        }
        .confirmationDialog("Sign out of the website everywhere?", isPresented: $confirmingAll, titleVisibility: .visible) {
            Button("Sign out everywhere", role: .destructive) { Task { await gated("Sign out of the website everywhere") { try await $0.revokeOtherWebSessions() } } }
        }
        .confirmationDialog("Revoke \(confirmingKey?.name ?? "this key")?", isPresented: Binding(get: { confirmingKey != nil }, set: { if !$0 { confirmingKey = nil } }), titleVisibility: .visible, presenting: confirmingKey) { key in
            Button("Revoke", role: .destructive) { Task { await gated("Revoke \(key.name ?? "the API key")") { try await $0.revokeBoardKey(id: key.id) } } }
        } message: { _ in Text("Any app using it is signed out at once.") }
        .alert("Not done", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(error ?? "") }
        .task { await load() }
    }

    private func load() async {
        guard let client = context.client else { return }
        async let twoStep = try? client.twoStepStatus()
        async let sessions = try? client.webSessions()
        async let keys = try? client.boardKeys()
        self.twoStep = await twoStep
        self.sessions = await sessions ?? []
        self.keys = await keys ?? []
    }

    /// Face ID first, then the change, then a fresh read.
    private func gated(_ reason: String, _ change: (GSAMClient) async throws -> Void) async {
        guard let client = context.client, await gate.allow(reason) else { return }
        do { try await change(client) } catch { self.error = error.localizedDescription }
        await load()
    }
}

// MARK: - About

struct AboutSettingsView: View {
    let context: SettingsContext
    @Binding var webPage: WebPage?
    @Environment(\.account) private var account

    var body: some View {
        SettingsScroll {
            Group {
                VStack(spacing: 10) {
                    GreatstoneMark(height: 54)
                    Text("GS Agentic Manager").font(GS.font(.title3, .bold))
                    Text("Version \(SettingsView.version)").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                    Text("Made by Greatstone").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 18)
                .gsGlass(cornerRadius: 26, tint: GS.primary.opacity(0.10))
            }
            SettingsSection {
                if let host = account.host { LabeledContent("Server", value: host) }
                if let company = context.company { LabeledContent("Company", value: company.name) }
                SettingsLink(value: SettingsRoute.updateLog) {
                    SettingsLabel(title: "Update log", symbol: "list.bullet.rectangle.portrait")
                }
                WebSettingsRow(title: "Greatstone support", symbol: "lifepreserver", url: context.webURL(path: "/{p}/company/settings/get-help"))
            }
        }
        .settingsPage("About")
    }
}
