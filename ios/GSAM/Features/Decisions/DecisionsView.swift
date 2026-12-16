import SwiftUI

/// Decisions: one card per thing that needs John, decided on the card with
/// one thumb. The yes is the one filled button; Not now and the rest sit beside it.
struct DecisionsView: View {
    let model: DecisionsModel
    let session: Session
    @State private var pending: PendingInput?
    @State private var webPage: WebPage?
    @State private var decidedCount = 0
    @State private var showsDesk = false
    /// One tile open at a time, so the list stays a summary.
    @State private var expandedId: String?
    @State private var showsTriage = false

    struct PendingInput: Identifiable {
        let decision: CompanyDecision
        let action: DecisionCardAction
        var id: String { decision.id + action.id }
    }

    var body: some View {
        content
            .gsReadableWidth()
            .background(GS.background)
            .navigationTitle("Decisions")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { AccountMenu() }
                if model.phoneCards.count >= 2 {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showsTriage = true } label: {
                            Label("Triage", systemImage: "rectangle.stack")
                        }
                        .accessibilityHint("Decide one card at a time")
                    }
                }
            }
            .fullScreenCover(isPresented: $showsTriage) {
                TriageView(model: model, session: session)
            }
            .task {
                await model.load()
                // A single decision opens on its own: nothing to choose between.
                if model.phoneCards.count == 1 { expandedId = model.phoneCards.first?.id }
            }
        .sheet(item: $pending) { pending in
            ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                self.pending = nil
                Task { await act(pending.action, on: pending.decision, value: value) }
            }
        }
        .sheet(item: $webPage) { page in
            SafariView(url: page.url).ignoresSafeArea()
        }
        .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
        .sensoryFeedback(.success, trigger: decidedCount)
    }

    /// One ScrollView from the first frame so the large title stays large;
    /// loading and errors sit over it.
    private var content: some View {
        ScrollView {
            LazyVStack(spacing: 14) {
                ForEach(model.phoneCards) { decision in
                    swipeable(cardView(decision), decision)
                }
                if !model.deskCards.isEmpty {
                    DisclosureGroup(isExpanded: $showsDesk) {
                        VStack(spacing: 14) {
                            ForEach(model.deskCards) { decision in
                                cardView(decision)
                            }
                        }
                        .padding(.top, 10)
                    } label: {
                        Text("Needs your computer (\(model.deskCards.count))")
                            .font(GS.font(.subheadline, .bold))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    .tint(GS.mutedForeground)
                    .padding(.top, 8)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 24)
            .accessibilityRotor("Decisions", entries: model.phoneCards, entryLabel: \.card.title)
        }
        .modifier(SwipeContainer())
        .refreshable { await model.load() }
        .overlay { stateOverlay }
    }

    private func cardView(_ decision: CompanyDecision) -> some View {
        DecisionCardView(
            decision: decision,
            isWorking: model.working.contains(decision.id),
            showsCompany: session.companies.count > 1,
            isExpanded: expandedId == decision.id,
            onToggle: {
                withAnimation(.snappy(duration: 0.25)) {
                    expandedId = expandedId == decision.id ? nil : decision.id
                }
            },
            onAction: { action in handle(action, on: decision) },
            onOpen: { open(decision.card.task?.href) }
        )
    }

    /// Leading full swipe decides (when nothing needs typing); trailing is Not now.
    /// ScrollView swipe actions need iOS 27; before that the buttons do it.
    @ViewBuilder
    private func swipeable(_ card: some View, _ decision: CompanyDecision) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27, *) {
            card
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    if let primary = decision.card.primaryAction, primary.type == "request", primary.input == nil {
                        Button(primary.label, systemImage: "checkmark") { handle(primary, on: decision) }
                            .tint(SwipeContainer.emerald)
                    }
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    if let notNow = decision.card.notNowAction {
                        Button(notNow.label, systemImage: "clock") { handle(notNow, on: decision) }
                            .tint(SwipeContainer.slate)
                    }
                }
        } else {
            card
        }
        #else
        card
        #endif
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load decisions", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.phoneCards.isEmpty, model.deskCards.isEmpty {
                GSEmptyState(
                    title: "Nothing needs you",
                    symbol: "checkmark.circle",
                    message: "When an agent needs a yes, an answer or a hand, it shows here."
                )
            }
        }
    }

    private func handle(_ action: DecisionCardAction, on decision: CompanyDecision) {
        if action.type == "link" {
            open(action.href)
        } else if action.input != nil {
            pending = PendingInput(decision: decision, action: action)
        } else {
            Task { await act(action, on: decision, value: nil) }
        }
    }

    private func act(_ action: DecisionCardAction, on decision: CompanyDecision, value: String?) async {
        if await model.run(action, on: decision, value: value) {
            decidedCount += 1
        }
    }

    private func open(_ href: String?) {
        webPage = session.client.webURL(for: href).map(WebPage.init)
    }
}

/// Lets cards in a ScrollView take swipe actions (iOS 27 and later).
private struct SwipeContainer: ViewModifier {
    /// Fixed brand shades so white swipe labels stay readable in dark mode too.
    static let emerald = Color(red: 0x1B / 255, green: 0x50 / 255, blue: 0x39 / 255)
    static let slate = Color(red: 0x4F / 255, green: 0x57 / 255, blue: 0x50 / 255)

    func body(content: Content) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27, *) {
            content.swipeActionsContainer()
        } else {
            content
        }
        #else
        content
        #endif
    }
}

struct WebPage: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

struct DecisionCardView: View {
    let decision: CompanyDecision
    let isWorking: Bool
    var showsCompany = false
    var isExpanded = false
    var onToggle: () -> Void = {}
    let onAction: (DecisionCardAction) -> Void
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var card: DecisionCard { decision.card }
    /// At accessibility sizes rows stack and nothing truncates.
    private var isLarge: Bool { typeSize.isAccessibilitySize }
    private var row: AnyLayout {
        isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            // The tile: what it is and what is asked, one tap to open.
            Button(action: onToggle) {
                VStack(alignment: .leading, spacing: 6) {
                    header
                    Text(card.title)
                        .font(GS.font(size: 16, .semibold, relativeTo: .headline))
                        .foregroundStyle(GS.foreground)
                        .multilineTextAlignment(.leading)
                        .lineLimit(isExpanded || isLarge ? nil : 2)
                    Text(card.decision)
                        .font(GS.font(size: 14, isExpanded ? .medium : .regular, relativeTo: .subheadline))
                        .foregroundStyle(isExpanded ? GS.foreground : GS.mutedForeground)
                        .multilineTextAlignment(.leading)
                        .lineLimit(isExpanded || isLarge ? nil : 2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(isExpanded ? "Hides the details" : "Shows the details and actions")
            .accessibilityActions {
                if card.atDesk == nil, let primary = card.primaryAction {
                    Button(primary.label) { onAction(primary) }
                }
                if let notNow = card.notNowAction {
                    Button(notNow.label) { onAction(notNow) }
                }
            }

            if isExpanded {
                details
            } else if card.atDesk == nil, card.primaryAction != nil || card.notNowAction != nil {
                // One tap decides or snoozes; the rest is behind Details.
                row {
                    if let primary = card.primaryAction { primaryButton(primary) }
                    if let notNow = card.notNowAction { secondaryButton(notNow) }
                    if !isLarge { Spacer(minLength: 0) }
                    Button(action: onToggle) {
                        HStack(spacing: 4) {
                            Text("Details")
                            Image(systemName: "chevron.down").font(.caption.weight(.bold))
                        }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .fixedSize()
                        .padding(.horizontal, 12)
                        .frame(maxWidth: isLarge ? .infinity : nil, minHeight: 44)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14)
                .fill(GS.severity(card.severity))
                .frame(width: 4)
        }
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .opacity(isWorking ? 0.6 : 1)
        .accessibilityElement(children: .contain)
    }

    /// Kind, company and time on one line; at accessibility sizes the time
    /// goes under the chip.
    private var header: some View {
        HStack(alignment: isLarge ? .top : .center, spacing: 8) {
            let meta = isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 8))
            meta {
                Text(card.kindLabel)
                    .font(GS.font(size: 12, .medium, relativeTo: .caption))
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
                        .lineLimit(isLarge ? nil : 1)
                }
                if !isLarge { Spacer(minLength: 0) }
                Text(card.activityAt, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(isLarge ? nil : 1)
            }
            if isLarge { Spacer(minLength: 0) }
            Image(systemName: "chevron.down")
                .font(.caption.weight(.bold))
                .foregroundStyle(GS.mutedForeground)
                .rotationEffect(.degrees(isExpanded ? 180 : 0))
        }
    }

    @ViewBuilder
    private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                fact("Why", card.why.text)
                if let waiting = card.waiting { fact("Waiting", waiting.name) }
                fact("Next", card.nextStep)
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

            ForEach(Array(card.questions.enumerated()), id: \.offset) { _, question in
                VStack(alignment: .leading, spacing: 6) {
                    Text(question.prompt).font(GS.font(.subheadline, .semibold))
                    ForEach(question.options, id: \.id) { option in
                        Label(option.label, systemImage: option.recommended ? "star.fill" : "circle")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(option.recommended ? GS.primary : GS.mutedForeground)
                    }
                }
            }

            if let command = card.atDesk?.command {
                Text(command)
                    .font(.system(.footnote, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 10).fill(GS.muted))
            }

            if let identifier = card.task?.identifier, card.task?.href != nil {
                Button(action: onOpen) {
                    Label("Open \(identifier)", systemImage: "arrow.up.right.square")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
            }

            actions
        }
        .transition(.opacity.combined(with: .move(edge: .top)))
    }

    private var actions: some View {
        row {
            if let primary = card.primaryAction {
                primaryButton(primary)
            }
            if let notNow = card.notNowAction {
                secondaryButton(notNow)
            }
            if !isLarge { Spacer(minLength: 0) }
            if !card.otherActions.isEmpty {
                Menu {
                    ForEach(card.otherActions) { action in
                        Button {
                            onAction(action)
                        } label: {
                            Text(action.label)
                            Text(action.disabledReason ?? action.description)
                        }
                        .disabled(action.disabledReason != nil)
                    }
                } label: {
                    Label("More", systemImage: "ellipsis")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .fixedSize()
                        .padding(.horizontal, 14)
                        .frame(maxWidth: isLarge ? .infinity : nil, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                }
                .disabled(isWorking)
            }
        }
    }

    private func primaryButton(_ primary: DecisionCardAction) -> some View {
        Button {
            onAction(primary)
        } label: {
            HStack(spacing: 6) {
                if isWorking { ProgressView().tint(GS.primaryForeground) }
                Text(primary.label).multilineTextAlignment(.center)
            }
            .padding(.vertical, isLarge ? 8 : 0)
            .frame(maxWidth: isLarge ? .infinity : nil)
        }
        .buttonStyle(GSPrimaryButtonStyle())
        .disabled(isWorking)
        .accessibilityHint(primary.description)
    }

    /// Not now, outlined beside the yes, as on Today.
    private func secondaryButton(_ action: DecisionCardAction) -> some View {
        Button {
            onAction(action)
        } label: {
            Text(action.label)
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.foreground)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: !isLarge, vertical: false)
                .padding(.horizontal, 14)
                .padding(.vertical, isLarge ? 8 : 0)
                .frame(maxWidth: isLarge ? .infinity : nil, minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isWorking)
        .accessibilityHint(action.description)
    }

    private func fact(_ label: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased())
                .font(GS.font(.caption2, .bold))
                .tracking(0.8)
                .foregroundStyle(GS.mutedForeground)
            Text(text)
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.foreground)
        }
    }
}

/// Asks for what an action needs (a reason, an answer, an agent) before sending.
struct ActionInputSheet: View {
    let decision: CompanyDecision
    let action: DecisionCardAction
    let onSubmit: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var value = ""
    @FocusState private var focused: Bool

    private var input: DecisionCardInput? { action.input }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(action.description)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                if let input {
                    Section(input.label) {
                        switch input.type {
                        case "agent":
                            Picker(input.label, selection: $value) {
                                Text("Choose").tag("")
                                ForEach(decision.agents) { agent in
                                    Text(agent.name).tag(agent.id)
                                }
                            }
                            .pickerStyle(.inline)
                            .labelsHidden()
                        case "choice":
                            Picker(input.label, selection: $value) {
                                ForEach(input.options ?? [], id: \.value) { option in
                                    Text(option.label).tag(option.value)
                                }
                            }
                            .pickerStyle(.inline)
                            .labelsHidden()
                        default:
                            TextField("Type here", text: $value, axis: .vertical)
                                .lineLimit(3 ... 8)
                                .focused($focused)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle(action.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action.label) { onSubmit(value) }
                        .disabled((input?.required ?? false) && value.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if input?.type == "choice", value.isEmpty, let first = input?.options?.first { value = first.value }
                focused = input?.type == "text"
            }
        }
        .presentationDetents([.medium, .large])
    }
}
