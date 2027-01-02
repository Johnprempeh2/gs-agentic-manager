import SwiftUI

/// What moves behind the pages. Tide is the sea of lines on the Greatstone
/// website; Meridian to Veil are the website's other studies.
enum BackdropChoice: String, CaseIterable, Identifiable, Sendable {
    case tide, photo, ripples, meridian, orbit, datum, ascent, bedrock, veil, plain

    static let key = "gsam.backdrop"
    static let stillKey = "gsam.backdropStill"

    var id: String { rawValue }
    var label: String { self == .photo ? "Your photo" : rawValue.capitalized }
    var moves: Bool { self != .plain && self != .photo }
}

/// The person's background, in their theme's colours. One settled picture under
/// Reduce Motion or "Keep it still"; held off screen, in the background and in
/// Low Power Mode.
struct Backdrop: View {
    /// 1 on a screen of its own; lower behind cards and text.
    var strength = 1.0
    /// Never moves: for a page people read word by word.
    var isHeld = false
    @AppStorage(BackdropChoice.key) private var choice = BackdropChoice.tide
    @AppStorage(BackdropChoice.stillKey) private var still = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Group {
            if choice == .plain {
                Color.clear
            } else if isHeld || still || reduceMotion || !choice.moves {
                BackdropPicture(choice: choice, time: nil, strength: strength)
            } else {
                MotionTimeline(fps: 20) { BackdropPicture(choice: choice, time: $0.timeIntervalSinceReferenceDate, strength: strength) }
            }
        }
        .ignoresSafeArea()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

extension View {
    /// Small text straight on the page: a soft patch of the page's colour behind it, so the background's lines fade out before they reach it.
    /// Not on a card, where there are no lines and the patch would show.
    func gsOffLines(_ on: Bool = true) -> some View {
        background { if on { RoundedRectangle(cornerRadius: 10, style: .continuous).fill(GS.background.opacity(0.62)).padding(-6).blur(radius: 6) } }
    }
}

/// One frame of a background; `nil` is the settled picture.
struct BackdropPicture: View {
    let choice: BackdropChoice
    let time: Double?
    var strength = 1.0
    /// A theme other than the person's, for the pictures in Settings.
    var theme: ThemeChoice?
    @Environment(\.gsTheme) private var current
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shade = theme?.shade(dark: scheme == .dark) ?? current.shade(dark: scheme == .dark)
        if choice == .photo { photo(shade) } else { drawing(shade) }
    }

    /// The picture under enough of the page to read on, and more behind cards.
    @ViewBuilder private func photo(_ shade: ThemeShade) -> some View {
        let own = BackdropPhoto.shared
        if let image = own.image {
            Color(rgb: shade.page)
                .overlay {
                    GeometryReader { space in
                        let here = space.frame(in: theme == nil ? .global : .local)
                        // One picture behind every pane of the window, not one in each.
                        let all = theme == nil ? Self.window ?? here : here
                        Image(uiImage: image).resizable().scaledToFill()
                            .frame(width: all.width, height: all.height)
                            .offset(x: all.minX - here.minX, y: all.minY - here.minY)
                            // What the page over it washes out.
                            .saturation(1.6)
                            .opacity((1 - Readable.veil(shade, over: own.ends)) * min(1, strength.squareRoot()))
                    }
                }
                .clipped()
        }
    }

    private static var window: CGRect? {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.bounds }.first
    }

    private func drawing(_ shade: ThemeShade) -> some View {
        Canvas { context, size in
            guard size.width > 1, size.height > 1 else { return }
            // By day the lines are darker than the page, and words sit on them: softer.
            BackdropPainter(size: size, time: time ?? 24, shade: shade, dark: scheme == .dark, strength: strength * (scheme == .dark ? 1 : 0.65))
                .paint(choice, still: time == nil, in: &context)
        }
    }
}

private struct BackdropPainter {
    let size: CGSize
    let time: Double
    let shade: ThemeShade
    let dark: Bool
    let strength: Double

    private var far: SIMD3<Double> { shade.far.parts }
    private var near: SIMD3<Double> { shade.near.parts }
    private var lit: SIMD3<Double> { shade.lit.parts }

    func paint(_ choice: BackdropChoice, still: Bool, in context: inout GraphicsContext) {
        switch choice {
        case .tide: tide(&context)
        case .ripples: ripples(&context, still: still)
        case .meridian: meridian(&context)
        case .orbit: orbit(&context)
        case .datum: datum(&context)
        case .ascent: ascent(&context)
        case .bedrock: bedrock(&context)
        case .veil: veil(&context)
        case .plain, .photo: break
        }
    }

    /// The website's landing: rows of lines on a slow sea, seen from above, lit
    /// where a swell crests.
    private func tide(_ context: inout GraphicsContext) {
        for row in TideSea.rows(size: size, time: time * 0.5) {
            var line = Path()
            line.addLines(row.points.map(\.at))
            guard let first = row.points.first?.at.x, let last = row.points.last?.at.x, last > first else { continue }
            func stops(_ opacity: (TideSea.Point) -> Double) -> Gradient {
                Gradient(stops: row.points.enumerated().filter { $0.offset % 3 == 0 || $0.offset == row.points.count - 1 }.map { _, point in
                    let base = far + (near - far) * (0.25 + 0.75 * point.light)
                    return .init(color: Color(base + (lit - base) * point.heat).opacity(min(1, opacity(point) * row.fade * strength)),
                                 location: (point.at.x - first) / (last - first))
                })
            }
            let from = CGPoint(x: first, y: 0), to = CGPoint(x: last, y: 0)
            if row.points.contains(where: { $0.heat > 0.12 }) {
                context.stroke(line, with: .linearGradient(stops { 0.2 * $0.heat }, startPoint: from, endPoint: to), lineWidth: 7)
            }
            context.stroke(line, with: .linearGradient(stops { 0.24 + 0.5 * $0.light + 0.35 * $0.heat }, startPoint: from, endPoint: to), lineWidth: 1.1)
        }
    }

    /// Arcs flow outward from beyond the lower left corner, never back, and a
    /// lit crest ("now") sweeps through them.
    private func ripples(_ context: inout GraphicsContext, still: Bool) {
        let reach = hypot(size.width, size.height) * 1.2
        let centre = CGPoint(x: size.width * 0.03, y: size.height * 1.07)
        for arc in TideField.arcs(at: still ? nil : time) {
            let path = Path(circle: centre, radius: arc.reach * reach)
            let base = far + (near - far) * (0.35 + 0.65 * arc.reach)
            let colour = Color(base + (lit - base) * arc.crest)
            if arc.crest > 0.2 {
                context.stroke(path, with: .color(colour.opacity(arc.opacity * arc.crest * 0.22 * strength)), lineWidth: 9)
            }
            context.stroke(path, with: .color(colour.opacity(arc.opacity * strength)), lineWidth: 0.85 + arc.crest * 1.7)
        }
    }

    /// Level survey lines that sway together, one of them lit.
    private func meridian(_ context: inout GraphicsContext) {
        let count = max(9, Int(size.height / 46))
        for i in 0 ..< count {
            let n = Double(i), middle = i == count / 3
            let y = (n + 0.5) * size.height / Double(count)
            let line = wave(step: 12) { y + sin($0 / max(size.width, 390) * 9 + n * 0.65 + time * 0.22) * (12 + 5 * sin(n)) }
            context.stroke(line, with: .color(Color(middle ? lit : near).opacity((middle ? 0.6 : 0.34) * strength)), lineWidth: middle ? 1.6 : 1.1)
        }
    }

    /// Four slow orbits, each with a comet.
    private func orbit(_ context: inout GraphicsContext) {
        let w = min(size.width, size.height * 0.62), centre = CGPoint(x: size.width * 0.56, y: size.height * 0.4)
        for i in 0 ..< 4 {
            let n = Double(i), rx = w * (0.34 + n * 0.17), ry = w * (0.21 + n * 0.13)
            var turned = context
            turned.translateBy(x: centre.x, y: centre.y)
            turned.rotate(by: .radians(-0.4 + n * 0.18))
            turned.stroke(Path(ellipseIn: CGRect(x: -rx, y: -ry, width: rx * 2, height: ry * 2)), with: .color(Color(near).opacity(0.34 * strength)), lineWidth: 1.2)
            let head = time / (34 + n * 14) * 2 * .pi + n * 1.7
            for j in 0 ..< 24 {
                let a = head - Double(j) * 0.04, tail = pow(1 - Double(j) / 24, 2)
                turned.fill(Path(circle: CGPoint(x: cos(a) * rx, y: sin(a) * ry), radius: 1 + tail * 1.8),
                            with: .color(Color(near + (lit - near) * tail).opacity(tail * 0.9 * strength)))
            }
        }
    }

    /// A grid of points with a band of light crossing it.
    private func datum(_ context: inout GraphicsContext) {
        let gap = 28.0, span = max(size.width, size.height)
        let front = (time * 0.06).truncatingRemainder(dividingBy: 1.9) - 0.75
        var quiet = Path()
        for y in stride(from: gap / 2, to: size.height, by: gap) {
            for x in stride(from: gap / 2, to: size.width, by: gap) {
                let crest = exp(-pow(((x * 0.82 - y * 0.57) / span - front) / 0.15, 2) / 2)
                if crest < 0.06 {
                    quiet.addPath(Path(circle: CGPoint(x: x, y: y), radius: 1.1))
                } else {
                    context.fill(Path(circle: CGPoint(x: x, y: y), radius: 1.1 + crest * 1.3),
                                 with: .color(Color(near + (lit - near) * crest).opacity((0.34 + 0.5 * crest) * strength)))
                }
            }
        }
        context.fill(quiet, with: .color(Color(near).opacity(0.34 * strength)))
    }

    /// Specks of light rising.
    private func ascent(_ context: inout GraphicsContext) {
        let count = max(70, Int(size.width * size.height / 4_500))
        for i in 0 ..< count {
            let pace = 5 + unit(i, 3) * 14, bright = unit(i, 4)
            let y = (unit(i, 2) * size.height - time * pace).truncatingRemainder(dividingBy: size.height)
            let at = CGPoint(x: unit(i, 1) * size.width + sin(time * 0.3 + Double(i)) * 5, y: y < 0 ? y + size.height : y)
            // Fades in at the bottom and out at the top, so nothing pops.
            let edge = min(1, at.y / 90) * min(1, (size.height - at.y) / 90)
            context.fill(Path(circle: at, radius: 0.9 + unit(i, 5) * 1.8),
                         with: .color(Color(bright > 0.8 ? lit : near).opacity((0.2 + 0.55 * bright) * edge * strength)))
        }
    }

    /// Broad strata, settling.
    private func bedrock(_ context: inout GraphicsContext) {
        let count = max(9, Int(size.height / 62))
        for i in 0 ..< count {
            let n = Double(i), y = (n + 0.5) * size.height / Double(count) + sin(time * (0.08 + unit(i, 3) * 0.1) + n) * 10
            let line = wave(step: 20) { y + sin($0 / max(size.width, 390) * 8 + time * 0.09 + n) * (5 + unit(i, 5) * 14) }
            context.stroke(line, with: .color(Color(near).opacity((0.08 + unit(i, 8) * 0.14) * strength)),
                           style: StrokeStyle(lineWidth: 5 + unit(i, 2) * 26, lineCap: .round, lineJoin: .round))
        }
    }

    /// Soft pools of light that drift through each other.
    private func veil(_ context: inout GraphicsContext) {
        for i in 0 ..< 7 {
            let n = Double(i), radius = max(size.width, size.height) * (0.2 + unit(i, 3) * 0.18)
            let at = CGPoint(x: size.width * (0.1 + unit(i, 1) * 0.8) + sin(time * 0.12 + n) * 46,
                             y: size.height * (0.05 + unit(i, 2) * 0.9) + cos(time * 0.1 + n) * 46)
            let colour = Color(i % 3 == 0 ? lit : near)
            context.fill(Path(circle: at, radius: radius),
                         with: .radialGradient(Gradient(colors: [colour.opacity((dark ? 0.17 : 0.2) * strength), colour.opacity(0)]), center: at, startRadius: 0, endRadius: radius))
        }
    }

    private func wave(step: Double, _ y: (Double) -> Double) -> Path {
        var path = Path()
        path.addLines(stride(from: -step, through: size.width + step, by: step).map { CGPoint(x: $0, y: y($0)) })
        return path
    }

    /// The same scatter every time: 0 ..< 1 for a mark and a property of it.
    private func unit(_ i: Int, _ salt: Double) -> Double {
        abs((sin(Double(i) * 12.9898 + salt * 78.233) * 43758.5453).truncatingRemainder(dividingBy: 1))
    }
}

/// The website's sea (its `tide-gl.js`), worked out line by line: the same
/// swells, the same camera and light.
enum TideSea {
    struct Point: Equatable {
        var at: CGPoint
        /// 0 in shade, 1 facing the light.
        var light: Double
        /// 1 on a crest.
        var heat: Double
    }

    struct Row: Equatable {
        var points: [Point]
        /// Fainter far away and where the lines crowd together.
        var fade: Double
    }

    static func rows(size: CGSize, time t: Double) -> [Row] {
        let narrow = size.width / size.height < 1.2
        let eye = SIMD3(0, narrow ? 5.4 : 4.6, narrow ? 5.2 : 6.2)
        let ahead = normalised(SIMD3(narrow ? 0.4 : 0.6, narrow ? -0.8 : -1.2, -4) - eye)
        let right = normalised(SIMD3(-ahead.z, 0, ahead.x))
        let up = SIMD3(right.y * ahead.z - right.z * ahead.y, right.z * ahead.x - right.x * ahead.z, right.x * ahead.y - right.y * ahead.x)
        let zoom = size.height / 2 / tan((narrow ? 60 : 44) * .pi / 360)
        let perUnit = narrow ? 1.5 : 2.4

        func screen(_ p: SIMD3<Double>) -> (CGPoint, depth: Double) {
            let d = p - eye, depth = dot(d, ahead)
            return (CGPoint(x: size.width / 2 + dot(d, right) / depth * zoom, y: size.height / 2 - dot(d, up) / depth * zoom), depth)
        }

        return stride(from: 4 * perUnit, through: -24 * perUnit, by: -1).compactMap { step in
            let z = step / perUnit
            let (middle, depth) = screen(SIMD3(0, 0, z))
            guard depth > 0.8 else { return nil }
            // How far apart the lines are here, in points.
            let gap = abs(screen(SIMD3(0, 0, z - 1 / perUnit)).0.y - middle.y)
            let fade = smooth(30, 9, depth) * smooth(0.6, 2.2, depth) * (1 - smooth(0.22, 0.5, 1 / max(2 * gap, 0.01)))
            guard fade > 0.02 else { return nil }
            // Only the water in view, and a little past each side.
            let half = size.width / 2 / zoom * depth * 1.25 + 0.6
            return Row(points: (0 ... 48).map { i in
                let x = (Double(i) / 24 - 1) * half
                let a = 0.42 * x + 0.22 * z + 0.32 * t, b = 0.85 * x - 0.48 * z - 0.41 * t, c = 1.9 * x + 1.25 * z + 0.63 * t
                let height = 0.26 * sin(a) + 0.15 * sin(b) + 0.06 * sin(c)
                let slope = SIMD3(-(0.26 * 0.42 * cos(a) + 0.15 * 0.85 * cos(b) + 0.06 * 1.9 * cos(c)), 1,
                                  -(0.26 * 0.22 * cos(a) - 0.15 * 0.48 * cos(b) + 0.06 * 1.25 * cos(c)))
                return Point(at: screen(SIMD3(x, height, z)).0,
                             light: min(1, max(0, dot(normalised(slope), SIMD3(-0.458, 0.814, 0.356)))),
                             heat: smooth(0.12, 0.42, height) * 0.62)
            }, fade: fade)
        }
    }

    private static func dot(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { (a * b).sum() }
    private static func normalised(_ v: SIMD3<Double>) -> SIMD3<Double> { v / dot(v, v).squareRoot() }
    private static func smooth(_ from: Double, _ to: Double, _ x: Double) -> Double {
        let t = min(1, max(0, (x - from) / (to - from)))
        return t * t * (3 - 2 * t)
    }
}

private extension Color {
    init(_ parts: SIMD3<Double>) { self.init(red: parts.x, green: parts.y, blue: parts.z) }
}

private extension Path {
    init(circle centre: CGPoint, radius: Double) {
        self.init(ellipseIn: CGRect(x: centre.x - radius, y: centre.y - radius, width: radius * 2, height: radius * 2))
    }
}
