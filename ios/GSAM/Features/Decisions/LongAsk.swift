import SwiftUI

/// A question an agent wrote as one long block, in parts a person can take in.
enum LongAsk {
    struct Part: Equatable {
        var text: String
        /// A question. A text short enough to read at once is one whole part, and counts as its question.
        var asks: Bool
    }

    /// Two sentences at a time, and each question on its own.
    static func parts(_ text: String) -> [Part] {
        let whole = [Part(text: text, asks: true)]
        guard text.count > 200 else { return whole }
        var parts: [Part] = []
        for line in text.split(whereSeparator: \.isNewline) {
            var room = 0
            for sentence in String(line).sentences {
                let asks = sentence.hasSuffix("?")
                if !asks, room > 0, let last = parts.last, !last.asks {
                    parts[parts.count - 1].text += " " + sentence
                    room -= 1
                } else {
                    parts.append(Part(text: sentence, asks: asks))
                    room = 1
                }
            }
        }
        // Bold or code that runs over two parts would leave its marks behind.
        let breaksMarks = parts.contains { part in ["**", "`"].contains { part.text.components(separatedBy: $0).count.isMultiple(of: 2) } }
        return parts.count < 2 || breaksMarks ? whole : parts
    }

    /// For the few lines of a closed card: what a long text asks, not how it starts.
    static func short(_ text: String) -> String {
        text.count > 140 ? ExplainDecision.question(in: text, last: .max) ?? text : text
    }
}

struct LongAskText: View {
    let text: String
    /// The font of a question (true), and of what leads up to it (false).
    let font: (Bool) -> Font

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(LongAsk.parts(text).enumerated()), id: \.offset) { _, part in
                Text(RichText.words(part.text))
                    .font(font(part.asks))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .multilineTextAlignment(.leading)
        .accessibilityElement(children: .combine)
    }
}

/// On a closed card with a one-tap button: the question above is not all there is to read.
struct LongAskHint: View {
    let text: String

    var body: some View {
        if LongAsk.short(text) != text {
            Text("Open to read the rest")
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.primary)
        }
    }
}

extension String {
    var sentences: [String] {
        var all: [String] = []
        enumerateSubstrings(in: startIndex..., options: .bySentences) { sentence, _, _, _ in
            if let sentence = sentence?.trimmingCharacters(in: .whitespacesAndNewlines), !sentence.isEmpty { all.append(sentence) }
        }
        return all
    }
}
