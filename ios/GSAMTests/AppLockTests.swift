import Foundation
import SwiftUI
import Testing
@testable import GSAM

@MainActor
@Suite(.serialized) struct AppLockTests {
    final class Clock { var now = Date(timeIntervalSinceReferenceDate: 800_000_000) }

    static func defaults() -> UserDefaults {
        let suite = "gsam.tests.applock.\(UUID().uuidString)"
        return UserDefaults(suiteName: suite)!
    }

    /// A lock that is on, already unlocked, with a clock the test moves.
    static func onLock(delay: AppLock.Delay, auth: DeviceAuthResult = .approved, clock: Clock) async -> (AppLock, FakeAuthenticator) {
        let defaults = defaults()
        defaults.set(true, forKey: AppLock.enabledKey)
        defaults.set(delay.rawValue, forKey: AppLock.delayKey)
        let fake = FakeAuthenticator(auth)
        let lock = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: fake), method: .faceID,
                           promptsOnReturn: false, now: { clock.now })
        return (lock, fake)
    }

    /// Away for `seconds`, then back in front.
    static func away(_ lock: AppLock, _ seconds: TimeInterval, clock: Clock) {
        lock.phaseChanged(to: .inactive)
        lock.phaseChanged(to: .background)
        clock.now += seconds
        lock.phaseChanged(to: .inactive)
        lock.phaseChanged(to: .active)
    }

    @Test func offByDefault() {
        let lock = AppLock(defaults: Self.defaults(), gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), method: .faceID)
        #expect(!lock.enabled)
        #expect(!lock.isLocked)
        #expect(lock.delay == .oneMinute)
        Self.away(lock, 3600, clock: Clock())
        #expect(!lock.isLocked)
    }

    @Test func coldLaunchIsLockedWhenOn() async {
        let clock = Clock()
        let (lock, _) = await Self.onLock(delay: .fifteenMinutes, clock: clock)
        #expect(lock.isLocked)
    }

    @Test func locksAfterTheThresholdNotBefore() async {
        let clock = Clock()
        let (lock, _) = await Self.onLock(delay: .fiveMinutes, clock: clock)
        await lock.unlock()
        #expect(!lock.isLocked)
        Self.away(lock, 299, clock: clock)
        #expect(!lock.isLocked)
        Self.away(lock, 300, clock: clock)
        #expect(lock.isLocked)
    }

    @Test func immediatelyLocksOnEveryReturn() async {
        let clock = Clock()
        let (lock, _) = await Self.onLock(delay: .immediately, clock: clock)
        for _ in 0..<3 {
            await lock.unlock()
            #expect(!lock.isLocked)
            Self.away(lock, 0, clock: clock)
            #expect(lock.isLocked)
        }
    }

    @Test func controlCenterIsNotTimeAway() async {
        let clock = Clock()
        let (lock, _) = await Self.onLock(delay: .immediately, clock: clock)
        await lock.unlock()
        // Inactive and back, never in the background: covered, then not, and still open.
        lock.phaseChanged(to: .inactive)
        #expect(lock.covered && !lock.isLocked)
        clock.now += 600
        lock.phaseChanged(to: .active)
        #expect(!lock.covered && !lock.isLocked)
    }

    @Test func privacyCoverShowsWhetherOrNotTheLockIsOn() {
        let lock = AppLock(defaults: Self.defaults(), gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), method: .faceID)
        lock.phaseChanged(to: .active)
        #expect(!lock.showsOverlay)
        lock.phaseChanged(to: .inactive)
        #expect(lock.covered && lock.showsOverlay)
        lock.phaseChanged(to: .background)
        #expect(lock.covered)
        lock.phaseChanged(to: .active)
        #expect(!lock.showsOverlay)
    }

    @Test func togglingRequiresSuccessfulAuthentication() async {
        let approves = FakeAuthenticator(.approved)
        let lock = AppLock(defaults: Self.defaults(), gate: SensitiveGate(authenticator: approves), method: .faceID)
        #expect(await lock.setEnabled(true))
        #expect(lock.enabled && !lock.isLocked)
        #expect(approves.reasons == ["Turn on the GSAM lock"])
        #expect(await lock.setEnabled(false))
        #expect(!lock.enabled)
        #expect(approves.reasons.count == 2)

        for result in [DeviceAuthResult.cancelled, .failed, .unavailable] {
            let refuses = AppLock(defaults: Self.defaults(), gate: SensitiveGate(authenticator: FakeAuthenticator(result)), method: .passcode)
            #expect(await !refuses.setEnabled(true))
            #expect(!refuses.enabled)
        }

        let defaults = Self.defaults()
        defaults.set(true, forKey: AppLock.enabledKey)
        let staysOn = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: FakeAuthenticator(.cancelled)), method: .faceID)
        #expect(await !staysOn.setEnabled(false))
        #expect(staysOn.enabled && staysOn.isLocked)
    }

    @Test func settingIsKeptInUserDefaults() async {
        let defaults = Self.defaults()
        let lock = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), method: .faceID)
        await lock.setEnabled(true)
        lock.delay = .fifteenMinutes
        let again = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), method: .faceID)
        #expect(again.enabled && again.delay == .fifteenMinutes)
    }

    @Test func failedOrCancelledAuthenticationStaysLocked() async {
        for result in [DeviceAuthResult.cancelled, .failed] {
            let (lock, fake) = await Self.onLock(delay: .oneMinute, auth: result, clock: Clock())
            await lock.unlock()
            #expect(lock.isLocked)
            #expect(fake.reasons == ["Unlock GSAM"])
            #expect(!lock.authenticating)
        }
    }

    @Test func cancelledPromptDoesNotPromptAgain() async throws {
        let defaults = Self.defaults()
        defaults.set(true, forKey: AppLock.enabledKey)
        let fake = FakeAuthenticator(.cancelled)
        let lock = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: fake), method: .faceID)
        // Launch: asks once by itself.
        lock.phaseChanged(to: .active)
        // Wait for the prompt rather than a fixed pause: CI runners are slow.
        await eventually { !fake.reasons.isEmpty }
        #expect(fake.reasons.count == 1)
        // The Face ID sheet's own inactive and active: no cover, no second ask.
        lock.phaseChanged(to: .inactive)
        lock.phaseChanged(to: .active)
        // Deliberate fixed pause: long enough for a second prompt to show if one were asked.
        try await Task.sleep(for: .milliseconds(300))
        #expect(fake.reasons.count == 1)
        #expect(lock.isLocked && !lock.covered)
    }

    @Test func noCoverWhileAPromptIsUp() {
        let lock = AppLock(defaults: Self.defaults(), gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)), method: .faceID)
        SystemAuthenticator.showing += 1
        defer { SystemAuthenticator.showing -= 1 }
        lock.phaseChanged(to: .inactive)
        #expect(!lock.covered)
    }

    @Test func deepLinkDuringLockIsQueuedAndDeliveredAfterUnlock() async {
        let (lock, _) = await Self.onLock(delay: .oneMinute, clock: Clock())
        // Its own router: the shared one is the app's, and other suites use it.
        let router = NotificationRouter()
        router.pendingLink = .briefing
        #expect(lock.isLocked)
        #expect(router.takeLink(locked: lock.isLocked) == nil)
        #expect(router.pendingLink == .briefing)
        await lock.unlock()
        #expect(router.takeLink(locked: lock.isLocked) == .briefing)
        #expect(router.pendingLink == nil)
        #expect(router.takeLink(locked: lock.isLocked) == nil)
    }

    @Test func demoNeverTouchesLocalAuthentication() async {
        let before = SystemAuthenticator.contextsMade
        let lock = DemoMode(screen: .applock).makeAppLock()
        #expect(lock.gate.authenticator is DemoAuthenticator)
        #expect(lock.method == .faceID)
        #expect(lock.enabled && lock.isLocked)
        lock.phaseChanged(to: .active)
        await lock.unlock()
        #expect(!lock.isLocked)
        _ = DemoMode(screen: .applocksettings).makeAppLock()
        _ = DemoMode(screen: .today).makeAppLock()
        #expect(SystemAuthenticator.contextsMade == before)
    }
}
