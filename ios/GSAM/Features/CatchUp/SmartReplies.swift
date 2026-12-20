import Foundation
import Observation
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Smart quick replies: three short answers to the agent's last message,
/// written on the iPhone. What goes in and what comes out, as pure functions.
enum SmartReplies {
    static let maxMessages = 6
    static let wordsPerMessage = 80
    static let maxReplies = 3
    static let maxCharacters = 40

    static let instructions = """
    You suggest replies for the reader of a work chat with an AI agent. Lines from "You" are the reader's. \
    Give exactly 3 different replies the reader could send next to the agent's last message. \
    Each is 2 to 6 words, in the reader's voice, and uses only what the chat says.
    """

    /// The last few messages, newest kept first within the cap, read oldest to newest.
    static func input(_ lines: [CatchUp.Line], wordCap: Int = CatchUp.maxWords) -> String {
        var kept: [String] = []
        var words = 0
        for line in lines.sorted(by: { $0.date > $1.date }).prefix(maxMessages) {
            let body = CatchUp.truncate(CatchUp.plainText(line.body), words: wordsPerMessage)
            guard !body.isEmpty else { continue }
            let text = "\(line.author): \(body)"
            let count = CatchUp.wordCount(text)
            if words + count > wordCap { break }
            words += count
            kept.append(text)
        }
        return kept.reversed().joined(separator: "\n")
    }

    /// Trimmed, quotes off, empty and over-long ones dropped, once each, at most 3.
    static func clean(_ replies: [String]) -> [String] {
        var seen = Set<String>()
        return replies
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"“”"))) }
            .filter { !$0.isEmpty && $0.count <= maxCharacters && seen.insert($0.lowercased()).inserted }
            .prefix(maxReplies)
            .map { $0 }
    }
}

/// The chips for one chat: generated per agent message, kept per message id.
@MainActor
@Observable
final class SmartRepliesModel {
    private let replier: (any CatchUpSummarising)?
    private let debounce: Duration
    /// Message id to its replies; empty means it failed, so the static chips stay.
    private(set) var cache: [String: [String]] = [:]

    init(replier: (any CatchUpSummarising)? = CatchUp.summariser, debounce: Duration = .milliseconds(600)) {
        self.replier = replier
        self.debounce = debounce
    }

    /// The generated replies for this message, or nil for the static chips
    /// (unavailable, still writing, or failed).
    func replies(for messageId: String?) -> [String]? {
        guard let messageId, let replies = cache[messageId], !replies.isEmpty else { return nil }
        return replies
    }

    /// Call when the newest message changes; a newer call cancels this one.
    func update(_ messages: [ChatModel.Message]) async {
        guard let replier, let last = messages.last, !last.fromMe, cache[last.id] == nil else { return }
        try? await Task.sleep(for: debounce)
        guard !Task.isCancelled else { return }
        let lines = messages.map {
            CatchUp.Line(author: $0.fromMe ? "You" : $0.author ?? "Them", date: $0.createdAt, body: $0.body)
        }
        do {
            let raw = try await replier.replies(SmartReplies.input(lines, wordCap: replier.wordCap))
            try Task.checkCancellation()
            cache[last.id] = SmartReplies.clean(raw)
        } catch is CancellationError {
        } catch {
            cache[last.id] = []
        }
    }
}

#if canImport(FoundationModels)
@available(iOS 26, *)
@Generable
struct GeneratedReplies {
    @Guide(description: "Three different short replies, 2 to 6 words each.", .count(3))
    var replies: [String]
}

@available(iOS 26, *)
extension OnDeviceSummariser {
    func replies(_ input: String) async throws -> [String] {
        let session = LanguageModelSession(instructions: SmartReplies.instructions)
        return try await session.respond(to: input, generating: GeneratedReplies.self).content.replies
    }
}
#endif

#if DEBUG
extension FakeCatchUpSummariser {
    func replies(_ input: String) async throws -> [String] {
        if let error { throw error }
        if step > .zero { try await Task.sleep(for: step) }
        return repliesAnswer
    }
}
#endif
