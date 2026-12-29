import SwiftUI
import UIKit

/// Carries the theme through UIKit, so a dynamic colour already on screen is
/// worked out again the moment it changes, bars and sheets included.
private struct ThemeTrait: UITraitDefinition {
    static let defaultValue = ThemeChoice.greatstone
    static let affectsColorAppearance = true
}

private struct ThemeKey: EnvironmentKey, UITraitBridgedEnvironmentKey {
    static let defaultValue = ThemeChoice.greatstone
    static func read(from traits: UITraitCollection) -> ThemeChoice { traits[ThemeTrait.self] }
    static func write(to traits: inout any UIMutableTraits, value: ThemeChoice) { traits[ThemeTrait.self] = value }
}

extension EnvironmentValues {
    var gsTheme: ThemeChoice {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}

private struct ThemeRoot: ViewModifier {
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue

    func body(content: Content) -> some View {
        // Before anything below reads a colour.
        let _ = ThemeChoice.current = theme
        content
            .environment(\.gsTheme, theme)
            .tint(GS.primary)
            .toggleStyle(ThemeSwitch())
            .onChange(of: [theme.rawValue, appearance], initial: true) {
                // On the window and together, so an open sheet follows too: with
                // preferredColorScheme it kept the old theme from Black to Off-white.
                // Not in the middle of this update: that sent every open page back
                // to the start of its stack.
                let style = theme.fixed ?? AppearanceChoice(rawValue: appearance)?.scheme
                WidgetBridge.publish(theme: theme)
                Task { @MainActor in
                    for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
                        for window in scene.windows {
                            window.overrideUserInterfaceStyle = style == .dark ? .dark : style == .light ? .light : .unspecified
                            window.traitOverrides[ThemeTrait.self] = theme
                        }
                    }
                }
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
