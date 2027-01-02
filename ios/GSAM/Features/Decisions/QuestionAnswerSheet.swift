import SwiftUI

/// An agent's open ask on a task (`GET /api/issues/:id/interactions`), as the website reads it:
/// a question set (`ask_user_questions`) or any other kind the app answers (APP-17).
/// Payload fields follow packages/shared/src/validators/issue.ts; each kind fills its own.
struct AgentQuestionSet: Decodable, Equatable, Sendable, Identifiable {
    struct Question: Decodable, Equatable, Identifiable, Sendable {
        struct Option: Decodable, Equatable, Identifiable, Sendable {
            let id: String
            let label: String
            var description: String? = nil
            var freeText: Bool? = nil
            /// Set by servers that mark the agent's pick (the paperclip question format).
            var recommended: Bool? = nil
        }

        let id: String
        let prompt: String
        var helpText: String? = nil
        var selectionMode: String? = nil
        var required: Bool? = nil
        var allowOther: Bool? = nil
        let options: [Option]

        var isMulti: Bool { selectionMode == "multi" }
    }

    struct Payload: Decodable, Equatable, Sendable {
        /// A checkbox option (`request_checkbox_confirmation`).
        struct Choice: Decodable, Equatable, Identifiable, Sendable {
            let id: String
            let label: String
            var description: String? = nil
        }
        /// A task the agent suggests creating (`suggest_tasks`).
        struct SuggestedTask: Decodable, Equatable, Identifiable, Sendable {
            let clientKey: String
            var parentClientKey: String? = nil
            let title: String
            var description: String? = nil
            var priority: String? = nil
            var id: String { clientKey }
        }
        /// One thing to approve, reject or defer (`request_item_verdicts`).
        struct VerdictItem: Decodable, Equatable, Identifiable, Sendable {
            let id: String
            let label: String
            var description: String? = nil
            /// The thing itself, to read before answering.
            var previewMarkdown: String? = nil
        }
        /// One step for John to do (`request_steps`).
        struct Step: Decodable, Equatable, Sendable {
            struct Link: Decodable, Equatable, Sendable {
                let label: String
                let url: String
            }
            let text: String
            var copy: [String]? = nil
            var link: Link? = nil
            var expect: String? = nil
        }
        struct StepsSecret: Decodable, Equatable, Sendable {
            let secretName: String
            let description: String
            var expectedPrefix: String? = nil
        }
        struct SecretAccess: Decodable, Equatable, Sendable {
            let addresseeCanSave: Bool
            var whoCan: [String]? = nil
        }
        /// The steps ticked so far.
        struct Progress: Decodable, Equatable, Sendable { let tickedSteps: [Int] }
        struct ToolAction: Decodable, Equatable, Sendable {
            var previewMarkdown: String? = nil
            /// What "always allow" would cover; nil when the server does not offer it.
            var rememberActionScope: String? = nil
        }
        struct SecretProposal: Decodable, Equatable, Sendable {
            var justification: String? = nil
        }
        /// What a confirmation is about: a document on a task (the plan), or something else.
        struct Target: Decodable, Equatable, Sendable {
            let type: String
            var issueId: String? = nil
            var key: String? = nil
            var label: String? = nil
        }
        /// The saved version of a document that holds the exact change being approved.
        struct Proof: Decodable, Equatable, Sendable {
            let key: String
            let revisionId: String
        }

        var questions: [Question]? = nil
        // request_confirmation, request_checkbox_confirmation, request_item_verdicts
        var prompt: String? = nil
        var detailsMarkdown: String? = nil
        var acceptLabel: String? = nil
        var rejectLabel: String? = nil
        var rejectRequiresReason: Bool? = nil
        var rejectReasonLabel: String? = nil
        var allowDeclineReason: Bool? = nil
        var declineReasonPlaceholder: String? = nil
        var toolAction: ToolAction? = nil
        var target: Target? = nil
        var proofDocument: Proof? = nil
        var secretProposal: SecretProposal? = nil
        /// Set when it needs John at the computer (a command): never answered here.
        var atDesk: JSONValue? = nil
        var options: [Choice]? = nil
        var defaultSelectedOptionIds: [String]? = nil
        var minSelected: Int? = nil
        var maxSelected: Int? = nil
        // suggest_tasks
        var tasks: [SuggestedTask]? = nil
        // request_item_verdicts
        var items: [VerdictItem]? = nil
        /// The answers the agent offers, and which of them need a reason; the server's own defaults when left out.
        var verdicts: [String]? = nil
        var requireReasonOn: [String]? = nil
        var reasonLabel: String? = nil
        func needsReason(_ verdict: String?) -> Bool { verdict.map((requireReasonOn ?? ["reject"]).contains) ?? false }
        // request_draft_review
        var purpose: String? = nil
        var body: String? = nil
        var subject: String? = nil
        var recipients: [String]? = nil
        // request_steps
        var title: String? = nil
        var why: String? = nil
        var minutes: Double? = nil
        /// `safe`, `careful` or `money_or_live`.
        var risk: String? = nil
        var riskWarning: String? {
            switch risk {
            case "careful": "Take care with these steps."
            case "money_or_live": "These steps involve money or a live system."
            default: nil
            }
        }
        var steps: [Step]? = nil
        /// A secret the person types in. Only its name comes back.
        var secret: StepsSecret? = nil
        var secretAccess: SecretAccess? = nil
        var progress: Progress? = nil
    }

    let id: String
    let kind: String
    let status: String
    var title: String? = nil
    var summary: String? = nil
    var payload: Payload? = nil
    var result: Result? = nil

    /// Only what tells whether this device's edits are the ones the server has.
    struct Result: Decodable, Equatable, Sendable {
        struct Draft: Decodable, Equatable, Sendable { let finalBody: String }
        var draft: Draft? = nil
    }

    var openQuestions: [Question]? {
        kind == "ask_user_questions" && status == "pending" ? payload?.questions : nil
    }
}

/// One question's draft: the picked options and the typed note.
struct QuestionDraft: Equatable {
    var optionIds: [String] = []
    var note = ""
}

struct QuestionAnswer: Encodable, Equatable {
    let questionId: String
    let optionIds: [String]
    var otherText: String? = nil
}

/// The website's rules (QuestionAnswerDialog.tsx), so both answer alike.
enum QuestionRules {
    /// The question every new company opens with, which has these two answers
    /// (server/src/onboarding-assets/first-task): the one that leads to an interview, then a plan.
    static func interview(_ question: AgentQuestionSet.Question) -> String? {
        question.options.map(\.id) == ["interview", "task"] ? "interview" : nil
    }

    static func takesNote(_ question: AgentQuestionSet.Question, _ draft: QuestionDraft?) -> Bool {
        if question.allowOther != false { return true }
        return question.options.contains { $0.freeText == true && (draft?.optionIds ?? []).contains($0.id) }
    }

    static func answered(_ question: AgentQuestionSet.Question, _ draft: QuestionDraft?) -> Bool {
        guard let draft else { return false }
        if !draft.optionIds.isEmpty { return true }
        return takesNote(question, draft) && !draft.note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    static func answers(_ questions: [AgentQuestionSet.Question], _ drafts: [String: QuestionDraft]) -> [QuestionAnswer] {
        questions.compactMap { question in
            let draft = drafts[question.id]
            guard answered(question, draft), let draft else { return nil }
            let note = draft.note.trimmingCharacters(in: .whitespacesAndNewlines)
            return QuestionAnswer(
                questionId: question.id,
                optionIds: draft.optionIds,
                otherText: !note.isEmpty && takesNote(question, draft) ? note : nil
            )
        }
    }
}

extension GSAMClient {
    func questionSet(_ ref: QuestionRef) async throws -> AgentQuestionSet? {
        let all: [AgentQuestionSet] = try await send("GET", "/api/issues/\(ref.issueId)/interactions")
        return all.first { $0.id == ref.interactionId }
    }

    /// Saves every answer at once, which wakes the agent.
    func answerQuestions(_ ref: QuestionRef, answers: [QuestionAnswer]) async throws {
        struct Body: Encodable { let answers: [QuestionAnswer] }
        let _: GSAMClient.Ignored = try await send(
            "POST", "/api/issues/\(ref.issueId)/interactions/\(ref.interactionId)/respond",
            rawBody: try JSONEncoder().encode(Body(answers: answers))
        )
    }
}

/// One point of the agent's explanation: "Problem now: …" has a label; plain prose has none.
struct ExplanationPoint: Equatable {
    var label: String?
    var text: String
}

/// Splits the agent's "1. Problem now: … 2. Change: …" help text into points,
/// and finds the option it recommends, so the sheet can show both plainly.
enum QuestionExplanation {
    static func points(_ text: String?) -> [ExplanationPoint] {
        let text = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return [] }
        return (numbered(text) ?? paragraphs(text)).map(point)
    }

    /// An explanation written as a page: what there is to read, and what only a developer would.
    struct Page: Equatable {
        var reading: [RichText.Block]
        /// Code, and the long ids of things the text also gives a name.
        var technical: [RichText.Block]

        /// Its first words, for a page with no sentence of its own to open with.
        var gist: String {
            for case let .paragraph(text) in reading { return text }
            for case let .list(items) in reading { return items.first?.text ?? "" }
            return "The details are in code."
        }
    }

    /// Nil for prose and for "1. … 2. …", which read better as points.
    static func page(_ text: String?) -> Page? {
        let text = text ?? ""
        // "`agent:1a81e8d3-…` (Meter's instructions)" reads as "Meter's instructions".
        let named = /(`[^`\n]*[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}[^`\n]*`) \(([^)\n]+)\)/
        let ids = text.matches(of: named).map { RichText.Block.paragraph("\($0.2): \($0.1)") }
        let blocks = RichText.blocks(text.replacing(named) { $0.2 })
        func has(_ test: (RichText.Block) -> Bool) -> Bool { blocks.contains(where: test) }
        let isPage = has { if case .heading = $0 { true } else if case .code = $0 { true } else if case .table = $0 { true } else { false } }
        let hasBullets = has { if case .list = $0 { true } else { false } } && numbered(text) == nil
        guard isPage || hasBullets else { return nil }
        func isCode(_ block: RichText.Block) -> Bool { if case .code = block { true } else { false } }
        return Page(reading: blocks.filter { !isCode($0) }, technical: blocks.filter(isCode) + ids)
    }

    /// The agent's pick in its own words ("My recommendation: yes"), or nil.
    static func recommendation(_ points: [ExplanationPoint]) -> String? {
        if let labelled = points.first(where: { $0.label?.lowercased().contains("recommend") == true }) {
            return trimmedEnd(labelled.text)
        }
        for point in points {
            if let match = point.text.firstMatch(of: recommendationPattern), let pick = match.output[1].substring {
                return trimmedEnd(String(pick))
            }
        }
        return nil
    }

    /// The option the agent recommends: the server's flag, a "(recommended)" label,
    /// else the option whose words the explanation's recommendation starts with.
    static func recommendedOptionId(_ question: AgentQuestionSet.Question, feed: DecisionCard.Question? = nil) -> String? {
        if let flagged = question.options.first(where: { $0.recommended == true }) { return flagged.id }
        if let fromFeed = feed?.options.first(where: \.recommended),
           let match = question.options.first(where: { $0.id == fromFeed.id || $0.label == fromFeed.label }) {
            return match.id
        }
        if let named = question.options.first(where: { $0.label.lowercased().contains("recommended") }) { return named.id }
        guard let pick = recommendation(points(question.helpText)) else { return nil }
        let wanted = words(pick)
        // ponytail: matches on leading words only ("yes" → "Yes, set it up"); a tie picks nothing rather than guess.
        let scored = question.options.filter { $0.freeText != true }.map { option in
            (option.id, zip(words(option.label), wanted).prefix { $0 == $1 }.count)
        }
        guard let best = scored.map(\.1).max(), best > 0, scored.filter({ $0.1 == best }).count == 1 else { return nil }
        return scored.first { $0.1 == best }?.0
    }

    /// An SF Symbol for a point's label.
    static func symbol(for label: String) -> String {
        let label = label.lowercased()
        if label.contains("recommend") { return "hand.thumbsup" }
        if label.contains("problem") { return "exclamationmark.triangle" }
        if label.contains("cost") || label.contains("risk") { return "scalemass" }
        if label.contains("change") { return "arrow.triangle.2.circlepath" }
        let first = words(label).first
        if first == "yes", words(label).contains("no") { return "arrow.left.arrow.right" }
        if first == "yes" { return "checkmark.circle" }
        if first == "no" { return "xmark.circle" }
        return "info.circle"
    }

    // MARK: Parsing

    nonisolated(unsafe) private static let marker = try! Regex(#"(?:^|\s)(\d{1,2})[.)]\s+"#)
    nonisolated(unsafe) private static let labelPattern = try! Regex(#"^([A-Za-z][A-Za-z0-9 /&'’-]{0,30}?)\s*:\s+(.+)$"#).dotMatchesNewlines()
    nonisolated(unsafe) private static let recommendationPattern = try! Regex(#"(?:[Mm]y )?[Rr]ecommend(?:ation|ed)?\s*:\s*([^\n]+)"#)

    /// "1. … 2. …", inline or one per line; the numbers must run 1, 2, 3 so "v2. " or "about 3. " mid-sentence
    /// out of order is left alone. Nil unless there are at least two points.
    private static func numbered(_ text: String) -> [String]? {
        var cuts: [Range<String.Index>] = []
        for match in text.matches(of: marker) where Int(match.output[1].substring ?? "") == cuts.count + 1 {
            cuts.append(match.range)
        }
        guard cuts.count >= 2 else { return nil }
        var pieces = [String(text[..<cuts[0].lowerBound])]
        for (at, cut) in cuts.enumerated() {
            pieces.append(String(text[cut.upperBound ..< (at + 1 < cuts.count ? cuts[at + 1].lowerBound : text.endIndex)]))
        }
        return pieces.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    private static func paragraphs(_ text: String) -> [String] {
        text.split(separator: try! Regex(#"\n\s*\n"#))
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    private static func point(_ piece: String) -> ExplanationPoint {
        // "**Cost:** low" has a label too.
        let piece = piece.replacing(/^\*\*([^*\n:]+)(?::\*\*|\*\*:)\s*/) { "\($0.1): " }
        guard let match = piece.wholeMatch(of: labelPattern),
              let label = match.output[1].substring, let rest = match.output[2].substring,
              label.split(separator: " ").count <= 4
        else { return ExplanationPoint(text: piece) }
        let text = rest.trimmingCharacters(in: .whitespacesAndNewlines)
        // "Problem now: ideas are…" reads as its own line: "Ideas are…".
        return ExplanationPoint(label: String(label), text: text.prefix(1).uppercased() + text.dropFirst())
    }

    private static func words(_ text: String) -> [String] {
        text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }

    private static func trimmedEnd(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters))
    }
}


/// An agent's question set, one question at a time, then all answers sent
/// together (the build 66 sheet). It never cancels or tables the task.
struct QuestionStepper: View {
    let decision: CompanyDecision
    let questions: [AgentQuestionSet.Question]
    let canOpenTask: Bool
    @Binding var link: AppLink?
    let sending: Bool
    let onSend: ([QuestionAnswer]) -> Void

    @State private var index = 0
    @State private var drafts: [String: QuestionDraft] = [:]
    /// The explanation, open past its first point.
    @State private var whyOpen = false
    /// Questions whose "own words" row is open.
    @State private var writing: Set<String> = []
    @State private var enquiry = GSAMEnquiry.sent()
    @FocusState private var noteFocused: Bool
    /// Moves VoiceOver to the new prompt after Next or Back.
    @AccessibilityFocusState private var promptFocused: Bool

    private var agentName: String { decision.card.waiting?.name ?? "the agent" }

    var body: some View {
        let position = min(index, questions.count - 1)
        let question = questions[position]
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    header(position, of: questions.count).id("top")
                    questionBody(question)
                        .id(question.id)
                        .gsTransition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
                }
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .gsReadableWidth(600)
            // The footer rides above the home indicator and the keyboard, so it is never cut off.
            .safeAreaInset(edge: .bottom, spacing: 0) { footer(position: position) }
            #if DEBUG
            .task {
                guard DemoQuestions.opensWhy else { return }
                whyOpen = true
                try? await Task.sleep(for: .seconds(1))
                withAnimation { proxy.scrollTo("why", anchor: .bottom) }
            }
            #endif
            .onChange(of: index) {
                whyOpen = false
                noteFocused = false
                proxy.scrollTo("top", anchor: .top)
                promptFocused = true
            }
        }
    }

    private func header(_ position: Int, of count: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if count > 1 {
                AnswerProgress(filled: (0 ..< count).map { $0 <= position }, text: "\(position + 1) of \(count)",
                               accessibilityText: "Question \(position + 1) of \(count)")
            }
            AnswerContextLabel(decision: decision, canOpen: canOpenTask, link: $link)
        }
    }

    // MARK: Question

    private func questionBody(_ question: AgentQuestionSet.Question) -> some View {
        let recommended = QuestionExplanation.recommendedOptionId(
            question, feed: decision.card.questions.first { $0.prompt == question.prompt }
        )
        let instruction = (question.options.isEmpty ? "Answer in your own words" : question.isMulti ? "Choose any that apply" : "Choose one")
            + (question.required == true ? " · Required" : "")
        return VStack(alignment: .leading, spacing: 20) {
            VStack(alignment: .leading, spacing: 6) {
                Text(RichText.words(question.prompt))
                    .font(GS.font(.title3, .semibold))
                    .foregroundStyle(GS.foreground)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityValue(question.required == true ? "Required" : "")
                    .accessibilityFocused($promptFocused)
                Text(instruction)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    // The prompt says Required and each option says Choose one.
                    .accessibilityHidden(true)
            }
            fromEnquiry(question)
            if !question.options.isEmpty {
                VStack(spacing: 10) {
                    ForEach(question.options) { option in
                        AnswerOptionCard(
                            title: option.label, detail: option.description, symbol: symbol(option, in: question),
                            picked: isPicked(option, in: question), recommended: option.id == recommended,
                            hint: question.isMulti ? "Choose any that apply" : "Choose one"
                        ) { toggle(option, in: question) }
                    }
                }
            }
            ownWords(question)
            AnswerWhy(text: question.helpText, ask: question.prompt, agentName: agentName, open: $whyOpen)
        }
    }

    /// They said what they need when they asked for GSAM: one tap fills it in for their first agent.
    @ViewBuilder
    private func fromEnquiry(_ question: AgentQuestionSet.Question) -> some View {
        if let option = QuestionRules.interview(question), let enquiry, let brief = enquiry.brief, (drafts[question.id]?.note ?? "").isEmpty {
            AnswerOptionCard(title: "Start from your enquiry", detail: enquiry.gist, symbol: "sparkles", picked: false,
                             hint: "Fills in what you asked for, to check before you send it") {
                withAnimation(.snappy) { drafts[question.id] = QuestionDraft(optionIds: [option], note: brief) }
            }
            .gsTransition(.opacity)
        }
    }

    // MARK: Own words

    @ViewBuilder
    private func ownWords(_ question: AgentQuestionSet.Question) -> some View {
        if QuestionRules.takesNote(question, drafts[question.id]) {
            let note = drafts[question.id]?.note ?? ""
            let freeTextPicked = question.options.contains { $0.freeText == true && isPicked($0, in: question) }
            let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
            if question.options.isEmpty || freeTextPicked || writing.contains(question.id) || !note.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text(question.options.isEmpty ? "Your answer" : "In your own words")
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                    TextField("Type, or tap the mic on the keyboard to talk", text: noteBinding(question), axis: .vertical)
                        .font(GS.font(.body))
                        .lineLimit(3 ... 8)
                        .focused($noteFocused)
                        .accessibilityLabel(question.options.isEmpty ? "Your answer" : "Your own words")
                        .padding(14)
                        .background(shape.fill(GS.card))
                        .overlay(shape.strokeBorder(noteFocused ? GS.primary : GS.border, lineWidth: noteFocused ? 1.5 : 1))
                }
                .gsTransition(.opacity.combined(with: .move(edge: .top)))
            } else {
                Button {
                    withAnimation(.snappy) { _ = writing.insert(question.id) }
                    Task { @MainActor in noteFocused = true }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "text.bubble").font(.title3).foregroundStyle(GS.mutedForeground)
                        Text("Say it in your own words").font(GS.font(.body, .medium)).foregroundStyle(GS.foreground)
                        Spacer(minLength: 0)
                        Image(systemName: "plus").font(.body.weight(.semibold)).foregroundStyle(GS.mutedForeground)
                    }
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, minHeight: 56)
                    .overlay(shape.strokeBorder(GS.border, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                    .contentShape(shape)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens a text box. You can dictate with the keyboard's microphone.")
            }
        }
    }

    // MARK: Footer

    private func footer(position: Int) -> some View {
        let question = questions[position]
        let isLast = position >= questions.count - 1
        let canMoveOn = question.required != true || QuestionRules.answered(question, drafts[question.id])
        let allRequired = questions.allSatisfy { $0.required != true || QuestionRules.answered($0, drafts[$0.id]) }
        let answers = QuestionRules.answers(questions, drafts)
        return AnswerFooter(step: position) {
            if position > 0 {
                Button { withAnimation(.snappy) { index -= 1 } } label: { AnswerSecondaryLabel(text: "Back") }
                    .buttonStyle(.plain)
            }
            if isLast {
                AnswerSendButton(title: "Send answers", sending: sending) {
                    // Their first agent has it now, or they chose another way.
                    if questions.contains(where: { QuestionRules.interview($0) != nil }) { UserDefaults.standard.removeObject(forKey: GSAMEnquiry.sentKey) }
                    onSend(answers)
                }
                    .disabled(sending || !allRequired || answers.isEmpty)
            } else {
                Button { withAnimation(.snappy) { index += 1 } } label: {
                    Text("Next").frame(maxWidth: .infinity, minHeight: 50)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(!canMoveOn)
            }
        }
    }

    // MARK: Drafts

    private func isPicked(_ option: AgentQuestionSet.Question.Option, in question: AgentQuestionSet.Question) -> Bool {
        drafts[question.id]?.optionIds.contains(option.id) == true
    }

    private func symbol(_ option: AgentQuestionSet.Question.Option, in question: AgentQuestionSet.Question) -> String {
        let picked = isPicked(option, in: question)
        return question.isMulti ? (picked ? "checkmark.square.fill" : "square") : (picked ? "largecircle.fill.circle" : "circle")
    }

    private func toggle(_ option: AgentQuestionSet.Question.Option, in question: AgentQuestionSet.Question) {
        var draft = drafts[question.id] ?? QuestionDraft()
        if question.isMulti {
            if let at = draft.optionIds.firstIndex(of: option.id) { draft.optionIds.remove(at: at) } else { draft.optionIds.append(option.id) }
        } else {
            draft.optionIds = draft.optionIds == [option.id] ? [] : [option.id]
        }
        drafts[question.id] = draft
    }

    private func noteBinding(_ question: AgentQuestionSet.Question) -> Binding<String> {
        Binding(
            get: { drafts[question.id]?.note ?? "" },
            set: { drafts[question.id, default: QuestionDraft()].note = $0 }
        )
    }
}

// MARK: The answer sheets' shared pieces (build 66 style)

/// Progress capsules and a count, such as "2 of 6".
struct AnswerProgress: View {
    let filled: [Bool]
    let text: String
    let accessibilityText: String

    var body: some View {
        HStack(spacing: 12) {
            HStack(spacing: 4) {
                ForEach(Array(filled.enumerated()), id: \.offset) { _, on in
                    Capsule()
                        .fill(on ? GS.primary : GS.mutedForeground.opacity(0.22))
                        .frame(height: 4)
                }
            }
            Text(text)
                .font(GS.font(.footnote, .semibold))
                .monospacedDigit()
                .foregroundStyle(GS.mutedForeground)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityText)
    }
}

/// The task this is about: a quiet link to it, not a box.
struct AnswerContextLabel: View {
    let decision: CompanyDecision
    /// With a session, the label opens the task in the app.
    let canOpen: Bool
    @Binding var link: AppLink?

    var body: some View {
        let task = decision.card.task
        let title = task?.title ?? decision.card.title
        let label = HStack(spacing: 6) {
            Image(systemName: "checklist").font(.caption.weight(.semibold)).foregroundStyle(GS.mutedForeground)
            Text(title).font(GS.font(.footnote, .medium)).foregroundStyle(GS.mutedForeground).multilineTextAlignment(.leading).gsLineLimit(1)
            if task != nil, canOpen {
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(GS.mutedForeground)
            }
        }
        .frame(minHeight: 32)
        .contentShape(Rectangle())
        Group {
            if let task, canOpen {
                Button { link = .task(prefix: decision.company.issuePrefix, id: task.id) } label: { label }
                    .buttonStyle(.plain)
                    .accessibilityLabel(title)
                    .accessibilityHint("Opens the task")
            } else {
                label.accessibilityElement(children: .combine)
            }
        }
    }
}

/// One choice as a card: the symbol, the label, a line under it, and the Recommended tag.
struct AnswerOptionCard: View {
    let title: String
    var detail: String? = nil
    let symbol: String
    let picked: Bool
    var recommended = false
    var hint: String? = nil
    let action: () -> Void

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Button(action: action) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: symbol)
                    .font(.title3)
                    .foregroundStyle(picked ? GS.primary : GS.mutedForeground.opacity(0.7))
                    // One width, so the titles line up under each other.
                    .frame(minWidth: 30)
                    // The Selected trait says it; "circle" would not.
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(RichText.words(title))
                        .font(GS.font(.body, picked ? .semibold : .medium))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail, !detail.isEmpty {
                        Text(RichText.words(detail))
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if recommended { RecommendedTag().padding(.top, 4) }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 14)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
            .background(shape.fill(picked ? GS.limeWash : GS.card))
            .overlay(shape.strokeBorder(picked ? GS.primary : GS.border, lineWidth: picked ? 1.5 : 1))
            .contentShape(shape)
            .animation(.easeOut(duration: 0.15), value: picked)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityHint(hint ?? "")
    }
}

/// "Why Everest is asking": the agent's explanation, folded past its first point.
/// One written as a page (headings, bullets, code) is laid out as one, with its code put away (APP-76).
struct AnswerWhy: View {
    let text: String?
    let ask: String
    /// The ask in a sentence, to open a page with.
    var lead: String?
    let agentName: String
    @Binding var open: Bool

    var body: some View {
        let points = QuestionExplanation.points(text)
        if !points.isEmpty {
            let page = QuestionExplanation.page(text)
            let folds = page == nil ? points.count > 1 || points[0].text.count > 140 : (text ?? "").count > 280
            VStack(alignment: .leading, spacing: 14) {
                Label("Why \(agentName) is asking", systemImage: "lightbulb")
                    .font(GS.font(.footnote, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityAddTraits(.isHeader)
                if let page {
                    pageView(page, clipped: folds && !open)
                } else {
                    ForEach(Array((open || !folds ? points : Array(points.prefix(1))).enumerated()), id: \.offset) { _, point in
                        pointRow(point, clipped: folds && !open)
                    }
                }
                if folds {
                    Button(open ? "Less" : "More") { withAnimation(.snappy) { open.toggle() } }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: 32)
                        .accessibilityLabel(open ? "Show less" : "Show the full explanation")
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .id("why")
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.muted.opacity(0.6)))
        }
    }

    @ViewBuilder
    private func pageView(_ page: QuestionExplanation.Page, clipped: Bool) -> some View {
        if clipped || lead != nil {
            Text(RichText.words(lead ?? page.gist))
                .font(GS.font(.body))
                .foregroundStyle(GS.foreground)
                .gsLineLimit(clipped ? 4 : .max)
                .fixedSize(horizontal: false, vertical: !clipped)
        }
        // A page is long and often technical: three plain sentences, written on the phone.
        DecisionExplainBox { ExplainDecision.input(ask: ask, why: text ?? "", wordCap: $0) }
        if !clipped {
            RichTextView(blocks: page.reading)
            if !page.technical.isEmpty {
                DisclosureGroup("Technical details") {
                    RichTextView(blocks: page.technical).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                }
                .font(GS.font(.subheadline, .semibold))
                .tint(GS.primary)
            }
        }
    }

    private func pointRow(_ point: ExplanationPoint, clipped: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if let label = point.label {
                Image(systemName: QuestionExplanation.symbol(for: label))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(GS.primary)
                    .frame(width: 20)
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                if let label = point.label {
                    Text(label).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                }
                Text(RichText.inline(point.text))
                    .font(GS.font(.subheadline))
                    .foregroundStyle(point.label == nil ? GS.foreground : GS.mutedForeground)
                    .tint(GS.primary)
                    .lineLimit(clipped ? 3 : nil)
                    .fixedSize(horizontal: false, vertical: !clipped)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// The pinned footer row: secondary on the left, the one primary on the right.
struct AnswerFooter<Content: View>: View {
    /// Which question this is the footer of: "Next" on one is "Send answers" on the last.
    var step = 0
    @ViewBuilder let content: Content

    var body: some View {
        HStack(spacing: 12) { content }
            .settles(on: step)
            .padding(.horizontal, 20)
            // iPad: the buttons keep the sheet's 600pt column; a phone is narrower.
            .frame(maxWidth: 600)
            .frame(maxWidth: .infinity)
            .padding(.top, 12)
            .padding(.bottom, 8)
            .background {
                GS.background
                    .overlay(alignment: .top) { Rectangle().fill(GS.border).frame(height: 1) }
                    .ignoresSafeArea(edges: .bottom)
            }
    }
}

/// The footer's outlined secondary button (Back, Decline, Skip all).
struct AnswerSecondaryLabel: View {
    let text: String

    var body: some View {
        Text(text)
            .font(GS.font(.body, .semibold))
            .foregroundStyle(GS.foreground)
            .padding(.horizontal, 22)
            .frame(minHeight: 50)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
            .contentShape(Rectangle())
    }
}

/// The footer's filled button, with a spinner while it sends.
struct AnswerSendButton: View {
    let title: String
    let sending: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack { if sending { ProgressView().tint(GS.primaryForeground) }; Text(title) }
                .frame(maxWidth: .infinity, minHeight: 50)
        }
        .buttonStyle(GSPrimaryButtonStyle())
    }
}

/// The small tag on the option the agent recommends. It is never pre-picked.
struct RecommendedTag: View {
    var body: some View {
        Label("Recommended", systemImage: "sparkle")
            .font(GS.font(.caption2, .semibold))
            .foregroundStyle(GS.primary)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().strokeBorder(GS.primary.opacity(0.5)))
            .fixedSize()
    }
}

/// Opens the task link when the sheet has a session to open it with.
struct TaskLinkPresenter: ViewModifier {
    @Binding var link: AppLink?
    let session: Session?
    let onSessionEnded: @MainActor () -> Void

    func body(content: Content) -> some View {
        if let session {
            content.appLink($link, session: session, onSessionEnded: onSessionEnded)
        } else {
            content
        }
    }
}
