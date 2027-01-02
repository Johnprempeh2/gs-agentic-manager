import SwiftUI
import UIKit

/// Carries the theme through UIKit, so a dynamic colour already on screen is
/// worked out again the moment it changes, bars and sheets included.
private struct ThemeTrait: UITraitDefinition {
    static let defaultValue = WornTheme()
    static let affectsColorAppearance = true
}

/// The theme and, for one's own, its colour: a new colour is a new theme.
struct WornTheme: Hashable, Sendable {
    var choice = ThemeChoice.greatstone
    var colour: UInt32?

    func shade(dark: Bool) -> ThemeShade { choice.shade(dark: dark) }
}

private struct ThemeKey: EnvironmentKey, UITraitBridgedEnvironmentKey {
    static let defaultValue = WornTheme()
    static func read(from traits: UITraitCollection) -> WornTheme { traits[ThemeTrait.self] }
    static func write(to traits: inout any UIMutableTraits, value: WornTheme) { traits[ThemeTrait.self] = value }
}

extension EnvironmentValues {
    var gsTheme: WornTheme {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}

private struct ThemeRoot: ViewModifier {
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(ThemeChoice.colourKey) private var colour = Int(ThemeChoice.firstColour)
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue

    func body(content: Content) -> some View {
        // Before anything below reads a colour.
        let _ = ThemeChoice.colour = UInt32(truncatingIfNeeded: colour) & 0xFFFFFF
        let _ = ThemeChoice.current = theme
        let worn = WornTheme(choice: theme, colour: theme == .own ? ThemeChoice.colour : nil)
        content
            .environment(\.gsTheme, worn)
            .tint(GS.primary)
            .toggleStyle(ThemeSwitch())
            .onChange(of: [theme.worn, appearance], initial: true) {
                // On the window and together, so an open sheet follows too: with
                // preferredColorScheme it kept the old theme from Black to Off-white.
                // Not in the middle of this update: that sent every open page back
                // to the start of its stack.
                let style = theme.fixed ?? AppearanceChoice(rawValue: appearance)?.scheme
                Task { @MainActor in
                    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                        for window in scene.windows {
                            window.overrideUserInterfaceStyle = style == .dark ? .dark : style == .light ? .light : .unspecified
                            window.traitOverrides[ThemeTrait.self] = worn
                        }
                    }
                }
            }
            // Once a finger has settled on a colour: every widget draws again.
            .task(id: theme.worn) {
                guard (try? await Task.sleep(for: .milliseconds(400))) != nil else { return }
                WidgetBridge.publish(theme: theme)
            }
    }
}

private struct ThemeSwitch: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Toggle(configuration).toggleStyle(.switch).tint(GS.switchOn)
    }
}

extension View {
    /// The person's theme and light or dark, at the root of each window.
    func gsTheme() -> some View { modifier(ThemeRoot()) }
}
