import SwiftUI
import Testing
import UIKit
@testable import GSAM

@Suite struct ThemeTests {
    private func contrast(_ a: UInt32, _ b: UInt32) -> Double { Readable.contrast(a.parts, b.parts) }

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

    /// From black through every kind of colour to white.
    @Test func anyColourMakesAReadableTheme() {
        let steps: [UInt32] = [0, 0x33, 0x66, 0x99, 0xCC, 0xFF]
        for r in steps { for g in steps { for b in steps {
            let colour = r << 16 | g << 8 | b
            for dark in [false, true] {
                let shade = ThemeShade.own(colour, dark: dark), name = String(colour, radix: 16)
                for page in [shade.page, shade.today, shade.card, shade.muted] {
                    #expect(contrast(shade.ink, page) >= 7, "\(name)")
                    #expect(contrast(shade.soft, page) >= 4.5, "\(name)")
                    #expect(contrast(shade.accent, page) >= 4.5, "\(name)")
                }
                for light in [shade.glow.0, shade.glow.1, shade.vivid.0, shade.vivid.1] {
                    #expect(contrast(shade.ink, light) >= 7 && contrast(shade.soft, light) >= 4.5, "\(name)")
                }
                #expect(contrast(shade.onAccent, shade.accent) >= 4.5, "\(name)")
                #expect(contrast(0x121212, shade.mine) >= 7 && contrast(shade.ink, shade.theirs) >= 7, "\(name)")
                if let wash = shade.wash { #expect(contrast(shade.accent, wash) >= 4.5, "\(name)") }
                if let on = shade.switchOn { #expect(contrast(on, 0xFFFFFF) >= 1.8 && contrast(on, shade.card) >= 1.8, "\(name)") }
            }
        } } }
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

    /// Words stay readable on any photo, and a photo that suits the theme shows more.
    @Test(arguments: ThemeChoice.allCases) func aPhotoNeverHidesTheWords(_ theme: ThemeChoice) {
        #expect(abs(Readable.contrast(.zero, .one) - 21) < 0.01)
        for dark in [false, true] {
            let shade = theme.shade(dark: dark)
            let worst = Readable.veil(shade, over: (.zero, .one))
            #expect((0.5 ... 0.97).contains(worst), "Readable, and still a photo")
            let grey = SIMD3(repeating: dark ? 0.25 : 0.75)
            #expect(Readable.veil(shade, over: (grey, grey)) < worst)
        }
    }

    @MainActor @Test func aPhotoIsKeptShrunkAndRemoved() throws {
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString)/backdrop.jpg")
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let big = UIGraphicsImageRenderer(size: CGSize(width: 3000, height: 1500), format: format).pngData { context in
            UIColor.black.setFill(); context.fill(CGRect(x: 0, y: 0, width: 1500, height: 1500))
            UIColor.white.setFill(); context.fill(CGRect(x: 1500, y: 0, width: 1500, height: 1500))
        }
        let photo = BackdropPhoto(file: file)
        #expect(photo.image == nil)
        #expect(!photo.use(Data("not a picture".utf8)) && photo.image == nil)
        #expect(photo.use(big))
        #expect(photo.ends.dark.x < 0.05 && photo.ends.light.x > 0.95)
        let again = BackdropPhoto(file: file)
        #expect(try #require(again.image).size == CGSize(width: 2048, height: 1024))
        again.remove()
        #expect(again.image == nil && BackdropPhoto(file: file).image == nil)
    }

    /// The widgets cannot see the app's settings, so the app hands its theme over.
    @MainActor @Test func widgetsAreHandedTheTheme() {
        let before = (ThemeChoice.wear(ThemeChoice.shared), ThemeChoice.colour)
        defer { ThemeChoice.colour = before.1; WidgetBridge.publish(theme: before.0) }
        ThemeChoice.colour = 0x0A84FF
        for theme in [ThemeChoice.black, .own, .greatstone] {
            WidgetBridge.publish(theme: theme)
            #expect(ThemeChoice.shared == theme.worn)
        }
        WidgetBridge.publish(theme: .own)
        ThemeChoice.colour = 0
        #expect(ThemeChoice.wear(ThemeChoice.shared) == .own && ThemeChoice.colour == 0x0A84FF)
        #expect(ThemeChoice.wear("") == .greatstone && ThemeChoice.wear("plaid 12") == .greatstone)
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
