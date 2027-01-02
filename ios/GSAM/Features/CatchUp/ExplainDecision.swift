import SwiftUI
#if canImport(FoundationModels)
import FoundationModels
#endif

/// "Explain this" on a decision card or a task: three short lines, written on the iPhone.
/// The model only explains; it has no tools and cannot act on the card.
struct DecisionExplanation: Equatable, Sendable {
    /// For a task: what it is about.
    var asked = ""
    /// For a task: why it matters.
    var ifYes = ""
    /// For a task: what is there when it is done.
    var watchOut = ""
}

enum ExplainDecision {
    static let wordsPerField = 80
    static let wordsPerLine = 30

    enum Subject: Equatable, Sendable {
        case decision
        /// The small model makes up an end when the task names none, so then it is left out.
        case task(saysWhenDone: Bool)

        static func task(_ text: String) -> Subject {
            .task(saysWhenDone: text.range(of: #"\b(done|finished|complete|closes?|closed)\b[^.\n]{0,20}\b(when|once|if)\b|acceptance|definition of done"#, options: [.regularExpression, .caseInsensitive]) != nil)
        }

        var isTask: Bool { self != .decision }

        var labels: [String] {
            switch self {
            case .decision: ["What you're asked:", "If you say yes:", "Watch out for:"]
            case let .task(saysWhenDone): ["What it is about:", "Why it matters:"] + (saysWhenDone ? ["Done when:"] : [])
            }
        }
    }

    static let taskInstructions = """
    You explain a task an AI agent is working on to its manager. You only explain: \
    never recommend an action of your own, or say anything was done that the text does not say. \
    The manager is not technical and is in a hurry: write as you would say it aloud to them. \
    Write each answer as one short sentence in everyday words, using only what the task says. \
    Leave out task numbers, file names, code, status names and abbreviations, and say what they mean instead. \
    If the task does not say why it matters, answer "Not said."
    """

    static let instructions = """
    You explain a decision an AI agent is asking its manager to make. You only explain: \
    never decide, recommend an action of your own, or say anything was done. \
    The manager is not technical and is in a hurry: write as you would say it aloud to them. \
    Write each answer as one short sentence in everyday words, using only what the card says. \
    Leave out task numbers, file names, code, status names and abbreviations, and say what they mean instead. \
    For "watch out", name a concrete risk or a thing to check before saying yes, such as \
    something that cannot be undone, a cost, or a missing detail. Do not repeat \
    the reason for the decision. If the card shows no risk, say "Nothing stands out on this card."
    """

    /// The card as the model reads it: what, why, the agent's advice, questions and choices.
    static func input(_ card: DecisionCard, wordCap: Int = CatchUp.maxWords) -> String {
        func clip(_ text: String) -> String { CatchUp.truncate(CatchUp.plainText(text), words: wordsPerField) }
        var rows = ["Title: \(clip(card.title))", "Asked: \(clip(card.decision))"]
        if !card.why.text.isEmpty { rows.append("Why: \(clip(card.why.text))") }
        if let rec = card.recommendation, !rec.text.isEmpty {
            rows.append("\(rec.by?.name ?? "The agent") recommends: \(clip(rec.text))")
        }
        for question in card.questions {
            let options = question.options.map(\.label).joined(separator: ", ")
            rows.append("Question: \(clip(question.prompt))" + (options.isEmpty ? "" : " Options: \(options)"))
        }
        for action in card.actions {
            rows.append("Choice \"\(action.label)\": \(clip(action.description))")
        }
        if !card.nextStep.isEmpty { rows.append("Next: \(clip(card.nextStep))") }
        var kept: [String] = []
        var words = 0
        for row in rows {
            let count = CatchUp.wordCount(row)
            if words + count > wordCap { break }
            words += count
            kept.append(row)
        }
        return kept.joined(separator: "\n")
    }

    /// One ask and the agent's reasons, without their code.
    static func input(ask: String, why: String, wordCap: Int = CatchUp.maxWords) -> String {
        let asked = "Asked: \(CatchUp.truncate(CatchUp.plainText(ask), words: wordsPerField))"
        let prose = why.replacingOccurrences(of: #"```[\s\S]*?(```|$)"#, with: "", options: .regularExpression)
        return asked + "\nWhy: " + CatchUp.truncate(CatchUp.plainText(prose), words: wordCap - CatchUp.wordCount(asked) - 1)
    }

    /// A task's title and its text, without the code.
    static func input(task: String, text: String, wordCap: Int = CatchUp.maxWords) -> String {
        input(ask: task, why: text, wordCap: wordCap)
            .replacing("Asked: ", with: "Task: ", maxReplacements: 1).replacing("\nWhy: ", with: "\nDetails: ", maxReplacements: 1)
    }

    /// Trimmed and kept short; nil when there is nothing to show.
    static func clean(_ explanation: DecisionExplanation) -> DecisionExplanation? {
        func tidy(_ text: String) -> String {
            var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
            // The label already says it.
            if let start = text.range(of: #"^(this|the|it) ?(task)? (is about|matters because|is done when) "#, options: [.regularExpression, .caseInsensitive]) {
                text.removeSubrange(start)
                text = text.prefix(1).uppercased() + text.dropFirst()
            }
            return text.lowercased().hasPrefix("not said") ? "" : CatchUp.truncate(text, words: wordsPerLine)
        }
        var clean = DecisionExplanation(asked: tidy(explanation.asked), ifYes: tidy(explanation.ifYes), watchOut: tidy(explanation.watchOut))
        // The small on-device model sometimes restates "if you say yes" as the risk:
        // a repeat is no warning, so it is dropped rather than shown.
        if repeats(clean.watchOut, clean.ifYes) || repeats(clean.watchOut, clean.asked) { clean.watchOut = "" }
        return clean == DecisionExplanation() ? nil : clean
    }

    /// Whether most of `text`'s words are already in `other` (a restatement, not news).
    static func repeats(_ text: String, _ other: String, share: Double = 0.6) -> Bool {
        func words(_ s: String) -> Set<String> {
            Set(s.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { $0.count > 2 })
        }
        let mine = words(text), theirs = words(other)
        guard !mine.isEmpty, !theirs.isEmpty else { return false }
        return Double(mine.intersection(theirs).count) / Double(mine.count) >= share
    }

    /// The box's labelled lines, empty ones dropped.
    static func lines(_ explanation: DecisionExplanation?, of subject: Subject = .decision) -> [(label: String, text: String)] {
        guard let explanation = explanation.flatMap(clean) else { return [] }
        return zip(subject.labels, [explanation.asked, explanation.ifYes, explanation.watchOut])
            .map { (label: $0, text: $1) }.filter { !$0.text.isEmpty }
    }
}

/// The Explain button, then the glass box filling in, inside an open card.
struct DecisionExplainBox: View {
    var subject = ExplainDecision.Subject.decision
    /// What the model reads, for the words it has room for.
    let input: (_ wordCap: Int) -> String
    @State private var explain = CatchUpModel<DecisionExplanation>()
    @State private var summariser = CatchUp.summariser
    @State private var runs = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if summariser != nil {
            content
                .animation(reduceMotion ? nil : .snappy, value: explain.phase)
                .task(id: runs) {
                    #if DEBUG
                    if runs == 0, DemoMode.explainDemo { runs = 1; return }
                    #endif
                    guard runs > 0, let summariser else { return }
                    await explain.run(summariser.explain(input(summariser.wordCap), of: subject))
                }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let shown = explain.phase.card {
            box(shown.summary, done: shown.done)
        } else {
            Button { runs += 1 } label: {
                Label("Explain", systemImage: "sparkles")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Explains this \(subject.isTask ? "task" : "decision") on your \(UIDevice.current.model)")
            if case .failed = explain.phase {
                CatchUpQuietFailure(message: "Couldn't explain this one", onDone: explain.dismiss)
            }
        }
    }

    private func box(_ value: DecisionExplanation?, done: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            let lines = ExplainDecision.lines(value, of: subject)
            if lines.isEmpty {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Reading it…").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                }
            }
            ForEach(lines, id: \.label) { line in
                Text("\(Text(line.label).bold()) \(line.text)")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentTransition(reduceMotion ? .identity : .opacity)
            }
            HStack {
                Label(done ? "Explained on your \(UIDevice.current.model). It can get a detail wrong." : "Explaining on your \(UIDevice.current.model)…", systemImage: "sparkles")
                    .font(GS.font(.caption2))
                    .foregroundStyle(GS.mutedForeground)
                Spacer(minLength: 0)
                Button(action: explain.dismiss) {
                    Image(systemName: "xmark")
                        .font(GS.font(.footnote, .bold))
                        .foregroundStyle(GS.mutedForeground)
                        .gsIconButton()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Hide explanation")
                .padding(-12)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: 12)
        .transition(.opacity)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Explanation")
    }
}

#if canImport(FoundationModels)
@available(iOS 26, *)
@Generable
struct GeneratedExplanation {
    @Guide(description: "What the reader is being asked to decide. One short sentence in everyday words.")
    var asked: String
    @Guide(description: "What changes in practice if the reader says yes: what someone would notice, not how it is carried out. One short sentence in everyday words.")
    var ifYes: String
    @Guide(description: "A concrete risk or a thing to check before saying yes (cannot be undone, cost, missing detail). Not the reason for the decision. One short sentence in everyday words.")
    var watchOut: String
}

@available(iOS 26, *)
@Generable
struct GeneratedTaskExplanation {
    @Guide(description: "What the task is about. One short sentence in everyday words.")
    var about: String
    @Guide(description: "Why it matters: the problem it solves or what happens without it. One short sentence in everyday words.")
    var matters: String
    @Guide(description: "What someone would notice when it is done. One short sentence in everyday words.")
    var done: String
}

@available(iOS 26, *)
extension OnDeviceSummariser {
    func explain(_ input: String, of subject: ExplainDecision.Subject) -> AsyncThrowingStream<DecisionExplanation, any Error> {
        switch subject {
        case .decision:
            stream(instructions: ExplainDecision.instructions, input: input, generating: GeneratedExplanation.self) {
                DecisionExplanation(asked: $0.asked ?? "", ifYes: $0.ifYes ?? "", watchOut: $0.watchOut ?? "")
            }
        case .task:
            stream(instructions: ExplainDecision.taskInstructions, input: input, generating: GeneratedTaskExplanation.self) {
                DecisionExplanation(asked: $0.about ?? "", ifYes: $0.matters ?? "", watchOut: $0.done ?? "")
            }
        }
    }
}
#endif

#if DEBUG
extension FakeCatchUpSummariser {
    func explain(_ input: String, of subject: ExplainDecision.Subject = .decision) -> AsyncThrowingStream<DecisionExplanation, any Error> {
        let answer = explainAnswer
        return stream([
            DecisionExplanation(asked: answer.asked),
            DecisionExplanation(asked: answer.asked, ifYes: answer.ifYes),
            answer,
        ])
    }
}
#endif
