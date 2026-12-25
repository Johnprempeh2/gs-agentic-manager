import SwiftUI

/// A decision in the chat thread: the Decisions card itself (with its
/// spoken summary, named actions and attachments) and,
/// once decided here, its one-line receipt.
struct ChatDecisionCardView: View {
    let decision: CompanyDecision
    let model: ChatActionsModel
    @State private var isExpanded = false
    @State private var askAlerts = false

    var body: some View {
        Group {
            if let receipt = model.receipt(for: decision) {
                VStack(spacing: GS.Space.m) {
                    // An answer names the question: several on one task would all read the same.
                    ChatDecisionReceipt(title: receipt.verb == "answered" ? decision.card.decision : decision.card.title, receipt: receipt,
                                        onUndo: model.isHeld(decision) ? { model.undo() } : nil)
                    // The agent works now: the moment an alert is worth having.
                    if askAlerts, model.isLatestAnswer(decision) {
                        AlertsPrompt(title: "Know when \(decision.card.waiting?.name ?? "your agent") needs you",
                                     message: "You can close the app while it works.") { askAlerts = false }
                    }
                }
                .task { askAlerts = await FirstRun.alertStatus() == .notDetermined }
                .gsTransition(.opacity.combined(with: .scale(scale: 0.96)))
            } else {
                VStack(alignment: .leading, spacing: 8) {
                    // The card shows its own pictures and files.
                    DecisionCardView(
                        decision: decision,
                        isWorking: model.decisions.working.contains(decision.id),
                        isExpanded: isExpanded,
                        onToggle: { withAnimation(.snappy(duration: 0.25)) { isExpanded.toggle() } },
                        onAction: { model.handle($0, on: decision) },
                        onOpen: { model.open(decision.card.task?.href) }
                    )
                }
                .gsTransition(.opacity)
            }
        }
        .padding(.vertical, 8)
        .animation(.snappy, value: model.receipt(for: decision))
    }
}

/// "You approved · 16:20", with Undo while the send waits.
struct ChatDecisionReceipt: View {
    let title: String
    let receipt: ChatActionsModel.Receipt
    var onUndo: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: receipt.sending ? "clock.arrow.circlepath" : "checkmark.circle.fill")
                .foregroundStyle(GS.primary)
                .accessibilityHidden(true)
            (Text(receipt.line).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.foreground)
                + Text(" · \(title)").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground))
                .lineLimit(1)
            if let onUndo {
                Spacer(minLength: 4)
                Button("Undo", action: onUndo)
                    .font(GS.font(.footnote, .bold))
                    .foregroundStyle(GS.primary)
                    .frame(minWidth: 44, minHeight: 44)
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 36)
        .background(Capsule().fill(GS.muted))
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(receipt.line): \(title)")
        .accessibilityAction(named: "Undo") { onUndo?() }
    }
}

/// A GSAM link under an agent's message: icon, title and one line, opened in the app.
struct ChatLinkCardView: View {
    let link: ChatLink
    let onOpen: () -> Void
    @Environment(\.gsamClient) private var client
    /// The task's title, once the session's cache has it.
    @State private var known: TaskTitles.Entry?

    var body: some View {
        let shown = link.shown(known ?? link.taskRef.flatMap { client?.taskTitles.entry($0) })
        Button(action: onOpen) {
            HStack(spacing: 12) {
                Image(systemName: link.symbol)
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(GS.limeWash))
                VStack(alignment: .leading, spacing: 2) {
                    Text(shown.title)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(1)
                    if !shown.subtitle.isEmpty {
                        Text(shown.subtitle)
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(GS.font(.caption, .bold))
                    .foregroundStyle(GS.mutedForeground)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(shown.subtitle.isEmpty ? shown.title : "\(shown.title), \(shown.subtitle)")
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Opens in GSAM")
        .task(id: link.taskRef) {
            guard let ref = link.taskRef, let client else { return }
            known = await client.taskTitles([ref])[ref]
        }
    }
}

extension View {
    /// What chat cards open: the answer and input sheets, the review, the
    /// Face ID gate, errors, and links (handed to `open`). Leaving the chat
    /// or the app sends a held decision, as Decisions does.
    func chatActions(_ model: ChatActionsModel?, open: @escaping (AppLink) -> Void) -> some View {
        modifier(ChatActionsPresenter(model: model, open: open))
    }
}

/// One set of modifiers whether or not the model exists yet, so creating it
/// never swaps the chat's view identity (scroll position, focus).
private struct ChatActionsPresenter: ViewModifier {
    let model: ChatActionsModel?
    let open: (AppLink) -> Void
    /// Stands in until the model exists; never asks anything.
    @State private var idleGate = DecisionGate()
    @Environment(\.scenePhase) private var scenePhase

    private var pending: Binding<DecisionsView.PendingInput?> {
        Binding(get: { model?.pending }, set: { model?.pending = $0 })
    }

    private var reviewing: Binding<CompanyDecision?> {
        Binding(get: { model?.reviewing }, set: { model?.reviewing = $0 })
    }

    private var error: Binding<Bool> {
        Binding(get: { model?.decisions.actionError != nil }, set: { if !$0 { model?.decisions.actionError = nil } })
    }

    func body(content: Content) -> some View {
        content
            .sheet(item: pending) { pending in
                if let model {
                    if pending.action.type == "answer" {
                        QuestionAnswerSheet(decision: pending.decision, client: model.session.client, session: model.session,
                                            onSessionEnded: model.decisions.onSessionEnded) { model.answered(pending.decision) }
                    } else {
                        ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                            model.pending = nil
                            Task { await model.submit(value, action: pending.action, on: pending.decision) }
                        }
                    }
                }
            }
            .fullScreenCover(item: reviewing) { decision in
                if let model {
                    ReviewView(
                        model: ReviewModel(company: decision.company, decision: decision, session: model.session,
                                           onSessionEnded: model.decisions.onSessionEnded),
                        onDone: { model.reviewed($0) }
                    )
                }
            }
            .decisionGate(model?.gate ?? idleGate)
            .alert("Not done", isPresented: error) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model?.decisions.actionError ?? "")
            }
            .sensoryFeedback(.warning, trigger: model?.decisions.actionError) { _, new in new != nil }
            .sensoryFeedback(.success, trigger: model?.receipts.count ?? 0) { old, new in new > old }
            .onChange(of: model?.link) { _, link in
                guard let link else { return }
                model?.link = nil
                open(link)
            }
            .onDisappear { model?.decisions.flush() }
            .onChange(of: scenePhase) { _, phase in if phase == .background { model?.decisions.flush() } }
    }
}
