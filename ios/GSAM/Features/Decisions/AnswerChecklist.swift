import Observation
import SwiftUI
import UIKit

// APP-17: Answer on a question card opens a native checklist of every ask the
// card holds (questions, a confirmation, suggested tasks…), answered through
// the same endpoints the website's interaction cards use, never the chat.

/// How one ask is answered. Each case is one website call (ui/src/api/issues.ts).
enum InteractionAnswer: Equatable, Sendable {
    /// `ask_user_questions`: POST …/respond.
    case questions([QuestionAnswer])
    /// Confirm, create the picked tasks, or confirm the picked options: POST …/accept.
    /// Also a draft as written or edited, and steps done (with the secret they ask for).
    case accept(selectedOptionIds: [String]? = nil, selectedClientKeys: [String]? = nil,
                editedBody: String? = nil, learnFromEdits: Bool? = nil, secretValue: String? = nil, rememberAction: Bool? = nil)
    /// Decline, skip the tasks, or "I can't": POST …/reject.
    case decline(reason: String?)
    /// `request_item_verdicts`: POST …/verdicts.
    case verdicts([ItemVerdict])
}

struct ItemVerdict: Equatable, Sendable {
    let id: String
    /// `approve`, `reject` or `defer`.
    let verdict: String
    var reason: String? = nil
}

extension GSAMClient {
    /// Every ask on a task, answered or not.
    func interactions(issueId: String) async throws -> [AgentQuestionSet] {
        try await send("GET", "/api/issues/\(issueId)/interactions")
    }

    /// Answers one ask. The server wakes the agent.
    func answer(_ ref: QuestionRef, with answer: InteractionAnswer) async throws {
        let base = "/api/issues/\(ref.issueId)/interactions/\(ref.interactionId)"
        let path: String
        var body: [String: JSONValue] = [:]
        switch answer {
        case let .questions(answers):
            return try await answerQuestions(ref, answers: answers)
        case let .accept(optionIds, clientKeys, editedBody, learn, secret, remember):
            path = base + "/accept"
            if let optionIds { body["selectedOptionIds"] = .array(optionIds.map(JSONValue.string)) }
            if let clientKeys { body["selectedClientKeys"] = .array(clientKeys.map(JSONValue.string)) }
            if let editedBody { body["editedBody"] = .string(editedBody) }
            if let learn { body["learnFromEdits"] = .bool(learn) }
            if let secret { body["secretValue"] = .string(secret) }
            if let remember { body["rememberAction"] = .bool(remember) }
        case let .decline(reason):
            path = base + "/reject"
            if let reason, !reason.isEmpty { body["reason"] = .string(reason) }
        case let .verdicts(verdicts):
            path = base + "/verdicts"
            body["verdicts"] = .array(verdicts.map { verdict in
                var row: [String: JSONValue] = ["id": .string(verdict.id), "verdict": .string(verdict.verdict)]
                if let reason = verdict.reason { row["reason"] = .string(reason) }
                return .object(row)
            })
        }
        let _: GSAMClient.Ignored = try await send("POST", path, rawBody: try JSONEncoder().encode(body))
    }
}

extension AgentQuestionSet {
    /// Still waiting, of a kind the app answers, and not one for the computer.
    var isAnswerableHere: Bool {
        guard status == "pending", DecisionCard.answerableKinds.contains(kind) else { return false }
        if case .object = payload?.atDesk { return false }
        if kind == "ask_user_questions" { return !(openQuestions ?? []).isEmpty }
        return true
    }

    /// What it asks, in one line.
    var headline: String {
        let payload = payload
        let text: String? = switch kind {
        case "ask_user_questions":
            (openQuestions?.count ?? 0) == 1 ? openQuestions?.first?.prompt : "Answer \(openQuestions?.count ?? 0) questions"
        case "suggest_tasks": title ?? "Choose which suggested tasks to create"
        case "request_draft_review": payload?.purpose
        case "request_steps": payload?.title
        default: payload?.prompt
        }
        return text ?? title ?? kindLabel
    }

    var kindLabel: String {
        switch kind {
        case "ask_user_questions": "Questions"
        case "request_confirmation": "Confirm or decline"
        case "request_checkbox_confirmation": "Choose and confirm"
        case "suggest_tasks": "Suggested tasks"
        case "request_item_verdicts": "Approve or reject each"
        case "request_draft_review": "Draft to review"
        case "request_steps": "Steps for you"
        default: "Answer"
        }
    }

    var symbol: String {
        switch kind {
        case "ask_user_questions": "questionmark.bubble"
        case "request_confirmation": "checkmark.seal"
        case "request_checkbox_confirmation": "checklist"
        case "suggest_tasks": "plus.rectangle.on.rectangle"
        case "request_item_verdicts": "hand.thumbsup"
        case "request_draft_review": "doc.text"
        case "request_steps": "list.number"
        default: "questionmark.circle"
        }
    }

    /// The agent's reasons, for "Why … is asking".
    var whyText: String? {
        let payload = payload
        return [payload?.detailsMarkdown, payload?.why, payload?.toolAction?.previewMarkdown,
                payload?.secretProposal?.justification, summary]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
    }

    /// The agent's own summary, when neither the question nor the reasons say it already.
    var whyLead: String? { summary.flatMap { [whyText, headline, ""].contains($0.trimmed) ? nil : $0 } }
}

/// Suggested tasks keep their tree: a child needs its parent (as the server checks).
enum SuggestedTaskRules {
    static func toggled(_ key: String, in tasks: [AgentQuestionSet.Payload.SuggestedTask], selected: Set<String>) -> Set<String> {
        var selected = selected
        if selected.contains(key) {
            // Off: its children go too.
            var drop = [key]
            while let next = drop.popLast() {
                selected.remove(next)
                drop += tasks.filter { $0.parentClientKey == next }.map(\.clientKey)
            }
        } else {
            // On: its parents come too.
            var next: String? = key
            while let current = next {
                selected.insert(current)
                next = tasks.first { $0.clientKey == current }?.parentClientKey
            }
        }
        return selected
    }

    static func depth(_ task: AgentQuestionSet.Payload.SuggestedTask, in tasks: [AgentQuestionSet.Payload.SuggestedTask]) -> Int {
        var depth = 0
        var parent = task.parentClientKey
        while let key = parent, depth < 5 {
            depth += 1
            parent = tasks.first { $0.clientKey == key }?.parentClientKey
        }
        return depth
    }
}

/// One card's asks and which are answered. Sends go through Face ID on high
/// and critical cards, and never while the iPhone is locked or signed out.
@MainActor
@Observable
final class AnswerChecklistModel {
    let decision: CompanyDecision
    let client: GSAMClient
    let gate: DecisionGate
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void
    /// Nothing sends while the iPhone is locked. Tests replace it.
    @ObservationIgnored var isUnlocked: @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable }

    private(set) var state: LoadState<[AgentQuestionSet]> = .loading
    /// Interaction ids answered in this sheet: ticked off.
    private(set) var answered: Set<String> = []
    /// The ask being sent now.
    private(set) var sending: String?
    var error: String?
    /// Drafts the person changed and has not sent, by interaction id. Kept here so going back does not lose them.
    var drafts: [String: String] = [:]
    var hasUnsentEdits: Bool { drafts.keys.contains { !answered.contains($0) } }
    /// The send after Face ID, so tests can wait for it.
    @ObservationIgnored private(set) var lastSend: Task<Void, Never>?

    init(decision: CompanyDecision, client: GSAMClient, authenticator: any DeviceAuthenticator = SystemAuthenticator(),
         onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.decision = decision
        self.client = client
        self.gate = DecisionGate(authenticator: authenticator)
        self.onSessionEnded = onSessionEnded
    }

    var items: [AgentQuestionSet] {
        if case let .loaded(items) = state { return items }
        return []
    }

    var remaining: [AgentQuestionSet] { items.filter { !answered.contains($0.id) } }
    var allAnswered: Bool { !items.isEmpty && remaining.isEmpty }
    var title: String { items.count == 1 ? "1 thing to answer" : "\(items.count) things to answer" }

    /// The card's asks still waiting, in the card's order (one GET per task).
    func load() async {
        let refs = decision.card.answerRefs
        if case .failed = state { state = .loading }
        do {
            var byIssue: [String: [AgentQuestionSet]] = [:]
            for issueId in refs.map(\.issueId) where byIssue[issueId] == nil {
                byIssue[issueId] = try await client.interactions(issueId: issueId)
            }
            state = .loaded(refs.compactMap { ref in
                byIssue[ref.issueId]?.first { $0.id == ref.interactionId && $0.isAnswerableHere }
            })
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    private var refusal: String? {
        if client.token == nil { return "Sign in again to answer." }
        if !isUnlocked() { return "Unlock your \(UIDevice.current.model) to answer." }
        return nil
    }

    /// Answers one ask: Face ID first on a high or critical card, then the
    /// request. `label` is the button's words, for the "are you sure" fallback.
    /// Returns the Face ID ask (nil when none was needed).
    @discardableResult
    func send(_ answer: InteractionAnswer, for item: AgentQuestionSet, label: String) -> Task<Void, Never>? {
        guard sending == nil, !answered.contains(item.id) else { return nil }
        if let refusal { error = refusal; return nil }
        let action = DecisionCardAction(
            id: "answer_\(item.kind)", label: label, description: item.headline, recommended: nil,
            disabledReason: nil, type: "request", requests: [], href: nil, input: nil
        )
        return gate.ask(action, on: decision) { [weak self] in
            self?.lastSend = Task { await self?.submit(answer, for: item) }
        }
    }

    private func submit(_ answer: InteractionAnswer, for item: AgentQuestionSet) async {
        // Checked again: Face ID may have taken a while.
        if let refusal { error = refusal; return }
        guard sending == nil, let ref = decision.card.answerRefs.first(where: { $0.interactionId == item.id }) else { return }
        sending = item.id
        defer { sending = nil }
        do {
            try await client.answer(ref, with: answer)
            answered.insert(item.id)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            // A retry after a lost answer: the server already has it.
            if let closed = await closed(ref) {
                if case let .accept(_, _, edited?, _, _, _) = answer, closed.result?.draft?.finalBody != edited {
                    self.error = "This draft was already answered, so your edits were not sent. Copy them if you still need them."
                } else {
                    answered.insert(item.id)
                }
            } else {
                self.error = error.localizedDescription
            }
        }
    }

    private func closed(_ ref: QuestionRef) async -> AgentQuestionSet? {
        guard let all = try? await client.interactions(issueId: ref.issueId),
              let current = all.first(where: { $0.id == ref.interactionId })
        else { return nil }
        return current.status == "pending" ? nil : current
    }
}

// MARK: The sheet

/// Answer on a question card: one ask opens straight on its page; several
/// show as a checklist ("3 things to answer"), each ticked off when answered.
/// Closing it leaves what is not answered open. (Name kept: every screen opens this.)
struct QuestionAnswerSheet: View {
    let decision: CompanyDecision
    let client: GSAMClient
    /// With a session, the task label opens the task in the app.
    var session: Session? = nil
    var onSessionEnded: @MainActor () -> Void = {}
    let onAnswered: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var model: AnswerChecklistModel
    @State private var path: [String] = []
    @State private var link: AppLink?
    @State private var leaving = false

    init(decision: CompanyDecision, client: GSAMClient, session: Session? = nil,
         onSessionEnded: @escaping @MainActor () -> Void = {}, onAnswered: @escaping () -> Void) {
        self.decision = decision
        self.client = client
        self.session = session
        self.onSessionEnded = onSessionEnded
        self.onAnswered = onAnswered
        _model = State(initialValue: AnswerChecklistModel(decision: decision, client: client, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        NavigationStack(path: $path) {
            root
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(GS.background)
                .navigationTitle("Answer")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Close") { if model.hasUnsentEdits { leaving = true } else { close() } } }
                }
                .navigationDestination(for: String.self) { id in
                    if let item = model.items.first(where: { $0.id == id }) {
                        page(item)
                            .background(GS.background)
                            .navigationTitle(item.kindLabel)
                            .navigationBarTitleDisplayMode(.inline)
                    }
                }
        }
        .sensoryFeedback(.warning, trigger: model.error) { _, new in new != nil }
        .sensoryFeedback(.success, trigger: model.answered.count)
        .alert("Could not send", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(model.error ?? "") }
        .decisionGate(model.gate)
        .modifier(TaskLinkPresenter(link: $link, session: session, onSessionEnded: onSessionEnded))
        .task { await model.load() }
        .onChange(of: model.answered) {
            if model.items.count == 1, model.allAnswered {
                dismiss()
                onAnswered()
            } else {
                // Back to the checklist, with this one ticked off.
                path.removeAll()
            }
        }
        // iPad: a form sheet; a phone is unaffected.
        .presentationSizing(.form)
        .presentationDetents([.large])
        .interactiveDismissDisabled(model.hasUnsentEdits)
        .confirmationDialog("Close without sending your edits?", isPresented: $leaving, titleVisibility: .visible) {
            Button("Discard my edits", role: .destructive) { close() }
            Button("Keep editing", role: .cancel) {}
        }
    }

    private func close() {
        if model.allAnswered { onAnswered() }
        dismiss()
    }

    @ViewBuilder
    private var root: some View {
        switch model.state {
        case .loading:
            ProgressView("Loading what to answer…").frame(maxWidth: .infinity, maxHeight: .infinity)
        case let .failed(message):
            GSEmptyState(title: "Could not load the questions", symbol: "wifi.exclamationmark", message: message) {
                TryAgainButton { await model.load() }.buttonStyle(GSPrimaryButtonStyle())
            }
        case let .loaded(items) where items.isEmpty:
            GSEmptyState(title: "Already answered", symbol: "checkmark.circle", message: "This question is answered or closed.")
        case let .loaded(items) where items.count == 1:
            page(items[0])
        case let .loaded(items):
            checklist(items)
        }
    }

    // MARK: Checklist

    private func checklist(_ items: [AgentQuestionSet]) -> some View {
        let done = items.filter { model.answered.contains($0.id) }.count
        let agent = decision.card.waiting?.name ?? "The agent"
        return ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 10) {
                    AnswerProgress(filled: items.map { model.answered.contains($0.id) }, text: "\(done) of \(items.count)",
                                   accessibilityText: "\(done) of \(items.count) answered")
                    AnswerContextLabel(decision: decision, canOpen: session != nil, link: $link)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(model.title)
                        .font(GS.font(.title3, .semibold))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                    Text(model.allAnswered ? "All answered. \(agent) carries on." : "Tap each one to answer it. \(agent) carries on with each answer.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                VStack(spacing: 10) {
                    ForEach(items) { item in
                        let isDone = model.answered.contains(item.id)
                        let edited = model.drafts[item.id] != nil
                        AnswerOptionCard(
                            title: item.headline, detail: isDone ? "Answered" : edited ? "Your edits are not sent yet" : item.kindLabel,
                            symbol: isDone ? "checkmark.circle.fill" : item.symbol, picked: isDone,
                            hint: isDone ? nil : "Opens it to answer"
                        ) { if !isDone { path.append(item.id) } }
                        .disabled(isDone)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            AnswerFooter {
                if model.allAnswered {
                    AnswerSendButton(title: "Done", sending: false) { close() }
                } else if let next = model.remaining.first {
                    AnswerSendButton(title: done == 0 ? "Start" : "Next", sending: false) { path.append(next.id) }
                }
            }
        }
    }

    // MARK: Pages

    @ViewBuilder
    private func page(_ item: AgentQuestionSet) -> some View {
        let shell = AnswerPageContext(decision: decision, item: item, model: model, canOpenTask: session != nil, link: $link)
        switch item.kind {
        case "ask_user_questions":
            QuestionStepper(decision: decision, questions: item.openQuestions ?? [], canOpenTask: session != nil, link: $link,
                            sending: model.sending == item.id) { answers in
                model.send(.questions(answers), for: item, label: "Send answers")
            }
        case "request_confirmation": ConfirmationPage(context: shell)
        case "request_checkbox_confirmation": CheckboxPage(context: shell)
        case "suggest_tasks": SuggestedTasksPage(context: shell)
        case "request_item_verdicts": VerdictsPage(context: shell)
        case "request_draft_review": DraftReviewPage(context: shell)
        case "request_steps": StepsPage(context: shell)
        default: EmptyView()
        }
    }
}

/// What every answer page needs.
@MainActor
struct AnswerPageContext {
    let decision: CompanyDecision
    let item: AgentQuestionSet
    let model: AnswerChecklistModel
    let canOpenTask: Bool
    @Binding var link: AppLink?

    var payload: AgentQuestionSet.Payload { item.payload ?? AgentQuestionSet.Payload() }
    var sending: Bool { model.sending == item.id }
    var documents: [AnswerDocument] {
        let issueId = decision.card.answerRefs.first { $0.interactionId == item.id }?.issueId
        return [AnswerDocument(item, issueId: issueId), AnswerDocument(exactChangeIn: item, issueId: issueId)].compactMap { $0 }
    }
    func send(_ answer: InteractionAnswer, label: String) { model.send(answer, for: item, label: label) }
}

/// One ask's page: the task, the prompt, the answer, the agent's reasons, and the pinned footer.
struct AnswerPage<Content: View, Footer: View>: View {
    let context: AnswerPageContext
    let instruction: String
    @ViewBuilder let content: Content
    @ViewBuilder let footer: Footer
    @State private var whyOpen = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                AnswerContextLabel(decision: context.decision, canOpen: context.canOpenTask, link: context.$link)
                VStack(alignment: .leading, spacing: 6) {
                    Text(RichText.words(context.item.headline))
                        .font(GS.font(.title3, .semibold))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if context.documents.isEmpty { howTo }
                }
                if !context.documents.isEmpty {
                    ForEach(context.documents, id: \.title) { AnswerDocumentRow(document: $0, client: context.model.client) }
                    howTo
                }
                content
                AnswerWhy(text: context.item.whyText, ask: context.item.headline, lead: context.item.whyLead,
                          agentName: context.decision.card.waiting?.name ?? "the agent", open: $whyOpen)
            }
            .padding(.horizontal, 20)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom, spacing: 0) { AnswerFooter { footer } }
    }

    /// "Choose one": right above what to choose from.
    @ViewBuilder
    private var howTo: some View {
        if !instruction.isEmpty {
            Text(instruction).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
        }
    }
}

/// The document an ask is about, such as the plan to approve.
struct AnswerDocument: Equatable {
    let issueId: String
    let key: String
    let title: String
    /// The version the ask names; the newest when nil.
    var revisionId: String? = nil

    var symbol: String { revisionId != nil ? "plus.forwardslash.minus" : key == "plan" ? "list.bullet.clipboard" : "doc.text" }

    /// The exact change an approval is for, kept off the card so that reads plainly.
    init?(exactChangeIn item: AgentQuestionSet, issueId: String?) {
        guard let proof = item.payload?.proofDocument, let issueId else { return nil }
        self.issueId = issueId
        key = proof.key
        revisionId = proof.revisionId
        title = "Open the exact change"
    }

    init?(_ item: AgentQuestionSet, issueId: String?) {
        guard let target = item.payload?.target, target.type == "issue_document", let key = target.key,
              let issueId = target.issueId ?? issueId
        else { return nil }
        self.issueId = issueId
        self.key = key
        title = key == "plan" ? "Read the plan" : "Read \(target.label ?? key)"
    }
}

/// Opens that document over the answer, so nobody approves what they have not read.
private struct AnswerDocumentRow: View {
    let document: AnswerDocument
    let client: GSAMClient
    @State private var reading = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button { reading = true } label: {
            HStack(spacing: 12) {
                // At the largest text sizes the words need the room.
                if !typeSize.isAccessibilitySize {
                    Image(systemName: document.symbol)
                        .font(.title3)
                        .foregroundStyle(GS.primary)
                        .accessibilityHidden(true)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(document.title).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                    Text("What you are agreeing to").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                }
                Spacer(minLength: 0)
                if !typeSize.isAccessibilitySize {
                    Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(shape.fill(GS.card))
            .overlay(shape.strokeBorder(GS.border))
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens it")
        .sheet(isPresented: $reading) {
            // The body comes when it opens: the version the ask names, else the newest one.
            TaskDocumentSheet(document: TaskDocument(key: document.key, title: document.revisionId == nil ? nil : "The exact change"),
                              issueId: document.issueId, client: client, revisionId: document.revisionId)
        }
    }
}

/// A text box in the sheet's style, for a note or a reason.
struct AnswerNoteField: View {
    let title: String
    var placeholder = "Type, or tap the mic on the keyboard to talk"
    @Binding var text: String
    @FocusState private var focused: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
            TextField(placeholder, text: $text, axis: .vertical)
                .font(GS.font(.body))
                .lineLimit(2 ... 6)
                .focused($focused)
                .accessibilityLabel(title)
                .padding(14)
                .background(shape.fill(GS.card))
                .overlay(shape.strokeBorder(focused ? GS.primary : GS.border, lineWidth: focused ? 1.5 : 1))
        }
        .gsTransition(.opacity.combined(with: .move(edge: .top)))
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// Decline from the footer: a short reason, optional unless the agent needs one.
private struct DeclinePrompt: ViewModifier {
    @Binding var isPresented: Bool
    let title: String
    let required: Bool
    var prompt: String? = nil
    var message: String? = nil
    let onDecline: (String?) -> Void
    @State private var reason = ""

    func body(content: Content) -> some View {
        content.alert(title, isPresented: $isPresented) {
            TextField(prompt ?? (required ? "Why (needed)" : "Why (optional)"), text: $reason)
            Button("Send", role: .destructive) { onDecline(reason.trimmed.isEmpty ? nil : reason.trimmed) }
                .disabled(required && reason.trimmed.isEmpty)
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(message ?? (required ? "Say briefly why. The agent reads it." : "The agent reads your reason, if you give one."))
        }
    }
}

// MARK: request_confirmation

/// The prompt, Confirm or Decline as cards, and a note with a decline.
private struct ConfirmationPage: View {
    let context: AnswerPageContext
    @State private var confirm: Bool?
    /// A tool approval: do not ask again for this action.
    @State private var always = false
    @State private var note = ""

    var body: some View {
        let payload = context.payload
        let yes = payload.acceptLabel ?? "Confirm"
        let no = payload.rejectLabel ?? "Decline"
        let needsReason = payload.rejectRequiresReason == true
        let takesNote = needsReason || payload.allowDeclineReason != false
        AnswerPage(context: context, instruction: "Choose one") {
            VStack(spacing: 10) {
                AnswerOptionCard(title: yes, symbol: confirm == true ? "largecircle.fill.circle" : "circle", picked: confirm == true,
                                 hint: "Choose one") { confirm = confirm == true ? nil : true }
                AnswerOptionCard(title: no, symbol: confirm == false ? "largecircle.fill.circle" : "circle", picked: confirm == false,
                                 hint: "Choose one") { confirm = confirm == false ? nil : false }
            }
            if confirm == true, let scope = payload.toolAction?.rememberActionScope {
                Toggle(isOn: $always) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Always allow this").font(GS.font(.body, .medium)).foregroundStyle(GS.foreground)
                        Text(scope).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .tint(GS.primary)
                .padding(14)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
            }
            if confirm == false, takesNote {
                AnswerNoteField(title: payload.rejectReasonLabel ?? (needsReason ? "Why not" : "Add a note (optional)"),
                                placeholder: payload.declineReasonPlaceholder ?? "Type, or tap the mic on the keyboard to talk", text: $note)
            }
        } footer: {
            AnswerSendButton(title: confirm == false ? no : yes, sending: context.sending) {
                if confirm == true {
                    context.send(.accept(rememberAction: always && payload.toolAction?.rememberActionScope != nil ? true : nil), label: yes)
                } else {
                    context.send(.decline(reason: takesNote && !note.trimmed.isEmpty ? note.trimmed : nil), label: no)
                }
            }
            .disabled(confirm == nil || context.sending || confirm == false && needsReason && note.trimmed.isEmpty)
        }
    }
}

// MARK: request_checkbox_confirmation

private struct CheckboxPage: View {
    let context: AnswerPageContext
    @State private var picked: Set<String>?
    @State private var declining = false

    var body: some View {
        let payload = context.payload
        let options = payload.options ?? []
        let chosen = picked ?? Set(payload.defaultSelectedOptionIds ?? [])
        let min = payload.minSelected ?? 0
        let max = payload.maxSelected
        let fits = chosen.count >= min && (max.map { chosen.count <= $0 } ?? true)
        let yes = payload.acceptLabel ?? "Confirm"
        let instruction = max == 1 ? "Choose one" : min == 1 ? "Choose at least one" : min > 0 ? "Choose at least \(min)" : "Choose any that apply"
        AnswerPage(context: context, instruction: instruction) {
            VStack(spacing: 10) {
                ForEach(options) { option in
                    let on = chosen.contains(option.id)
                    AnswerOptionCard(title: option.label, detail: option.description, symbol: on ? "checkmark.square.fill" : "square",
                                     picked: on, hint: instruction) {
                        var next = chosen
                        if on { next.remove(option.id) } else { next.insert(option.id) }
                        picked = next
                    }
                }
            }
        } footer: {
            Button { declining = true } label: { AnswerSecondaryLabel(text: payload.rejectLabel ?? "Decline") }
                .buttonStyle(.plain)
                .disabled(context.sending)
            AnswerSendButton(title: yes, sending: context.sending) {
                context.send(.accept(selectedOptionIds: options.map(\.id).filter(chosen.contains)), label: yes)
            }
            .disabled(!fits || context.sending)
        }
        .modifier(DeclinePrompt(isPresented: $declining, title: payload.rejectLabel ?? "Decline", required: payload.rejectRequiresReason == true) {
            context.send(.decline(reason: $0), label: payload.rejectLabel ?? "Decline")
        })
    }
}

// MARK: suggest_tasks

/// The agent's suggested tasks, each with a tick; "Create selected" makes the ticked ones.
private struct SuggestedTasksPage: View {
    let context: AnswerPageContext
    @State private var picked: Set<String>?
    @State private var skipping = false

    var body: some View {
        let tasks = context.payload.tasks ?? []
        // All ticked to start, as on the website.
        let chosen = picked ?? Set(tasks.map(\.clientKey))
        let title = chosen.count == 1 ? "Create 1 task" : "Create \(chosen.count) tasks"
        AnswerPage(context: context, instruction: "Untick any you do not want") {
            VStack(spacing: 10) {
                ForEach(tasks) { task in
                    let on = chosen.contains(task.clientKey)
                    AnswerOptionCard(title: task.title, detail: task.description.map { String(CatchUp.plainText($0).prefix(220)) },
                                     symbol: on ? "checkmark.square.fill" : "square", picked: on, hint: "Ticked tasks are created") {
                        picked = SuggestedTaskRules.toggled(task.clientKey, in: tasks, selected: chosen)
                    }
                    .accessibilityAddTraits(.isToggle)
                    .padding(.leading, CGFloat(SuggestedTaskRules.depth(task, in: tasks)) * 20)
                }
            }
        } footer: {
            Button { skipping = true } label: { AnswerSecondaryLabel(text: "Skip all") }
                .buttonStyle(.plain)
                .disabled(context.sending)
            AnswerSendButton(title: title, sending: context.sending) {
                context.send(.accept(selectedClientKeys: tasks.map(\.clientKey).filter(chosen.contains)), label: title)
            }
            .disabled(chosen.isEmpty || context.sending)
        }
        .modifier(DeclinePrompt(isPresented: $skipping, title: "Skip all the suggested tasks?", required: false) {
            context.send(.decline(reason: $0), label: "Skip all")
        })
    }
}

// MARK: request_item_verdicts

private struct VerdictsPage: View {
    let context: AnswerPageContext
    @State private var verdicts: [String: String] = [:]
    @State private var reasons: [String: String] = [:]

    private static let choices = [("approve", "Approve"), ("reject", "Reject"), ("defer", "Later")]

    var body: some View {
        let payload = context.payload
        let items = payload.items ?? []
        let offered = payload.verdicts ?? ["approve", "reject"]
        let chosen = items.compactMap { item in
            verdicts[item.id].map { ItemVerdict(id: item.id, verdict: $0, reason: payload.needsReason($0) ? (reasons[item.id] ?? "").trimmed : nil) }
        }
        AnswerPage(context: context, instruction: payload.needsReason("reject") ? "Say why when you reject one" : "") {
            VStack(spacing: 10) {
                ForEach(items) { item in
                    VStack(alignment: .leading, spacing: 10) {
                        Text(RichText.words(item.label)).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                        if let description = item.description, !description.isEmpty {
                            Text(RichText.words(description)).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                        }
                        if let preview = item.previewMarkdown, !preview.trimmed.isEmpty {
                            DisclosureGroup("Read it first") {
                                RichTextView(blocks: RichText.blocks(preview), isDocument: true).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                            }
                            .font(GS.font(.subheadline, .semibold))
                            .tint(GS.primary)
                        }
                        HStack(spacing: 8) {
                            ForEach(Self.choices.filter { offered.contains($0.0) }, id: \.0) { value, label in
                                let on = verdicts[item.id] == value
                                Button { verdicts[item.id] = on ? nil : value } label: {
                                    Text(label)
                                        .font(GS.font(.subheadline, .semibold))
                                        .foregroundStyle(on ? GS.primaryForeground : GS.foreground)
                                        .frame(maxWidth: .infinity, minHeight: 40)
                                        .background(Capsule().fill(on ? GS.primary : GS.muted))
                                        .contentShape(Capsule())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("\(label) \(item.label)")
                                .accessibilityAddTraits(on ? .isSelected : [])
                            }
                        }
                        if payload.needsReason(verdicts[item.id]) {
                            AnswerNoteField(title: payload.reasonLabel ?? "Why", placeholder: "Type or dictate", text: Binding(get: { reasons[item.id] ?? "" }, set: { reasons[item.id] = $0 }))
                        }
                    }
                    .padding(16)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
                }
            }
        } footer: {
            let title = chosen.isEmpty ? "Send answers" : chosen.count == 1 ? "Send 1 answer" : "Send \(chosen.count) answers"
            AnswerSendButton(title: title, sending: context.sending) { context.send(.verdicts(chosen), label: title) }
                .disabled(chosen.isEmpty || context.sending || chosen.contains { $0.reason?.isEmpty == true })
        }
    }
}

// MARK: request_draft_review

/// The draft, to approve, to change and send back, or to have rewritten.
private struct DraftReviewPage: View {
    let context: AnswerPageContext
    @State private var redrafting = false
    @State private var learn = true

    var body: some View {
        let payload = context.payload
        let original = payload.body ?? ""
        let agent = context.decision.card.waiting?.name ?? "The agent"
        let to = (payload.recipients ?? []).joined(separator: ", ")
        let text = Binding(get: { context.model.drafts[context.item.id] ?? original },
                           set: { context.model.drafts[context.item.id] = $0 == original ? nil : $0 })
        let edited = context.model.drafts[context.item.id] != nil
        AnswerPage(context: context, instruction: "Approve it, or tap the text to change it.") {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 8) {
                    if !to.isEmpty {
                        Text("To: \(to)").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
                    }
                    if let subject = payload.subject, !subject.isEmpty {
                        Text(subject).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                    }
                    TextField("The draft", text: text, axis: .vertical)
                        .font(GS.font(.body))
                        .foregroundStyle(GS.foreground)
                        .accessibilityLabel("Draft text")
                        .disabled(context.sending)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(edited ? GS.primary : GS.border))
                if edited {
                    Toggle("Let \(context.decision.card.waiting?.name ?? "the agent") learn from my edits", isOn: $learn)
                        .font(GS.font(.subheadline))
                        .tint(GS.primary)
                    Button("Undo my edits") { context.model.drafts[context.item.id] = nil }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .buttonStyle(.gsTap)
                }
            }
            .disabled(context.sending)
        } footer: {
            Button { redrafting = true } label: { AnswerSecondaryLabel(text: "Rewrite") }
                .buttonStyle(.plain)
                .accessibilityLabel("Ask for a rewrite")
                .disabled(context.sending)
            AnswerSendButton(title: edited ? "Send edits" : "Approve", sending: context.sending) {
                context.send(edited ? .accept(editedBody: text.wrappedValue, learnFromEdits: learn) : .accept(),
                             label: edited ? "Send edits" : "Approve")
            }
            .disabled(context.sending || text.wrappedValue.trimmed.isEmpty)
        }
        .modifier(DeclinePrompt(isPresented: $redrafting, title: "Ask for a rewrite?", required: false, prompt: "What to change (optional)",
                                message: edited ? "\(agent) starts again from your note. Your own edits are not sent." : "\(agent) writes a new version from your note.") {
            context.send(.decline(reason: $0), label: "Ask for a rewrite")
        })
    }
}

// MARK: request_steps

/// Steps for a person, ticked as they go; Done tells the agent. A secret they
/// ask for goes straight to the server's encrypted secrets, and is kept nowhere here.
private struct StepsPage: View {
    let context: AnswerPageContext
    @State private var ticked: Set<Int>
    @State private var cannot = false
    @State private var secretValue = ""

    init(context: AnswerPageContext) {
        self.context = context
        _ticked = State(initialValue: Set(context.payload.progress?.tickedSteps ?? []))
    }

    var body: some View {
        let payload = context.payload
        let steps = payload.steps ?? []
        let secret = payload.secret
        let blocked = secret != nil && payload.secretAccess?.addresseeCanSave == false
        let minutes = payload.minutes.map { "About \(Int($0.rounded())) min" }
        AnswerPage(context: context, instruction: minutes ?? "") {
            VStack(spacing: 10) {
                if let warning = payload.riskWarning {
                    Label { Text(warning).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground) } icon: {
                        Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(payload.risk == "careful" ? GS.status("todo") : GS.destructive)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 4)
                }
                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                    let on = ticked.contains(index)
                    VStack(alignment: .leading, spacing: 8) {
                        AnswerOptionCard(title: "\(index + 1). \(step.text)", detail: step.expect,
                                         symbol: on ? "checkmark.square.fill" : "square", picked: on, hint: "Ticks the step") {
                            if on { ticked.remove(index) } else { ticked.insert(index) }
                        }
                        ForEach(step.copy ?? [], id: \.self) { text in
                            Button { UIPasteboard.general.string = text } label: {
                                Label(text, systemImage: "doc.on.doc")
                                    .font(GS.font(.footnote, .medium).monospaced())
                                    .foregroundStyle(GS.foreground)
                                    .lineLimit(1)
                                    .padding(.horizontal, 12)
                                    .frame(minHeight: 36)
                                    .background(Capsule().fill(GS.muted))
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Copies it")
                        }
                        if let link = step.link, let url = URL(string: link.url) {
                            Link(destination: url) {
                                Label(link.label, systemImage: "arrow.up.right.square")
                                    .font(GS.font(.subheadline, .semibold))
                                    .foregroundStyle(GS.primary)
                                    .frame(minHeight: 36)
                            }
                        }
                    }
                }
                if let secret { secretField(secret, whoCan: blocked ? payload.secretAccess?.whoCan ?? [] : nil) }
            }
        } footer: {
            Button { cannot = true } label: { AnswerSecondaryLabel(text: "I can't") }
                .buttonStyle(.plain)
                .disabled(context.sending)
            AnswerSendButton(title: "Done", sending: context.sending) {
                context.send(.accept(secretValue: secret == nil ? nil : secretValue.trimmed), label: "Done")
            }
            .disabled(context.sending || blocked || (secret != nil && secretValue.trimmed.isEmpty))
        }
        .onDisappear { secretValue = "" }
        .modifier(DeclinePrompt(isPresented: $cannot, title: "Can't do these steps?", required: true) {
            context.send(.decline(reason: $0), label: "I can't")
        })
    }

    /// `whoCan` is set when this person may not save it: only a manager of the company's secrets can.
    @ViewBuilder
    private func secretField(_ secret: AgentQuestionSet.Payload.StepsSecret, whoCan: [String]?) -> some View {
        let typed = secretValue.trimmed
        VStack(alignment: .leading, spacing: 8) {
            Label(secret.secretName, systemImage: "key").font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
            Text(RichText.words(secret.description)).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            if let whoCan {
                Text("Only someone who manages this company's secrets can save it" + (whoCan.isEmpty ? "." : ": \(whoCan.joined(separator: ", ")).")).font(GS.font(.subheadline))
            } else {
                let prefix = secret.expectedPrefix ?? ""
                SecureField(prefix.isEmpty ? "Paste it here" : "Starts with \(prefix)", text: $secretValue)
                    .plainTyping()
                    .accessibilityLabel(secret.secretName)
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                if !prefix.isEmpty, !typed.isEmpty, !typed.hasPrefix(prefix) {
                    Text("This usually starts with \(prefix). Check you copied the right one; you can still save it.").font(GS.font(.footnote)).foregroundStyle(GS.foreground)
                }
                Text("Saved straight into your server's encrypted secrets. Nobody, including the agent, sees it here.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
    }
}
