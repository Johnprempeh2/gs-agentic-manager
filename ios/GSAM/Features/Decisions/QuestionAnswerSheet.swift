import SwiftUI

/// An agent's open question set (`ask_user_questions` interaction), as the website reads it.
struct AgentQuestionSet: Decodable, Equatable, Sendable {
    struct Question: Decodable, Equatable, Identifiable, Sendable {
        struct Option: Decodable, Equatable, Identifiable, Sendable {
            let id: String
            let label: String
            var description: String? = nil
            var freeText: Bool? = nil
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

/// Answers a question card in the app: one question at a time, then sends all
/// answers together. It never cancels or tables the task; closing it leaves the question open.
struct QuestionAnswerSheet: View {
    let decision: CompanyDecision
    let client: GSAMClient
    let onAnswered: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var state: LoadState<[AgentQuestionSet.Question]> = .loading
    @State private var index = 0
    @State private var drafts: [String: QuestionDraft] = [:]
    @State private var sending = false
    @State private var error: String?
    /// Moves VoiceOver to the new prompt after Next or Back.
    @AccessibilityFocusState private var promptFocused: Bool

    var body: some View {
        NavigationStack {
            content
                .scrollContentBackground(.hidden)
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
        .task { await load() }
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
        let question = questions[min(index, questions.count - 1)]
        let isLast = index >= questions.count - 1
        let canMoveOn = question.required != true || QuestionRules.answered(question, drafts[question.id])
        let allRequired = questions.allSatisfy { $0.required != true || QuestionRules.answered($0, drafts[$0.id]) }
        let answers = QuestionRules.answers(questions, drafts)
        return Form {
            Section {
                Text(decision.card.title).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            } header: {
                if questions.count > 1 { Text("Question \(index + 1) of \(questions.count)") }
            }
            Section {
                ForEach(question.options) { option in
                    Button { toggle(option, in: question) } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: symbol(option, in: question))
                                .foregroundStyle(isPicked(option, in: question) ? GS.primary : GS.mutedForeground)
                                // The Selected trait says it; "circle" would not.
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(option.label).font(GS.font(.body)).foregroundStyle(GS.foreground)
                                if let description = option.description, !description.isEmpty {
                                    Text(description).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                                }
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isPicked(option, in: question) ? .isSelected : [])
                    .accessibilityHint(question.isMulti ? "Choose any that apply" : "Choose one")
                }
                if QuestionRules.takesNote(question, drafts[question.id]) {
                    TextField(question.options.isEmpty ? "Your answer" : "Or say it in your own words", text: noteBinding(question), axis: .vertical)
                        .lineLimit(2 ... 6)
                }
            } header: {
                Text(question.prompt).font(GS.font(.headline)).foregroundStyle(GS.foreground).textCase(nil)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityValue(question.required == true ? "Required" : "")
                    .accessibilityFocused($promptFocused)
            } footer: {
                if let help = question.helpText, !help.isEmpty { Text(help) }
            }
            Section {
                HStack {
                    if index > 0 {
                        Button("Back") { index -= 1 }.frame(minHeight: 44)
                    }
                    Spacer()
                    if isLast {
                        Button {
                            Task { await send(answers) }
                        } label: {
                            HStack { if sending { ProgressView().tint(GS.primaryForeground) }; Text("Send answers") }
                        }
                        .buttonStyle(GSPrimaryButtonStyle())
                        .disabled(sending || !allRequired || answers.isEmpty)
                    } else {
                        Button("Next") { index += 1 }
                            .buttonStyle(GSPrimaryButtonStyle())
                            .disabled(!canMoveOn)
                    }
                }
            }
            .listRowBackground(Color.clear)
        }
        .onChange(of: index) { promptFocused = true }
    }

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
