import Foundation
import Observation

/// A chat's catch-up: three short lists, 3 to 5 bullets in all.
struct ChatSummary: Equatable, Sendable {
    var decided: [String] = []
    var doing: [String] = []
    var waitingOnYou: [String] = []
}

/// The Inbox's catch-up: one paragraph and the items to look at first, by
/// their 1-based number in the list the model read.
struct InboxSummary: Equatable, Sendable {
    var paragraph = ""
    var top: [Int] = []
}

/// Summarises on the iPhone. The app uses Apple's on-device model; tests
/// and the demo use a fake. Each stream yields the summary as it grows.
protocol CatchUpSummarising: Sendable {
    /// Words of input the model can take with room left to answer.
    var wordCap: Int { get }
    func chat(_ input: String) -> AsyncThrowingStream<ChatSummary, any Error>
    func inbox(_ input: String) -> AsyncThrowingStream<InboxSummary, any Error>
    /// Three short replies to the chat's last message (SmartReplies.swift).
    func replies(_ input: String) async throws -> [String]
    /// What a decision card asks, or what a task is about, in plain words (ExplainDecision.swift).
    func explain(_ input: String, of subject: ExplainDecision.Subject) -> AsyncThrowingStream<DecisionExplanation, any Error>
}

/// "Catch me up": what goes in to the model and what comes out, as pure functions.
enum CatchUp {
    /// One message as the model reads it.
    struct Line: Equatable, Sendable {
        let author: String
        let date: Date
        let body: String
    }

    /// One unread Inbox item as the model reads it.
    struct Item: Equatable, Sendable {
        let title: String
        let status: String
        var who: String? = nil
        var detail: String? = nil
    }

    static let failure = "Couldn't summarise this one"
    /// Unread messages that open a chat with its catch-up already showing.
    static let autoThreshold = 15
    static let maxWords = 3000
    static let wordsPerMessage = 120
    static let wordsPerItem = 40
    static let maxItems = 40

    static let chatInstructions = """
    You summarise a work chat for its reader. Lines from "You" are the reader's. \
    Give 3 to 5 bullets in all, each under 15 words, plain and factual. Say each thing once. \
    Use only what the chat says.
    """

    static let inboxInstructions = """
    You summarise unread work items for their reader. Write one short paragraph, \
    at most 3 sentences, on what happened. Use only what the items say: no guesses, nothing added. \
    Then give the numbers of the 3 items most worth looking at first.
    """

    // MARK: Availability

    /// More than about 15 messages since John last read it opens with the summary.
    static func autoSummarises(unreadCount: Int, available: Bool) -> Bool {
        available && unreadCount > autoThreshold
    }

    /// The Catch me up button: only with the model, and something to read.
    static func offers(available: Bool, count: Int) -> Bool {
        available && count > 0
    }

    /// The input cap for a context window of `contextTokens`: about 1.4 tokens
    /// a word, with room kept for the instructions, the schema and the answer.
    static func wordCap(contextTokens: Int) -> Int {
        max(200, min(maxWords, Int(Double(contextTokens - 1200) / 1.4)))
    }

    // MARK: Input

    /// Newest messages first until the cap, then read oldest to newest.
    static func chatInput(_ lines: [Line], wordCap: Int = maxWords, now: Date = Date(), calendar: Calendar = .current) -> String {
        var kept: [String] = []
        var words = 0
        for line in lines.sorted(by: { $0.date > $1.date }) {
            let body = truncate(plainText(line.body), words: wordsPerMessage)
            guard !body.isEmpty else { continue }
            let count = wordCount(body)
            if words + count > wordCap { break }
            words += count
            let when = ChatTime.dayLabel(for: line.date, now: now, calendar: calendar) + " " + ChatTime.clock(line.date, timeZone: calendar.timeZone)
            kept.append("\(line.author), \(when): \(body)")
        }
        return kept.reversed().joined(separator: "\n")
    }

    /// Numbered from 1, in the order given (the Inbox's, newest first).
    static func inboxInput(_ items: [Item], wordCap: Int = maxWords) -> String {
        var kept: [String] = []
        var words = 0
        for (index, item) in items.prefix(maxItems).enumerated() {
            var text = "\(index + 1). \(plainText(item.title)) (\(item.status)"
            if let who = item.who { text += ", \(who)" }
            text += ")"
            if let detail = item.detail.map({ truncate(plainText($0), words: wordsPerItem) }), !detail.isEmpty {
                text += ": \(detail)"
            }
            let count = wordCount(text)
            if words + count > wordCap { break }
            words += count
            kept.append(text)
        }
        return kept.joined(separator: "\n")
    }

    /// Markdown down to the words: no fences, headings, bullets, emphasis or link targets.
    static func plainText(_ markdown: String) -> String {
        var text = markdown
        let rules: [(String, String)] = [
            (#"```[^\n]*"#, ""),                    // code fences
            (#"(?m)^\s*\|?[\s:|-]*-{3,}[\s:|-]*$"#, ""), // the line under a table's header, rules
            (#"(?m)^\s*\|(.+)\|\s*$"#, "$1"),      // a table row's outer bars
            (#"!\[([^\]]*)\]\([^)]*\)"#, "$1"),    // images
            (#"\[([^\]]*)\]\([^)]*\)"#, "$1"),     // links
            (#"(?m)^\s{0,3}#{1,6}\s+"#, ""),       // headings
            (#"(?m)^\s*(?:[-*+]|\d+\.)\s+"#, ""),  // list markers
            (#"(?m)^\s*>\s?"#, ""),                 // quotes
            (#"(\*\*|__|~~|`)"#, ""),               // bold, strike, code
            (#"(?<![\w*])\*(?!\s)([^*\n]+)(?<!\s)\*(?![\w*])"#, "$1"), // italics
            (#"\s+"#, " "),
        ]
        for (pattern, template) in rules {
            text = text.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The words of a message for a line or two in a list. What only a machine needs goes: code, long ids,
    /// commit numbers, and the folders before a file's name. The message itself keeps them all.
    static func gist(_ markdown: String) -> String {
        // The start is plenty for a line, and keeps the patterns fast on a huge message.
        let markdown = String(markdown.prefix(4_000))
        var text = markdown
        for (pattern, template) in gistRules {
            text = pattern.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
        }
        text = plainText(RichText.readableTimes(text)).replacingOccurrences(of: #"\s+([,.;:!?])(?=\s|$)"#, with: "$1", options: .regularExpression)
        return text.isEmpty ? plainText(markdown) : text
    }

    /// Made once: Updates runs them over 200 messages.
    private static let gistRules: [(NSRegularExpression, String)] = {
        let id = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"
        let short = "(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\\b"
        let rules: [(String, String)] = [
            (#"(?s):\s*```.*?(?:```|$)"#, ". "),                             // code, also when the server cut it short
            (#"(?s)```.*?(?:```|$)"#, " "),
            (#"!?\[([^\[\]\n]*)\]\([^)\n]*\)"#, "$1"),                       // a link
            (#"\[([^\]\n]*)(\]\([^)\n]*)?$"#, "$1"),                         // a link it cut short
            (#"https?://(?:www\.)?([^/\s)>\]]+)[^\s)>\]]*"#, "$1"),         // an address: its site
            (#"(?<![\w/.:])(?:~|[A-Za-z]:)?(?:[/\\][\w.@%+-]+){2,}[/\\]([\w.@%+-]*\w)"#, "$1"), // a path: its last part
            (#"(?<![\w/.@-])(?:[\w.@-]+/){2,}([\w.@+-]+\.\w{1,8})\b"#, "$1"),
            (#"\s?\([^()\n]*"# + id + #"[^()\n]*\)"#, ""),                  // "(interaction 0366…, accepted …)"
            (#"`?[\w:./#-]{0,60}"# + id + #"[\w:/#-]*`?"#, ""),
            (#"\s?\((?:[\w -]{0,24} )?`?\b"# + short + #"`?\)"#, ""),
            (#"\s(?:(?:as|at|in|on|from|commit)\s){0,2}`?\b"# + short + "`?", ""),
        ]
        return rules.compactMap { rule in (try? NSRegularExpression(pattern: rule.0)).map { ($0, rule.1) } }
    }()

    static func truncate(_ text: String, words limit: Int) -> String {
        let words = text.split(whereSeparator: \.isWhitespace)
        guard words.count > limit else { return text }
        return words.prefix(limit).joined(separator: " ") + "…"
    }

    static func wordCount(_ text: String) -> Int {
        text.split(whereSeparator: \.isWhitespace).count
    }

    // MARK: Output

    /// The card's bullets in reading order, at most 5. Empty ones go, and so does what a small
    /// model writes to fill a list: "Nothing", or the same thing again under another heading
    /// (what waits on the reader is kept, then what is being done).
    static func bullets(_ summary: ChatSummary) -> [(kind: BulletKind, text: String)] {
        let all = summary.decided.map { (BulletKind.decided, $0) }
            + summary.doing.map { (BulletKind.doing, $0) }
            + summary.waitingOnYou.map { (BulletKind.waitingOnYou, $0) }
        var kept: [(kind: BulletKind, text: String)] = []
        for (kind, raw) in all.reversed() {
            let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty, text.wholeMatch(of: /(?i)(none|nothing|n\/a|no other .*)\.?/) == nil,
                  !kept.contains(where: { ExplainDecision.repeats(text, $0.text, share: 0.8) }) else { continue }
            kept.append((kind, text))
        }
        return Array(kept.reversed().prefix(5))
    }

    enum BulletKind: String, Sendable {
        case decided = "Decided"
        case doing = "Doing"
        case waitingOnYou = "Waiting on you"

        var symbol: String {
            switch self {
            case .decided: "checkmark.seal"
            case .doing: "gearshape.2"
            case .waitingOnYou: "hand.raised"
            }
        }
    }

    /// The model's 1-based numbers back to the items: in range, once each, at most 3.
    static func topItems<T>(_ numbers: [Int], from items: [T]) -> [T] {
        var seen = Set<Int>()
        return numbers
            .filter { $0 >= 1 && $0 <= min(items.count, maxItems) && seen.insert($0).inserted }
            .prefix(3)
            .map { items[$0 - 1] }
    }

    /// Every failure (guardrail, context too long, model gone) reads the same,
    /// quietly; a cancel (leaving the chat) says nothing.
    static func failureMessage(for error: any Error) -> String? {
        error is CancellationError ? nil : failure
    }
}

/// One catch-up on screen: idle, streaming in, ready, failed or put away.
@MainActor
@Observable
final class CatchUpModel<Summary: Equatable & Sendable> {
    enum Phase: Equatable {
        case idle
        /// Nil until the first words arrive.
        case working(Summary?)
        case ready(Summary)
        case failed(String)
        case dismissed

        /// What to show while it writes and once it is done. One value for both,
        /// so the card fills in; two cases drawn apart slid over each other.
        var card: (summary: Summary?, done: Bool)? {
            switch self {
            case let .working(summary): (summary, false)
            case let .ready(summary): (summary, true)
            case .idle, .failed, .dismissed: nil
            }
        }
    }

    private(set) var phase: Phase = .idle

    var isBusy: Bool {
        if case .working = phase { return true }
        return false
    }

    /// Goes up with every run and every dismiss: a run that is no longer the
    /// latest says nothing more, so a card put away while it was being written stays away.
    private var turn = 0

    func run(_ stream: AsyncThrowingStream<Summary, any Error>) async {
        turn += 1
        let mine = turn
        phase = .working(nil)
        do {
            var last: Summary?
            for try await summary in stream {
                guard mine == turn else { return }
                last = summary
                phase = .working(summary)
            }
            try Task.checkCancellation()
            guard mine == turn else { return }
            phase = last.map { .ready($0) } ?? .failed(CatchUp.failure)
        } catch {
            guard mine == turn else { return }
            phase = CatchUp.failureMessage(for: error).map { .failed($0) } ?? .idle
        }
    }

    func dismiss() {
        turn += 1
        phase = .dismissed
    }
}

#if DEBUG
/// A summariser with set answers, for tests and the demo (the simulator may
/// have no Apple Intelligence). It streams its answers in a few steps.
struct FakeCatchUpSummariser: CatchUpSummarising {
    var chatAnswer = ChatSummary()
    var inboxAnswer = InboxSummary()
    var repliesAnswer: [String] = []
    var explainAnswer = DecisionExplanation()
    var error: (any Error)? = nil
    var step: Duration = .zero
    var wordCap = CatchUp.maxWords

    func chat(_ input: String) -> AsyncThrowingStream<ChatSummary, any Error> {
        let answer = chatAnswer
        let steps = [
            ChatSummary(decided: answer.decided),
            ChatSummary(decided: answer.decided, doing: answer.doing),
            answer,
        ]
        return stream(steps)
    }

    func inbox(_ input: String) -> AsyncThrowingStream<InboxSummary, any Error> {
        stream([InboxSummary(paragraph: inboxAnswer.paragraph), inboxAnswer])
    }

    func stream<T: Sendable>(_ steps: [T]) -> AsyncThrowingStream<T, any Error> {
        let error = error, step = step
        return AsyncThrowingStream { continuation in
            let task = Task {
                if let error { return continuation.finish(throwing: error) }
                for value in steps {
                    if step > .zero { try? await Task.sleep(for: step) }
                    continuation.yield(value)
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    static let demo = FakeCatchUpSummariser(
        chatAnswer: ChatSummary(
            decided: ["Innovation Day deck stays at ten slides, pricing second."],
            doing: ["Everest checked the numbers against November's report.", "Drafting the speaker notes now."],
            waitingOnYou: ["Approve the final deck before Friday's send."]
        ),
        inboxAnswer: InboxSummary(
            paragraph: "Three tasks moved overnight. The deck is ready for review and one task is blocked on you.",
            top: [1, 2, 3]
        ),
        repliesAnswer: ["Looks good, send it", "Show me the pricing slide", "Hold until Monday"],
        explainAnswer: DecisionExplanation(
            asked: "Whether Everest can put the December release live tonight.",
            ifYes: "Everest ships it at 8 PM, then the client dashboard note can go out.",
            watchOut: "It goes to every client at once; staging passed, but nobody has tried it live yet."
        ),
        step: .milliseconds(400)
    )
}
#endif
