import SwiftUI
import UIKit

/// The website's colours and type (ui/src/index.css), so the app reads as the
/// same product: warm stone and emerald by day, the void and lime at night.
/// The colours are the person's theme (`ThemeChoice`); that is the first one.
enum GS {
    // MARK: Colours

    static let background = themed(\.page)
    /// Today's own page colour, a touch brighter than `background`.
    static let todayBackground = themed(\.today)
    static let card = themed(\.card)
    static let muted = themed(\.muted)
    static let foreground = themed(\.ink)
    static let mutedForeground = themed(\.soft)
    static let primary = themed(\.accent)
    static let primaryForeground = themed(\.onAccent)
    static let switchOn = shaded { shade, _ in UIColor(rgb: shade.switchOn ?? shade.accent) }
    static let border = shaded { shade, _ in shade.border.map { UIColor(rgb: $0) } ?? UIColor(white: 1, alpha: 0.08) }
    static let destructive = status(light: 0xB9262C, dark: 0xF0483E, bright: 0xFF7A73)
    /// Chat bubbles, as on the website: yours in the theme's colour (lime for
    /// Greatstone, softer at night), theirs a near-white card with a hairline.
    static let bubbleOut = themed(\.mine)
    static let bubbleOutText = Color(uiColor: UIColor(rgb: 0x121212))
    static let bubbleIn = shaded { shade, _ in UIColor(rgb: shade.theirs).withAlphaComponent(0.86) }
    static let bubbleInBorder = Color(uiColor: UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(white: 1, alpha: 0.10)
            : UIColor(red: 18 / 255, green: 21 / 255, blue: 18 / 255, alpha: 0.09)
    })
    /// Avatar discs: near-white with a hairline ring.
    static let avatarFill = shaded { shade, dark in UIColor(rgb: shade.theirs).withAlphaComponent(dark ? 0.95 : 0.9) }
    /// The wash of the accent behind pills and pressed rows.
    static let limeWash = shaded { shade, _ in shade.wash.map { UIColor(rgb: $0) } ?? UIColor(rgb: shade.accent).withAlphaComponent(0.10) }

    /// Find in chat: every match under a lime wash, the current one solid
    /// lime under ink. On your lime bubble the wash is ink and the current
    /// one swaps to lime on ink.
    static let findWash = Color(uiColor: UIColor { traits in
        UIColor(red: 200 / 255, green: 1, blue: 0, alpha: traits.userInterfaceStyle == .dark ? 0.28 : 0.55)
    })
    static let findWashOnLime = Color(uiColor: UIColor(red: 18 / 255, green: 18 / 255, blue: 18 / 255, alpha: 0.14))
    static let findCurrent = Color(uiColor: UIColor(rgb: 0xC8FF00))
    static let findCurrentText = Color(uiColor: UIColor(rgb: 0x121212))

    /// Task status hues (ui/src status tokens). The day shades are deepened
    /// so status words keep 4.5:1 on the stone background.
    static func status(_ status: String) -> Color {
        switch status {
        case "todo": self.status(light: 0x8F5400, dark: 0xFBBF24)
        case "in_progress": self.status(light: 0x0A7337, dark: 0x87AD0C, bright: 0x9CC41A)
        case "in_review": self.status(light: 0x704FC0, dark: 0xA18CE7, bright: 0xB197FC)
        case "blocked": self.status(light: 0xC0202F, dark: 0xF0483E, bright: 0xFF7A73)
        case "done": self.status(light: 0x0A6F63, dark: 0x19DAC4)
        default: self.status(light: 0x52585D, dark: 0x9A958A, bright: 0xA8A398)
        }
    }

    /// Severity accents for decision tiles and priority marks. Deeper by day
    /// so amber and orange keep 3:1 against white cards.
    static func severity(_ severity: AttentionItem.Severity) -> Color {
        switch severity {
        case .critical: dynamic(light: 0xD8263B, dark: 0xEC444E)
        case .high: dynamic(light: 0xC2410C, dark: 0xFF6900)
        case .medium: dynamic(light: 0xA16207, dark: 0xF0B100)
        case .low: dynamic(light: 0x2F7D4C, dark: 0x339657)
        }
    }

    /// The live dot (and "Working" label) on an agent that is working right
    /// now. Deep teal by day so the label keeps 4.5:1.
    static let live = dynamic(light: 0x0B766A, dark: 0x2DD4BF)

    private static func dynamic(light: UInt32, dark: UInt32) -> Color {
        Color(uiColor: dynamicUI(light: light, dark: dark))
    }

    private static func status(light: UInt32, dark: UInt32, bright: UInt32? = nil) -> Color {
        shaded { shade, isDark in UIColor(rgb: isDark ? (shade.brightStatus ? bright ?? dark : dark) : light) }
    }

    /// A colour of the person's theme, for whichever of light and dark is on.
    private static func themed(_ part: any KeyPath<ThemeShade, UInt32> & Sendable) -> Color { Color(uiColor: themedUI(part)) }

    private static func themedUI(_ part: any KeyPath<ThemeShade, UInt32> & Sendable) -> UIColor {
        UIColor { UIColor(rgb: ThemeChoice.current.shade(dark: $0.userInterfaceStyle == .dark)[keyPath: part]) }
    }

    private static func shaded(_ pick: @escaping @Sendable (ThemeShade, Bool) -> UIColor) -> Color {
        Color(uiColor: UIColor { traits in
            let dark = traits.userInterfaceStyle == .dark
            return pick(ThemeChoice.current.shade(dark: dark), dark)
        })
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
        // Scaled, so bar titles grow with the person's text size like the content.
        let titleFont = UIFontMetrics(forTextStyle: .headline)
            .scaledFont(for: UIFont(name: Weight.bold.rawValue, size: 17) ?? .boldSystemFont(ofSize: 17), maximumPointSize: 28)
        // A page title neither wraps nor shrinks: 35 points is the most that fits "Deals to look after" on the narrowest iPhone.
        let largeFont = UIFontMetrics(forTextStyle: .largeTitle)
            .scaledFont(for: UIFont(name: Weight.bold.rawValue, size: 30) ?? .boldSystemFont(ofSize: 30), maximumPointSize: 35)
        let nav = UINavigationBarAppearance()
        nav.configureWithDefaultBackground()
        let foregroundUI = themedUI(\.ink)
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
            // Inactive tabs muted, as on the website, not black.
            let mutedUI = themedUI(\.soft)
            item.normal.iconColor = mutedUI
            item.normal.titleTextAttributes = [.font: tabFont, .foregroundColor: mutedUI]
            item.selected.titleTextAttributes = [.font: tabFont]
            item.normal.badgeBackgroundColor = themedUI(\.accent)
            item.normal.badgeTextAttributes = [.foregroundColor: themedUI(\.onAccent)]
        }
        UITabBar.appearance().standardAppearance = tab
        UITabBar.appearance().scrollEdgeAppearance = tab
        // The iOS 26 tab bar ignores the appearance's normal icon colour.
        UITabBar.appearance().unselectedItemTintColor = themedUI(\.soft)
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

/// Fill and ink as colours; the palette is in GSAMNotify/AgentMessageSender.swift.
extension AvatarTint {
    static func fill(for name: String) -> Color {
        let tint = palette[index(for: name)]
        return Color(uiColor: GS.dynamicUI(light: tint.lightFill, dark: tint.darkFill))
    }

    static func ink(for name: String) -> Color {
        let tint = palette[index(for: name)]
        return Color(uiColor: GS.dynamicUI(light: tint.lightInk, dark: tint.darkInk))
    }
}

/// An agent's gem, a photo, or initials on a tinted disc.
struct Avatar: View {
    let name: String
    /// The id of the person or agent: their picture shows when `imagePath` gives none.
    var who: String?
    var symbol: String?
    /// An agent's gem, which the phone draws itself, or a picture on the server; initials show until that loads.
    var imagePath: String?
    var size: CGFloat = 48
    var live = false
    /// A gem turns under a finger: for the one big picture of a page.
    var turns = false
    /// What a gem stands on, when it is not the plain disc.
    var ground: LinearGradient?
    @Environment(\.gsamClient) private var client
    @Environment(\.displayScale) private var displayScale
    @State private var image: UIImage?

    private var path: String? { imagePath ?? Faces.shared.path(who) }
    private var gem: GemLook? { path.flatMap(GemLook.init(path:)) }
    private var isPhoto: Bool { path?.hasPrefix("/api/assets/") == true }

    /// People and organisations get their own tint; agents keep the neutral
    /// disc their gem sits on.
    private var tinted: Bool { path == nil && symbol == nil }

    var body: some View {
        let gem = gem, picture = image ?? gem.flatMap { AvatarCache.shared.drawn($0, pixels: size * displayScale) }
        ZStack {
            Circle().fill(tinted ? AvatarTint.fill(for: name) : GS.avatarFill)
            if let ground { Circle().fill(ground) }
            Circle().strokeBorder(GS.bubbleInBorder)
            if turns, let gem {
                TurningGem(look: gem, still: picture).padding(size * 0.05).frame(width: size, height: size).clipShape(.circle)
            } else if let picture {
                Image(uiImage: picture)
                    .resizable()
                    .aspectRatio(contentMode: isPhoto ? .fill : .fit)
                    .padding(isPhoto ? 0 : size * (gem == nil ? 0.1 : 0.05))
                    .frame(width: size, height: size)
                    .clipShape(.circle)
            } else if gem != nil {
                // Drawn within a moment: initials would only flash.
                Color.clear
            } else if let symbol {
                Image(systemName: symbol)
                    .font(.system(size: size * 0.4, weight: .medium))
                    .dynamicTypeSize(.large)
                    .foregroundStyle(GS.foreground)
            } else {
                Text(initials)
                    // Fixed to the disc: it must not grow with text size.
                    .font(.custom(GS.Weight.bold.rawValue, fixedSize: size * 0.34))
                    .foregroundStyle(tinted ? AvatarTint.ink(for: name) : GS.foreground)
            }
        }
        .frame(width: size, height: size)
        .overlay {
            if live { LiveRing(size: size) }
        }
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
        .task(id: path) {
            if path == nil { image = nil }
            if let gem { image = await AvatarCache.shared.draw(gem, pixels: size * displayScale); return }
            guard let path, let client else { return }
            image = await AvatarCache.shared.image(path: path, client: client)
        }
    }

    private var initials: String { AvatarTint.initials(name) }
}

/// A slow comet of light around an agent that is working. Still (a plain
/// ring) when Reduce Motion is on. Every ring turns on `RingClock`.
private struct LiveRing: View {
    let size: CGFloat
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.motion) private var motion
    @State private var visible = false
    private let clock = RingClock.shared

    var body: some View {
        let width = max(1.5, size * 0.05)
        let moving = motion.allows(visible: visible)
        Circle()
            .strokeBorder(
                AngularGradient(colors: [GS.live.opacity(0), GS.live.opacity(0.5), GS.live], center: .center),
                lineWidth: width
            )
            .rotationEffect(.degrees(reduceMotion ? 0 : clock.turn * 360))
            .padding(-width - 1)
            .accessibilityHidden(true)
            .onAppear { visible = true }
            .onDisappear { visible = false }
            .ridesRingClock(moving)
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
/// Bounded (200 images or about 40 MB, decoded), and emptied on a memory
/// warning; whatever goes is loaded again when next shown.
actor AvatarCache {
    static let shared = AvatarCache()
    nonisolated let images = NSCache<NSString, UIImage>()
    private nonisolated(unsafe) var warning: NSObjectProtocol?
    private let center: NotificationCenter

    init(countLimit: Int = 200, costLimit: Int = 40 * 1024 * 1024, center: NotificationCenter = .default) {
        self.center = center
        images.countLimit = countLimit
        images.totalCostLimit = costLimit
        warning = center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil) { [images] _ in
            images.removeAllObjects()
        }
    }

    deinit {
        if let warning { center.removeObserver(warning) }
    }

    /// The decoded size in bytes, the cache's cost.
    nonisolated static func cost(_ image: UIImage) -> Int {
        guard let cg = image.cgImage else { return Int(image.size.width * image.size.height * image.scale * image.scale * 4) }
        return cg.bytesPerRow * cg.height
    }

    func keep(_ image: UIImage, for path: String) {
        images.setObject(image, forKey: path as NSString, cost: Self.cost(image))
    }

    private nonisolated static func name(_ look: GemLook, _ pixels: CGFloat) -> (key: NSString, side: Int) {
        let side = pixels <= 96 ? 96 : pixels <= 192 ? 192 : 512
        return ("\(look.path)@\(side)" as NSString, side)
    }

    nonisolated func drawn(_ look: GemLook, pixels: CGFloat) -> UIImage? { images.object(forKey: Self.name(look, pixels).key) }

    /// Off the main thread, once for each look and size.
    func draw(_ look: GemLook, pixels: CGFloat) -> UIImage? {
        let (key, side) = Self.name(look, pixels)
        if let kept = images.object(forKey: key) { return kept }
        guard let image = GemArt.image(look, side: side) else { return nil }
        keep(image, for: key as String)
        return image
    }

    /// `maxSide` shrinks big pictures (deliverable files) before keeping them.
    func image(path: String, client: GSAMClient, maxSide: CGFloat? = nil) async -> UIImage? {
        if let look = GemLook(path: path) { return draw(look, pixels: maxSide ?? 512) }
        if let cached = images.object(forKey: path as NSString) { return cached }
        guard let data = try? await client.imageData(path: path), var image = UIImage(data: data) else { return nil }
        if let maxSide, max(image.size.width, image.size.height) > maxSide {
            let scale = maxSide / max(image.size.width, image.size.height)
            image = await image.byPreparingThumbnail(ofSize: CGSize(width: image.size.width * scale, height: image.size.height * scale)) ?? image
        } else {
            // Decoded here, not on the main thread at first draw.
            image = await image.byPreparingForDisplay() ?? image
        }
        keep(image, for: path)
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
    var colour = GS.primary

    var body: some View {
        Image("GreatstoneMark")
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(height: height)
            .foregroundStyle(colour)
            .accessibilityHidden(true)
    }
}

/// The empty and error states in Montserrat (ContentUnavailableView only
/// takes the system font).
struct GSEmptyState<Actions: View>: View {
    let title: String
    let symbol: String
    let message: String
    /// An agent's gem in place of the symbol.
    var look: GemLook?
    @ViewBuilder var actions: () -> Actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            // Over a list, the largest words were cut and the button hung over the edge.
            ViewThatFits(in: .vertical) {
                words
                ScrollView { words.padding(.vertical, 24).padding(.bottom, 80).frame(maxWidth: .infinity) }.background(GS.background)
            }
        } else {
            words
        }
    }

    private var words: some View {
        VStack(spacing: 10) {
            // At the largest text sizes the words need the room.
            if !typeSize.isAccessibilitySize {
                Group {
                    if let look { Avatar(name: title, imagePath: look.path, size: 116, turns: true) } else { EmptyStateGlyph(symbol: symbol) }
                }
                .padding(.bottom, 6)
            }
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

/// A search or a filter that finds nothing: a row under the list's own search box and
/// filters. In an overlay it covered them while the keyboard was up.
struct GSNoMatch: View {
    let title: String
    var message = "Try another word or filter."

    var body: some View {
        VStack(spacing: GS.Space.xs) {
            Text(title).font(GS.font(.title3, .bold)).foregroundStyle(GS.foreground)
            Text(message).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, GS.Space.xl)
        .padding(.horizontal, GS.Space.margin)
        .accessibilityElement(children: .combine)
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
    }
}

/// The empty state's symbol in the brand colours on a softly glowing glass
/// disc. It bounces once on appear, unless Reduce Motion is on.
private struct EmptyStateGlyph: View {
    let symbol: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shown = false

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: 38, weight: .medium))
            .symbolRenderingMode(.palette)
            .foregroundStyle(GS.primary, GS.live)
            .symbolEffect(.bounce.up, options: .nonRepeating, value: shown)
            .dynamicTypeSize(.large)
            .frame(width: 96, height: 96)
            .gsGlass(cornerRadius: 48, tint: GS.primary.opacity(0.10))
            .background {
                Circle()
                    .fill(RadialGradient(colors: [GS.primary.opacity(0.28), .clear], center: .center, startRadius: 20, endRadius: 80))
                    .frame(width: 170, height: 170)
            }
            .accessibilityHidden(true)
            .onAppear { if !reduceMotion { shown = true } }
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
    var email: String?
    var host: String?
    /// The web address of GSAM, for pages the app does not have.
    var webURL: URL?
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

/// The Greatstone mark, top left on every tab; it opens Settings. The only
/// logo on Today (APP-72).
struct AccountMenu: View {
    @State private var showsSettings = false

    var body: some View {
        Button {
            showsSettings = true
        } label: {
            // As wide as the icon buttons beside it, so Today's title stays centred.
            GreatstoneMark(height: 20)
                .frame(minWidth: 26, minHeight: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Settings and account")
        .sheet(isPresented: $showsSettings) { SettingsView() }
        #if DEBUG
        .onAppear {
            // `-GSAMDemo settings`: open it once, from the first tab that shows.
            if DemoMode.opensSettings { DemoMode.opensSettings = false; showsSettings = true }
        }
        #endif
    }
}

extension View {
    /// Rows without the disclosure chevron, as on the website.
    @ViewBuilder
    func gsHidesDisclosure() -> some View {
        // The API is in the iOS 26 SDK only; CI still builds with Xcode 16.
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            navigationLinkIndicatorVisibility(.hidden)
        } else {
            self
        }
        #else
        self
        #endif
    }
}
