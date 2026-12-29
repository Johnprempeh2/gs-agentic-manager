import SwiftUI

/// Liquid Glass on iOS 26 and later; a frosted material before. Glass is for
/// floating controls, hero tiles and Today's cards, never chat bubbles.
extension View {
    func gsGlass(cornerRadius: CGFloat = 22, tint: Color? = nil, interactive: Bool = false) -> some View {
        gsGlass(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous), tint: tint, interactive: interactive)
    }

    /// Glass in any shape: `.gsGlass(Capsule())` for pickers and pills.
    @ViewBuilder
    func gsGlass<S: InsettableShape>(_ shape: S, tint: Color? = nil, interactive: Bool = false) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            glassEffect(Glass.regular.tint(tint).interactive(interactive), in: shape)
        } else {
            background(.ultraThinMaterial, in: shape)
                .overlay(shape.strokeBorder(GS.border))
        }
        #else
        background(.ultraThinMaterial, in: shape)
            .overlay(shape.strokeBorder(GS.border))
        #endif
    }

    /// A card on Today: clear Liquid Glass, so the wave shows through it.
    func gsClearCard(cornerRadius: CGFloat = GS.Radius.card, tint: Color? = nil, stroke: Color = GS.border, interactive: Bool = false) -> some View {
        modifier(ClearCard(shape: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous), tint: tint, stroke: stroke, interactive: interactive))
    }

    /// Keeps a bar a page draws itself clear of the window buttons on iPad.
    @ViewBuilder
    func gsClearsWindowButtons() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            containerCornerOffset(.leading, sizeToFit: true)
        } else {
            self
        }
        #else
        self
        #endif
    }

    /// The tab bar shrinks while reading, and grows back on scroll up.
    @ViewBuilder
    func gsMinimizesTabBar() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            tabBarMinimizeBehavior(.onScrollDown)
        } else {
            self
        }
        #else
        self
        #endif
    }
}

/// Regular glass blurs the wave's thin lines away; clear glass bends them. A
/// veil of the card colour keeps the words readable over a passing crest.
/// Solid under Reduce Transparency or Increase Contrast.
private struct ClearCard: ViewModifier {
    let shape: RoundedRectangle
    let tint: Color?
    let stroke: Color
    let interactive: Bool
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        if reduceTransparency || contrast == .increased {
            content.background(shape.fill(GS.card)).overlay(shape.strokeBorder(stroke))
        } else {
            glass(content.background(shape.fill(tint ?? .clear)).background(shape.fill(GS.card.opacity(scheme == .dark ? 0.25 : 0.28))))
                .overlay(shape.strokeBorder(stroke))
        }
    }

    @ViewBuilder
    private func glass(_ content: some View) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            content.glassEffect(Glass.clear.interactive(interactive), in: shape)
        } else {
            content
        }
        #else
        content
        #endif
    }
}

/// The slow light behind the pages, in the theme's colours: the website's hero
/// light, alive. Still when Reduce Motion is on or the background is kept still,
/// the plain page colour under the Plain background; held while off screen, in the
/// background or in Low Power Mode. 10 frames a second: it drifts too
/// slowly for more to show.
struct AuroraBackground: View {
    /// Today's own light: clean greens all the way down the page. Low at
    /// night, where the wave over it does the talking.
    var vivid = false
    @AppStorage(BackdropChoice.key) private var backdrop = BackdropChoice.tide
    @AppStorage(BackdropChoice.stillKey) private var still = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme
    @Environment(\.gsTheme) private var theme

    var body: some View {
        MotionTimeline(fps: 10) { date in
            let t = reduceMotion || still ? 0 : date.timeIntervalSinceReferenceDate
            let drift = Float(sin(t / 6) * 0.12)
            let drift2 = Float(cos(t / 8) * 0.10)
            MeshGradient(
                width: 3, height: 3,
                points: [
                    [0, 0], [0.5 + drift, 0], [1, 0],
                    [0, 0.45 + drift2], [0.5 - drift2, 0.4 + drift], [1, 0.5 - drift],
                    [0, 1], [0.5, 1], [1, 1],
                ],
                colors: colors
            )
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }

    /// Solid colours, so lime stays green over black instead of turning brown.
    /// The bottom row is the page colour, which the bottom fade matches.
    private var colors: [Color] {
        let shade = theme.shade(dark: scheme == .dark)
        let base = Color(rgb: vivid ? shade.today : shade.page)
        if backdrop == .plain { return Array(repeating: base, count: 9) }
        if vivid {
            let one = Color(rgb: shade.vivid.0), two = Color(rgb: shade.vivid.1), pale = Color(rgb: shade.vividPale)
            return [one, two, one, pale, one, pale, base, base, base]
        }
        let one = Color(rgb: shade.glow.0), two = Color(rgb: shade.glow.1)
        return [one, two, one.opacity(scheme == .dark ? 0.7 : 1), base, one.opacity(scheme == .dark ? 0.5 : 0.6), base, base, base, base]
    }
}
