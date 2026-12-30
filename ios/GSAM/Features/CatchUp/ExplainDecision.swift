import SwiftUI
#if canImport(FoundationModels)
import FoundationModels
#endif

/// "Explain this" on a decision card: three short lines, written on the iPhone.
/// The model only explains; it has no tools and cannot act on the card.
struct DecisionExplanation: Equatable, Sendable {
    var asked = ""
    var ifYes = ""
    var watchOut = ""
}

enum ExplainDecision {
    static let wordsPerField = 80
    static let wordsPerLine = 30

    static let instructions = """
    You explain a decision an AI agent is asking its manager to make. You only explain: \
    never decide, recommend an action of your own, or say anything was done. \
    Write each answer as one short plain sentence, using only what the card says.     For "watch out", name a concrete risk or a thing to check before saying yes, such as     something that cannot be undone, a cost, a deadline, or a missing detail. Do not repeat     the reason for the decision. If the card shows no risk, say "Nothing stands out on this card."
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

    /// Trimmed and kept short; nil when there is nothing to show.
    static func clean(_ explanation: DecisionExplanation) -> DecisionExplanation? {
        func tidy(_ text: String) -> String {
            CatchUp.truncate(text.trimmingCharacters(in: .whitespacesAndNewlines), words: wordsPerLine)
        }
        var clean = DecisionExplanation(asked: tidy(explanation.asked), ifYes: tidy(explanation.ifYes), watchOut: tidy(explanation.watchOut))
        // The small on-device model sometimes restates "if you say yes" as the risk:
        // a repeat is no warning, so it is dropped rather than shown.
        if repeats(clean.watchOut, clean.ifYes) || repeats(clean.watchOut, clean.asked) { clean.watchOut = "" }
        return clean == DecisionExplanation() ? nil : clean
    }

    /// Whether most of `text`'s words are already in `other` (a restatement, not news).
    static func repeats(_ text: String, _ other: String) -> Bool {
        func words(_ s: String) -> Set<String> {
            Set(s.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { $0.count > 2 })
        }
        let mine = words(text), theirs = words(other)
        guard !mine.isEmpty, !theirs.isEmpty else { return false }
        return Double(mine.intersection(theirs).count) / Double(mine.count) >= 0.6
    }

    /// The box's labelled lines, empty ones dropped.
    static func lines(_ explanation: DecisionExplanation?) -> [(label: String, text: String)] {
        guard let explanation = explanation.flatMap(clean) else { return [] }
        return [("What you're asked:", explanation.asked), ("If you say yes:", explanation.ifYes), ("Watch out for:", explanation.watchOut)]
            .filter { !$0.1.isEmpty }
    }
}

/// The Explain button, then the glass box filling in, inside an open card.
struct DecisionExplainBox: View {
    let card: DecisionCard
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
                    await explain.run(summariser.explain(ExplainDecision.input(card, wordCap: summariser.wordCap)))
                }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch explain.phase {
        case .idle, .dismissed, .failed:
            Button { runs += 1 } label: {
                Label("Explain", systemImage: "sparkles")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Explains this decision on your \(UIDevice.current.model)")
            if case .failed = explain.phase {
                CatchUpQuietFailure(message: "Couldn't explain this one", onDone: explain.dismiss)
            }
        case let .working(value):
            box(value, done: false)
        case let .ready(value):
            box(value, done: true)
        }
    }

    private func box(_ value: DecisionExplanation?, done: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            let lines = ExplainDecision.lines(value)
            if lines.isEmpty {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Reading the card…").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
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
                Label(done ? "Explained on your \(UIDevice.current.model)" : "Explaining on your \(UIDevice.current.model)…", systemImage: "sparkles")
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
        .transition(reduceMotion ? .opacity : .opacity.combined(with: .move(edge: .top)))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Explanation")
    }
}

#if canImport(FoundationModels)
@available(iOS 26, *)
@Generable
struct GeneratedExplanation {
    @Guide(description: "What the reader is being asked to decide, in plain words. One short sentence.")
    var asked: String
    @Guide(description: "What happens if the reader says yes. One short sentence.")
    var ifYes: String
    @Guide(description: "A concrete risk or a thing to check before saying yes (cannot be undone, cost, deadline, missing detail). Not the reason for the decision. One short sentence.")
    var watchOut: String
}

@available(iOS 26, *)
extension OnDeviceSummariser {
    func explain(_ input: String) -> AsyncThrowingStream<DecisionExplanation, any Error> {
        stream(instructions: ExplainDecision.instructions, input: input, generating: GeneratedExplanation.self) {
            DecisionExplanation(asked: $0.asked ?? "", ifYes: $0.ifYes ?? "", watchOut: $0.watchOut ?? "")
        }
    }
}
#endif

#if DEBUG
extension FakeCatchUpSummariser {
    func explain(_ input: String) -> AsyncThrowingStream<DecisionExplanation, any Error> {
        let answer = explainAnswer
        return stream([
            DecisionExplanation(asked: answer.asked),
            DecisionExplanation(asked: answer.asked, ifYes: answer.ifYes),
            answer,
        ])
    }
}
#endif
