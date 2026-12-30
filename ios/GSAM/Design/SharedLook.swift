import SwiftUI
import UIKit

/// A theme and background as a link or a code, so a team can look alike. It
/// carries those names and one colour, and nothing about the person or company.
struct SharedLook: Equatable {
    var theme = ThemeChoice.greatstone
    var colour: UInt32?
    /// Nil when it is the sender's own photo, which stays on their device.
    var backdrop: BackdropChoice?

    static func current(in defaults: UserDefaults = .standard) -> SharedLook {
        let colour = defaults.object(forKey: ThemeChoice.colourKey) == nil ? ThemeChoice.firstColour
            : UInt32(truncatingIfNeeded: defaults.integer(forKey: ThemeChoice.colourKey)) & 0xFFFFFF
        return SharedLook(theme: ThemeChoice(rawValue: defaults.string(forKey: ThemeChoice.key) ?? "") ?? .greatstone, colour: colour,
                   backdrop: BackdropChoice(rawValue: defaults.string(forKey: BackdropChoice.key) ?? "") ?? .tide)
    }

    /// `gsam://look?theme=own&colour=2f6fed&background=tide`
    var url: URL {
        var parts = URLComponents()
        parts.scheme = "gsam"
        parts.host = "look"
        parts.queryItems = [URLQueryItem(name: "theme", value: theme.rawValue)]
        if theme == .own, let colour { parts.queryItems?.append(URLQueryItem(name: "colour", value: String(colour, radix: 16))) }
        if let backdrop, backdrop != .photo { parts.queryItems?.append(URLQueryItem(name: "background", value: backdrop.rawValue)) }
        return parts.url!
    }

    func wear(in defaults: UserDefaults = .standard) {
        if let colour { defaults.set(Int(colour), forKey: ThemeChoice.colourKey) }
        defaults.set(theme.rawValue, forKey: ThemeChoice.key)
        if let backdrop { defaults.set(backdrop.rawValue, forKey: BackdropChoice.key) }
    }

    /// Whether someone wearing `now` would see no change.
    func matches(_ now: SharedLook) -> Bool {
        theme == now.theme && (theme != .own || colour == now.colour) && (backdrop == nil || backdrop == now.backdrop)
    }
}

extension SharedLook {
    /// Nil for a link that names no theme GSAM has, or "Your colour" without its colour.
    init?(_ link: URL) {
        guard link.host()?.lowercased() == "look", let items = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        guard let theme = value("theme").flatMap(ThemeChoice.init) else { return nil }
        self.init(theme: theme, backdrop: value("background").flatMap(BackdropChoice.init))
        if theme == .own {
            guard let colour = value("colour").flatMap({ UInt32($0, radix: 16) }), colour <= 0xFFFFFF else { return nil }
            self.colour = colour
        }
        if backdrop == .photo { backdrop = nil }
    }

    @MainActor private static weak var asking: UIAlertController?

    /// A look someone sent: put on at once, so the app is the preview, with one tap to go back.
    /// Asked over the page they are on, which stays open.
    @MainActor static func offer(_ look: SharedLook) {
        Task { @MainActor in
            // Opened from the code, GSAM may still be starting.
            for _ in 0..<40 where window?.rootViewController == nil { try? await Task.sleep(for: .milliseconds(100)) }
            guard asking == nil, let root = window?.rootViewController else { return }
            let before = current()
            let alert: UIAlertController
            if look.matches(before) {
                alert = UIAlertController(title: "You already have this look", message: nil, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .cancel))
            } else {
                look.wear()
                alert = UIAlertController(title: "Keep this look?", message: "Someone shared their GSAM theme with you.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Go back", style: .cancel) { _ in before.wear() })
                alert.addAction(UIAlertAction(title: "Keep it", style: .default))
            }
            alert.view.tintColor = UIColor(GS.primary)
            asking = alert
            OpenSheets.top(root).present(alert, animated: true)
        }
    }

    @MainActor private static var window: UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows).first { $0.windowLevel == .normal }
    }
}

/// Settings, Theme and background, "Share your look".
struct ShareLookView: View {
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(BackdropChoice.key) private var backdrop = BackdropChoice.tide

    var body: some View {
        let link = SharedLook.current().url
        SettingsScroll {
            SettingsSection {
                ScanCode(link: link, label: "QR code with your theme and background")
            } header: {
                Text("Scan with their device")
            } footer: {
                Text("They need GSAM on it, then point its Camera app at the code. GSAM puts on your theme and background, and they can go back with one tap.")
            }
            SettingsSection {
                ShareLink(item: link, preview: SharePreview("My GSAM theme", image: Image(uiImage: ServerLink.code(for: link) ?? UIImage()))) { Label("Send the link", systemImage: "square.and.arrow.up") }
            } footer: {
                if backdrop == .photo { Text("Your photo stays on this device. They keep the background they have.") }
            }
        }
        .settingsPage("Share your look")
    }
}
