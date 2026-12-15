import SwiftUI
import UIKit

/// The website's colours and type (ui/src/index.css), so the app reads as the
/// same product: warm stone and emerald by day, the void and lime at night.
enum GS {
    // MARK: Colours

    static let background = dynamic(light: 0xE9EDE3, dark: 0x121212)
    static let card = dynamic(light: 0xFFFFFF, dark: 0x161816)
    static let muted = dynamic(light: 0xE4E8DE, dark: 0x1E211E)
    static let foreground = dynamic(light: 0x121512, dark: 0xF5F5F5)
    static let mutedForeground = dynamic(light: 0x4F5750, dark: 0xB4B9B3)
    static let primary = dynamic(light: 0x1B5039, dark: 0xC8FF00)
    static let primaryForeground = dynamic(light: 0xF5F7F2, dark: 0x0E1611)
    static let border = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(white: 1, alpha: 0.08)
            : UIColor(rgb: 0xDADFD3)
    })
    static let destructive = dynamic(light: 0xB9262C, dark: 0xF0483E)
    /// The live dot on an agent that is working right now.
    static let live = dynamic(light: 0x0F9F8F, dark: 0x2DD4BF)

    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: dynamicUI(light: light, dark: dark))
    }

    /// UIKit bars need a UIColor that still switches with dark mode;
    /// converting a SwiftUI Color back to UIColor loses that.
    static func dynamicUI(light: UInt32, dark: UInt32) -> UIColor {
        UIColor { traits in
            UIColor(rgb: traits.userInterfaceStyle == .dark ? dark : light)
        }
    }

    // MARK: Type

    enum Weight: String {
        case regular = "Montserrat-Regular"
        case medium = "Montserrat-Medium"
        case semibold = "Montserrat-SemiBold"
        case bold = "Montserrat-Bold"
    }

    /// Montserrat at a Dynamic Type style, so text still follows the person's text size.
    /// The base size is Apple's default for the style; `relativeTo` scales it
    /// once, from the SwiftUI environment, so `.dynamicTypeSize` caps work.
    static func font(_ style: Font.TextStyle, _ weight: Weight = .regular) -> Font {
        .custom(weight.rawValue, size: style.defaultPointSize, relativeTo: style)
    }

    static func font(size: CGFloat, _ weight: Weight = .regular, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom(weight.rawValue, size: size, relativeTo: style)
    }

    /// Navigation and tab bars in Montserrat and the brand colours.
    @MainActor
    static func applyAppearance() {
        let titleFont = UIFont(name: Weight.bold.rawValue, size: 17) ?? .boldSystemFont(ofSize: 17)
        let largeFont = UIFont(name: Weight.bold.rawValue, size: 30) ?? .boldSystemFont(ofSize: 30)
        let nav = UINavigationBarAppearance()
        nav.configureWithDefaultBackground()
        let foregroundUI = dynamicUI(light: 0x121512, dark: 0xF5F5F5)
        nav.shadowColor = .clear
        nav.titleTextAttributes = [.font: titleFont, .foregroundColor: foregroundUI]
        nav.largeTitleTextAttributes = [.font: largeFont, .foregroundColor: foregroundUI]
        // At the top of a list the bar is see-through so the large title sits
        // straight on the page; a tinted bar there washed the title out.
        let edge = UINavigationBarAppearance()
        edge.configureWithTransparentBackground()
        edge.titleTextAttributes = nav.titleTextAttributes
        edge.largeTitleTextAttributes = nav.largeTitleTextAttributes
        UINavigationBar.appearance().standardAppearance = nav
        UINavigationBar.appearance().scrollEdgeAppearance = edge
        UINavigationBar.appearance().compactAppearance = nav

        let tabFont = UIFont(name: Weight.medium.rawValue, size: 10) ?? .systemFont(ofSize: 10)
        let tab = UITabBarAppearance()
        tab.configureWithDefaultBackground()
        for item in [tab.stackedLayoutAppearance, tab.inlineLayoutAppearance, tab.compactInlineLayoutAppearance] {
            item.normal.titleTextAttributes = [.font: tabFont]
            item.selected.titleTextAttributes = [.font: tabFont]
            item.normal.badgeBackgroundColor = dynamicUI(light: 0x1B5039, dark: 0xC8FF00)
            item.normal.badgeTextAttributes = [.foregroundColor: dynamicUI(light: 0xF5F7F2, dark: 0x0E1611)]
        }
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
    }
}

extension UIColor {
    convenience init(rgb: UInt32) {
        self.init(
            red: CGFloat((rgb >> 16) & 0xFF) / 255,
            green: CGFloat((rgb >> 8) & 0xFF) / 255,
            blue: CGFloat(rgb & 0xFF) / 255,
            alpha: 1
        )
    }
}

private extension Font.TextStyle {
    /// Sizes at the default (Large) text setting.
    var defaultPointSize: CGFloat {
        switch self {
        case .largeTitle: 34
        case .title: 28
        case .title2: 22
        case .title3: 20
        case .headline: 17
        case .callout: 16
        case .subheadline: 15
        case .footnote: 13
        case .caption: 12
        case .caption2: 11
        default: 17
        }
    }
}

// MARK: Shared pieces

/// A person's or agent's initials on a tinted disc, as the website draws them.
struct Avatar: View {
    let name: String
    var symbol: String?
    /// An agent's gem on the server; initials show until it loads.
    var imagePath: String?
    var size: CGFloat = 48
    var live = false
    @Environment(\.gsamClient) private var client
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Circle().fill(GS.muted)
            Circle().strokeBorder(GS.border)
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .padding(size * 0.1)
            } else if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.4, weight: .medium))
                    .foregroundStyle(GS.foreground)
            } else {
                Text(initials)
                    .font(GS.font(size: size * 0.32, .bold))
                    .foregroundStyle(GS.foreground)
            }
        }
        .frame(width: size, height: size)
        .overlay(alignment: .bottomTrailing) {
            if live {
                Circle()
                    .fill(GS.live)
                    .frame(width: size * 0.26, height: size * 0.26)
                    .overlay(Circle().stroke(GS.background, lineWidth: 2))
                    .accessibilityLabel("Working now")
            }
        }
        .accessibilityHidden(!live)
        .task(id: imagePath) {
            guard let imagePath, let client else { return }
            image = await AvatarCache.shared.image(path: imagePath, client: client)
        }
    }

    private var initials: String {
        let words = name.split(whereSeparator: { $0 == " " || $0 == "-" }).prefix(2)
        let letters = words.compactMap(\.first).map(String.init).joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}

/// The lime (night) or emerald (day) count chip.
struct CountBadge: View {
    let count: Int

    var body: some View {
        Text(count > 99 ? "99+" : "\(count)")
            .font(GS.font(.caption, .bold))
            .monospacedDigit()
            .foregroundStyle(GS.primaryForeground)
            .padding(.horizontal, 7)
            .frame(minWidth: 22, minHeight: 22)
            .background(Capsule().fill(GS.primary))
            .accessibilityLabel("\(count) unread")
    }
}

/// Gems are the same for every agent with the same look: keep each once.
actor AvatarCache {
    static let shared = AvatarCache()
    private var images: [String: UIImage] = [:]

    func image(path: String, client: GSAMClient) async -> UIImage? {
        if let cached = images[path] { return cached }
        guard let data = try? await client.imageData(path: path), let image = UIImage(data: data) else { return nil }
        images[path] = image
        return image
    }
}

private struct GSAMClientKey: EnvironmentKey {
    static let defaultValue: GSAMClient? = nil
}

extension EnvironmentValues {
    /// The signed-in client, for views that load images from GSAM.
    var gsamClient: GSAMClient? {
        get { self[GSAMClientKey.self] }
        set { self[GSAMClientKey.self] = newValue }
    }
}

/// The Greatstone stone, in the brand colour (emerald by day, lime at night).
struct GreatstoneMark: View {
    var height: CGFloat = 22

    var body: some View {
        Image("GreatstoneMark")
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(height: height)
            .foregroundStyle(GS.primary)
            .accessibilityHidden(true)
    }
}

/// The empty and error states in Montserrat (ContentUnavailableView only
/// takes the system font).
struct GSEmptyState<Actions: View>: View {
    let title: String
    let symbol: String
    let message: String
    @ViewBuilder var actions: () -> Actions

    var body: some View {
        VStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 44, weight: .regular))
                .foregroundStyle(GS.mutedForeground)
                .padding(.bottom, 4)
                .accessibilityHidden(true)
            Text(title)
                .font(GS.font(.title3, .bold))
                .foregroundStyle(GS.foreground)
            Text(message)
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.mutedForeground)
            actions().padding(.top, 6)
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 32)
    }
}

extension GSEmptyState where Actions == EmptyView {
    init(title: String, symbol: String, message: String) {
        self.init(title: title, symbol: symbol, message: message, actions: { EmptyView() })
    }
}

/// Who is signed in and how to sign out, for the account button on every tab.
struct AccountInfo {
    var name: String?
    var host: String?
    var signOut: @MainActor () -> Void = {}
}

private struct AccountInfoKey: EnvironmentKey {
    static let defaultValue = AccountInfo()
}

extension EnvironmentValues {
    var account: AccountInfo {
        get { self[AccountInfoKey.self] }
        set { self[AccountInfoKey.self] = newValue }
    }
}

/// The account button, top right on every tab.
struct AccountMenu: View {
    @Environment(\.account) private var account

    var body: some View {
        Menu {
            if let name = account.name { Text("Signed in as \(name)") }
            if let host = account.host { Text(host) }
            Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                account.signOut()
            }
        } label: {
            Label("Account", systemImage: "person.crop.circle")
        }
    }
}
