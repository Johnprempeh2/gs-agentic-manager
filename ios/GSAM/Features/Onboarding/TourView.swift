import SwiftUI
import UserNotifications

/// The first-run tour: five paged glass cards over the aurora. The last card
/// asks for alerts the same way Settings does.
struct TourView: View {
    let onFinish: () -> Void
    @State private var page = 0
    @State private var alerts: UNAuthorizationStatus = .notDetermined
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            GS.background.ignoresSafeArea()
            AuroraBackground()
            Backdrop()
            VStack(spacing: 0) {
                HStack {
                    GreatstoneMark(height: 22)
                    Spacer()
                    if !isLast {
                        Button("Skip", action: onFinish)
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                            .buttonStyle(.gsTap(inset: 16))
                            .gsGlass(cornerRadius: 22, interactive: true)
                    }
                }
                .frame(minHeight: 44)
                .padding(.horizontal, 20)
                .padding(.top, 8)

                TabView(selection: $page) {
                    ForEach(Tour.pages) { item in
                        TourCard(page: item, isCurrent: page == item.id)
                            // A phone-sized card on iPad, not one stretched edge to edge.
                            .frame(maxWidth: 520, maxHeight: 760)
                            .padding(.horizontal, 20)
                            .padding(.top, 16)
                            .padding(.bottom, 16 + Self.shadow)
                            .tag(item.id)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .padding(.bottom, -Self.shadow)

                PageDots(count: Tour.pages.count, current: page)
                    .padding(.bottom, 20)

                footer
                    .settles(on: page)
                    .frame(maxWidth: 520)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 12)
            }
        }
        .task {
            alerts = await DecisionAlerts.permission()
            #if DEBUG
            if DemoMode.opensLastTourCard { page = Tour.pages.count - 1 }
            // `-GSAMTourCard 3` opens on a card, for screenshots.
            if UserDefaults.standard.integer(forKey: "GSAMTourCard") > 0 { page = UserDefaults.standard.integer(forKey: "GSAMTourCard") }
            #endif
        }
        .sensoryFeedback(.selection, trigger: page)
    }

    /// The pages cut off what reaches outside them, so they go on under the dots: room for the card's shadow to fade.
    private static let shadow: CGFloat = 48

    private var isLast: Bool { page == Tour.pages.count - 1 }

    private var alertsAreOn: Bool {
        [.authorized, .provisional, .ephemeral].contains(alerts)
    }

    @ViewBuilder
    private var footer: some View {
        VStack(spacing: 10) {
            if !isLast {
                Button {
                    withAnimation(reduceMotion ? nil : .smooth) { page += 1 }
                } label: {
                    Text("Next").frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            } else if alertsAreOn || alerts == .denied {
                Button(action: onFinish) {
                    Text("Get started").frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            } else {
                Button {
                    Task {
                        _ = await DecisionAlerts.requestPermission()
                        await RemotePush.start()
                        onFinish()
                        await DecisionAlerts.check()
                    }
                } label: {
                    Label("Turn on alerts", systemImage: "bell.badge.fill")
                        .frame(maxWidth: .infinity, minHeight: 52)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
                Button("Not now", action: onFinish)
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .buttonStyle(.gsTap)
            }
        }
        // The same height on every card, so the dots never jump.
        .frame(minHeight: 106, alignment: .top)
    }
}

/// One tour card: a glowing glass glyph, the words, and what it covers.
private struct TourCard: View {
    let page: Tour.Page
    let isCurrent: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.motion) private var motion
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var shown = false

    var body: some View {
        // Scrolls only when the words outgrow the card (the largest text sizes).
        ViewThatFits(in: .vertical) {
            card
            ScrollView { card }
                .scrollBounceBehavior(.basedOnSize)
        }
        .gsGlass(cornerRadius: 36)
        .onChange(of: isCurrent, initial: true) { _, current in
            guard !reduceMotion else { return }
            withAnimation(current ? .spring(duration: 0.7, bounce: 0.25).delay(0.08) : nil) { shown = current }
        }
    }

    private var card: some View {
        VStack(spacing: 0) {
            Spacer(minLength: 12)
            if !typeSize.isAccessibilitySize {
                glyph
                    .padding(.bottom, 36)
            }
            VStack(spacing: 12) {
                Text(page.eyebrow.uppercased())
                    .font(GS.font(.caption, .bold))
                    .tracking(1.6)
                    .foregroundStyle(GS.primary)
                Text(page.title)
                    .font(GS.font(.largeTitle, .bold))
                    .foregroundStyle(GS.foreground)
                Text(page.message)
                    .font(GS.font(.body))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .multilineTextAlignment(.center)
            .accessibilityElement(children: .combine)
            .offset(y: shown || reduceMotion ? 0 : 14)
            .opacity(shown || reduceMotion ? 1 : 0)

            Group { if page.picksTheme { ThemeDots() } else { chips } }
                .padding(.top, 28)
                .opacity(shown || reduceMotion ? 1 : 0)
            Spacer(minLength: 12)
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var glyph: some View {
        Image(systemName: page.symbol)
            .font(.system(size: 52, weight: .medium))
            .symbolRenderingMode(.palette)
            .foregroundStyle(GS.primary, GS.live)
            .symbolEffect(.breathe.pulse.byLayer, options: .repeat(.continuous), isActive: isCurrent && motion.allows(visible: true))
            .dynamicTypeSize(.large)
            .frame(width: 128, height: 128)
            .gsGlass(cornerRadius: 64, tint: GS.primary.opacity(0.12))
            .background {
                Circle()
                    .fill(RadialGradient(colors: [GS.primary.opacity(0.32), .clear], center: .center, startRadius: 24, endRadius: 120))
                    .frame(width: 240, height: 240)
            }
            .scaleEffect(shown || reduceMotion ? 1 : 0.85)
            .accessibilityHidden(true)
    }

    private var chips: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { chipViews }
            VStack(spacing: 8) { chipViews }
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var chipViews: some View {
        ForEach(page.chips, id: \.label) { chip in
            Label(chip.label, systemImage: chip.symbol)
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.foreground)
                .lineLimit(1)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(Capsule().fill(GS.limeWash))
                .overlay(Capsule().strokeBorder(GS.border))
        }
    }
}

/// Every theme as a disc: its page, with the mark in its colour. A tap wears it.
private struct ThemeDots: View {
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue
    @Environment(\.colorScheme) private var scheme

    /// Light or dark for a theme that has both, whatever the one being worn does.
    private var usual: ColorScheme {
        AppearanceChoice(rawValue: appearance)?.scheme
            ?? (theme.fixed == nil ? scheme : UIScreen.main.traitCollection.userInterfaceStyle == .dark ? .dark : .light)
    }

    var body: some View {
        VStack(spacing: GS.Space.m) {
            let all = ThemeChoice.allCases.filter { $0 != .own }
            ForEach([all.prefix(4), all.dropFirst(4)], id: \.first) { row in
                HStack(spacing: GS.Space.m) { ForEach(row, content: dot) }
            }
            Text(theme.label)
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.foreground)
                .accessibilityHidden(true)
        }
        .sensoryFeedback(.selection, trigger: theme)
    }

    private func dot(_ choice: ThemeChoice) -> some View {
        Button { theme = choice } label: {
            disc(choice.shade(dark: choice != .mono && (choice.fixed ?? usual) == .dark))
                .overlay { if choice == .mono { disc(choice.shade(dark: true)).mask(NightHalf()) } }
                .overlay(Circle().strokeBorder(GS.border))
                .padding(4)
                .overlay { if theme == choice { Circle().strokeBorder(GS.primary, lineWidth: 2) } }
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(choice.label)
        .accessibilityAddTraits(theme == choice ? .isSelected : [])
    }

    private func disc(_ shade: ThemeShade) -> some View {
        GreatstoneMark(height: 24, colour: Color(rgb: shade.accent))
            .frame(width: 48, height: 48)
            .background(Circle().fill(Color(rgb: shade.page)))
    }
}

/// Where you are in the tour: the current dot grows into a pill.
private struct PageDots: View {
    let count: Int
    let current: Int
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<count, id: \.self) { index in
                Capsule()
                    .fill(index == current ? GS.primary : GS.mutedForeground.opacity(0.3))
                    .frame(width: index == current ? 22 : 7, height: 7)
            }
        }
        .animation(reduceMotion ? nil : .smooth, value: current)
        .accessibilityElement()
        .accessibilityLabel("Card \(current + 1) of \(count)")
    }
}
