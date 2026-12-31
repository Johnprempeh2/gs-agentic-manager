import SwiftUI

/// A decision opened from Today: the whole card (facts, questions, every
/// action) and a chat with the agent waiting on it, without leaving Today.
struct DecisionFocusSheet: View {
    let decisionId: String
    let decisions: DecisionsModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Opens the decision's task (or any other GSAM link) natively.
    let onOpen: (String?) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var pending: DecisionsView.PendingInput?
    /// High-stakes yeses ask for Face ID first.
    @State private var gate = DecisionGate()
    @State private var chat: Conversation?
    @State private var decided = 0
    /// A review card open on the full-screen review.
    @State private var reviewing: CompanyDecision?

    private var decision: CompanyDecision? { decisions.phoneCards.first { $0.id == decisionId } }

    /// The waiting agent, as a chat partner.
    private var waitingAgent: (Agent, Company)? {
        guard let decision, let ref = decision.card.waiting ?? decision.card.recommendation?.by else { return nil }
        for group in messages.agents where group.company.id == decision.company.id {
            if let agent = group.agents.first(where: { $0.id == ref.id }) { return (agent, group.company) }
        }
        return nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let decision {
                        DecisionCardView(
                            decision: decision,
                            isWorking: decisions.working.contains(decision.id),
                            showsCompany: session.companies.count > 1,
                            isExpanded: true,
                            onAction: { act($0, on: decision) },
                            onOpen: { onOpen(decision.card.task?.href) }
                        )
                        if let (agent, company) = waitingAgent {
                            Button {
                                chat = messages.conversation(for: agent, in: company)
                            } label: {
                                HStack(spacing: 12) {
                                    Avatar(name: agent.name, imagePath: agent.avatarPath, size: 36, live: agent.isWorking)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text("Talk to \(agent.name)")
                                            .font(GS.font(.headline, .bold))
                                            .foregroundStyle(GS.foreground)
                                        Text("Ask why, push back or give more detail")
                                            .font(GS.font(.footnote))
                                            .foregroundStyle(GS.mutedForeground)
                                    }
                                    Spacer(minLength: 0)
                                    Image(systemName: "bubble.left.and.text.bubble.right.fill")
                                        .foregroundStyle(GS.primary)
                                        .accessibilityHidden(true)
                                }
                                .padding(14)
                                .gsGlass(cornerRadius: 18, interactive: true)
                            }
                            .buttonStyle(.plain)
                        }
                    } else {
                        // Decided (here or elsewhere): it left the feed.
                        ContentUnavailableView("Decided", systemImage: "checkmark.seal.fill", description: Text("This one is done."))
                            .padding(.top, 60)
                    }
                }
                .padding(16)
            }
            .background { AuroraBackground() }
            .navigationTitle("Decision")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .navigationDestination(item: $chat) { conversation in
                ChatView(
                    model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
                    showsCompany: session.companies.count > 1
                )
            }
            .sheet(item: $pending) { pending in
                if pending.action.type == "answer" {
                QuestionAnswerSheet(decision: pending.decision, client: session.client, session: session, onSessionEnded: onSessionEnded) {
                    decided += 1; Task { await decisions.load() }; dismiss()
                }
            } else {
            ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                    self.pending = nil
                    Task { await run(pending.action, on: pending.decision, value: value) }
                }
            }
            }
            .reviewCover($reviewing, session: session, onSessionEnded: onSessionEnded) { _ in
                decided += 1; Task { await decisions.load() }; dismiss()
            }
            .sensoryFeedback(.success, trigger: decided)
            .decisionGate(gate)
        }
        .askAboutHost(session: session, messages: messages, onSessionEnded: onSessionEnded)
    }

    private func act(_ action: DecisionCardAction, on decision: CompanyDecision) {
        if action.type == "review" {
            reviewing = decision
        } else if action.input != nil || action.type == "answer" {
            pending = DecisionsView.PendingInput(decision: decision, action: action)
        } else if action.type == "request" {
            gate.ask(action, on: decision) { Task { await run(action, on: decision, value: nil) } }
        } else {
            onOpen(action.href)
        }
    }

    private func run(_ action: DecisionCardAction, on decision: CompanyDecision, value: String?) async {
        if await decisions.run(action, on: decision, value: value) {
            decided += 1
            dismiss()
        }
    }
}
