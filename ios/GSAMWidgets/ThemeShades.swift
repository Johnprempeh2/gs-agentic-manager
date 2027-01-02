import SwiftUI
import UIKit

// The themes' colours, for the app, its widgets and its share sheet (see the
// GSAMWidgets folder's membership exceptions).

/// The colours of the app, all from the Greatstone brand guide. The Greatstone
/// mark stays in every one, drawn in that theme's accent. Every pair of words
/// and page is held to a readable contrast by `ThemeTests`.
enum ThemeChoice: String, CaseIterable, Identifiable, Sendable {
    case greatstone, mono, black, offWhite, charcoal, emerald, teal, violet, own

    static let key = "gsam.theme"
    /// What every colour resolves to. The app keeps it to the person's choice
    /// (`gsTheme()`); an extension reads what the app handed over (`readShared()`).
    nonisolated(unsafe) static var current = isExtension ? wear(shared)
        : ThemeChoice(rawValue: UserDefaults.standard.string(forKey: key) ?? "") ?? .greatstone

    /// The app's choice in the Keychain group it shares with its extensions,
    /// which cannot see its settings.
    static let service = "com.greatstone.gsam.theme"
    static var shared: String { SharedKeychain.read(service).map { String(decoding: $0, as: UTF8.self) } ?? "" }

    /// What the app hands over: "teal", or "own 2F6FED" with the person's colour.
    var worn: String { self == .own ? "own " + String(Self.colour, radix: 16) : rawValue }

    /// The theme in those words, its colour put on.
    static func wear(_ worn: String) -> ThemeChoice {
        let parts = worn.split(separator: " ")
        if parts.count == 2, let colour = UInt32(parts[1], radix: 16) { self.colour = colour }
        return parts.first.flatMap { ThemeChoice(rawValue: String($0)) } ?? .greatstone
    }

    /// The person's colour, which the whole `own` theme is worked out from.
    static let colourKey = "gsam.themeColour"
    static let firstColour: UInt32 = 0x2F6FED
    nonisolated(unsafe) static var colour = firstColour {
        didSet { if colour != oldValue { ownShades = (.own(colour, dark: false), .own(colour, dark: true)) } }
    }
    nonisolated(unsafe) private static var ownShades = (day: ThemeShade.own(firstColour, dark: false), night: ThemeShade.own(firstColour, dark: true))

    private static let isExtension = Bundle.main.bundlePath.hasSuffix(".appex")

    /// Each time a widget draws: it may live on after the person changes theme.
    static func readShared() {
        if isExtension { current = wear(shared) }
    }

    var id: String { rawValue }

    var label: String {
        switch self {
        case .offWhite: "Off-white"
        case .own: "Your colour"
        default: rawValue.capitalized
        }
    }

    /// A theme that is one look all day, whatever Light and dark says.
    var fixed: ColorScheme? {
        switch self {
        case .black, .charcoal, .emerald: .dark
        case .offWhite: .light
        case .greatstone, .mono, .teal, .violet, .own: nil
        }
    }

    /// One look's colours. A few screens are always dark (the live team map, the
    /// week's recap), so every theme answers for both.
    func shade(dark: Bool) -> ThemeShade {
        switch self {
        case .greatstone: dark ? .greatstoneNight : .greatstoneDay
        case .mono, .black, .offWhite: dark ? .black : .offWhite
        case .charcoal: dark ? .charcoal : .greatstoneDay
        case .emerald: dark ? .emerald : .greatstoneDay
        case .teal: dark ? .tealNight : .tealDay
        case .violet: dark ? .violetNight : .violetDay
        case .own: dark ? Self.ownShades.night : Self.ownShades.day
        }
    }
}

struct ThemeShade: Sendable {
    /// Today's page, a touch brighter or deeper than `page`.
    var page, today, card, muted, ink, soft, accent, onAccent: UInt32
    /// Your own chat bubble (dark words on it), and theirs at night.
    var mine, theirs: UInt32
    /// `nil` at night: a hairline of white, and a tenth of the accent.
    var border, wash: UInt32?
    /// The light at the top of a page, and Today's stronger one.
    var glow, vivid: (UInt32, UInt32)
    var vividPale: UInt32
    /// A background's lines: far, near, and lit.
    var far, near, lit: UInt32
    /// Lighter status words, for a page too light for the usual night ones.
    var brightStatus = false
    /// A switch that is on, where the accent is too close to its white knob.
    var switchOn: UInt32?

    static let greatstoneDay = ThemeShade(
        page: 0xE9EDE3, today: 0xF6FAEF, card: 0xFFFFFF, muted: 0xE4E8DE, ink: 0x121512, soft: 0x4F5750, accent: 0x1B5039, onAccent: 0xF5F7F2,
        mine: 0xC8FF00, theirs: 0xFFFFFF, border: 0xDADFD3, wash: 0xF1FEC4,
        glow: (0xCCEDD1, 0xE6FCB3), vivid: (0xADF2C9, 0xDBFF7A), vividPale: 0xE6FADB,
        far: 0x056B4A, near: 0x089461, lit: 0x6BBD00)
    static let greatstoneNight = ThemeShade(
        page: 0x121212, today: 0x080F0B, card: 0x161816, muted: 0x1E211E, ink: 0xF5F5F5, soft: 0xB4B9B3, accent: 0xC8FF00, onAccent: 0x0E1611,
        mine: 0xA9D400, theirs: 0x222824,
        glow: (0x0D3324, 0x173D17), vivid: (0x05261A, 0x0F2B0F), vividPale: 0x081711,
        far: 0x22543E, near: 0x3A8C64, lit: 0xC8FF00)
    static let black = ThemeShade(
        page: 0x0B0B0B, today: 0x080808, card: 0x151515, muted: 0x202020, ink: 0xF5F5F2, soft: 0xB4B4AF, accent: 0xF2F0E8, onAccent: 0x121212,
        mine: 0xE6E4DB, theirs: 0x262624,
        glow: (0x1D1D1C, 0x272725), vivid: (0x171716, 0x20201E), vividPale: 0x0E0E0D,
        far: 0x4B4B48, near: 0x83837E, lit: 0xF5F5F2, switchOn: 0xA9D400)
    static let offWhite = ThemeShade(
        page: 0xF3F0E8, today: 0xF8F6F0, card: 0xFFFFFF, muted: 0xE9E5DA, ink: 0x14140F, soft: 0x57544B, accent: 0x1A1A17, onAccent: 0xF8F6F0,
        mine: 0xDBD4C3, theirs: 0xFFFFFF, border: 0xDFD9CB, wash: 0xEAE4D5,
        glow: (0xE8E0CE, 0xFBF9F3), vivid: (0xE6DDC9, 0xFFFDF7), vividPale: 0xF1ECDF,
        far: 0x8C8573, near: 0x6B6556, lit: 0x1A1A17)
    static let charcoal = ThemeShade(
        page: 0x252525, today: 0x222222, card: 0x2F2F2F, muted: 0x3A3A3A, ink: 0xF5F5F5, soft: 0xBDBDBD, accent: 0xC8FF00, onAccent: 0x0E1611,
        mine: 0xA9D400, theirs: 0x404040,
        glow: (0x363B32, 0x414A2B), vivid: (0x31362E, 0x3B4427), vividPale: 0x292B27,
        far: 0x5C7066, near: 0x7FA08F, lit: 0xC8FF00, brightStatus: true)
    static let emerald = ThemeShade(
        page: 0x0C241A, today: 0x0A2017, card: 0x123024, muted: 0x1A3D2E, ink: 0xF2F7F1, soft: 0xB6C7BB, accent: 0xC8FF00, onAccent: 0x0E1611,
        mine: 0xA9D400, theirs: 0x1F4635,
        glow: (0x14503A, 0x2A5E22), vivid: (0x11472F, 0x24541D), vividPale: 0x0E2E20,
        far: 0x2B7A57, near: 0x46A97B, lit: 0xC8FF00, brightStatus: true)
    static let tealDay = ThemeShade(
        page: 0xE3EDEB, today: 0xF0F8F7, card: 0xFFFFFF, muted: 0xDBE7E5, ink: 0x0F1716, soft: 0x485655, accent: 0x0E6E68, onAccent: 0xF2FAF9,
        mine: 0x8BE6DF, theirs: 0xFFFFFF, border: 0xCFDCDA, wash: 0xD3F4F1,
        glow: (0xBDE9E4, 0xD6F6EE), vivid: (0xA2E9E2, 0xC9F7EA), vividPale: 0xE2F6F3,
        far: 0x0E6E68, near: 0x17A097, lit: 0x00B8A6)
    static let tealNight = ThemeShade(
        page: 0x0F1414, today: 0x081110, card: 0x141B1B, muted: 0x1C2625, ink: 0xF3F6F6, soft: 0xB0BCBB, accent: 0x4ECDC4, onAccent: 0x06201E,
        mine: 0x4ECDC4, theirs: 0x1F2C2B,
        glow: (0x0B3735, 0x0F4A45), vivid: (0x072A28, 0x0B3936), vividPale: 0x091A19,
        far: 0x1D5A56, near: 0x35958E, lit: 0x8FF5EC)
    static let violetDay = ThemeShade(
        page: 0xECE9F3, today: 0xF5F2FB, card: 0xFFFFFF, muted: 0xE3DFEC, ink: 0x141218, soft: 0x544F5E, accent: 0x5B3FB0, onAccent: 0xF8F6FD,
        mine: 0xCBB8FF, theirs: 0xFFFFFF, border: 0xD8D2E5, wash: 0xEAE2FF,
        glow: (0xDACDFB, 0xEBE2FF), vivid: (0xCDBBFF, 0xE8DCFF), vividPale: 0xEDE6FC,
        far: 0x5B3FB0, near: 0x8469D8, lit: 0x9A4DFF)
    static let violetNight = ThemeShade(
        page: 0x121017, today: 0x0C0A12, card: 0x18151F, muted: 0x221E2C, ink: 0xF5F4F8, soft: 0xB8B3C4, accent: 0xB197FC, onAccent: 0x170F2E,
        mine: 0xB197FC, theirs: 0x292434,
        glow: (0x281C4A, 0x35255F), vivid: (0x1D1438, 0x281B4A), vividPale: 0x120E1C,
        far: 0x43357A, near: 0x7560C0, lit: 0xDCCFFF)
}

extension ThemeShade {
    /// A whole theme from one colour: pages with a breath of it, and an accent
    /// moved darker by day or lighter at night until every word can be read.
    static func own(_ rgb: UInt32, dark: Bool) -> ThemeShade {
        let colour = rgb.parts, black = SIMD3<Double>.zero, white = SIMD3<Double>.one
        func mix(_ a: SIMD3<Double>, _ b: SIMD3<Double>, _ share: Double) -> SIMD3<Double> { a + (b - a) * share }
        /// `colour`, moved towards `end` until `isFine`, as the screen will round it.
        func moved(to end: SIMD3<Double>, until isFine: (SIMD3<Double>) -> Bool) -> SIMD3<Double> {
            stride(from: 0, to: 1, by: 0.02).lazy.map { mix(colour, end, $0).rgb.parts }.first(where: isFine) ?? end
        }
        // Black, white and greys go further: a mid-grey button looks switched off.
        let hue: Double = colour.max() - colour.min()
        let clear: Double = hue < 0.1 ? 10 : 4.6
        func grey(_ level: Double) -> SIMD3<Double> { .init(repeating: level) }
        let mine = moved(to: white) { Readable.contrast($0, UInt32(0x121212).parts) >= 7 }
        if dark {
            let page = mix(grey(0.06), colour, 0.05), muted = mix(grey(0.125), colour, 0.08)
            let accent = moved(to: white) { Readable.contrast($0, muted) >= clear }
            // The light at the top: never so bright that quiet words fade on it.
            let glow = moved(to: black) { Readable.light($0) <= 0.2 }
            return ThemeShade(
                page: page.rgb, today: mix(grey(0.04), colour, 0.04).rgb, card: mix(grey(0.085), colour, 0.06).rgb, muted: muted.rgb,
                ink: 0xF5F5F5, soft: 0xB9B9B9, accent: accent.rgb, onAccent: 0x101010, mine: mine.rgb, theirs: mix(grey(0.15), colour, 0.1).rgb,
                glow: (mix(page, glow, 0.28).rgb, mix(page, glow, 0.38).rgb), vivid: (mix(page, glow, 0.2).rgb, mix(page, glow, 0.28).rgb),
                vividPale: mix(page, glow, 0.08).rgb,
                far: mix(accent, page, 0.65).rgb, near: mix(accent, page, 0.35).rgb, lit: mix(accent, white, 0.25).rgb,
                brightStatus: true, switchOn: mix(accent, black, 0.35).rgb)
        }
        let page = mix(white, colour, 0.06), muted = mix(white, colour, 0.12), wash = mix(white, colour, 0.14)
        let accent = moved(to: black) { colour in [page, muted, wash].allSatisfy { Readable.contrast(colour, $0) >= clear } }
        let glow = moved(to: white) { Readable.light($0) >= 0.35 }
        return ThemeShade(
            page: page.rgb, today: mix(white, colour, 0.03).rgb, card: 0xFFFFFF, muted: muted.rgb,
            ink: 0x141414, soft: 0x4C4C4C, accent: accent.rgb, onAccent: 0xFFFFFF, mine: mine.rgb, theirs: 0xFFFFFF,
            border: mix(white, accent, 0.18).rgb, wash: wash.rgb,
            glow: (mix(white, glow, 0.36).rgb, mix(white, glow, 0.2).rgb), vivid: (mix(white, glow, 0.5).rgb, mix(white, glow, 0.3).rgb),
            vividPale: mix(white, glow, 0.14).rgb,
            far: accent.rgb, near: mix(accent, white, 0.2).rgb, lit: mix(accent, colour, 0.5).rgb)
    }
}

/// Contrast as the accessibility guidelines count it.
enum Readable {
    static func light(_ colour: SIMD3<Double>) -> Double {
        func part(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        return 0.2126 * part(colour.x) + 0.7152 * part(colour.y) + 0.0722 * part(colour.z)
    }

    static func contrast(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
        let (x, y) = (light(a), light(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }
}

extension UInt32 {
    /// A colour's red, green and blue, 0 to 1.
    var parts: SIMD3<Double> {
        let red = Double(self >> 16 & 0xFF), green = Double(self >> 8 & 0xFF), blue = Double(self & 0xFF)
        return SIMD3<Double>(red, green, blue) / 255
    }
}

extension SIMD3<Double> {
    var rgb: UInt32 {
        let whole = (clamped(lowerBound: .zero, upperBound: .one) * 255).rounded(.toNearestOrAwayFromZero)
        let red = UInt32(whole.x), green = UInt32(whole.y), blue = UInt32(whole.z)
        return red << 16 | green << 8 | blue
    }
}

extension Color {
    init(rgb: UInt32) { self.init(uiColor: UIColor(rgb: rgb)) }
}

extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}
