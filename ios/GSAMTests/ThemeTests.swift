import SwiftUI
import Testing
import UIKit
@testable import GSAM

@Suite struct ThemeTests {
    private func light(_ rgb: UInt32) -> Double {
        func part(_ shift: UInt32) -> Double {
            let v = Double(rgb >> shift & 0xFF) / 255
            return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * part(16) + 0.7152 * part(8) + 0.0722 * part(0)
    }

    private func contrast(_ a: UInt32, _ b: UInt32) -> Double {
        let (x, y) = (light(a), light(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    @Test(arguments: ThemeChoice.allCases) func everyThemeIsReadable(_ theme: ThemeChoice) {
        for shade in [theme.shade(dark: false), theme.shade(dark: true)] {
            for page in [shade.page, shade.today, shade.card, shade.muted] {
                #expect(contrast(shade.ink, page) >= 7)
                #expect(contrast(shade.soft, page) >= 4.5)
                #expect(contrast(shade.accent, page) >= 4.5)
            }
            #expect(contrast(shade.onAccent, shade.accent) >= 4.5)
            #expect(contrast(0x121212, shade.mine) >= 7, "Dark words on your own bubble")
            #expect(contrast(shade.ink, shade.theirs) >= 7)
            if let wash = shade.wash { #expect(contrast(shade.accent, wash) >= 4.5) }
        }
    }

    /// On the main actor, so its cases take turns: they all set the one current theme.
    @MainActor @Test(arguments: ThemeChoice.allCases) func statusWordsAreReadableInEveryTheme(_ theme: ThemeChoice) throws {
        let before = ThemeChoice.current
        defer { ThemeChoice.current = before }
        ThemeChoice.current = theme
        for dark in [false, true] {
            let shade = theme.shade(dark: dark), traits = UITraitCollection(userInterfaceStyle: dark ? .dark : .light)
            for colour in ["backlog", "todo", "in_progress", "in_review", "blocked", "done"].map(GS.status) + [GS.destructive, W.accent, W.soft, W.blocked, W.amber] {
                var (r, g, b): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
                UIColor(colour).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: nil)
                let rgb = UInt32((r * 255).rounded()) << 16 | UInt32((g * 255).rounded()) << 8 | UInt32((b * 255).rounded())
                #expect(contrast(rgb, shade.page) >= 4.5)
                #expect(contrast(rgb, shade.card) >= 4.5)
            }
        }
    }

    /// The widgets cannot see the app's settings, so the app hands its theme over.
    @MainActor @Test func widgetsAreHandedTheTheme() {
        let before = ThemeChoice.shared
        defer { WidgetBridge.publish(theme: before) }
        for theme in [ThemeChoice.black, .violet, .greatstone] {
            WidgetBridge.publish(theme: theme)
            #expect(ThemeChoice.shared == theme)
        }
    }

    /// Every line stays on its page, goes left to right, and moves too little
    /// between two frames to jump.
    @Test(arguments: [CGSize(width: 402, height: 874), CGSize(width: 1180, height: 820)]) func theSeaFlowsSmoothly(_ size: CGSize) {
        let now = TideSea.rows(size: size, time: 410_000_000), next = TideSea.rows(size: size, time: 410_000_000.025)
        #expect(now.count > 12 && now.count == next.count)
        #expect(now.contains { $0.points.contains { $0.heat > 0.3 } }, "Some water is lit")
        for (a, b) in zip(now, next) {
            #expect((0 ... 1).contains(a.fade))
            #expect(zip(a.points, a.points.dropFirst()).allSatisfy { $0.at.x < $1.at.x })
            #expect(a.points[0].at.x < 0 && a.points[48].at.x > size.width, "It reaches both sides")
            #expect(zip(a.points, b.points).allSatisfy { abs($0.at.y - $1.at.y) < 3 })
        }
    }

    @MainActor @Test func everyAppIconIsInTheApp() throws {
        let icons = try #require(Bundle.main.object(forInfoDictionaryKey: "CFBundleIcons") as? [String: Any])
        let others = try #require(icons["CFBundleAlternateIcons"] as? [String: Any])
        #expect(Set(others.keys) == Set(AppIconChoice.allCases.compactMap(\.alternateName)))
        #expect(UIApplication.shared.supportsAlternateIcons)
    }
}
