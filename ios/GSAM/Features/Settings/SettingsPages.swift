import SwiftUI

// The native settings pages: simple fields that save to the same endpoints
// the website uses. The server checks every change again and logs it.

// MARK: - API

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

// MARK: - You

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
                if let twoStep {
                    if !twoStep.enabled {
                        SettingsLink(value: .password(.turnOnTwoStep)) { SettingsLabel(title: "Turn on two-step sign-in", symbol: "qrcode") }
                    } else if !twoStep.required {
                        SettingsLink(value: .password(.turnOffTwoStep)) { SettingsLabel(title: "Turn off two-step sign-in", symbol: "lock.open") }
                    }
                }
                SettingsLink(value: .password(.changePassword)) { SettingsLabel(title: "Change password", symbol: "key.horizontal") }
            } header: {
                Text("Password and two-step sign-in")
            } footer: {
                if twoStep?.enabled == true, twoStep?.required == true { Text("Your server requires two-step sign-in, so it cannot be turned off.") }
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
                SettingsLink(value: .support) { SettingsLabel(title: "Get help", symbol: "lifepreserver") }
            }
        }
        .settingsPage("About")
    }
}
