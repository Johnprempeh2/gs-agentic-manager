import LocalAuthentication
import Observation
import SwiftUI
import UIKit

/// The optional lock: Face ID, Touch ID or the passcode before GSAM shows
/// anything, on launch and after a while in the background. Off by default.
/// Separately, and whether or not the lock is on, a plain branded cover
/// hides the app while the app switcher (or Control Center) is over it.
@MainActor
@Observable
final class AppLock {
    /// How long GSAM may sit in the background before it locks.
    enum Delay: Int, CaseIterable, Identifiable {
        case immediately = 0, oneMinute = 60, fiveMinutes = 300, fifteenMinutes = 900

        var id: Int { rawValue }
        var title: String {
            switch self {
            case .immediately: "Immediately"
            case .oneMinute: "1 minute"
            case .fiveMinutes: "5 minutes"
            case .fifteenMinutes: "15 minutes"
            }
        }
    }

    /// What this iPhone unlocks with: the words on the Settings row.
    enum Method: Equatable {
        case faceID, touchID, passcode

        var title: String {
            switch self {
            case .faceID: "Face ID"
            case .touchID: "Touch ID"
            case .passcode: "Passcode"
            }
        }

        /// In a sentence: "Face ID", "Touch ID", "your passcode".
        var spoken: String { self == .passcode ? "your passcode" : title }

        var symbol: String {
            switch self {
            case .faceID: "faceid"
            case .touchID: "touchid"
            case .passcode: "lock"
            }
        }

        /// Asks LocalAuthentication once. Demo mode never calls this.
        static func ofThisDevice() -> Method {
            let context = SystemAuthenticator.makeContext()
            _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
            switch context.biometryType {
            case .faceID: return .faceID
            case .touchID: return .touchID
            default: return .passcode
            }
        }
    }

    static let enabledKey = "appLock.enabled"
    static let delayKey = "appLock.delay"

    static let shared: AppLock = {
        #if DEBUG
        if let demo = DemoMode.fromLaunchArguments() { return demo.makeAppLock() }
        #endif
        return AppLock()
    }()

    private(set) var enabled: Bool
    var delay: Delay {
        // Only a real change: this also runs in init (see CalendarModel.mode).
        didSet { if defaults.object(forKey: Self.delayKey) as? Int != delay.rawValue { defaults.set(delay.rawValue, forKey: Self.delayKey) } }
    }
    /// The lock screen is up: nothing under it shows until Unlock.
    private(set) var isLocked: Bool {
        didSet { if isLocked != oldValue { overlayChanged?(showsOverlay, isLocked) } }
    }
    /// The privacy cover: up while the app is not in front.
    private(set) var covered = false {
        didSet { if covered != oldValue { overlayChanged?(showsOverlay, isLocked) } }
    }
    /// A prompt is on screen (or on its way), so Unlock waits.
    private(set) var authenticating = false

    var showsOverlay: Bool { isLocked || covered }

    @ObservationIgnored let gate: SensitiveGate
    @ObservationIgnored let method: Method
    /// False in demo mode: the lock screen stays up for its screenshot.
    @ObservationIgnored let promptsOnReturn: Bool
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: () -> Date
    /// When GSAM last left the screen, for "Require after".
    @ObservationIgnored private(set) var backgroundedAt: Date?
    /// Set when the lock engages on launch or on the way back; the next
    /// `.active` asks once. Never set by a cancelled prompt, so it cannot loop.
    @ObservationIgnored private var promptPending: Bool
    /// The overlay window follows this (see `LockWindow`).
    @ObservationIgnored var overlayChanged: ((_ shows: Bool, _ locked: Bool) -> Void)?

    init(defaults: UserDefaults = .standard, gate: SensitiveGate = SensitiveGate(), method: Method? = nil,
         promptsOnReturn: Bool = true, now: @escaping () -> Date = Date.init) {
        self.defaults = defaults
        self.gate = gate
        self.method = method ?? .ofThisDevice()
        self.promptsOnReturn = promptsOnReturn
        self.now = now
        let on = defaults.bool(forKey: Self.enabledKey)
        enabled = on
        delay = (defaults.object(forKey: Self.delayKey) as? Int).flatMap(Delay.init(rawValue:)) ?? .oneMinute
        // A cold launch is the longest time away there is.
        isLocked = on
        promptPending = on
    }

    /// Turns the lock on or off once the owner says yes. Turning it on needs
    /// a real yes: an iPhone with no passcode has nothing to lock with.
    @discardableResult
    func setEnabled(_ on: Bool) async -> Bool {
        guard on != enabled else { return true }
        let reason = on ? "Turn on the GSAM lock" : "Turn off the GSAM lock"
        let allowed = on
            ? await prompting { await gate.authenticator.authenticate(reason: reason) } == .approved
            : await prompting { await gate.allow(reason) }
        guard allowed else { return false }
        enabled = on
        defaults.set(on, forKey: Self.enabledKey)
        if !on { isLocked = false }
        return true
    }

    /// Face ID (or the passcode). Cancelled or failed: stays locked, Unlock
    /// still there. An iPhone whose passcode was since removed opens, or no
    /// one could ever get back in.
    func unlock() async {
        guard isLocked, !authenticating else { return }
        if await prompting({ await gate.allow("Unlock GSAM") }) {
            isLocked = false
        }
    }

    /// The scene moved. Call for every change, the first one included.
    func phaseChanged(to phase: ScenePhase) {
        switch phase {
        case .background:
            if backgroundedAt == nil { backgroundedAt = now() }
            covered = true
        case .inactive:
            // A Face ID sheet makes the scene inactive too: no cover then,
            // or it would flash over the screen being unlocked or approved.
            if !authenticating && SystemAuthenticator.showing == 0 { covered = true }
        case .active:
            if let since = backgroundedAt {
                backgroundedAt = nil
                if enabled, now().timeIntervalSince(since) >= TimeInterval(delay.rawValue) {
                    isLocked = true
                    promptPending = true
                }
            }
            // Locked first, then uncovered: the content never shows between the two.
            covered = false
            if isLocked, promptPending, promptsOnReturn {
                promptPending = false
                Task { await unlock() }
            }
        @unknown default:
            break
        }
    }

    private func prompting<T>(_ ask: () async -> T) async -> T {
        authenticating = true
        defer { authenticating = false }
        return await ask()
    }
}

// MARK: - The window above everything

/// GSAM's lock and cover live in their own window, above the app's window
/// and so above every sheet, full-screen cover and alert it presents. It is
/// hidden when not needed, so touches go straight to the app.
@MainActor
final class LockWindow {
    private static var installed: [ObjectIdentifier: UIWindow] = [:]

    static func install(in scene: UIWindowScene, below appWindow: UIWindow, lock: AppLock) {
        guard installed[ObjectIdentifier(scene)] == nil else { return }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.backgroundColor = .clear
        let host = UIHostingController(rootView: LockLayer(lock: lock))
        host.view.backgroundColor = .clear
        host.view.accessibilityViewIsModal = true
        window.rootViewController = host
        window.isHidden = !lock.showsOverlay
        installed[ObjectIdentifier(scene)] = window
        lock.overlayChanged = { [weak window, weak appWindow] shows, locked in
            guard let window else { return }
            if shows {
                window.layer.removeAllAnimations()
                window.alpha = 1
                window.isHidden = false
                if locked {
                    // No keyboard left up over the lock screen.
                    appWindow?.endEditing(true)
                    window.makeKey()
                    // VoiceOver moves to the lock screen.
                    UIAccessibility.post(notification: .screenChanged, argument: nil)
                }
            } else if window.isKeyWindow {
                // Unlocked: the lock screen fades away.
                UIView.animate(withDuration: 0.25, animations: { window.alpha = 0 }) { _ in
                    guard !lock.showsOverlay else { window.alpha = 1; return }
                    window.isHidden = true
                    window.alpha = 1
                    appWindow?.makeKey()
                }
            } else {
                // The cover goes at once on the way back in.
                window.isHidden = true
            }
        }
        if lock.isLocked {
            window.makeKey()
            UIAccessibility.post(notification: .screenChanged, argument: nil)
        }
    }
}

/// Finds the app's window once it exists, and puts the lock window over it.
private struct LockWindowInstaller: UIViewRepresentable {
    let lock: AppLock

    final class Probe: UIView {
        var lock: AppLock?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard let window, let scene = window.windowScene, let lock else { return }
            LockWindow.install(in: scene, below: window, lock: lock)
        }
    }

    func makeUIView(context: Context) -> Probe {
        let probe = Probe()
        probe.lock = lock
        probe.isUserInteractionEnabled = false
        probe.isAccessibilityElement = false
        return probe
    }

    func updateUIView(_ uiView: Probe, context: Context) {}
}

private struct AppLockRoot: ViewModifier {
    let lock: AppLock
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .background { LockWindowInstaller(lock: lock).allowsHitTesting(false).accessibilityHidden(true) }
            .onChange(of: phase, initial: true) { _, new in lock.phaseChanged(to: new) }
    }
}

extension View {
    /// The app lock and the app switcher cover, once, at the app's root.
    func appLock(_ lock: AppLock = .shared) -> some View { modifier(AppLockRoot(lock: lock)) }
}

// MARK: - The lock screen and the cover

/// What the lock window shows: the cover, or the lock screen on the same aurora.
struct LockLayer: View {
    let lock: AppLock
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue

    var body: some View {
        // Always drawn, so the cover is already there the moment the window shows.
        LockScreen(lock: lock)
            .gsMotionState()
            .tint(GS.primary)
            .preferredColorScheme(AppearanceChoice(rawValue: appearance)?.scheme)
    }
}

struct LockScreen: View {
    let lock: AppLock
    @AccessibilityFocusState private var focused: Bool

    var body: some View {
        VStack(spacing: 18) {
            Spacer()
            GreatstoneMark(height: 72)
            if lock.isLocked {
                Text("GSAM is locked")
                    .font(GS.font(.title2, .bold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityFocused($focused)
                    .gsTransition(.scale(scale: 0.94).combined(with: .opacity))
            }
            Spacer()
            if lock.isLocked {
                Button {
                    Task { await lock.unlock() }
                } label: {
                    Label("Unlock", systemImage: lock.method.symbol)
                        .frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
                .disabled(lock.authenticating)
                .accessibilityLabel("Unlock")
                .accessibilityHint("Asks for \(lock.method.spoken)")
                .frame(maxWidth: 420)
                .padding(.horizontal, 32)
                .padding(.bottom, 24)
                .gsTransition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Opaque under the aurora: nothing of the app shows through.
        .background { GS.background.overlay { AuroraBackground() }.overlay { TideWaves() }.ignoresSafeArea() }
        .accessibilityElement(children: lock.isLocked ? .contain : .ignore)
        .accessibilityAddTraits(.isModal)
        .animation(.easeOut(duration: 0.25), value: lock.isLocked)
        .onAppear { focused = lock.isLocked }
        .onChange(of: lock.isLocked) { _, locked in focused = locked }
    }
}

// MARK: - Settings › Security

/// "Lock GSAM" and "Require after", at the top of Sign-in and devices.
struct AppLockSection: View {
    var lock: AppLock = .shared

    var body: some View {
        SettingsSection {
            Toggle(isOn: Binding(get: { lock.enabled }, set: { on in Task { await lock.setEnabled(on) } })) {
                SettingsLabel(title: "Lock GSAM", symbol: lock.method.symbol, subtitle: lock.method.title)
            }
            .tint(GS.primary)
            .disabled(lock.authenticating)
            if lock.enabled {
                SettingsPicker("Require after", selection: Binding(get: { lock.delay }, set: { lock.delay = $0 })) {
                    ForEach(AppLock.Delay.allCases) { Text($0.title).tag($0) }
                }
            }
        } header: {
            Text("App lock")
        } footer: {
            Text("Asks for \(lock.method.spoken) when GSAM opens, and when you come back after the time you pick. Notifications still arrive; a link you tap opens after you unlock.")
        }
    }
}
