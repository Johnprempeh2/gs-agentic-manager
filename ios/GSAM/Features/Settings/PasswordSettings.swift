import Observation
import SwiftUI

// Changing the password and two-step sign-in. The server only lets a
// password sign-in do these, not the app's own key, so each change signs in
// for itself, does its one thing and signs out again.

/// One short password sign-in. Its cookies live in memory and die with it;
/// nothing here is saved, cached or logged.
struct PasswordSession: Sendable {
    private let client: GSAMClient

    init(_ client: GSAMClient) {
        let transport: HTTPTransport
        if client.transport is URLSession {
            let configuration = URLSessionConfiguration.ephemeral
            configuration.urlCache = nil
            configuration.urlCredentialStorage = nil
            transport = URLSession(configuration: configuration)
        } else {
            transport = client.transport
        }
        // No token: this is the person's password, not the app's key.
        self.client = GSAMClient(baseURL: client.baseURL, transport: transport)
    }

    /// True when the account also needs a code.
    func signIn(email: String, password: String) async throws -> Bool {
        struct Answer: Decodable { var twoFactorRedirect: Bool? = nil }
        let answer: Answer = try await post("/sign-in/email", ["email": .string(email), "password": .string(password)])
        return answer.twoFactorRedirect == true
    }

    func check(code: String, backup: Bool) async throws {
        let _: GSAMClient.Ignored = try await post(backup ? "/two-factor/verify-backup-code" : "/two-factor/verify-totp",
                                                   ["code": .string(code), "trustDevice": .bool(false)])
    }

    func changePassword(from current: String, to new: String, signOutOthers: Bool) async throws {
        let _: GSAMClient.Ignored = try await post("/change-password", [
            "currentPassword": .string(current), "newPassword": .string(new), "revokeOtherSessions": .bool(signOutOthers),
        ])
    }

    func startTwoStep(password: String) async throws -> TwoStepKey {
        try await post("/two-factor/enable", ["password": .string(password)])
    }

    func finishTwoStep(code: String) async throws {
        let _: GSAMClient.Ignored = try await post("/two-factor/verify-totp", ["code": .string(code)])
    }

    func turnOffTwoStep(password: String) async throws {
        let _: GSAMClient.Ignored = try await post("/two-factor/disable", ["password": .string(password)])
    }

    /// Best effort: a session left behind shows under Website sign-ins.
    func signOut() async {
        let _: GSAMClient.Ignored? = try? await post("/sign-out", [:])
    }

    private struct Refusal: Decodable { var message: String? = nil; var error: String? = nil }

    private func post<Response: Decodable>(_ path: String, _ fields: [String: JSONValue]) async throws -> Response {
        var request = try client.makeRequest("POST", "/api/auth" + path, rawBody: try JSONEncoder().encode(fields))
        request.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        // The sign-in service refuses a cookie with no origin.
        if let origin = Self.origin(client.baseURL) { request.setValue(origin, forHTTPHeaderField: "Origin") }
        let data: Data, response: URLResponse
        do { (data, response) = try await client.transport.send(request) } catch { throw GSAMError.cannotReach }
        guard let http = response as? HTTPURLResponse else { throw GSAMError.unreadableResponse }
        guard (200 ..< 300).contains(http.statusCode) else {
            let refusal = try? JSONDecoder().decode(Refusal.self, from: data)
            // A 401 here is a wrong password, never "your GSAM sign-in ended".
            throw PasswordRefusal(message: refusal?.message ?? refusal?.error ?? "GSAM refused that (\(http.statusCode)). Try again.")
        }
        do { return try GSAMClient.decoder.decode(Response.self, from: data.isEmpty || data == Data("null".utf8) ? Data("{}".utf8) : data) }
        catch { throw GSAMError.unreadableResponse }
    }

    static func origin(_ url: URL) -> String? {
        guard let scheme = url.scheme, let host = url.host() else { return nil }
        return "\(scheme)://\(host)" + (url.port.map { ":\($0)" } ?? "")
    }
}

struct PasswordRefusal: LocalizedError, Equatable {
    let message: String
    var errorDescription: String? { message }
}

struct TwoStepKey: Decodable, Equatable, Sendable {
    let totpURI: String
    let backupCodes: [String]

    /// The key to type into an authenticator app.
    var secret: String? {
        URLComponents(string: totpURI)?.queryItems?.first { $0.name == "secret" }?.value
    }
}

/// The checks the server makes that the phone can make first.
enum PasswordRule {
    static func problem(new: String, again: String) -> String? {
        if new.isEmpty { return nil }
        if new.count < 12 { return "Use at least 12 characters." }
        if new.count > 128 { return "Use at most 128 characters." }
        if Set(new).count <= 2 { return "Use more than one or two different characters." }
        if !again.isEmpty, new != again { return "The two new passwords are different." }
        return nil
    }

    static func ready(new: String, again: String) -> Bool { !new.isEmpty && new == again && problem(new: new, again: again) == nil }
}

/// One password change from start to finish.
@MainActor
@Observable
final class PasswordFlow {
    enum Purpose: Hashable, Sendable { case changePassword, turnOnTwoStep, turnOffTwoStep }
    enum Step: Equatable { case password, code, setUp(TwoStepKey), done }

    let purpose: Purpose
    var password = ""
    var newPassword = ""
    var newPasswordAgain = ""
    var signOutOthers = true
    var code = ""
    var usesBackupCode = false
    private(set) var step = Step.password
    private(set) var busy = false
    private(set) var error: String?
    /// Shown once, after two-step sign-in is on.
    private(set) var backupCodes: [String] = []

    @ObservationIgnored private let email: String
    @ObservationIgnored private let client: GSAMClient
    /// Made on first use: a view's init runs on every redraw.
    @ObservationIgnored private lazy var session = PasswordSession(client)
    @ObservationIgnored private let gate: SensitiveGate

    init(purpose: Purpose, client: GSAMClient, email: String, gate: SensitiveGate = SensitiveGate()) {
        self.purpose = purpose
        self.email = email
        self.client = client
        self.gate = gate
    }

    var title: String {
        switch purpose {
        case .changePassword: "Change password"
        case .turnOnTwoStep: "Turn on two-step sign-in"
        case .turnOffTwoStep: "Turn off two-step sign-in"
        }
    }

    var ready: Bool {
        switch step {
        case .password: !password.isEmpty && (purpose != .changePassword || PasswordRule.ready(new: newPassword, again: newPasswordAgain))
        case .code, .setUp: !cleanCode.isEmpty
        case .done: false
        }
    }

    private var cleanCode: String { code.filter { !$0.isWhitespace } }

    func next() async {
        guard ready, !busy else { return }
        busy = true
        error = nil
        defer { busy = false }
        switch step {
        case .password:
            guard await gate.allow(title) else { return }
            do {
                if try await session.signIn(email: email, password: password) { step = .code } else { try await perform() }
            } catch { await stop(error) }
        case .code:
            let sent = cleanCode
            code = ""
            do { try await session.check(code: sent, backup: usesBackupCode) } catch {
                // A mistyped code is only that: the password stays for another go.
                self.error = error.localizedDescription
                return
            }
            do { try await perform() } catch { await stop(error) }
        case let .setUp(key):
            let sent = cleanCode
            code = ""
            do {
                try await session.finishTwoStep(code: sent)
                backupCodes = key.backupCodes
                await finish()
            } catch { self.error = error.localizedDescription }
        case .done: break
        }
    }

    private func perform() async throws {
        switch purpose {
        case .changePassword:
            try await session.changePassword(from: password, to: newPassword, signOutOthers: signOutOthers)
            await finish()
        case .turnOnTwoStep:
            let key = try await session.startTwoStep(password: password)
            clearSecrets()
            step = .setUp(key)
        case .turnOffTwoStep:
            try await session.turnOffTwoStep(password: password)
            await finish()
        }
    }

    private func finish() async {
        clearSecrets()
        step = .done
        await session.signOut()
    }

    /// Refused: back to the start with every password gone.
    private func stop(_ error: Error) async {
        clearSecrets()
        step = .password
        self.error = error.localizedDescription
        await session.signOut()
    }

    /// Leaving the page: nothing typed or shown outlives it.
    func leave() {
        let open = step != .password && step != .done
        clearSecrets()
        backupCodes = []
        if open {
            step = .password
            Task { [session] in await session.signOut() }
        }
    }

    private func clearSecrets() {
        password = ""
        newPassword = ""
        newPasswordAgain = ""
        code = ""
    }
}

struct PasswordFlowView: View {
    let purpose: PasswordFlow.Purpose
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client {
                SettingsLoad { try await client.profile() } content: { profile, _ in
                    if let email = profile.email, !email.isEmpty {
                        PasswordFlowForm(flow: PasswordFlow(purpose: purpose, client: client, email: email))
                    } else {
                        SettingsSection { Text("This account has no email and password, so there is nothing to change here.").foregroundStyle(GS.mutedForeground) }
                    }
                }
            }
        }
        .settingsPage(purpose == .changePassword ? "Password" : "Two-step sign-in")
    }
}

struct PasswordFlowForm: View {
    @State private var flow: PasswordFlow
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss

    init(flow: PasswordFlow) { _flow = State(initialValue: flow) }

    var body: some View {
        steps.onDisappear { flow.leave() }
    }

    var steps: some View {
        Group {
            switch flow.step {
            case .password: passwordStep
            case .code: codeStep
            case let .setUp(key): setUpStep(key)
            case .done: doneStep
            }
        }
    }

    @ViewBuilder
    private var passwordStep: some View {
        SettingsSection {
            SecureField(flow.purpose == .changePassword ? "Current password" : "Your password", text: $flow.password)
                .textContentType(.password)
            if flow.purpose == .changePassword {
                SecureField("New password", text: $flow.newPassword).textContentType(.newPassword)
                SecureField("New password again", text: $flow.newPasswordAgain).textContentType(.newPassword)
                Toggle("Sign out of the website everywhere else", isOn: $flow.signOutOthers)
            }
            continueRow(flow.title)
        } footer: {
            Text(footer)
        }
    }

    private var footer: String {
        switch flow.purpose {
        case .changePassword:
            PasswordRule.problem(new: flow.newPassword, again: flow.newPasswordAgain) ?? "Use at least 12 characters. Your password goes straight to your GSAM server and is not kept on this device."
        case .turnOnTwoStep: "After your password, signing in also asks for a code from an authenticator app such as Apple Passwords."
        case .turnOffTwoStep: "Your password alone will be enough to sign in."
        }
    }

    private var codeStep: some View {
        SettingsSection {
            codeField
            Toggle("Use a backup code instead", isOn: $flow.usesBackupCode)
            continueRow("Continue")
        } header: {
            Text("Enter your sign-in code")
        } footer: {
            Text(flow.usesBackupCode ? "One of the codes you saved when you turned on two-step sign-in. Each works once." : "The six-digit code in your authenticator app.")
        }
    }

    @ViewBuilder
    private func setUpStep(_ key: TwoStepKey) -> some View {
        SettingsSection {
            if let url = URL(string: key.totpURI) {
                Button("Add to my authenticator app") { openURL(url) }
            }
            if let secret = key.secret {
                LabeledContent("Or type this key") { Text(secret).font(.body.monospaced()).textSelection(.enabled) }
                Button("Copy the key") { copySecret(secret) }
            }
        } header: {
            Text("1. Add GSAM to an authenticator app")
        }
        SettingsSection {
            codeField
            continueRow("Turn on")
        } header: {
            Text("2. Enter the code it shows")
        }
    }

    @ViewBuilder
    private var doneStep: some View {
        SettingsSection {
            Label(done, systemImage: "checkmark.circle.fill").foregroundStyle(GS.primary)
            Button("Done") { dismiss() }
        }
        if !flow.backupCodes.isEmpty {
            SettingsSection {
                ForEach(flow.backupCodes, id: \.self) { Text($0).font(.body.monospaced()).textSelection(.enabled) }
                Button("Copy all") { copySecret(flow.backupCodes.joined(separator: "\n")) }
            } header: {
                Text("Your backup codes")
            } footer: {
                Text("Save these somewhere safe now. Each signs you in once if you lose your phone. They are not shown again.")
            }
        }
    }

    private var done: String {
        switch flow.purpose {
        case .changePassword: "Your password is changed."
        case .turnOnTwoStep: "Two-step sign-in is on."
        case .turnOffTwoStep: "Two-step sign-in is off."
        }
    }

    private var codeField: some View {
        TextField(flow.usesBackupCode ? "Backup code" : "Six-digit code", text: $flow.code)
            .textContentType(.oneTimeCode)
            .keyboardType(flow.usesBackupCode ? .asciiCapable : .numberPad)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
    }

    private func continueRow(_ title: String) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Button { Task { await flow.next() } } label: {
                HStack {
                    Text(title).font(GS.font(.body, .semibold))
                    Spacer()
                    if flow.busy { ProgressView() }
                }
            }
            .disabled(!flow.ready || flow.busy)
            if let error = flow.error { Text(error).font(GS.font(.footnote)).foregroundStyle(GS.destructive) }
        }
    }
}
