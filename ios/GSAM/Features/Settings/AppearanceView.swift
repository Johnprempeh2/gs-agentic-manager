import SwiftUI
import UIKit

/// The Greatstone mark on the Home Screen, in the brand's colours.
enum AppIconChoice: String, CaseIterable, Identifiable {
    case greatstone = "AppIcon", black = "AppIcon-Black", offWhite = "AppIcon-OffWhite"
    case emerald = "AppIcon-Emerald", teal = "AppIcon-Teal", violet = "AppIcon-Violet"

    var id: String { rawValue }
    /// What iOS calls it: nothing for the app's own.
    var alternateName: String? { self == .greatstone ? nil : rawValue }
    var label: String {
        switch self {
        case .greatstone: "Greatstone"
        case .offWhite: "Off-white"
        default: String(rawValue.dropFirst("AppIcon-".count))
        }
    }

    /// The page and the mark, as in the asset catalogue.
    var colours: (page: UInt32, mark: UInt32) {
        switch self {
        case .greatstone: (0x121212, 0xC8FF00)
        case .black: (0x0B0B0B, 0xF2F0E8)
        case .offWhite: (0xF3F0E8, 0x1A1A17)
        case .emerald: (0x12402D, 0xC8FF00)
        case .teal: (0x0B3735, 0x4ECDC4)
        case .violet: (0x241A44, 0xB197FC)
        }
    }
}

/// Theme and background: the page itself is the preview.
struct AppearanceSettingsView: View {
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue
    @AppStorage(BackdropChoice.key) private var backdrop = BackdropChoice.tide
    @AppStorage(BackdropChoice.stillKey) private var still = false
    @State private var icon = AppIconChoice.greatstone
    @State private var iconProblem: String?
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        SettingsScroll {
            SettingsSection("Theme") {
                grid {
                    ForEach(ThemeChoice.allCases) { choice in
                        LookTile(name: choice.label, isOn: theme == choice) { theme = choice } picture: {
                            ThemePicture(theme: choice, backdrop: backdrop)
                                .environment(\.colorScheme, choice.fixed ?? AppearanceChoice(rawValue: appearance)?.scheme ?? system)
                        }
                    }
                }
            }
            SettingsSection {
                Picker("Light or dark", selection: $appearance) {
                    ForEach(AppearanceChoice.allCases) { Text($0.label).tag($0.rawValue) }
                }
                .pickerStyle(.segmented)
                .disabled(theme.fixed != nil)
            } header: {
                Text("Light or dark")
            } footer: {
                if let fixed = theme.fixed { Text("\(theme.label) is always \(fixed == .dark ? "dark" : "light").") }
            }
            SettingsSection {
                grid {
                    ForEach(BackdropChoice.allCases) { choice in
                        LookTile(name: choice.label, isOn: backdrop == choice) { backdrop = choice } picture: {
                            BackdropTile(theme: theme, backdrop: choice)
                        }
                    }
                }
                Toggle("Keep it still", isOn: $still)
                    .disabled(backdrop == .plain)
            } header: {
                Text("Background")
            } footer: {
                Text("Backgrounds also stay still with Reduce Motion or Low Power Mode on.")
            }
            SettingsSection {
                grid {
                    ForEach(AppIconChoice.allCases) { choice in
                        LookTile(name: choice.label, isOn: icon == choice, height: 92) { change(to: choice) } picture: {
                            ZStack {
                                Color(rgb: choice.colours.page)
                                GreatstoneMark(height: 62, colour: Color(rgb: choice.colours.mark))
                            }
                        }
                    }
                }
            } header: {
                Text("App icon")
            } footer: {
                if let iconProblem { Text(iconProblem) }
            }
            SettingsSection("Today") { MeetingsSettingsToggle() }
        }
        .onAppear { icon = AppIconChoice.allCases.first { $0.alternateName == UIApplication.shared.alternateIconName } ?? .greatstone }
        .sensoryFeedback(.selection, trigger: theme)
        .sensoryFeedback(.selection, trigger: backdrop)
        .settingsPage("Theme and background")
    }

    private func change(to choice: AppIconChoice) {
        guard choice != icon else { return }
        Task {
            do {
                try await UIApplication.shared.setAlternateIconName(choice.alternateName)
                icon = choice
                iconProblem = nil
            } catch {
                iconProblem = "The icon did not change: \(error.localizedDescription)"
            }
        }
    }

    /// The device's own light or dark, which a fixed theme hides from `colorScheme`.
    private var system: ColorScheme {
        theme.fixed == nil && appearance == AppearanceChoice.system.rawValue ? scheme
            : UIScreen.main.traitCollection.userInterfaceStyle == .dark ? .dark : .light
    }

    private func grid(@ViewBuilder _ tiles: () -> some View) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 130 : 92, maximum: 170), spacing: GS.Space.s)], spacing: GS.Space.l, content: tiles)
            .padding(.vertical, GS.Space.s)
    }
}

/// A picture to choose, with its name under it.
private struct LookTile<Picture: View>: View {
    let name: String
    let isOn: Bool
    var height: CGFloat = 124
    let choose: () -> Void
    @ViewBuilder let picture: () -> Picture

    var body: some View {
        Button(action: choose) {
            VStack(spacing: GS.Space.s) {
                picture()
                    .frame(height: height)
                    .clipShape(shape)
                    .overlay(shape.strokeBorder(GS.border))
                    .overlay(alignment: .bottomTrailing) {
                        if isOn {
                            Image(systemName: "checkmark.circle.fill")
                                .symbolRenderingMode(.palette)
                                .foregroundStyle(GS.primaryForeground, GS.primary)
                                .background(Circle().fill(GS.card).padding(-2))
                                .padding(GS.Space.s)
                        }
                    }
                    // Clear of the picture: a tile can be the theme's own colour.
                    .padding(4)
                    .overlay { if isOn { RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.primary, lineWidth: 2) } }
                Text(name)
                    .font(GS.font(.footnote, isOn ? .semibold : .medium))
                    .foregroundStyle(isOn ? GS.foreground : GS.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(name)
        .accessibilityAddTraits(isOn ? [.isButton, .isSelected] : .isButton)
    }

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 14, style: .continuous) }
}

/// A background as it looks on a page, made small.
private struct BackdropTile: View {
    let theme: ThemeChoice
    let backdrop: BackdropChoice
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shade = theme.shade(dark: scheme == .dark)
        ZStack {
            Color(rgb: shade.page)
            if backdrop != .plain {
                LinearGradient(colors: [Color(rgb: shade.glow.0), Color(rgb: shade.page)], startPoint: .top, endPoint: .bottom)
                GeometryReader { box in
                    BackdropPicture(choice: backdrop, time: nil, strength: 1.3, theme: theme)
                        .frame(width: box.size.width * 2.2, height: box.size.height * 2.2)
                        .scaleEffect(1 / 2.2, anchor: .topLeading)
                }
            }
        }
    }
}

/// A theme as it looks: its page, the mark in its colour, and a chat.
private struct ThemePicture: View {
    let theme: ThemeChoice
    let backdrop: BackdropChoice
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let shade = theme.shade(dark: scheme == .dark)
        ZStack {
            BackdropTile(theme: theme, backdrop: backdrop)
            VStack(spacing: GS.Space.s) {
                GreatstoneMark(height: 34, colour: Color(rgb: shade.accent))
                    .padding(.bottom, GS.Space.xs)
                Capsule().fill(Color(rgb: shade.theirs))
                    .frame(width: 46, height: 13)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Capsule().fill(Color(rgb: shade.mine))
                    .frame(width: 38, height: 13)
                    .frame(maxWidth: .infinity, alignment: .trailing)
            }
            .padding(GS.Space.m)
        }
    }
}
