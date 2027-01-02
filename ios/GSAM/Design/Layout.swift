import SwiftUI

// The layout pieces every screen shares (design direction, 21 Dec 2026):
// spacing tokens, one section header, one picker and one tab-root scaffold.

extension GS {
    /// Spacing. Screens use these, never raw numbers.
    enum Space {
        static let xs: CGFloat = 4
        static let s: CGFloat = 8
        static let m: CGFloat = 12
        static let l: CGFloat = 16
        static let xl: CGFloat = 24
        static let xxl: CGFloat = 32
        /// Left and right edge of every screen.
        static let margin: CGFloat = l
        /// Between two sections of a screen.
        static let section: CGFloat = xl
    }

    enum Radius {
        /// Cards; their content sits `Space.l` in.
        static let card: CGFloat = 20
    }

    enum Size {
        /// A search field or picker: one row of controls.
        static let control: CGFloat = 44
        /// The shortest row inside a card.
        static let row: CGFloat = 56
        /// A row's leading icon in its circle (Today's grouped rows).
        static let icon: CGFloat = 32
        /// The leading accent inside a card (Desk's severity).
        static let accent: CGFloat = 3
    }
}

// MARK: Section header

/// A section's name: footnote semibold, muted, sentence case, with an
/// optional count ("Deliverables · 6") and a trailing action.
struct GSSectionHeader: View {
    let title: String
    var count: Int?
    var symbol: String?
    var onCard: Bool
    var actionTitle: String?
    var action: (() -> Void)?

    init(_ title: String, count: Int? = nil, symbol: String? = nil, onCard: Bool = false, actionTitle: String? = nil, action: (() -> Void)? = nil) {
        self.title = title
        self.count = count
        self.symbol = symbol
        self.onCard = onCard
        self.actionTitle = actionTitle
        self.action = action
    }

    /// "Deliverables · 6", or the title alone.
    static func text(_ title: String, count: Int?) -> String {
        count.map { "\(title) · \($0)" } ?? title
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: GS.Space.s) {
            HStack(spacing: GS.Space.xs) {
                if let symbol { Image(systemName: symbol).imageScale(.small) }
                Text(Self.text(title, count: count))
            }
            .font(GS.font(.footnote, .semibold))
            .foregroundStyle(GS.mutedForeground)
            .textCase(nil)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            .gsOffLines(!onCard)
            Spacer(minLength: 0)
            if let actionTitle, let action {
                Button(action: action) {
                    Text(actionTitle)
                        // A full-size target, however small the words.
                        .frame(minHeight: GS.Size.control)
                        .contentShape(Rectangle())
                }
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: Words as a button

/// A button that is only words: the finger-sized room around them answers too.
/// A `.frame` set on the button from outside only looks that big.
struct GSTapButtonStyle: PrimitiveButtonStyle {
    var inset: CGFloat = 0
    var minWidth: CGFloat?
    var maxWidth: CGFloat?
    @Environment(\.dynamicTypeSize) private var typeSize

    func makeBody(configuration: Configuration) -> some View {
        Button(role: configuration.role, action: configuration.trigger) {
            configuration.label
                .padding(.horizontal, inset)
                .padding(.vertical, typeSize.isAccessibilitySize ? GS.Space.s : 0)
                .frame(minWidth: minWidth, maxWidth: maxWidth, minHeight: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
    }
}

extension PrimitiveButtonStyle where Self == GSTapButtonStyle {
    static var gsTap: Self { .init() }
    static func gsTap(inset: CGFloat = 0, minWidth: CGFloat? = nil, maxWidth: CGFloat? = nil) -> Self {
        .init(inset: inset, minWidth: minWidth, maxWidth: maxWidth)
    }
}

// MARK: Grouped card

/// Rows on one card, divided: Today's team, tasks and meetings. A row that
/// draws nothing leaves no gap or divider; no rows, no card. Each row is at
/// least `Size.row` tall, `Space.l` in from the card's edge.
struct GSGroupedCard<Content: View>: View {
    /// Where a divider starts: past the rows' leading icon.
    var dividerInset: CGFloat = GS.Space.l
    @ViewBuilder var content: Content

    var body: some View {
        Group(subviews: content) { rows in
            if !rows.isEmpty {
                VStack(spacing: 0) {
                    ForEach(rows.indices, id: \.self) { index in
                        if index > 0 { Divider().overlay(GS.border).padding(.leading, dividerInset) }
                        rows[index]
                            .padding(.horizontal, GS.Space.l)
                            .padding(.vertical, GS.Space.s)
                            .frame(maxWidth: .infinity, minHeight: GS.Size.row, alignment: .leading)
                    }
                }
                .gsClearCard()
            }
        }
    }
}

// MARK: Undo

/// "Approved: Release v2 to live" with Undo, at the bottom of the screen for a few seconds.
struct GSUndoBar: View {
    let symbol: String
    var tint = GS.primary
    let text: String
    var bottomPadding: CGFloat = 8
    let undo: () -> Void

    /// How long the way back stays: longer for somebody who has to find it by ear.
    static var seconds: Double { UIAccessibility.isVoiceOverRunning ? 20 : 6 }

    var body: some View {
        HStack(spacing: 12) {
            // Hidden: a tick reads as "Selected".
            Image(systemName: symbol).foregroundStyle(tint).accessibilityHidden(true)
            Text(text)
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.foreground)
                .lineLimit(3)
                .padding(.vertical, 8)
            Spacer(minLength: 4)
            Button("Undo", action: undo)
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.gsTap(minWidth: GS.Size.control))
                .fixedSize()
        }
        // Larger, and neither the words nor "Undo" fit on a phone.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, 16)
        .gsGlass(cornerRadius: 24)
        .padding(.horizontal, 16)
        .padding(.bottom, bottomPadding)
        .gsTransition(.move(edge: .bottom).combined(with: .opacity))
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: "Undo", undo)
        .onChange(of: text, initial: true) { AccessibilityNotification.Announcement(text).post() }
    }
}

// MARK: Picker

/// One glass capsule of segments, the chosen one filled in the brand colour.
/// It replaces the system segmented control and the custom scope pills.
/// The segments share the width while they fit; at large text sizes two stack,
/// so neither choice is off screen, and more scroll sideways. VoiceOver reads each as
/// a button, the chosen one "selected"; a change ticks the selection haptic.
///
///     GSPicker("Show", selection: $segment, options: [
///         .init(.decisions, "Decisions"), .init(.deliverables, "Deliverables"),
///     ])
struct GSPicker<Value: Hashable>: View {
    struct Option: Identifiable {
        let value: Value
        let label: String
        var symbol: String?
        var count: Int?
        var id: Value { value }

        init(_ value: Value, _ label: String, symbol: String? = nil, count: Int? = nil) {
            self.value = value
            self.label = label
            self.symbol = symbol
            self.count = count
        }
    }

    let title: String
    @Binding var selection: Value
    let options: [Option]
    @Namespace private var namespace
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(_ title: String, selection: Binding<Value>, options: [Option]) {
        self.title = title
        _selection = selection
        self.options = options
    }

    /// "Updates, 3": what VoiceOver reads for a segment, before "selected".
    static func spokenLabel(_ option: Option) -> String {
        option.count.map { "\(option.label), \($0)" } ?? option.label
    }

    static func traits(selected: Bool) -> AccessibilityTraits {
        selected ? [.isButton, .isSelected] : .isButton
    }

    /// Picks `value`; picking the chosen one again changes nothing.
    func select(_ value: Value) {
        guard value != selection else { return }
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.25)) { selection = value }
    }

    var body: some View {
        ScrollViewReader { proxy in
            // Roomy and shared out; then tighter; then two stack and more scroll.
            ViewThatFits(in: .horizontal) {
                plate(segments(fill: true, inset: GS.Space.l), Capsule())
                plate(segments(fill: true, inset: GS.Space.s), Capsule())
                if options.count == 2 {
                    plate(VStack(spacing: GS.Space.xs) { ForEach(options) { segment($0, fill: true, inset: GS.Space.m, wraps: true) } },
                          RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
                } else {
                    plate(ScrollView(.horizontal, showsIndicators: false) {
                        segments(fill: false, inset: GS.Space.m)
                    }, Capsule())
                    .onAppear { proxy.scrollTo(selection, anchor: .center) }
                }
            }
            .onChange(of: selection) { _, value in
                withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(value, anchor: .center) }
            }
        }
        .sensoryFeedback(.selection, trigger: selection)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(title)
    }

    private func plate(_ content: some View, _ shape: some InsettableShape) -> some View {
        content.padding(GS.Space.xs).frame(minHeight: GS.Size.control).gsGlass(shape)
    }

    private func segments(fill: Bool, inset: CGFloat) -> some View {
        HStack(spacing: 0) {
            ForEach(options) { option in
                segment(option, fill: fill, inset: inset)
            }
        }
    }

    private func segment(_ option: Option, fill: Bool, inset: CGFloat, wraps: Bool = false) -> some View {
        let selected = option.value == selection
        let shape = wraps ? AnyShape(RoundedRectangle(cornerRadius: GS.Radius.card - GS.Space.xs, style: .continuous)) : AnyShape(Capsule())
        return Button { select(option.value) } label: {
            HStack(spacing: GS.Space.xs) {
                if let symbol = option.symbol { Image(systemName: symbol).imageScale(.small) }
                Text(option.label)
                if let count = option.count {
                    Text("\(count)")
                        .font(GS.font(.caption, .bold))
                        .monospacedDigit()
                        .opacity(0.75)
                }
            }
            .font(GS.font(.subheadline, .semibold))
            .lineLimit(wraps ? nil : 1)
            .fixedSize(horizontal: !wraps, vertical: true)
            .foregroundStyle(selected ? GS.primaryForeground : GS.foreground)
            .padding(.horizontal, inset)
            .frame(maxWidth: fill ? .infinity : nil, minHeight: GS.Size.control - 2 * GS.Space.xs)
            .background {
                if selected {
                    shape.fill(GS.primary)
                        .matchedGeometryEffect(id: "selected", in: namespace)
                }
            }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .id(option.value)
        .accessibilityLabel(Self.spokenLabel(option))
        .accessibilityAddTraits(Self.traits(selected: selected))
    }
}

// MARK: Screen scaffold

/// The icon right beside its words. In a List, iOS gives a Label a wide icon column.
/// `iconWidth` lines up the words of labels under each other.
struct CompactLabelStyle: LabelStyle {
    var iconWidth: CGFloat?

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: GS.Space.xs) {
            configuration.icon.frame(minWidth: iconWidth)
            configuration.title
        }
    }
}

extension View {
    /// The header every tab root shares: the large title (and an optional
    /// subtitle), the Greatstone mark top left (Settings), at most two
    /// trailing toolbar buttons, and at most one control row under the title
    /// (one `GSPicker` or one `SearchField`), pinned while the content
    /// scrolls. Apply it to the root view inside the tab's NavigationStack,
    /// so pushed screens keep their own inline bar and none of this.
    ///
    ///     List { … }
    ///         .gsScreen("Desk", subtitle: "3 need you") {
    ///             Button("One at a time", systemImage: "rectangle.stack") { … }
    ///         } controls: {
    ///             GSPicker("Show", selection: $segment, options: …)
    ///         }
    func gsScreen<Trailing: View, Controls: View>(
        _ title: String,
        subtitle: String? = nil,
        account: Bool = true,
        @ViewBuilder trailing: () -> Trailing = { EmptyView() },
        @ViewBuilder controls: () -> Controls = { EmptyView() }
    ) -> some View {
        modifier(GSScreen(title: title, subtitle: subtitle, account: account, trailing: trailing(), controls: controls()))
    }

    /// A soft fade into the background along the bottom edge, so content
    /// slides under the floating tab bar, a composer or a bottom search bar
    /// instead of stopping at a hard line. Put it on the scroll view itself,
    /// inside any bottom `safeAreaInset`, so the fade sits above the bar.
    /// `page` is the colour behind the content, when it is not the usual one.
    func gsScrollEdgeFade(page: Color = GS.background) -> some View { modifier(ScrollEdgeFade(page: page)) }

    /// For a page whose header already says its name: the bar repeats the name
    /// only once that header has scrolled away.
    func gsTitleAfterScroll(_ title: String, past: CGFloat) -> some View { modifier(TitleAfterScroll(title: title, past: past)) }

    /// The page colour and background with a light at the top, from the very top of the
    /// screen: a glow that starts under the bar shows a hard line there.
    func gsTopGlow(height: CGFloat) -> some View {
        background {
            GS.background.overlay(alignment: .top) {
                AuroraBackground()
                    .frame(height: height)
                    .mask(LinearGradient(colors: [.black, .black.opacity(0)], startPoint: .center, endPoint: .bottom))
            }
            .overlay { Backdrop(strength: 0.45) }
            .ignoresSafeArea()
        }
    }
}

private struct TitleAfterScroll: ViewModifier {
    let title: String
    let past: CGFloat
    @State private var isShown = false

    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > past } action: { _, isPast in
                withAnimation(.easeInOut(duration: 0.2)) { isShown = isPast }
            }
            // Still the page's name for Back buttons.
            .navigationTitle(title)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    Text(title)
                        .font(GS.font(.headline, .bold))
                        .lineLimit(1)
                        .opacity(isShown ? 1 : 0)
                        .accessibilityHidden(!isShown)
                }
            }
    }
}

/// The scroll view's bottom safe area is exactly what sits over it (the
/// floating tab bar, a bar such as Ask Everest, a composer, the home
/// indicator); its content insets also count content margins. The fade
/// ramps in over `GS.Space.xl` above the bars and is solid from their top to
/// the bottom of the screen, so nothing reads through the glass (APP-53: a
/// ramp across the whole height left cards half-visible under the bars). On
/// iOS 26 and later it replaces the system's bottom scroll-edge effect, which
/// draws the content again inside the bar, over any fade.
struct ScrollEdgeFade: ViewModifier {
    var page = GS.background
    @State private var bars: CGFloat = 0

    func body(content: Content) -> some View {
        hidingSystemEdge(content)
            .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.bottom } action: { bars = $0 }
            // The overlay ends at the top of the bars. The ramp sits there and
            // the solid part is moved down behind them by its own height.
            // `ignoresSafeArea` did that move before, and on iOS 26 it left
            // the solid part above the bars, over the newest messages
            // (APP-54). Only the ramp can cover content now, whatever `bars` is.
            .overlay(alignment: .bottom) {
                LinearGradient(
                    stops: [
                        .init(color: page.opacity(0), location: 0),
                        .init(color: page.opacity(0.6), location: 0.5),
                        .init(color: page, location: 1),
                    ],
                    startPoint: .top, endPoint: .bottom
                )
                .frame(height: GS.Space.xl)
                .overlay(alignment: .bottom) {
                    page.frame(height: bars).offset(y: bars)
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
            }
    }

    @ViewBuilder
    private func hidingSystemEdge(_ content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            content.scrollEdgeEffectHidden(true, for: .bottom)
        } else {
            content
        }
        #else
        content
        #endif
    }
}

private struct GSScreen<Trailing: View, Controls: View>: ViewModifier {
    let title: String
    let subtitle: String?
    let account: Bool
    let trailing: Trailing
    let controls: Controls

    func body(content: Content) -> some View {
        controlRow(content)
            .gsTopGlow(height: 420)
            .navigationTitle(title)
            // With a pinned row under it, the title keeps one size on the
            // bar's own row. A large title that collapses changes the row's
            // place, which moves the list, which changes the title again: on
            // iOS 26 the screen shook at the top (APP-55).
            .toolbarTitleDisplayMode(Controls.self == EmptyView.self ? .large : .inlineLarge)
            .modifier(Subtitle(text: subtitle))
            .toolbar {
                if account {
                    ToolbarItem(placement: .topBarLeading) { AccountMenu() }
                }
                if Trailing.self != EmptyView.self {
                    ToolbarItemGroup(placement: .topBarTrailing) { trailing }
                }
            }
    }

    @ViewBuilder
    private func controlRow(_ content: Content) -> some View {
        if Controls.self == EmptyView.self {
            content
        } else {
            let row = controls
                .padding(.horizontal, GS.Space.margin)
                // On iPad, line the row up with readable-width content below it.
                .frame(maxWidth: Adaptive.readableWidth)
                .frame(maxWidth: .infinity)
                .padding(.top, GS.Space.xs)
                .padding(.bottom, GS.Space.s)
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                // Rides the bar's scroll-edge effect, so rows blur under it.
                content.safeAreaBar(edge: .top) { row }
            } else {
                content.safeAreaInset(edge: .top, spacing: 0) { row.background(GS.background) }
            }
            #else
            content.safeAreaInset(edge: .top, spacing: 0) { row.background(GS.background) }
            #endif
        }
    }
}

/// The line under the large title (iOS 26 and later; earlier, none).
private struct Subtitle: ViewModifier {
    let text: String?

    func body(content: Content) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), let text {
            content.navigationSubtitle(text)
        } else {
            content
        }
        #else
        content
        #endif
    }
}
