import SwiftUI

/// An agent's open question set (`ask_user_questions` interaction), as the website reads it.
struct AgentQuestionSet: Decodable, Equatable, Sendable {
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
        var questions: [Question]? = nil
    }

    let id: String
    let kind: String
    let status: String
    var payload: Payload? = nil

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

/// Answers a question card in the app: one question at a time, then sends all
/// answers together. It never cancels or tables the task; closing it leaves the question open.
struct QuestionAnswerSheet: View {
    let decision: CompanyDecision
    let client: GSAMClient
    /// With a session, the task label opens the task in the app.
    var session: Session? = nil
    var onSessionEnded: @MainActor () -> Void = {}
    let onAnswered: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var state: LoadState<[AgentQuestionSet.Question]> = .loading
    @State private var index = 0
    @State private var drafts: [String: QuestionDraft] = [:]
    @State private var sending = false
    @State private var error: String?
    /// The explanation, open past its first point.
    @State private var whyOpen = false
    /// Questions whose "own words" row is open.
    @State private var writing: Set<String> = []
    @State private var link: AppLink?
    @FocusState private var noteFocused: Bool
    /// Moves VoiceOver to the new prompt after Next or Back.
    @AccessibilityFocusState private var promptFocused: Bool

    private var agentName: String { decision.card.waiting?.name ?? "the agent" }

    var body: some View {
        NavigationStack {
            content
                .background(GS.background)
                .navigationTitle("Answer")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                }
                .sensoryFeedback(.warning, trigger: error) { _, new in new != nil }
                .alert("Could not send", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: { Text(error ?? "") }
        }
        .modifier(TaskLinkPresenter(link: $link, session: session, onSessionEnded: onSessionEnded))
        .task { await load() }
        // iPad: a form sheet; a phone is unaffected.
        .presentationSizing(.form)
        .presentationDetents([.large])
    }

    @ViewBuilder
    private var content: some View {
        switch state {
        case .loading:
            ProgressView("Loading the questions…").frame(maxWidth: .infinity, maxHeight: .infinity)
        case let .failed(message):
            GSEmptyState(title: "Could not load the questions", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await load() } }.buttonStyle(GSPrimaryButtonStyle())
            }
        case let .loaded(questions) where questions.isEmpty:
            GSEmptyState(title: "Already answered", symbol: "checkmark.circle", message: "This question is answered or closed.")
        case let .loaded(questions):
            stepper(questions)
        }
    }

    private func stepper(_ questions: [AgentQuestionSet.Question]) -> some View {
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
            .safeAreaInset(edge: .bottom, spacing: 0) { footer(questions, position: position) }
            #if DEBUG
            .task {
                guard DemoQuestions.opensWhy else { return }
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

    // MARK: Header

    private func header(_ position: Int, of count: Int) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            if count > 1 {
                HStack(spacing: 12) {
                    HStack(spacing: 4) {
                        ForEach(0 ..< count, id: \.self) { step in
                            Capsule()
                                .fill(step <= position ? GS.primary : GS.mutedForeground.opacity(0.22))
                                .frame(height: 4)
                        }
                    }
                    Text("\(position + 1) of \(count)")
                        .font(GS.font(.footnote, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(GS.mutedForeground)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Question \(position + 1) of \(count)")
            }
            contextLabel
        }
    }

    /// The task this is about: a quiet link to it, not a box.
    private var contextLabel: some View {
        let task = decision.card.task
        let title = task?.title ?? decision.card.title
        let label = HStack(spacing: 6) {
            Image(systemName: "checklist").font(.caption.weight(.semibold)).foregroundStyle(GS.mutedForeground)
            if let key = task?.identifier {
                Text(key).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
            }
            Text(title).font(GS.font(.footnote, .medium)).foregroundStyle(GS.mutedForeground).lineLimit(1)
            if task != nil, session != nil {
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(GS.mutedForeground)
            }
        }
        .frame(minHeight: 32)
        .contentShape(Rectangle())
        return Group {
            if let task, session != nil {
                Button { link = .task(prefix: decision.company.issuePrefix, id: task.id) } label: { label }
                    .buttonStyle(.plain)
                    .accessibilityLabel([task.identifier, title].compactMap(\.self).joined(separator: ", "))
                    .accessibilityHint("Opens the task")
            } else {
                label.accessibilityElement(children: .combine)
            }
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
                Text(question.prompt)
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
            if !question.options.isEmpty {
                VStack(spacing: 10) {
                    ForEach(question.options) { option in
                        optionRow(option, in: question, recommended: option.id == recommended)
                    }
                }
            }
            ownWords(question)
            why(QuestionExplanation.points(question.helpText))
        }
    }

    private func optionRow(_ option: AgentQuestionSet.Question.Option, in question: AgentQuestionSet.Question, recommended: Bool) -> some View {
        let picked = isPicked(option, in: question)
        let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
        return Button { toggle(option, in: question) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Image(systemName: symbol(option, in: question))
                    .font(.title3)
                    .foregroundStyle(picked ? GS.primary : GS.mutedForeground.opacity(0.7))
                    // The Selected trait says it; "circle" would not.
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 4) {
                    Text(option.label)
                        .font(GS.font(.body, picked ? .semibold : .medium))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                    if let description = option.description, !description.isEmpty {
                        Text(description)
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
        .accessibilityHint(question.isMulti ? "Choose any that apply" : "Choose one")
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

    // MARK: Why

    @ViewBuilder
    private func why(_ points: [ExplanationPoint]) -> some View {
        if !points.isEmpty {
            let folds = points.count > 1 || points[0].text.count > 140
            let shown = whyOpen || !folds ? points : Array(points.prefix(1))
            VStack(alignment: .leading, spacing: 14) {
                Label("Why \(agentName) is asking", systemImage: "lightbulb")
                    .font(GS.font(.footnote, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityAddTraits(.isHeader)
                ForEach(Array(shown.enumerated()), id: \.offset) { _, point in
                    pointRow(point, clipped: folds && !whyOpen)
                }
                if folds {
                    Button(whyOpen ? "Less" : "More") { withAnimation(.snappy) { whyOpen.toggle() } }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: 32)
                        .accessibilityLabel(whyOpen ? "Show less" : "Show the full explanation")
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .id("why")
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.muted.opacity(0.6)))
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
                Text(point.text)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(point.label == nil ? GS.foreground : GS.mutedForeground)
                    .lineLimit(clipped ? 3 : nil)
                    .fixedSize(horizontal: false, vertical: !clipped)
            }
        }
        .accessibilityElement(children: .combine)
    }

    // MARK: Footer

    private func footer(_ questions: [AgentQuestionSet.Question], position: Int) -> some View {
        let question = questions[position]
        let isLast = position >= questions.count - 1
        let canMoveOn = question.required != true || QuestionRules.answered(question, drafts[question.id])
        let allRequired = questions.allSatisfy { $0.required != true || QuestionRules.answered($0, drafts[$0.id]) }
        let answers = QuestionRules.answers(questions, drafts)
        return HStack(spacing: 12) {
            if position > 0 {
                Button { withAnimation(.snappy) { index -= 1 } } label: {
                    Text("Back")
                        .font(GS.font(.body, .semibold))
                        .foregroundStyle(GS.foreground)
                        .padding(.horizontal, 22)
                        .frame(minHeight: 50)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            if isLast {
                Button {
                    Task { await send(answers) }
                } label: {
                    HStack { if sending { ProgressView().tint(GS.primaryForeground) }; Text("Send answers") }
                        .frame(maxWidth: .infinity, minHeight: 50)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(sending || !allRequired || answers.isEmpty)
            } else {
                Button { withAnimation(.snappy) { index += 1 } } label: {
                    Text("Next").frame(maxWidth: .infinity, minHeight: 50)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(!canMoveOn)
            }
        }
        .padding(.horizontal, 20)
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

    private func load() async {
        guard let ref = decision.card.questionRef else { state = .loaded([]); return }
        state = .loading
        do {
            state = .loaded(try await client.questionSet(ref)?.openQuestions ?? [])
            #if DEBUG
            if DemoQuestions.opensWhy { whyOpen = true }
            #endif
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    private func send(_ answers: [QuestionAnswer]) async {
        guard let ref = decision.card.questionRef else { return }
        sending = true
        defer { sending = false }
        do {
            try await client.answerQuestions(ref, answers: answers)
            dismiss()
            onAnswered()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// The small tag on the option the agent recommends. It is never pre-picked.
private struct RecommendedTag: View {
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
private struct TaskLinkPresenter: ViewModifier {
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
