import SwiftUI

/// Whether decoration that loops (the aurora, working rings, pulsing
/// symbols, typing dots) may move. It moves only while the app is in front
/// and neither Reduce Motion nor Low Power Mode is on; each view adds its
/// own "on screen". Set once at the root, so an idle phone draws no frames.
struct MotionState: Equatable {
    var active = true
    var reduceMotion = false
    var lowPower = false

    func allows(visible: Bool) -> Bool {
        visible && active && !reduceMotion && !lowPower
    }
}

extension EnvironmentValues {
    @Entry var motion = MotionState()
}

/// Low Power Mode, kept current.
@MainActor
@Observable
final class LowPower {
    static let shared = LowPower()
    private(set) var isOn = ProcessInfo.processInfo.isLowPowerModeEnabled

    private init() {
        NotificationCenter.default.addObserver(forName: .NSProcessInfoPowerStateDidChange, object: nil, queue: .main) { _ in
            Task { @MainActor in LowPower.shared.isOn = ProcessInfo.processInfo.isLowPowerModeEnabled }
        }
    }
}

extension View {
    /// Feeds `\.motion` from the scene, Reduce Motion and Low Power Mode.
    func gsMotionState() -> some View { modifier(MotionRoot()) }
}

private struct MotionRoot: ViewModifier {
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    func body(content: Content) -> some View {
        content.environment(\.motion, MotionState(active: phase == .active, reduceMotion: reduceMotion, lowPower: LowPower.shared.isOn))
    }
}

/// A `TimelineView` at `fps` that ticks only while on screen and `\.motion`
/// allows it; otherwise it holds its last frame.
struct MotionTimeline<Content: View>: View {
    let fps: Double
    @ViewBuilder let content: (Date) -> Content
    @Environment(\.motion) private var motion
    @State private var visible = false

    var body: some View {
        TimelineView(.animation(minimumInterval: 1 / fps, paused: !motion.allows(visible: visible))) { context in
            content(context.date)
        }
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }
}

/// One clock for every working ring and live pulse: ten working agents cost
/// one tick, not ten timers. It ticks only while one that may move is on
/// screen.
@MainActor
@Observable
final class RingClock {
    static let shared = RingClock()
    static let period: TimeInterval = 2.4
    /// 20 a second: the comet steps 7.5°, too soft to see.
    static let fps: Double = 20

    /// 0 ..< 1 around the ring.
    private(set) var turn = 0.0
    @ObservationIgnored private(set) var riders = 0
    @ObservationIgnored private var ticking: Task<Void, Never>?
    var isTicking: Bool { ticking != nil }

    func join() {
        riders += 1
        guard ticking == nil else { return }
        ticking = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(for: .seconds(1 / Self.fps))
            }
        }
    }

    func leave() {
        riders = max(0, riders - 1)
        guard riders == 0 else { return }
        ticking?.cancel()
        ticking = nil
    }

    func tick(now: Date = .now) {
        turn = now.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: Self.period) / Self.period
    }
}

extension View {
    /// Keeps `RingClock` ticking while this view may move.
    func ridesRingClock(_ moving: Bool) -> some View {
        task(id: moving) {
            guard moving else { return }
            RingClock.shared.join()
            while !Task.isCancelled { try? await Task.sleep(for: .seconds(3600)) }
            RingClock.shared.leave()
        }
    }

    /// A soft fade in and out, twice per ring turn, while `live`: the look of
    /// `.symbolEffect(.pulse)`, which redraws at the full frame rate, on the
    /// rings' 20-a-second clock instead.
    func livePulse(_ live: Bool) -> some View { modifier(LivePulse(live: live)) }
}

private struct LivePulse: ViewModifier {
    let live: Bool
    @Environment(\.motion) private var motion
    @State private var visible = false
    private let clock = RingClock.shared

    func body(content: Content) -> some View {
        let moving = live && motion.allows(visible: visible)
        content
            .opacity(moving ? 0.65 + 0.35 * cos(4 * .pi * clock.turn) : 1)
            .onAppear { visible = true }
            .onDisappear { visible = false }
            .ridesRingClock(moving)
    }
}
