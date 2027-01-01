import SwiftUI
import WidgetKit

// The widgets' Greatstone look. Also built into the app (see the GSAMWidgets
// folder's membership exceptions), so its tests can render the widgets.

enum W {
    /// The theme's accent: emerald by day and lime at night, for Greatstone.
    static let accent = themed { $0.accent }
    static let soft = themed { $0.soft }
    private static func themed(_ part: @escaping @Sendable (ThemeShade) -> UInt32) -> Color {
        Color(uiColor: UIColor { UIColor(rgb: part(ThemeChoice.current.shade(dark: $0.userInterfaceStyle == .dark))) })
    }
    /// On the Lock Screen and in the Dynamic Island, which are dark whatever the hour.
    static let night = Color(uiColor: UIColor { _ in UIColor(rgb: ThemeChoice.current.shade(dark: true).accent) })
    /// The app's blocked and amber status tokens (GS.status "blocked" and "todo"):
    /// system red and orange fall to 3:1 and 1.9:1 on the light widget.
    static let blocked = status(light: 0xC0202F, dark: 0xF0483E, bright: 0xFF7A73)
    static let amber = status(light: 0x8F5400, dark: 0xFBBF24, bright: 0xFBBF24)
    private static func status(light: UInt32, dark: UInt32, bright: UInt32) -> Color {
        Color(uiColor: UIColor {
            let isDark = $0.userInterfaceStyle == .dark
            return UIColor(rgb: isDark ? (ThemeChoice.current.shade(dark: true).brightStatus ? bright : dark) : light)
        })
    }
    static func font(_ size: CGFloat, _ weight: String = "Montserrat-Bold") -> Font { .custom(weight, size: size) }
    /// "10:42 · " before words that were true then; nothing when they are fresh.
    static func at(_ keptAt: Date?) -> String { keptAt.map { "\($0.formatted(date: .omitted, time: .shortened)) · " } ?? "" }
    /// Every widget reloads about every 15 minutes.
    static var refresh: TimelineReloadPolicy { .after(Date().addingTimeInterval(15 * 60)) }
}

/// Quiet words in the theme's own colour: iOS's `secondary` is half see-through,
/// too faint on a tinted page. Where iOS does the colouring, its own.
struct SoftText: ShapeStyle {
    func resolve(in environment: EnvironmentValues) -> AnyShapeStyle {
        environment.widgetRenderingMode == .fullColor ? AnyShapeStyle(W.soft) : AnyShapeStyle(.secondary)
    }
}

extension ShapeStyle where Self == SoftText {
    static var soft: SoftText { SoftText() }
}

/// The mark and the widget's name, or the time its numbers are from when they are not fresh.
struct WidgetHeader: View {
    let title: String
    var keptAt: Date?

    var body: some View {
        HStack(spacing: 6) {
            Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                .frame(height: 14).foregroundStyle(W.accent)
            Text(keptAt.map { "AS OF \($0.formatted(date: .omitted, time: .shortened))" } ?? title).font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.soft)
                .lineLimit(1).minimumScaleFactor(0.7)
            Spacer(minLength: 0)
        }
    }
}

struct WidgetBackground: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        let theme = ThemeChoice.current
        let shade = theme.shade(dark: (theme.fixed ?? scheme) == .dark)
        LinearGradient(stops: [.init(color: Color(rgb: shade.glow.0), location: 0), .init(color: Color(rgb: shade.page), location: 0.6)],
                       startPoint: .topLeading, endPoint: .bottomTrailing)
    }
}

private struct WidgetPage: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode

    func body(content: Content) -> some View {
        content
            // Black is dark all day. Never on the Lock Screen or a tinted Home
            // Screen: iOS colours those, and dark words would vanish there.
            .environment(\.colorScheme, mode == .fullColor ? ThemeChoice.current.fixed ?? scheme : scheme)
            .containerBackground(for: .widget) { WidgetBackground() }
    }
}

extension View {
    /// A widget in the person's theme, on its page.
    func widgetPage() -> some View {
        ThemeChoice.readShared()
        return modifier(WidgetPage())
    }
}
