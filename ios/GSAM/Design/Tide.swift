import SwiftUI

/// The Greatstone tide: the brand's wave of time. Emerald arcs flow outward
/// from beyond the lower left corner, never back, and a lime crest ("now")
/// sweeps through them. The website's `greatstone-tide`, drawn natively.
/// One settled picture under Reduce Motion; held off screen, in the
/// background and in Low Power Mode.
struct TideWaves: View {
    /// 1 on a screen of its own; lower behind cards and text.
    var strength = 1.0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        MotionTimeline(fps: 20) { date in
            Canvas { context, size in
                let reach = hypot(size.width, size.height) * 1.2
                let centre = CGPoint(x: size.width * 0.03, y: size.height * 1.07)
                for arc in TideField.arcs(at: reduceMotion ? nil : date.timeIntervalSinceReferenceDate) {
                    let radius = arc.reach * reach
                    let path = Path(ellipseIn: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2))
                    let colour = Self.colour(arc, dark: scheme == .dark)
                    if arc.crest > 0.2 {
                        context.stroke(path, with: .color(colour.opacity(arc.opacity * arc.crest * 0.22 * strength)), lineWidth: 9)
                    }
                    context.stroke(path, with: .color(colour.opacity(arc.opacity * strength)), lineWidth: 0.85 + arc.crest * 1.7)
                }
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private static func colour(_ arc: TideField.Arc, dark: Bool) -> Color {
        let deep: SIMD3<Double> = dark ? [0.13, 0.33, 0.24] : [0.02, 0.42, 0.29]
        let emerald: SIMD3<Double> = dark ? [0.23, 0.55, 0.39] : [0.03, 0.58, 0.38]
        // Lime itself disappears on the light page, so its crest is a leaf green.
        let lime: SIMD3<Double> = dark ? [0.784, 1, 0] : [0.42, 0.74, 0]
        let base = deep + (emerald - deep) * (0.35 + 0.65 * arc.reach)
        let c = base + (lime - base) * arc.crest
        return Color(red: c.x, green: c.y, blue: c.z)
    }
}

/// Where each arc is, and how bright, at a moment.
enum TideField {
    struct Arc: Equatable {
        /// 0 at the corner, 1 at the far rim.
        var reach: Double
        /// 0 for plain emerald, 1 on the crest.
        var crest: Double
        var opacity: Double
    }

    static let count = 40
    /// Arc spacings a second.
    static let flow = 0.16
    /// Crossings of the field a second.
    static let crestSpeed = 0.07
    static let crestWidth = 0.06

    /// `nil` is the still picture.
    static func arcs(at time: Double?) -> [Arc] {
        let n = Double(count)
        let moved = time.map { $0 * flow } ?? 4
        let phase = time.map { $0 * crestSpeed } ?? 0.25
        // From just inside the corner to just past the rim, so a new crest
        // glides in instead of switching on.
        let fronts = [phase, phase + 0.5].map { $0.truncatingRemainder(dividingBy: 1) * (1 + 2 * crestWidth) - crestWidth }
        return (0 ..< count).compactMap { i in
            let reach = (Double(i) + moved).truncatingRemainder(dividingBy: n) / n
            // Fades in at the corner and out at the rim, so nothing pops.
            let edge = min(1, reach / 0.05) * min(1, (1 - reach) / 0.2)
            guard edge > 0.012 else { return nil }
            let crest = max(0, 1 - min(abs(reach - fronts[0]), abs(reach - fronts[1])) / crestWidth) * 0.88
            return Arc(reach: reach, crest: crest, opacity: edge * (0.15 + 0.6 * crest + 0.09 * (1 - reach)))
        }
    }
}
