import Foundation
import Observation

/// One card and the company it belongs to.
struct CompanyDecision: Equatable, Identifiable, Sendable {
    let company: Company
    let card: DecisionCard
    /// Agents an "agent" input can pick from (the feed's assignable agents).
    let agents: [DecisionAgentRef]

    var id: String { "\(company.id)/\(card.id)" }
}

/// The website's Decisions on the phone: every card that needs John, across
/// his companies, most severe first, with the card's own actions.
@MainActor
@Observable
final class DecisionsModel {
    private(set) var state: LoadState<[CompanyDecision]> = .loading
    /// Cards being acted on, so their buttons show progress and cannot double-send.
    private(set) var working: Set<CompanyDecision.ID> = []
    var actionError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    /// Cards that can be decided from the phone.
    var phoneCards: [CompanyDecision] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.filter { $0.card.atDesk == nil }
    }

    /// Cards that need John at the computer (a command, a sign-in).
    var deskCards: [CompanyDecision] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.filter { $0.card.atDesk != nil }
    }

    var count: Int { phoneCards.count }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        do {
            let rows = try await withThrowingTaskGroup(of: (Int, [CompanyDecision]).self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        let feed = try await client.decisionsFeed(companyId: company.id)
                        return (index, feed.cards.map {
                            CompanyDecision(company: company, card: $0, agents: feed.assignableAgents)
                        })
                    }
                }
                var results: [(Int, [CompanyDecision])] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }.flatMap(\.1)
            }
            state = .loaded(Self.ordered(rows))
            DecisionAlerts.markSeen(phoneCards.map(\.card.id))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Runs a card action's requests in order, as the website does. The card
    /// leaves the list at once; a failure brings it back with the reason.
    @discardableResult
    func run(_ action: DecisionCardAction, on decision: CompanyDecision, value: String? = nil) async -> Bool {
        guard action.type == "request", !working.contains(decision.id) else { return false }
        working.insert(decision.id)
        defer { working.remove(decision.id) }
        let requestId = UUID().uuidString.lowercased()
        do {
            for request in action.requests {
                var body = request.body
                if let input = action.input, let value, !value.isEmpty {
                    body[input.field] = .string(value)
                }
                if request.clientRequestId == true {
                    body["clientRequestId"] = .string(requestId)
                }
                try await session.client.perform(request, body: body)
            }
            if case var .loaded(rows) = state {
                rows.removeAll { $0.id == decision.id }
                state = .loaded(rows)
            }
            Task { await load() }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            actionError = "\(action.label) did not go through. \(error.localizedDescription)"
            return false
        }
    }

    nonisolated static func ordered(_ rows: [CompanyDecision]) -> [CompanyDecision] {
        let rank: [AttentionItem.Severity: Int] = [.critical: 0, .high: 1, .medium: 2, .low: 3]
        return rows.sorted { lhs, rhs in
            let l = rank[lhs.card.severity] ?? 4, r = rank[rhs.card.severity] ?? 4
            return l != r ? l < r : lhs.card.activityAt > rhs.card.activityAt
        }
    }
}

extension DecisionCard {
    /// The one filled button: the agent's recommendation, else Approve, else
    /// the first request action that is not "Not now".
    var primaryAction: DecisionCardAction? {
        let usable = actions.filter { $0.disabledReason == nil && $0.id != "not_now" }
        if let recommended = recommendation?.actionId, let match = usable.first(where: { $0.id == recommended }) {
            return match
        }
        return usable.first(where: { $0.recommended == true })
            ?? usable.first(where: { $0.id == "approve" })
            ?? usable.first(where: { $0.type == "request" && $0.id != "dismiss" && $0.id != "open" })
    }

    var notNowAction: DecisionCardAction? {
        actions.first { $0.id == "not_now" && $0.disabledReason == nil }
    }

    /// Everything else, for the More menu.
    var otherActions: [DecisionCardAction] {
        let shown = Set([primaryAction?.id, notNowAction?.id].compactMap { $0 })
        return actions.filter { !shown.contains($0.id) }
    }

    var kindLabel: String {
        switch kind {
        case "question": "Question"
        case "approval": "Approval"
        case "connection": "Connection"
        case "recovery": "Recovery"
        case "failed_run": "Failed run"
        case "blocked": "Blocked"
        case "review": "Review"
        case "decision": "Decision"
        case "budget": "Budget"
        case "agent_error": "Agent error"
        case "join_request": "Join request"
        case "outage": "Outage"
        default: kind.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }
}
