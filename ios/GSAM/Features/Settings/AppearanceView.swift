import PhotosUI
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
    var company: Company?
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(ThemeChoice.colourKey) private var colour = Int(ThemeChoice.firstColour)
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue
    @AppStorage(BackdropChoice.key) private var backdrop = BackdropChoice.tide
    @AppStorage(BackdropChoice.stillKey) private var still = false
    @State private var icon = AppIconChoice.greatstone
    @State private var iconProblem: String?
    @State private var colourPicker = ColourPicker()
    @State private var pickingPhoto = false
    @State private var picked: PhotosPickerItem?
    @State private var photoProblem: String?
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        SettingsScroll {
            SettingsSection {
                grid {
                    ForEach(ThemeChoice.allCases) { choice in
                        LookTile(name: choice.label, isOn: theme == choice) { theme = choice } picture: {
                            ThemePicture(theme: choice, backdrop: backdrop)
                                .environment(\.colorScheme, choice.fixed ?? AppearanceChoice(rawValue: appearance)?.scheme ?? system)
                        }
                    }
                }
                if theme == .own {
                    // Not SwiftUI's ColorPicker: only its small ring answers a tap.
                    Button { colourPicker.open(at: ownColour) } label: {
                        HStack {
                            SettingsLabel(title: "Pick a colour", symbol: "eyedropper")
                            Circle().fill(ownColour.wrappedValue).strokeBorder(GS.border).frame(width: 28, height: 28)
                        }
                        .frame(minHeight: GS.Size.control)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    LogoColourRows(company: company)
                }
            } header: {
                Text("Theme")
            } footer: {
                if theme == .own { Text("Your company's colour, or any other. GSAM makes it darker or lighter where words need it.") }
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
                if let fixed = theme.fixed {
                    Text("\(theme.label) is always \(fixed == .dark ? "dark" : "light").")
                } else if theme == .mono {
                    Text("Mono is off-white in light and black in dark.")
                }
            }
            SettingsSection {
                grid {
                    ForEach(BackdropChoice.allCases) { choice in
                        let isEmpty = choice == .photo && BackdropPhoto.shared.image == nil
                        LookTile(name: choice.label, isOn: backdrop == choice && !isEmpty) {
                            if isEmpty { pickingPhoto = true } else { backdrop = choice }
                        } picture: {
                            BackdropTile(theme: theme, backdrop: choice)
                                .overlay { if isEmpty { Image(systemName: "photo.badge.plus").font(.title2).foregroundStyle(GS.primary) } }
                        }
                    }
                }
                if backdrop == .photo, BackdropPhoto.shared.image != nil {
                    HStack {
                        Button("Change photo") { pickingPhoto = true }
                        Spacer()
                        Button("Remove photo", role: .destructive) {
                            backdrop = .tide
                            BackdropPhoto.shared.remove()
                        }
                    }
                    .font(GS.font(.subheadline, .semibold))
                    .frame(minHeight: GS.Size.control)
                    .buttonStyle(.borderless)
                }
                Toggle("Keep it still", isOn: $still)
                    .disabled(!backdrop.moves)
            } header: {
                Text("Background")
            } footer: {
                Text(photoProblem ?? (backdrop == .photo ? "Your photo stays on this device. GSAM fades it just enough to keep every word readable, and dark themes show the most of it."
                        : "Backgrounds also stay still with Reduce Motion or Low Power Mode on."))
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
            SettingsSection("Your team") {
                SettingsLink(value: .shareLook) { SettingsLabel(title: "Share your look", symbol: "qrcode", subtitle: "Send your theme and background to a colleague") }
            }
            SettingsSection("Today") { MeetingsSettingsToggle() }
        }
        .onAppear { icon = AppIconChoice.allCases.first { $0.alternateName == UIApplication.shared.alternateIconName } ?? .greatstone }
        .photosPicker(isPresented: $pickingPhoto, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                let isKept = data.map(BackdropPhoto.shared.use) ?? false
                if isKept { backdrop = .photo }
                photoProblem = isKept ? nil : "That photo could not be opened. Try another one."
            }
        }
        .sensoryFeedback(.selection, trigger: theme)
        .sensoryFeedback(.selection, trigger: backdrop)
        .settingsPage("Theme and background")
    }

    private var ownColour: Binding<Color> {
        Binding {
            Color(rgb: UInt32(truncatingIfNeeded: colour))
        } set: { new in
            var (r, g, b): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
            UIColor(new).getRed(&r, green: &g, blue: &b, alpha: nil)
            colour = Int(SIMD3(Double(r), Double(g), Double(b)).rgb)
        }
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

/// iOS's own colours, spectrum and sliders. Every touch is worn at once.
/// Held here and shown by UIKit: the eyedropper closes the picker and goes on
/// working, which a SwiftUI sheet would end.
@MainActor private final class ColourPicker: NSObject, UIColorPickerViewControllerDelegate {
    private var picker: UIColorPickerViewController?
    private var colour: Binding<Color>?

    func open(at colour: Binding<Color>, again: Bool = false) {
        let windows = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }
        guard var top = windows.first?.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        guard !(top is UIColorPickerViewController), !top.isBeingDismissed else { return }
        let picker = UIColorPickerViewController()
        picker.title = "Pick a colour"
        picker.supportsAlpha = false
        picker.selectedColor = UIColor(colour.wrappedValue)
        picker.delegate = self
        // Low enough to watch the app change behind it.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        picker.sheetPresentationController?.detents = isPad ? [.large()] : [.custom { min(550, $0.maximumDetentValue) }, .large()]
        (self.picker, self.colour) = (picker, colour)
        var isShown = false
        top.present(picker, animated: true) { isShown = true }
        // The picker is a program of its own, and iOS drops the request when its
        // first start takes over three seconds. By now it is running: ask again.
        guard !again else { return }
        Task {
            try? await Task.sleep(for: .seconds(3.5))
            if !isShown, self.picker === picker { open(at: colour, again: true) }
        }
    }

    func colorPickerViewController(_ picker: UIColorPickerViewController, didSelect color: UIColor, continuously: Bool) {
        colour?.wrappedValue = Color(uiColor: color)
    }
}

/// A picture to choose, with its name under it.
struct LookTile<Picture: View>: View {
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
    /// "Your colour" draws again when its colour changes.
    @Environment(\.gsTheme) private var worn

    var body: some View {
        let _ = worn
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

    var body: some View {
        if theme == .mono {
            // Half day, half night: by day alone it is Off-white's picture.
            ThemeHalf(theme: theme, backdrop: backdrop).environment(\.colorScheme, .light)
                .overlay { ThemeHalf(theme: theme, backdrop: backdrop).environment(\.colorScheme, .dark).mask(NightHalf()) }
        } else {
            ThemeHalf(theme: theme, backdrop: backdrop)
        }
    }
}

/// The lower right of a slanting cut.
struct NightHalf: Shape {
    func path(in rect: CGRect) -> Path {
        Path { path in
            path.addLines([CGPoint(x: rect.maxX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY)])
            path.closeSubpath()
        }
    }
}

private struct ThemeHalf: View {
    let theme: ThemeChoice
    let backdrop: BackdropChoice
    @Environment(\.colorScheme) private var scheme
    /// "Your colour" draws again when its colour changes.
    @Environment(\.gsTheme) private var worn

    var body: some View {
        let _ = worn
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
