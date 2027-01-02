import SwiftUI

/// What a swipe or a big button means on a triage card.
enum TriageVerdict: Equatable {
    case yes, notNow

    /// How far a card travels before letting go decides it.
    static let threshold: CGFloat = 110

    /// Past the threshold right is yes, left is not now; in between, nothing.
    static func forDrag(_ dx: CGFloat, threshold: CGFloat = Self.threshold) -> TriageVerdict? {
        dx >= threshold ? .yes : dx <= -threshold ? .notNow : nil
    }
}

/// What deciding a card does with its action.
enum TriageStep: Equatable {
    /// Send it now.
    case run(DecisionCardAction)
    /// Ask for the reason or answer first.
    case ask(DecisionCardAction)
    /// A link opens; the card stays.
    case open(String?)
    /// A review card: the review screen opens; nothing is sent from the swipe.
    case review
    /// No action of that kind: move on without sending anything.
    case skip

    static func `for`(_ action: DecisionCardAction?) -> TriageStep {
        guard let action else { return .skip }
        if action.type == "link" { return .open(action.href) }
        if action.type == "review" { return .review }
        // Answer opens the question sheet; it never sends by itself.
        return action.input == nil && action.type != "answer" ? .run(action) : .ask(action)
    }
}

/// The buttons under a triage card: one way to put it off and, when the card
/// has one, one that acts. Never two that both only move on (John, GRE-9081).
struct TriageButtons: Equatable {
    /// Not now when the card has it, else a bare Skip.
    let later: String
    /// What the card's yes does, such as Answer; nil when it has none.
    let main: String?
}

extension TriageButtons {
    init(_ card: DecisionCard?) {
        later = card?.notNowAction?.label ?? "Skip"
        main = card?.primaryAction?.label
    }
}

/// The cards in hand, which one is on top, and which are decided. The rest still wait, skipped or not.
struct TriageDeck {
    private(set) var cards: [CompanyDecision]
    private(set) var index = 0
    private var decided: Set<CompanyDecision.ID> = []
    /// Decided with Not now: the server pauses the whole task until a person brings it back.
    private(set) var paused: Set<CompanyDecision.ID> = []
    /// Passed without deciding, in order: the way back.
    private var skipped: [CompanyDecision.ID] = []

    init(_ cards: [CompanyDecision]) { self.cards = cards }

    var current: CompanyDecision? { cards.indices.contains(index) ? cards[index] : nil }
    /// The top card and the one peeking behind it.
    var top: [CompanyDecision] {
        guard let current else { return [] }
        return [current] + cards[(index + 1)...].filter { !decided.contains($0.id) }.prefix(1)
    }

    /// Counts it as decided; it leaves the top with `pass`.
    mutating func decide(_ id: CompanyDecision.ID, pauses: Bool = false) {
        decided.insert(id)
        if pauses { paused.insert(id) }
    }

    /// Moves past a card while it is on top. The deck may have moved meanwhile (Undo during
    /// Face ID): then the card now on top stays.
    mutating func pass(_ id: CompanyDecision.ID) {
        guard current?.id == id else { return }
        if !decided.contains(id) { skipped.append(id) }
        repeat { index += 1 } while current.map { decided.contains($0.id) } == true
    }

    var canGoBack: Bool { !skipped.isEmpty }
    mutating func goBack() { if let last = skipped.last { show(last) } }

    /// The card is on top again, undecided (Undo, or back to a skipped one).
    mutating func show(_ id: CompanyDecision.ID) {
        guard let position = cards.firstIndex(where: { $0.id == id }) else { return }
        decided.remove(id)
        paused.remove(id)
        index = position
        // The ones after it come round again anyway.
        let ahead = Set(cards[position...].map(\.id))
        skipped.removeAll { ahead.contains($0) }
    }

    /// The send failed: the card comes round again at the end.
    mutating func putBack(_ decision: CompanyDecision) {
        decided.remove(decision.id)
        paused.remove(decision.id)
        // Still flying off the top: it is among the waiting ones when it lands.
        guard let onTop = current?.id, onTop != decision.id else {
            if current == nil { show(decision.id) }
            return
        }
        cards.removeAll { $0.id == decision.id }
        cards.append(decision)
        skipped.removeAll { $0 == decision.id }
        index = cards.firstIndex { $0.id == onTop } ?? index
    }

    /// What still waits at the end, and any that came in meanwhile.
    func waiting(now listed: [CompanyDecision]) -> [CompanyDecision] {
        cards.filter { !decided.contains($0.id) } + listed.filter { new in !cards.contains { $0.id == new.id } }
    }

    /// Goes through those as well.
    mutating func again(_ waiting: [CompanyDecision]) {
        cards.removeAll { card in waiting.contains { $0.id == card.id } }
        index = cards.count
        cards += waiting
        skipped = []
    }
}

/// Triage: one decision at a time, big, with the next one peeking behind.
/// Swipe right for the yes, left to skip, or use the buttons at the bottom.
struct TriageView: View {
    let model: DecisionsModel
    let session: Session

    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    /// Taken at open so cards do not jump while the list reloads behind.
    @State private var deck: TriageDeck
    @State private var offset: CGSize = .zero
    @State private var armed: TriageVerdict?
    /// Flying off: a second tap on it must not decide it twice.
    @State private var leaving: CompanyDecision.ID?
    @State private var decided = 0
    @State private var pending: DecisionsView.PendingInput?
    @State private var link: AppLink?
    @Environment(\.openURL) private var openURL
    @State private var cleared = false
    /// High or critical yeses ask for Face ID first.
    @State private var gate = DecisionGate()
    /// A review card open on the full-screen review.
    @State private var reviewing: CompanyDecision?
    @Environment(\.scenePhase) private var scenePhase
    /// VoiceOver lands on the new top card after each decision.
    @AccessibilityFocusState private var focusedCard: CompanyDecision.ID?

    init(model: DecisionsModel, session: Session) {
        self.model = model
        self.session = session
        _deck = State(initialValue: TriageDeck(model.phoneCards))
    }

    private var current: CompanyDecision? { deck.current }
    /// How far the drag is towards deciding, 0 to 1.
    private var progress: CGFloat { min(abs(offset.width) / TriageVerdict.threshold, 1) }
    /// What a swipe left does. Pausing a whole task is too much for a swipe: there it only skips.
    private var swipeAway: DecisionCardAction? { current?.card.notNowAction.flatMap { $0.asksUntilWhen ? nil : $0 } }
    private var leaning: TriageVerdict? { offset.width > 0 ? .yes : offset.width < 0 ? .notNow : nil }

    var body: some View {
        VStack(spacing: 0) {
            topBar
            if current != nil {
                stack
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                buttons
            } else {
                finished
            }
        }
        .overlay(alignment: .bottom) {
            DecisionUndoBar(model: model, bottomPadding: current == nil ? 160 : 96) { decision in
                offset = .zero
                leaving = nil
                deck.show(decision.id)
            }
        }
        .animation(.snappy, value: model.held)
        .decisionGate(gate)
        // Leaving Triage or the app sends what is held; it is never dropped.
        .onDisappear { model.flush() }
        #if DEBUG
        .task {
            // After the cover has landed, so the answer sheet can present over it.
            guard DemoMode.opensAnswer else { return }
            DemoMode.opensAnswer = false
            try? await Task.sleep(for: .seconds(1))
            act(.yes)
        }
        #endif
        .onChange(of: scenePhase) { _, phase in if phase == .background { model.flush() } }
        .background(GS.background.ignoresSafeArea())
        .sensoryFeedback(.success, trigger: decided)
        .sensoryFeedback(.impact(weight: .medium), trigger: armed) { _, new in new != nil }
        .sheet(item: $pending) { pending in
            if pending.action.type == "answer" {
                QuestionAnswerSheet(decision: pending.decision, client: session.client, session: session, onSessionEnded: model.onSessionEnded) {
                    decide(.yes, on: pending.decision, send: nil, value: nil); Task { await model.load() }
                }
            } else {
            ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                self.pending = nil
                decide(.yes, on: pending.decision, send: pending.action, value: value)
            }
            }
        }
        .appLink($link, session: session, onSessionEnded: model.onSessionEnded)
        // A verdict went from the review screen: count it and move on.
        .reviewCover($reviewing, session: session, onSessionEnded: model.onSessionEnded) { _ in
            decided += 1
            if let current { decide(.yes, on: current, send: nil, value: nil) }
            Task { await model.load() }
        }
        .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
    }

    // MARK: Top

    /// The end has its own way back to them all.
    private var goesBack: Bool { deck.canGoBack && current != nil }

    private var topBar: some View {
        VStack(spacing: 10) {
            HStack {
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(GS.foreground)
                        .gsIconButton()
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Close")
                Spacer()
                if current != nil {
                    Text("\(deck.index + 1) of \(deck.cards.count)")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                        .monospacedDigit()
                        .contentTransition(.numericText())
                }
                Spacer()
                Button { withAnimation(.snappy) { deck.goBack() } } label: {
                    Image(systemName: "arrow.uturn.backward")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(GS.foreground)
                        .gsIconButton()
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Back to the card you skipped")
                .opacity(goesBack ? 1 : 0)
                .disabled(!goesBack)
                .accessibilityHidden(!goesBack)
            }
            .gsClearsWindowButtons()
            ProgressView(value: Double(deck.index), total: Double(max(deck.cards.count, 1)))
                .tint(GS.primary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    // MARK: Cards

    private var stack: some View {
        ZStack {
            ForEach(deck.top.reversed()) { decision in
                deckCard(decision, isTop: decision.id == current?.id)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onChange(of: current?.id) { focusedCard = current?.id }
    }

    // One card in the deck, split from `stack` and into a few steps so the
    // compiler can type-check it in reasonable time (Xcode 26 gave up on it).
    private func deckCard(_ decision: CompanyDecision, isTop: Bool) -> some View {
        // The next card grows into place as the top one leaves.
        let scale: CGFloat = isTop ? 1 : 0.95 + 0.05 * progress
        let lift: CGFloat = isTop ? 0 : 32 * (1 - progress)
        let fade: Double = isTop ? 1 : 0.7 + 0.3 * Double(progress)
        let tilt: Double = isTop && !reduceMotion ? Double(offset.width / 22) : 0
        let card = TriageCard(decision: decision, showsCompany: session.companies.count > 1)
            .overlay { if isTop { dragTint.clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous)) } }
            .scaleEffect(scale)
            .offset(y: lift)
            .opacity(fade)
            .offset(isTop ? offset : .zero)
            .rotationEffect(.degrees(tilt))
            .simultaneousGesture(drag, including: isTop ? .all : .subviews)
            // A question opens all its answers from a tap anywhere on the card.
            .onTapGesture { if isTop && decision.card.answersOnTap { act(.yes) } }
            .allowsHitTesting(isTop)
        return deckCardAccessibility(card, decision: decision, isTop: isTop)
    }

    /// The swipe as named actions: VoiceOver, Voice Control and Switch Control.
    private func deckCardAccessibility(_ card: some View, decision: CompanyDecision, isTop: Bool) -> some View {
        let answersOnTap: Bool = decision.card.answersOnTap
        let company: String? = session.companies.count > 1 ? decision.company.name : nil
        let hint: String = answersOnTap ? "Double tap to answer. Swipe up or down for actions" : "Swipe up or down for actions"
        return card
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(decision.card.spokenSummary(company: company))
            .accessibilityValue(decision.card.spokenDetail)
            .accessibilityInputLabels([decision.card.title])
            .accessibilityAddTraits(answersOnTap ? .isButton : [])
            .accessibilityHint(hint)
            .accessibilityAction { if answersOnTap { act(.yes) } }
            .accessibilityActions {
                if let yes = decision.card.primaryAction { Button(yes.label) { act(.yes) } }
                if let notNow = decision.card.notNowAction { Button(notNow.label) { decide(.notNow, on: decision, send: notNow, value: nil) } }
                // Not now sends something; Skip only moves on, so it is never a visible second button.
                Button("Skip") { decide(.notNow, on: decision, send: nil, value: nil, skips: true) }
            }
            .accessibilityFocused($focusedCard, equals: decision.id)
            .accessibilityHidden(!isTop)
            .transition(.opacity)
    }

    /// Emerald or lime towards yes, muted towards Not now, with the word, so
    /// colour is never the only cue.
    @ViewBuilder
    private var dragTint: some View {
        if let leaning, progress > 0.05 {
            ZStack(alignment: leaning == .yes ? .topLeading : .topTrailing) {
                (leaning == .yes ? GS.primary : GS.mutedForeground).opacity(0.22 * progress)
                Label(leaning == .yes ? (current?.card.primaryAction?.label ?? "Skip") : (swipeAway?.label ?? "Skip"),
                      systemImage: leaning == .yes ? "checkmark" : "clock")
                    .font(GS.font(.headline, .bold))
                    .foregroundStyle(leaning == .yes ? GS.primaryForeground : GS.card)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)
                    .background(Capsule().fill(leaning == .yes ? GS.primary : GS.mutedForeground))
                    .padding(20)
                    .opacity(progress)
            }
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { value in
                // Mostly vertical drags belong to the card's own scroll.
                guard abs(value.translation.width) > abs(value.translation.height) || offset != .zero else { return }
                offset = CGSize(width: value.translation.width, height: reduceMotion ? 0 : value.translation.height * 0.2)
                armed = TriageVerdict.forDrag(offset.width)
            }
            .onEnded { _ in
                let verdict = TriageVerdict.forDrag(offset.width)
                armed = nil
                if let verdict {
                    act(verdict)
                } else {
                    withAnimation(.spring(duration: 0.3)) { offset = .zero }
                }
            }
    }

    // MARK: Buttons

    private var buttons: some View {
        let card = current?.card
        let labels = TriageButtons(card)
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
        return layout {
            Group {
                if let current, let notNow = current.card.notNowAction {
                    NotNowButton(action: notNow, skip: { act(.notNow) }) { decide(.notNow, on: current, send: $0, value: nil) } face: { laterFace(labels.later) }
                } else {
                    Button { act(.notNow) } label: { laterFace(labels.later) }.buttonStyle(.plain)
                }
            }
            .accessibilityHint(card?.notNowAction?.description ?? "Moves on without sending anything")
            if let main = labels.main, let primary = card?.primaryAction {
                Button { act(.yes) } label: {
                    Label(main, systemImage: primarySymbol(primary, answersOnTap: card?.answersOnTap == true))
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 8)
                        .frame(maxWidth: .infinity, minHeight: 56)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .accessibilityHint(primary.description)
            }
        }
        // The same two buttons answer the next card: a double tap must not.
        .settles(on: current?.id)
        .padding(12)
        .gsGlass(cornerRadius: 28)
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private func laterFace(_ title: String) -> some View {
        Label(title, systemImage: "clock")
            .font(GS.font(.body, .semibold))
            .foregroundStyle(GS.foreground)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.border, lineWidth: 1.5))
            .contentShape(Rectangle())
    }

    private func primarySymbol(_ primary: DecisionCardAction, answersOnTap: Bool) -> String {
        if primary.type == "review" { return "doc.text.magnifyingglass" }
        return answersOnTap || primary.input != nil ? "square.and.pencil" : "checkmark"
    }

    // MARK: Deciding

    private func act(_ verdict: TriageVerdict) {
        guard let decision = current, leaving != decision.id else { return }
        switch TriageStep.for(verdict == .yes ? decision.card.primaryAction : swipeAway) {
        case let .run(action) where decision.card.needsConfirmation(action):
            withAnimation(.spring(duration: 0.3)) { offset = .zero }
            // The card from when Face ID began, not whatever is on top when it answers.
            gate.ask(action, on: decision) { decide(verdict, on: decision, send: action, value: nil) }
        case let .run(action):
            decide(verdict, on: decision, send: action, value: nil)
        case let .ask(action):
            withAnimation(.spring(duration: 0.3)) { offset = .zero }
            pending = DecisionsView.PendingInput(decision: decision, action: action)
        case let .open(href):
            withAnimation(.spring(duration: 0.3)) { offset = .zero }
            let target = href.map { AppLink(href: $0, server: session.client.baseURL) }
            if let url = target?.tabURL {
                // A tab sits behind Triage: close it first.
                dismiss()
                openURL(url)
            } else {
                link = target
            }
        case .review:
            withAnimation(.spring(duration: 0.3)) { offset = .zero }
            reviewing = decision
        case .skip:
            decide(verdict, on: decision, send: nil, value: nil, skips: true)
        }
    }

    /// Sends in the background and moves to the next card at once. A failure
    /// puts the card back at the end and shows why. `skips`: nothing was decided.
    private func decide(_ verdict: TriageVerdict, on decision: CompanyDecision, send action: DecisionCardAction?, value: String?, skips: Bool = false) {
        guard leaving != decision.id else { return }
        if !skips { deck.decide(decision.id, pauses: action?.id == "not_now") }
        if let action {
            // A failure puts the card back at the end of the deck.
            let onDone: @MainActor (Bool) -> Void = { ok in
                if ok { decided += 1 } else if model.actionError != nil { deck.putBack(decision) }
            }
            if action.input == nil {
                // Held in the model so Undo can take it back; sent when the bar runs out.
                model.hold(action, on: decision, onDone: onDone)
            } else {
                // Typed answers were confirmed in their sheet: send now.
                Task { onDone(await model.run(action, on: decision, value: value)) }
            }
        }
        if reduceMotion {
            withAnimation(.easeInOut(duration: 0.25)) {
                offset = .zero
                deck.pass(decision.id)
            }
        } else {
            let direction: CGFloat = verdict == .yes ? 1 : -1
            leaving = decision.id
            withAnimation(.easeIn(duration: 0.22)) {
                offset = CGSize(width: direction * 700, height: offset.height + 40)
            } completion: {
                // Undo was quicker.
                guard leaving == decision.id else { return }
                leaving = nil
                var transaction = Transaction()
                transaction.disablesAnimations = true
                withTransaction(transaction) {
                    offset = .zero
                    deck.pass(decision.id)
                }
            }
        }
    }

    // MARK: Finish

    private var finished: some View {
        let waiting = deck.waiting(now: model.phoneCards)
        return VStack(spacing: 18) {
            Spacer()
            Image(systemName: waiting.isEmpty ? "checkmark.seal.fill" : "tray.full.fill")
                .font(.system(size: 88, weight: .semibold))
                .foregroundStyle(GS.primary)
                .symbolEffect(.bounce, value: cleared)
                .accessibilityHidden(true)
            Text(waiting.isEmpty ? "All clear" : "\(waiting.count) still \(waiting.count == 1 ? "waits" : "wait") for you")
                .font(GS.font(size: 32, .bold, relativeTo: .largeTitle))
                .foregroundStyle(GS.foreground)
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(waiting.isEmpty ? (deck.paused.isEmpty ? "You went through every card. Your agents can carry on."
                    : "You went through every card. What you put off is paused: your Desk keeps it under Put off.")
                : "Nothing was sent for \(waiting.count == 1 ? "it" : "them"). Your agents wait until you decide.")
                .font(GS.font(.body))
                .foregroundStyle(GS.mutedForeground)
                .multilineTextAlignment(.center)
            Spacer()
            if waiting.isEmpty {
                Button { dismiss() } label: { Text("Done").frame(maxWidth: .infinity, minHeight: 56) }
                    .buttonStyle(GSPrimaryButtonStyle())
            } else {
                Button { withAnimation(.snappy) { deck.again(waiting) } } label: {
                    Text(waiting.count == 1 ? "Look at it again" : "Look at them again").frame(maxWidth: .infinity, minHeight: 56)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                Button(waiting.count == 1 ? "Leave it on your Desk" : "Leave them on your Desk") { dismiss() }
                    .font(GS.font(.body, .semibold))
                    .buttonStyle(.gsTap)
            }
        }
        .padding(24)
        .onAppear { cleared = true }
        .transition(.opacity)
    }
}

/// One decision, large: what it is, what is asked, why, and the agent's pick.
private struct TriageCard: View {
    let decision: CompanyDecision
    let showsCompany: Bool

    private var card: DecisionCard { decision.card }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    Text(card.kindLabel)
                        .font(GS.font(size: 13, .semibold, relativeTo: .caption))
                        .foregroundStyle(GS.foreground)
                        .fixedSize()
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(GS.limeWash))
                        .overlay(Capsule().strokeBorder(GS.border))
                    if showsCompany {
                        Text(decision.company.name)
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                    }
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(card.title)
                        .font(GS.font(size: 26, .bold, relativeTo: .title))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                    Text([card.asker.map { "From \($0)" }, card.waitingLabel()].compactMap { $0 }.joined(separator: " · "))
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                LongAskText(text: card.decision) { GS.font(size: $0 ? 18 : 16, $0 ? .semibold : .regular, relativeTo: .body) }
                    .foregroundStyle(GS.foreground)
                DecisionChoices(card: card)
                let files = card.previewAttachments
                if !files.isEmpty {
                    FileGallery(files: files)
                }
                if let recommendation = card.recommendation, !recommendation.text.isEmpty {
                    HStack(alignment: .top, spacing: 8) {
                        Image(systemName: "sparkles").foregroundStyle(GS.primary)
                        Text("\(recommendation.by?.name ?? "The agent") recommends: \(recommendation.text)")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.foreground)
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.muted))
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("WHY")
                        .font(GS.font(.caption2, .bold))
                        .tracking(0.8)
                        .foregroundStyle(GS.mutedForeground)
                    Text(card.why.text)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.foreground)
                }
            }
            .padding(22)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(GS.card)
        .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(GS.border))
        .overlay(alignment: .top) {
            Rectangle().fill(GS.severity(card.severity)).frame(height: 5)
        }
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 16, y: 6)
    }
}
