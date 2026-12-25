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

/// The slow emerald and lime aurora behind Today: the website's hero light,
/// alive. Still when Reduce Motion is on; held while off screen, in the
/// background or in Low Power Mode. 10 frames a second: it drifts too
/// slowly for more to show.
struct AuroraBackground: View {
    /// Today's own light: clean greens all the way down the page. Low at
    /// night, where the wave over it does the talking.
    var vivid = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        MotionTimeline(fps: 10) { date in
            let t = reduceMotion ? 0 : date.timeIntervalSinceReferenceDate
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

    private var colors: [Color] {
        if vivid { return vividColors }
        let base = GS.background
        if scheme == .dark {
            let emerald = Color(red: 0.05, green: 0.20, blue: 0.14)
            // Solid: see-through lime over black turns brown.
            let lime = Color(red: 0.09, green: 0.24, blue: 0.09)
            return [emerald, lime, emerald.opacity(0.7), base, emerald.opacity(0.5), base, base, base, base]
        }
        let mint = Color(red: 0.80, green: 0.93, blue: 0.82)
        let lime = Color(red: 0.90, green: 0.99, blue: 0.70)
        return [mint, lime, mint, base, mint.opacity(0.6), base, base, base, base]
    }

    /// Solid colours, so the lime stays green over black instead of turning
    /// brown. The bottom row is the page colour, which the bottom fade matches.
    private var vividColors: [Color] {
        let base = GS.todayBackground
        if scheme == .dark {
            let emerald = Color(red: 0.02, green: 0.15, blue: 0.10)
            let lime = Color(red: 0.06, green: 0.17, blue: 0.06)
            let deep = Color(red: 0.03, green: 0.09, blue: 0.065)
            return [emerald, lime, emerald, deep, emerald, deep, base, base, base]
        }
        let mint = Color(red: 0.68, green: 0.95, blue: 0.79)
        let lime = Color(red: 0.86, green: 1.0, blue: 0.48)
        let pale = Color(red: 0.90, green: 0.98, blue: 0.86)
        return [mint, lime, mint, pale, mint, pale, base, base, base]
    }
}
