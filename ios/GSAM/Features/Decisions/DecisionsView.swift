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

    struct PendingInput: Identifiable {
        let decision: CompanyDecision
        let action: DecisionCardAction
        var id: String { decision.id + action.id }
    }

    var body: some View {
        content
            .background(GS.background)
            .navigationTitle("Decisions")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { GreatstoneMark() }
            }
            .task { await model.load() }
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
                    cardView(decision)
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
                        Text("At your desk (\(model.deskCards.count))")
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
        }
        .refreshable { await model.load() }
        .overlay { stateOverlay }
    }

    private func cardView(_ decision: CompanyDecision) -> some View {
        DecisionCardView(
            decision: decision,
            isWorking: model.working.contains(decision.id),
            showsCompany: session.companies.count > 1,
            onAction: { action in handle(action, on: decision) },
            onOpen: { open(decision.card.task?.href) }
        )
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            ContentUnavailableView {
                Label("Could not load decisions", systemImage: "wifi.exclamationmark")
            } description: {
                Text(message)
            } actions: {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.phoneCards.isEmpty, model.deskCards.isEmpty {
                ContentUnavailableView(
                    "Nothing needs you",
                    systemImage: "checkmark.circle",
                    description: Text("When an agent needs a yes, an answer or a hand, it shows here.")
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

struct WebPage: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

struct DecisionCardView: View {
    let decision: CompanyDecision
    let isWorking: Bool
    var showsCompany = false
    let onAction: (DecisionCardAction) -> Void
    let onOpen: () -> Void

    private var card: DecisionCard { decision.card }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center) {
                Text(card.kindLabel)
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.foreground)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(Capsule().fill(GS.muted))
                if showsCompany {
                    Text(decision.company.name)
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
                Spacer()
                Text(card.activityAt, format: .relative(presentation: .named))
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
            }

            Button(action: onOpen) {
                (Text(card.task?.identifier.map { "\($0) " } ?? "").foregroundStyle(GS.mutedForeground)
                    + Text(card.title).foregroundStyle(GS.foreground))
                    .font(GS.font(.headline, .bold))
                    .multilineTextAlignment(.leading)
                    .lineLimit(3)
            }
            .buttonStyle(.plain)
            .disabled(card.task?.href == nil)
            .accessibilityHint(card.task?.href == nil ? "" : "Opens the task")

            Text(card.decision)
                .font(GS.font(.body, .medium))
                .foregroundStyle(GS.foreground)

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

            actions
        }
        .padding(16)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: 18, bottomLeadingRadius: 18)
                .fill(stripe)
                .frame(width: 5)
        }
        .opacity(isWorking ? 0.6 : 1)
    }

    private var actions: some View {
        HStack(spacing: 8) {
            if let primary = card.primaryAction {
                Button {
                    onAction(primary)
                } label: {
                    HStack(spacing: 6) {
                        if isWorking { ProgressView().tint(GS.primaryForeground) }
                        Text(primary.label).lineLimit(1)
                    }
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(isWorking)
                .accessibilityHint(primary.description)
            }
            if let notNow = card.notNowAction {
                Button {
                    onAction(notNow)
                } label: {
                    Label(notNow.label, systemImage: "clock")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 10)
                }
                .disabled(isWorking)
                .accessibilityHint(notNow.description)
            }
            Spacer(minLength: 0)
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
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                }
                .disabled(isWorking)
            }
        }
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

    private var stripe: Color {
        switch card.severity {
        case .critical, .high: GS.destructive
        case .medium: Color(uiColor: GS.dynamicUI(light: 0xB45309, dark: 0xFBBF24))
        case .low: GS.primary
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
                            TextField(input.label, text: $value, axis: .vertical)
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
