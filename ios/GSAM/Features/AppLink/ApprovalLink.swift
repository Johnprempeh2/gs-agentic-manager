import SwiftUI

/// Where an approval link lands. Approval ids are not decision-card ids:
/// the card is the one whose rows (or Approve request) name the approval.
enum ApprovalLink {
    enum Resolution: Equatable {
        /// Its card, by `CompanyDecision.id`.
        case card(String)
        /// Not on the phone's feed. `status` is the server's (`approved`,
        /// `rejected`, or `pending` when it waits at the desk or on someone else).
        case gone(status: String, task: ApprovalState.LinkedTask?)
    }

    static func card(for approvalId: String, in cards: [CompanyDecision]) -> CompanyDecision? {
        cards.first { decision in
            decision.card.items?.contains { $0.sourceKind == "approval" && $0.subject.id == approvalId } == true
                || decision.card.actions.contains { $0.requests.contains { $0.path.contains("/approvals/\(approvalId)/") } }
        }
    }

    static func resolve(_ approvalId: String, cards: [CompanyDecision], client: GSAMClient) async throws -> Resolution {
        if let decision = card(for: approvalId, in: cards) { return .card(decision.id) }
        let approval = try await client.approval(id: approvalId)
        // The task link is a nicety: the state still shows without it.
        let task = try? await client.approvalTasks(id: approvalId).first
        return .gone(status: approval.status, task: task)
    }
}

/// An approval link's sheet: the card as Decisions shows a focused one, or a
/// short "Already decided" with a way to its task.
struct ApprovalLinkSheet: View {
    let approvalId: String
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Opens another link (the task) in the presenter's place.
    let onOpen: (AppLink?) -> Void
    @State private var decisions: DecisionsModel
    @State private var messages: ConversationsModel
    @State private var state: LoadState<ApprovalLink.Resolution> = .loading
    @Environment(\.dismiss) private var dismiss

    init(approvalId: String, session: Session, onSessionEnded: @escaping @MainActor () -> Void, onOpen: @escaping (AppLink?) -> Void) {
        self.approvalId = approvalId
        self.session = session
        self.onSessionEnded = onSessionEnded
        self.onOpen = onOpen
        _decisions = State(initialValue: DecisionsModel(session: session, onSessionEnded: onSessionEnded))
        _messages = State(initialValue: ConversationsModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        Group {
            if case let .loaded(.card(id)) = state {
                DecisionFocusSheet(decisionId: id, decisions: decisions, messages: messages, session: session, onSessionEnded: onSessionEnded) { href in
                    onOpen(href.map { AppLink(href: $0, server: session.client.baseURL) })
                }
            } else {
                NavigationStack {
                    content
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(GS.background)
                        .navigationTitle("Approval")
                        .navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
                }
            }
        }
        .presentationDetents([.large])
        .task { await load() }
    }

    @ViewBuilder private var content: some View {
        switch state {
        case .loading:
            ProgressView().accessibilityLabel("Loading the approval")
        case let .failed(message):
            GSEmptyState(title: "Could not open this", symbol: "exclamationmark.magnifyingglass", message: message) {
                Button("Try again") { Task { await load() } }.buttonStyle(GSPrimaryButtonStyle())
            }
        case let .loaded(.gone(status, task)):
            let pending = status == "pending"
            GSEmptyState(
                title: pending ? "Not on your phone" : "Already decided",
                symbol: pending ? "desktopcomputer" : "checkmark.seal.fill",
                message: pending ? "It still waits, at your computer or on someone else." : Self.decidedMessage(status)
            ) {
                if let task {
                    let name = task.identifier ?? "the task"
                    Button("Open \(name)") { onOpen(.task(prefix: nil, id: task.identifier ?? task.id)) }
                        .buttonStyle(GSPrimaryButtonStyle())
                        .accessibilityHint(task.title ?? "Opens the approval's task")
                }
            }
        case .loaded(.card):
            EmptyView()
        }
    }

    static func decidedMessage(_ status: String) -> String {
        switch status {
        case "approved": "It was approved."
        case "rejected": "It was rejected."
        default: "It no longer waits on you."
        }
    }

    private func load() async {
        state = .loading
        await decisions.load()
        if case let .failed(message) = decisions.state { state = .failed(message: message); return }
        do {
            state = .loaded(try await ApprovalLink.resolve(approvalId, cards: decisions.phoneCards, client: session.client))
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch GSAMError.server(status: 404, _) {
            state = .failed(message: "It may have been deleted, or your login cannot see it.")
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }
}
