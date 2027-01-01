import SwiftUI

/// "Your week": full-screen story cards. Tap right for next, left for back,
/// hold to pause, swipe down to close. Each card moves on after six seconds,
/// except while VoiceOver runs, where the card is one element with next and
/// back actions.
struct WeekRecapView: View {
    let session: Session
    let messages: ConversationsModel
    let onSessionEnded: @MainActor () -> Void

    @State private var model: WeekRecapModel
    @State private var index = 0
    @State private var progress: Double = 0
    /// A finger is down. iOS resets it when its own pull-down takes the touch over.
    @GestureState private var holding = false
    @State private var plan: Conversation?
    @State private var shareImage: Image?
    /// The company's own logo for the shared picture, with one company.
    @State private var logo: UIImage?
    /// The share menu was opened on this card: it waits here until the story is touched again.
    @State private var sharing = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let seconds: Double = 6

    init(session: Session, messages: ConversationsModel, year: WeekStats? = nil, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.messages = messages
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: WeekRecapModel(session: session, ready: year, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        ZStack {
            WeekBackdrop(still: false)
            switch model.state {
            case .loading:
                ProgressView().tint(GS.primary).controlSize(.large)
                    .accessibilityLabel("Loading your week")
            case let .failed(message):
                GSEmptyState(title: "Your week did not load", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(GSPrimaryButtonStyle())
                }
                .padding(24)
            case let .loaded(stats):
                story(stats)
            }
            if case .loaded = model.state {} else { closeButton.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing).padding(16) }
        }
        .environment(\.colorScheme, .dark)
        .statusBarHidden()
        .task {
            if session.companies.count == 1 { logo = await CompanyLogo.image(Faces.shared.path(session.companies[0].id), client: session.client) }
        }
        .task {
            await model.load()
            #if DEBUG
            if DemoMode.weekCard > 0 { index = DemoMode.weekCard; DemoMode.weekCard = 0 }
            if DemoMode.weekHold { progress = 0.45 }
            #endif
        }
        .sheet(item: $plan) { conversation in
            AskLeadSheet(conversation: conversation, session: session, onSessionEnded: onSessionEnded, draft: planMessage)
        }
    }

    private var planMessage: String {
        if case let .loaded(stats) = model.state { stats.planMessage } else { WeekRecap.planMessage }
    }

    // MARK: Story

    private func story(_ stats: WeekStats) -> some View {
        let cards = WeekRecap.cards(for: stats)
        let card = cards[min(index, cards.count - 1)]
        return VStack(spacing: 0) {
            VStack(spacing: 12) {
                WeekProgressBars(count: cards.count, index: index, progress: progress)
                HStack(spacing: 10) {
                    GreatstoneMark(height: 20)
                    Text(stats.title)
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.foreground)
                    Spacer()
                    if let shareImage {
                        ShareLink(item: shareImage, preview: SharePreview("\(stats.title) at \(stats.company)", image: shareImage)) {
                            Image(systemName: "square.and.arrow.up")
                                .font(.body.weight(.semibold))
                                .gsIconButton()
                        }
                        .foregroundStyle(GS.foreground)
                        .gsGlass(cornerRadius: 22, interactive: true)
                        .accessibilityLabel("Share this card")
                        .simultaneousGesture(TapGesture().onEnded { sharing = true })
                    }
                    closeButton
                }
            }
            .gsClearsWindowButtons()
            .padding(.horizontal, 16)
            .padding(.top, 8)

            WeekCardView(card: card, stats: stats, animates: !reduceMotion)
                .id(card)
                .transition(reduceMotion ? .opacity : .asymmetric(insertion: .opacity.combined(with: .scale(scale: 1.03)), removal: .opacity))
                .padding(.horizontal, 24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .contentShape(Rectangle())
                // Beside, not instead of, the zoom's own pull-down.
                .simultaneousGesture(press(cards: cards))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(WeekRecap.spoken(card, stats))
                .accessibilityHint("Swipe up or down for the next or previous card")
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: step(1, cards: cards)
                    case .decrement: step(-1, cards: cards)
                    @unknown default: break
                    }
                }
                .accessibilityAction(named: "Next card") { step(1, cards: cards) }
                .accessibilityAction(named: "Previous card") { step(-1, cards: cards) }

            if card == .next {
                planButton
                    .padding(.horizontal, 24)
                    .padding(.bottom, 12)
            }
        }
        // A phone-shaped story on iPad; the backdrop still fills the screen.
        .frame(maxWidth: 520)
        .task(id: ShareKey(index: index, logo: logo != nil)) { shareImage = render(card, stats) }
        .task(id: TimerKey(index: index, holding: holding || sharing || plan != nil, voiceOver: voiceOver)) { await tick(cards: cards) }
    }

    private struct ShareKey: Hashable { let index: Int; let logo: Bool }
    private struct TimerKey: Hashable { let index: Int; let holding: Bool; let voiceOver: Bool }

    /// Fills the bar over six seconds, then moves on. Paused while held, while
    /// sharing or planning, and always under VoiceOver.
    private func tick(cards: [RecapCard]) async {
        guard !voiceOver else { return }
        #if DEBUG
        if DemoMode.weekHold { return }
        #endif
        while !Task.isCancelled {
            try? await Task.sleep(for: .milliseconds(50))
            if Task.isCancelled || holding || sharing || plan != nil { return }
            progress = min(1, progress + 0.05 / Self.seconds)
            if progress >= 1 {
                if index < cards.count - 1 { step(1, cards: cards) } else { return }
            }
        }
    }

    private func step(_ by: Int, cards: [RecapCard]) {
        let next = index + by
        if next >= cards.count { dismiss(); return }
        withAnimation(reduceMotion ? nil : .smooth(duration: 0.35)) {
            index = max(0, next)
            progress = 0
        }
    }

    /// One gesture for the lot: a quick touch is a tap (left third goes back),
    /// a longer one holds, a pull down closes.
    private func press(cards: [RecapCard]) -> some Gesture {
        DragGesture(minimumDistance: 0)
            .updating($holding) { _, holding, _ in holding = true }
            .onChanged { if $0.translation == .zero { touchedAt = $0.time } }
            .onEnded { value in
                sharing = false
                let quick = value.time.timeIntervalSince(touchedAt ?? value.time) < 0.25
                if value.translation.height > 120 {
                    dismiss()
                } else if quick, abs(value.translation.width) < 12, abs(value.translation.height) < 12 {
                    step(value.startLocation.x < 120 ? -1 : 1, cards: cards)
                }
            }
    }

    @State private var touchedAt: Date?

    private var closeButton: some View {
        Button { dismiss() } label: {
            Image(systemName: "xmark")
                .font(.body.weight(.semibold))
                .gsIconButton()
        }
        .foregroundStyle(GS.foreground)
        .gsGlass(cornerRadius: 22, interactive: true)
        .accessibilityLabel("Close")
    }

    private var lead: (Agent, Company)? {
        for group in messages.agents {
            if let lead = group.agents.lead(preferring: group.company.defaultChatAgentId) { return (lead, group.company) }
        }
        return nil
    }

    @ViewBuilder
    private var planButton: some View {
        let lead = lead
        Button {
            if let (agent, company) = lead { plan = messages.conversation(for: agent, in: company) }
        } label: {
            Label("Plan with \(lead?.0.name ?? "your lead")", systemImage: "sparkles")
                .frame(maxWidth: .infinity, minHeight: 52)
        }
        .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
        .disabled(lead == nil)
        .accessibilityHint("Opens a chat with \"\(planMessage)\" ready to send")
        .task { if case .loading = messages.state { await messages.loadIfStale() } }
    }

    /// The card as a picture: a clean branded layout, no controls.
    @MainActor
    private func render(_ card: RecapCard, _ stats: WeekStats) -> Image? {
        let renderer = ImageRenderer(content: WeekShareCard(card: card, stats: stats, logo: logo))
        renderer.scale = 3
        return renderer.uiImage.map { Image(uiImage: $0) }
    }
}

// MARK: Pieces

/// The moving aurora behind Today and the tour, with a lime glow. Still for
/// a shared picture, and under Reduce Motion (AuroraBackground's own rule).
struct WeekBackdrop: View {
    var still: Bool

    var body: some View {
        ZStack {
            GS.background
            if still {
                LinearGradient(colors: [Color(rgb: ThemeChoice.current.shade(dark: true).glow.0), GS.background], startPoint: .top, endPoint: .bottom)
            } else {
                AuroraBackground()
            }
            RadialGradient(colors: [GS.primary.opacity(0.16), .clear], center: .topTrailing, startRadius: 10, endRadius: 420)
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

struct WeekProgressBars: View {
    let count: Int
    let index: Int
    let progress: Double

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0 ..< count, id: \.self) { i in
                Capsule()
                    .fill(GS.foreground.opacity(0.22))
                    .overlay(alignment: .leading) {
                        GeometryReader { geo in
                            Capsule()
                                .fill(GS.foreground)
                                .frame(width: geo.size.width * (i < index ? 1 : i == index ? progress : 0))
                        }
                    }
                    .frame(height: 3)
            }
        }
        .accessibilityElement()
        .accessibilityLabel("Card \(index + 1) of \(count)")
    }
}

/// A number that counts up to `value` once, unless motion is off.
struct CountUp: View {
    let value: Int
    var animates = true
    var format: (Int) -> String = { $0.formatted() }
    @State private var shown = 0

    var body: some View {
        Text(format(animates ? shown : value))
            .contentTransition(.numericText(value: Double(shown)))
            .monospacedDigit()
            .onAppear {
                guard animates else { return }
                shown = 0
                withAnimation(.smooth(duration: 1.2).delay(0.15)) { shown = value }
            }
    }
}

/// One card's content, shared by the story and the picture.
struct WeekCardView: View {
    let card: RecapCard
    let stats: WeekStats
    var animates = true
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        ViewThatFits(in: .vertical) {
            content
            // Room at the sides inside the scroll view, so a glow is not cut at its edge.
            ScrollView { content.padding(.horizontal, 24) }.scrollIndicators(.hidden).padding(.horizontal, -24)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 20) {
            Spacer(minLength: 8)
            switch card {
            case .intro: intro
            case .shipped: shipped
            case .months: months
            case .team: team
            case .decisions: decisions
            case .deals: deals
            case .spend: spend
            case .next: next
            }
            Spacer(minLength: 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func eyebrow(_ text: String, _ symbol: String) -> some View {
        Label(text.uppercased(), systemImage: symbol)
            .font(GS.font(.caption, .bold))
            .tracking(1.8)
            .foregroundStyle(GS.primary)
    }

    private func headline(_ text: String) -> some View {
        GSBigTitle(text, size: 34).foregroundStyle(GS.foreground)
    }

    private func big(_ value: Int, format: @escaping (Int) -> String = { $0.formatted() }) -> some View {
        CountUp(value: value, animates: animates, format: format)
            .font(GS.font(size: 112, .bold, relativeTo: .largeTitle))
            .foregroundStyle(GS.primary)
            .minimumScaleFactor(0.4)
            .lineLimit(1)
            .shadow(color: GS.primary.opacity(0.35), radius: 24)
    }

    private func sub(_ text: String) -> some View {
        Text(text)
            .font(GS.font(.title3, .medium))
            .foregroundStyle(GS.mutedForeground)
    }

    // MARK: Cards

    private var intro: some View {
        VStack(alignment: .leading, spacing: 22) {
            if !typeSize.isAccessibilitySize { GreatstoneMark(height: 72).shadow(color: GS.primary.opacity(0.5), radius: 30) }
            eyebrow(stats.year == nil ? "Your week" : "Your year", "calendar")
            GSBigTitle("\(stats.title) at\n\(stats.company)", size: 44).foregroundStyle(GS.foreground)
            Text(WeekRecap.range(stats, calendar: .current))
                .font(GS.font(.headline, .semibold))
                .foregroundStyle(GS.foreground)
                .padding(.horizontal, 16).padding(.vertical, 10)
                .gsGlass(cornerRadius: 20)
            if stats.isQuiet {
                sub(WeekRecap.quiet)
            } else {
                GSAdaptiveStack(spacing: 10) {
                    if stats.shipped > 0 { chip(stats.shipped.formatted(), "shipped") }
                    if stats.decisions > 0 { chip("\(stats.decisions)", stats.decisions == 1 ? "decision" : "decisions") }
                    if !stats.team.isEmpty { chip("\(stats.team.count)", stats.team.count == 1 ? "agent" : "agents") }
                }
            }
        }
    }

    private func chip(_ value: String, _ label: String) -> some View {
        // One line each where the chips are stacked, so the card stays short.
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
        return layout {
            Text(value).font(GS.font(.title2, .bold)).foregroundStyle(GS.primary)
            Text(label).font(GS.font(.footnote, .medium)).foregroundStyle(GS.mutedForeground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .gsGlass(cornerRadius: 20)
    }

    private var shipped: some View {
        VStack(alignment: .leading, spacing: 16) {
            eyebrow("Shipped", "checkmark.seal.fill")
            big(stats.shipped)
            sub(stats.shipped == 1 ? "task your agents finished" : "tasks your agents finished")
            if let year = stats.year, year.perDay != nil || year.busiestDay != nil {
                GSAdaptiveStack(spacing: 10) {
                    if let pace = year.perDay { tile(pace.formatted(), "a day, on average", "calendar") }
                    if let day = year.busiestDay { tile(day.finished.formatted(), "on \(YearRecap.day(day.date, calendar: .current)), the busiest day", "bolt.fill") }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            if !stats.topTitles.isEmpty {
                VStack(spacing: 10) {
                    ForEach(Array(stats.topTitles.enumerated()), id: \.offset) { i, title in
                        HStack(spacing: 12) {
                            Text("\(i + 1)")
                                .font(GS.font(.subheadline, .bold))
                                .foregroundStyle(GS.primaryForeground)
                                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                                .frame(width: 30, height: 30)
                                .background(Circle().fill(GS.primary))
                            Text(title)
                                .font(GS.font(.body, .semibold))
                                .foregroundStyle(GS.foreground)
                                .gsLineLimit(2)
                            Spacer(minLength: 0)
                        }
                        .padding(12)
                        .gsGlass(cornerRadius: 18)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var months: some View {
        if let year = stats.year {
            let best = YearRecap.bestMonth(year)
            let most = Double(max(1, year.months[best]))
            VStack(alignment: .leading, spacing: 18) {
                eyebrow("Month by month", "chart.bar.fill")
                headline("\(YearRecap.monthName(best)) was the biggest month")
                sub("\(WeekRecap.count(year.months[best], "task")) finished")
                HStack(alignment: .bottom, spacing: 6) {
                    ForEach(0 ..< 12, id: \.self) { month in
                        VStack(spacing: 8) {
                            Capsule()
                                .fill(month == best ? AnyShapeStyle(GS.primary) : AnyShapeStyle(GS.foreground.opacity(0.28)))
                                .frame(height: max(4, 190 * Double(year.months[month]) / most))
                            Text(YearRecap.monthName(month).prefix(1))
                                .font(GS.font(.caption, .bold))
                                .foregroundStyle(month == best ? GS.primary : GS.mutedForeground)
                                .dynamicTypeSize(...DynamicTypeSize.xLarge)
                        }
                        .frame(maxWidth: .infinity)
                    }
                }
                .padding(16)
                .gsGlass(cornerRadius: 22)
            }
        }
    }

    private var team: some View {
        VStack(alignment: .leading, spacing: 18) {
            eyebrow("Your team", "person.2.fill")
            if let busiest = stats.busiest {
                GSAdaptiveStack(spacing: 16) {
                    Avatar(name: busiest.name, imagePath: busiest.avatarPath, size: 84)
                        .overlay(alignment: .topTrailing) {
                            Image(systemName: "crown.fill")
                                .font(.title3)
                                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                                .foregroundStyle(GS.primary)
                                .rotationEffect(.degrees(18))
                                .offset(x: 8, y: -10)
                        }
                        .shadow(color: GS.primary.opacity(0.4), radius: 20)
                    VStack(alignment: .leading, spacing: 4) {
                        headline("\(busiest.name) was busiest")
                        sub("\(busiest.finished.formatted()) finished")
                    }
                }
                let most = Double(max(1, busiest.finished))
                VStack(spacing: 10) {
                    ForEach(stats.team.prefix(5)) { agent in
                        HStack(spacing: 12) {
                            Avatar(name: agent.name, imagePath: agent.avatarPath, size: 36)
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text(agent.name).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                                    Spacer()
                                    Text(agent.finished.formatted()).font(GS.font(.subheadline, .bold)).foregroundStyle(GS.primary).monospacedDigit()
                                }
                                GeometryReader { geo in
                                    Capsule().fill(GS.foreground.opacity(0.12))
                                        .overlay(alignment: .leading) {
                                            Capsule().fill(GS.primary).frame(width: geo.size.width * Double(agent.finished) / most)
                                        }
                                }
                                .frame(height: 6)
                            }
                        }
                    }
                }
                .padding(16)
                .gsGlass(cornerRadius: 22)
            }
        }
    }

    private var decisions: some View {
        VStack(alignment: .leading, spacing: 16) {
            eyebrow("Decisions", "checklist")
            big(stats.decisions)
            sub(stats.decisions == 1 ? "decision you made" : "decisions you made")
            if stats.fastestAnswer != nil {
                GSAdaptiveStack(spacing: 10) {
                    if let median = stats.medianAnswer { tile(WeekRecap.duration(median), "median answer", "timer") }
                    if let fastest = stats.fastestAnswer { tile(WeekRecap.duration(fastest), "fastest", "bolt.fill") }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func tile(_ value: String, _ label: String, _ symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: symbol).foregroundStyle(GS.primary).frame(minHeight: 22)
            Text(value).font(GS.font(.title3, .bold)).foregroundStyle(GS.foreground).fixedSize(horizontal: false, vertical: true)
            Text(label).font(GS.font(.footnote, .medium)).foregroundStyle(GS.mutedForeground)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(16)
        .gsGlass(cornerRadius: 20)
    }

    private var deals: some View {
        let deals = stats.deals ?? WeekDeals()
        return VStack(alignment: .leading, spacing: 16) {
            eyebrow("Deals and clients", "briefcase.fill")
            big(deals.won)
            sub(deals.won == 1 ? "deal won" : "deals won")
            GSAdaptiveStack(spacing: 10) {
                if let year = stats.year {
                    if let money = year.wonMoney { tile(money, "won in \(String(year.year))", "banknote.fill") }
                } else {
                    tile("\(deals.moved)", "moved stage", "arrow.right.circle.fill")
                }
                tile("\(deals.lost)", "lost", "xmark.circle.fill")
                if stats.year == nil { tile("\(deals.open)", "open", "tray.full.fill") }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private var spend: some View {
        if let year = stats.year {
            VStack(alignment: .leading, spacing: 16) {
                eyebrow("Spend", "dollarsign.circle.fill")
                big((stats.spentWeekCents ?? 0) / 100) { "$" + $0.formatted() }
                sub("spent on your agents' work in \(String(year.year))")
            }
        } else {
            monthSpend
        }
    }

    private var monthSpend: some View {
        let share = stats.budgetShare ?? 0
        return VStack(alignment: .leading, spacing: 20) {
            eyebrow("Spend", "dollarsign.circle.fill")
            GSAdaptiveStack(spacing: 22) {
                ZStack {
                    Circle().stroke(GS.foreground.opacity(0.12), lineWidth: 16)
                    Circle()
                        .trim(from: 0, to: min(1, share))
                        .stroke(share >= 0.9 ? GS.destructive : GS.primary, style: StrokeStyle(lineWidth: 16, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                        .shadow(color: GS.primary.opacity(0.4), radius: 12)
                    Text(stats.budgetShare.map { "\(Int(($0 * 100).rounded()))%" } ?? "–")
                        .font(GS.font(size: 30, .bold, relativeTo: .title))
                        .foregroundStyle(GS.foreground)
                        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                }
                .frame(width: 140, height: 140)
                VStack(alignment: .leading, spacing: 4) {
                    CountUp(value: stats.spentMonthCents / 100, animates: animates) { "$" + $0.formatted() }
                        .font(GS.font(size: 40, .bold, relativeTo: .largeTitle))
                        .foregroundStyle(GS.primary)
                        .minimumScaleFactor(0.5).lineLimit(1)
                    sub(stats.budgetMonthCents > 0 ? "of \(Money.dollars(stats.budgetMonthCents)) this month" : "this month, no budget set")
                }
            }
            if let week = stats.spentWeekCents {
                tile(Money.dollars(week), "spent this week", "calendar").fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var next: some View {
        if let year = stats.year {
            VStack(alignment: .leading, spacing: 16) {
                eyebrow("What is next", "arrow.forward.circle.fill")
                headline("Ready for \(String(year.year + 1))?")
                sub("Tell your lead agent what matters most, and start the year with a plan.")
            }
        } else {
            nextWeek
        }
    }

    private var nextWeek: some View {
        VStack(alignment: .leading, spacing: 16) {
            eyebrow("Next week", "arrow.forward.circle.fill")
            headline(stats.dueNextWeek.isEmpty ? "A clear week ahead" : "\(stats.dueNextWeek.count) due next week")
            if !stats.dueNextWeek.isEmpty {
                VStack(spacing: 10) {
                    ForEach(stats.dueNextWeek.prefix(4)) { item in
                        HStack(spacing: 12) {
                            Text(item.due, format: .dateTime.weekday(.abbreviated))
                                .font(GS.font(.caption, .bold))
                                .textCase(.uppercase)
                                .foregroundStyle(GS.primary)
                                .frame(minWidth: 40)
                            Text(item.title).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground).gsLineLimit(2)
                            Spacer(minLength: 0)
                        }
                        .padding(12)
                        .gsGlass(cornerRadius: 18)
                    }
                }
            }
            if let waiting = stats.waitingOnYou {
                HStack(spacing: 10) {
                    Image(systemName: waiting > 0 ? "hand.raised.fill" : "checkmark.circle.fill").foregroundStyle(GS.primary)
                    Text(waiting == 0 ? "Nothing waits on you" : "\(waiting) \(waiting == 1 ? "decision waits" : "decisions wait") on you")
                        .font(GS.font(.headline, .semibold))
                        .foregroundStyle(GS.foreground)
                }
            }
        }
    }
}

/// The shared picture: the card on a still backdrop, with the brand and dates.
struct WeekShareCard: View {
    let card: RecapCard
    let stats: WeekStats
    var logo: UIImage?

    var body: some View {
        ZStack {
            WeekBackdrop(still: true)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    if let logo { LogoPicture(image: logo, height: 30) } else { GreatstoneMark(height: 24) }
                    Text("\(stats.title) at \(stats.company)").font(GS.font(.subheadline, .bold)).foregroundStyle(GS.foreground)
                    Spacer()
                }
                WeekCardView(card: card, stats: stats, animates: false)
                HStack(spacing: 6) {
                    Text(WeekRecap.range(stats, calendar: .current))
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                    Spacer()
                    if logo != nil { GreatstoneMark(height: 16) }
                }
            }
            .padding(28)
        }
        .frame(width: 390, height: 693)
        .environment(\.colorScheme, .dark)
        .dynamicTypeSize(.large)
    }
}

/// Today's way in: a hero card from Friday afternoon through the weekend, a
/// small row the rest of the week.
struct WeekEntryCard: View {
    var title = "Your week"
    var detail = "What shipped, who shone, what is next"
    var prominent = WeekRecap.isRecapTime(.now)
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 14) {
                Image(systemName: "sparkles.rectangle.stack.fill")
                    .font(prominent ? .title2 : .body)
                    .foregroundStyle(GS.primary)
                    .frame(width: prominent ? 48 : 32, height: prominent ? 48 : 32)
                    .background(Circle().fill(GS.limeWash))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(GS.font(prominent ? .title3 : .body, .bold))
                        .foregroundStyle(GS.foreground)
                    if prominent {
                        Text(detail)
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: prominent ? "play.circle.fill" : "chevron.right")
                    .font(prominent ? .title : .footnote.weight(.bold))
                    .foregroundStyle(GS.primary)
                    .accessibilityHidden(true)
            }
            .padding(prominent ? 16 : 12)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .gsClearCard(cornerRadius: 20)
        .accessibilityHint("Plays a recap")
    }
}
