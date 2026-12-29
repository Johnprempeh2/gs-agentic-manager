import Foundation

/// The Ripples background (`Backdrop`), the website's first tide: where each
/// arc is, and how bright, at a moment.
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
