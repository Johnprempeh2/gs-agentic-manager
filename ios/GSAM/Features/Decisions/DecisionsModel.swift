import Foundation
import Observation
import UIKit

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
final class DecisionsModel: FreshLoading {
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    private(set) var state: LoadState<[CompanyDecision]> = .loading
    /// Cards being acted on, so their buttons show progress and cannot double-send.
    private(set) var working: Set<CompanyDecision.ID> = []
    var actionError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// A decision taken but not sent yet, so a mis-tap can be undone.
    struct Held: Equatable {
        let decision: CompanyDecision
        let action: DecisionCardAction
        static func == (lhs: Held, rhs: Held) -> Bool { lhs.decision.id == rhs.decision.id && lhs.action.id == rhs.action.id }
    }

    /// The decision waiting out its Undo window (one at a time).
    private(set) var held: Held?
    /// Held or still sending: kept off the list so nothing flickers back.
    private var hidden: Set<CompanyDecision.ID> = []
    /// How long Undo stays up before the request goes. Tests shorten it.
    @ObservationIgnored var holdDelay: Duration = .seconds(5)
    /// Waits out `holdDelay`. Tests swap in a timer they run out by hand, so
    /// a slow runner never decides whether the window ran out (GRE-9516).
    @ObservationIgnored var holdTimer: @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    /// The Undo window running now; tests await it.
    @ObservationIgnored private(set) var holdTask: Task<Void, Never>?
    /// The latest send of a held decision; tests await it.
    @ObservationIgnored private(set) var sending: Task<Void, Never>?
    @ObservationIgnored private var onHeldDone: (@MainActor (Bool) -> Void)?
    /// The request id of a send that failed, by card, action and typed value,
    /// so trying again posts the same message and the server keeps one.
    @ObservationIgnored private var retryIds: [String: String] = [:]

    /// Cards that can be decided from the phone.
    var phoneCards: [CompanyDecision] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.filter { $0.card.atDesk == nil && !hidden.contains($0.id) }
    }

    /// Cards that need John at the computer (a command, a sign-in).
    var deskCards: [CompanyDecision] {
        guard case let .loaded(rows) = state else { return [] }
        return rows.filter { $0.card.atDesk != nil }
    }

    var count: Int { phoneCards.count }
    /// Nil when the decisions are not loaded.
    var knownCount: Int? {
        if case .loaded = state { count } else { nil }
    }

    /// Tasks put off with Not now: they left the cards, and no agent works on them.
    private(set) var putOff: [TaskRow] = []

    /// For the Desk only. A company that does not answer keeps what it showed.
    func loadPutOff() async {
        var rows: [TaskRow] = []
        for company in session.companies {
            if let tasks = try? await session.client.putOffTasks(companyId: company.id) {
                rows += tasks.map { TaskRow(company: company, task: $0, agent: nil, names: [:]) }
            } else {
                rows += putOff.filter { $0.company.id == company.id }
            }
        }
        if !Task.isCancelled { putOff = rows }
    }

    /// Back where it was before Not now; its card returns if it still needs a person.
    @discardableResult
    func bringBack(_ row: TaskRow) async -> Bool {
        guard !working.contains(row.id) else { return false }
        working.insert(row.id)
        defer { working.remove(row.id) }
        do {
            _ = try await session.client.bringBack(taskId: row.id)
        } catch GSAMError.server(status: 409, _) {
            // It is back already: its day came, or someone else was quicker.
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            actionError = "\(row.task.title) did not come back. \(error.localizedDescription)"
            return false
        }
        putOff.removeAll { $0.id == row.id }
        await load()
        return true
    }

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
            freshness.mark()
            DecisionAlerts.markSeen(phoneCards.map(\.card.id))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            freshness.forget()
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Runs a card action's requests in order, as the website does. The card
    /// leaves the list at once; a failure brings it back with the reason.
    @discardableResult
    func run(_ action: DecisionCardAction, on decision: CompanyDecision, value: String? = nil) async -> Bool {
        // Sending, or held for Undo (its release runs this after letting go): never twice.
        guard action.type == "request", !working.contains(decision.id), held?.decision.id != decision.id else { return false }
        working.insert(decision.id)
        defer { working.remove(decision.id) }
        let key = "\(decision.id)/\(action.id)/\(value ?? "")"
        let requestId = retryIds[key] ?? UUID().uuidString.lowercased()
        do {
            try await session.client.run(action, value: value, requestId: requestId)
            retryIds[key] = nil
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
            retryIds[key] = requestId
            actionError = "\(action.label) did not go through. \(error.localizedDescription)"
            return false
        }
    }

    /// Takes a decision with nothing to type: the card leaves at once and the
    /// request goes after `holdDelay`, unless `undo()` comes first. A newer
    /// hold sends the earlier one straight away, so nothing is dropped.
    /// `onDone` hears whether the send went through.
    func hold(_ action: DecisionCardAction, on decision: CompanyDecision, onDone: @escaping @MainActor (Bool) -> Void = { _ in }) {
        guard action.type == "request", action.input == nil, held?.decision.id != decision.id, !working.contains(decision.id) else { return }
        flush()
        hidden.insert(decision.id)
        held = Held(decision: decision, action: action)
        onHeldDone = onDone
        let delay = holdDelay
        let timer = holdTimer
        holdTask = Task { [weak self] in
            try? await timer(delay)
            guard !Task.isCancelled else { return }
            self?.release()
        }
    }

    /// Takes the held decision back: the card returns and nothing is sent.
    @discardableResult
    func undo() -> CompanyDecision? {
        guard let held else { return nil }
        holdTask?.cancel()
        holdTask = nil
        onHeldDone = nil
        self.held = nil
        hidden.remove(held.decision.id)
        return held.decision
    }

    /// Sends the held decision now (leaving the screen, going to background).
    /// Returns the send so tests and callers can wait for it.
    @discardableResult
    func flush() -> Task<Void, Never>? {
        holdTask?.cancel()
        return release()
    }

    @discardableResult
    private func release() -> Task<Void, Never>? {
        guard let held else { return nil }
        let done = onHeldDone
        self.held = nil
        holdTask = nil
        onHeldDone = nil
        // Its own task, so cancelling the timer never cancels the request;
        // iOS gives it time to finish if the app is leaving the screen.
        let background = UIApplication.shared.beginBackgroundTask(withName: "decision")
        let send = Task {
            defer { UIApplication.shared.endBackgroundTask(background) }
            let ok = await run(held.action, on: held.decision)
            hidden.remove(held.decision.id)
            done?(ok)
        }
        sending = send
        return send
    }

    nonisolated static func ordered(_ rows: [CompanyDecision]) -> [CompanyDecision] {
        let rank: [AttentionItem.Severity: Int] = [.critical: 0, .high: 1, .medium: 2, .low: 3]
        return rows.sorted { lhs, rhs in
            let l = rank[lhs.card.severity] ?? 4, r = rank[rhs.card.severity] ?? 4
            return l != r ? l < r : lhs.card.activityAt > rhs.card.activityAt
        }
    }
}

extension GSAMClient {
    /// Sends a card action's requests in order, as the website does: the
    /// typed value goes in the input's field, and `requestId` where asked
    /// (fresh unless this is a retry of a send that failed).
    func run(_ action: DecisionCardAction, value: String? = nil, requestId: String = UUID().uuidString.lowercased()) async throws {
        for request in action.requests {
            var body = request.body
            if let input = action.input, let value, !value.isEmpty {
                body[input.field] = .string(value)
            }
            if request.clientRequestId == true {
                body["clientRequestId"] = .string(requestId)
            }
            try await perform(request, body: body)
        }
    }
}

extension DecisionCard {
    /// Interaction kinds the app answers itself (APP-17); any other opens the chat.
    static let answerableKinds: Set<String> = [
        "ask_user_questions", "request_confirmation", "request_checkbox_confirmation",
        "suggest_tasks", "request_item_verdicts", "request_draft_review", "request_steps",
    ]

    /// Everything on this card the app can answer, in the card's order, one per interaction.
    var answerRefs: [QuestionRef] {
        var refs: [QuestionRef] = []
        for item in items ?? [] where item.sourceKind == "issue_thread_interaction" {
            guard let kind = item.subject.metadata?.kind, Self.answerableKinds.contains(kind),
                  let issueId = item.subject.metadata?.issueId ?? item.relatedIssue?.id,
                  !refs.contains(where: { $0.interactionId == item.subject.id })
            else { continue }
            refs.append(QuestionRef(issueId: issueId, interactionId: item.subject.id, kind: kind))
        }
        return refs
    }

    /// The agent's open questions on this card, answered in the app (as the website's pop-up, GSAM PR #1525).
    var questionRef: QuestionRef? {
        answerRefs.first { $0.kind == "ask_user_questions" }
    }

    /// Options that stop or table the task: never the default (John, 17 Dec 2026).
    static let taskEndingActionIds: Set<String> = ["cancel_task", "not_now"]

    /// The one filled button: Answer on a question, Review on a review card, else the
    /// agent's recommendation, else Approve, else the first request action that does not end or table the task.
    var primaryAction: DecisionCardAction? {
        // Anything the app can answer opens its checklist (APP-17).
        if !answerRefs.isEmpty { return .answerQuestions }
        // A kind the app cannot answer yet: say plainly that it opens the chat.
        if kind == "question", let open = actions.first(where: { $0.id == "open" && $0.type == "link" && $0.disabledReason == nil }) {
            return open.relabelled("Open chat")
        }
        if opensReview { return .review }
        let usable = actions.filter { $0.disabledReason == nil && !Self.taskEndingActionIds.contains($0.id) }
        if let recommended = recommendation?.actionId, let match = usable.first(where: { $0.id == recommended }) {
            return match
        }
        return usable.first(where: { $0.recommended == true })
            ?? usable.first(where: { $0.id == "approve" })
            ?? usable.first(where: { $0.type == "request" && $0.id != "dismiss" && $0.id != "open" })
    }

    /// A question the deck cannot answer in one tap: tapping or swiping the card opens its answers.
    var answersOnTap: Bool {
        guard let primary = primaryAction else { return false }
        return primary.type == "answer" || kind == "question" && primary.id == "open"
    }

    /// High or critical yeses ask first; Not now never does.
    func needsConfirmation(_ action: DecisionCardAction) -> Bool {
        (severity == .high || severity == .critical) && action.id != "not_now" && action.type == "request"
    }

    /// How long it has waited, the same age Today shows.
    var waitingSinceOrActivity: Date { why.waitingSince ?? activityAt }

    /// "Waiting 2 hr", the largest unit only.
    func waitingLabel(now: Date = .now) -> String {
        let seconds = max(60, now.timeIntervalSince(waitingSinceOrActivity))
        let age = Duration.seconds(seconds).formatted(.units(allowed: [.days, .hours, .minutes], width: .abbreviated, maximumUnitCount: 1))
        // "2 hrs" stays on one line.
        return "Waiting \(age.replacing(" ", with: "\u{00A0}"))"
    }

    /// The yes a swipe can give: one that needs nothing typed. A question has none.
    var swipeYes: DecisionCardAction? {
        primaryAction.flatMap { $0.type == "request" && $0.input == nil ? $0 : nil }
    }

    var notNowAction: DecisionCardAction? {
        actions.first { $0.id == "not_now" && $0.disabledReason == nil }
    }

    /// Everything else, for the More menu.
    var otherActions: [DecisionCardAction] {
        let shown = Set([primaryAction?.id, notNowAction?.id].compactMap { $0 })
        // The server labels a question's chat link Answer; in More it says where it goes.
        return actions.filter { !shown.contains($0.id) }
            .map { kind == "question" && $0.id == "open" && $0.type == "link" ? $0.relabelled("Open chat") : $0 }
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

/// Where a question card's question (or other ask) lives.
struct QuestionRef: Equatable, Hashable, Sendable {
    let issueId: String
    let interactionId: String
    var kind = "ask_user_questions"
}

extension DecisionCardAction {
    /// The app's own Answer button for a question card: opens the answer sheet, sends nothing by itself.
    static let answerQuestions = DecisionCardAction(
        id: "answer_questions", label: "Answer", description: "Answer the agent's questions so it can carry on",
        recommended: true, disabledReason: nil, type: "answer", requests: [], href: nil, input: nil
    )

    /// The same action under another label.
    func relabelled(_ label: String) -> DecisionCardAction {
        DecisionCardAction(id: id, label: label, description: description, recommended: recommended,
                           disabledReason: disabledReason, type: type, requests: requests, href: href, input: input)
    }
}
