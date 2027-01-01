import Foundation
#if canImport(FoundationModels)
import FoundationModels
#endif

extension CatchUp {
    /// The summariser to use now, or nil to hide Catch me up: before iOS 26,
    /// or with Apple Intelligence off, not supported or still downloading.
    /// Nothing is ever sent to GSAM for this.
    @MainActor
    static var summariser: (any CatchUpSummarising)? {
        #if DEBUG
        if DemoMode.catchUpDemo { return FakeCatchUpSummariser.demo }
        #endif
        #if canImport(FoundationModels)
        if #available(iOS 26, *), OnDeviceSummariser.isUsable(SystemLanguageModel.default.availability) {
            return OnDeviceSummariser()
        }
        #endif
        return nil
    }
}

#if canImport(FoundationModels)
@available(iOS 26, *)
@Generable
struct GeneratedChatSummary {
    // The order and the words were tried on the real model (build 226). Asked first what was
    // decided, it listed what still waits; with no yes or no before the last list, it made work up.
    @Guide(description: "What the agents finished or are working on now, with their names. 1 to 2 short bullets.", .maximumCount(2))
    var doing: [String]
    @Guide(description: "What You chose, in a line from You. Empty when You chose nothing. 0 to 2 short bullets.", .maximumCount(2))
    var decided: [String]
    @Guide(description: "True only when an agent asks You for an approval, an answer or a file that You have not given yet.")
    var needsYou: Bool
    @Guide(description: "What an agent asks You to approve, answer or send. Not what an agent is already doing. 0 to 2 short bullets.", .maximumCount(2))
    var waitingOnYou: [String]
}

@available(iOS 26, *)
@Generable
struct GeneratedInboxSummary {
    @Guide(description: "One short paragraph, at most 3 sentences.")
    var paragraph: String
    @Guide(description: "Numbers of the 3 items most worth looking at first, most important first.", .maximumCount(3))
    var top: [Int]
}

/// Apple's on-device model. A fresh session each time: nothing is kept.
@available(iOS 26, *)
struct OnDeviceSummariser: CatchUpSummarising {
    static func isUsable(_ availability: SystemLanguageModel.Availability) -> Bool {
        availability == .available
    }

    var wordCap: Int { CatchUp.wordCap(contextTokens: SystemLanguageModel.default.contextSize) }

    func chat(_ input: String) -> AsyncThrowingStream<ChatSummary, any Error> {
        stream(instructions: CatchUp.chatInstructions, input: input, generating: GeneratedChatSummary.self) {
            ChatSummary(decided: $0.decided ?? [], doing: $0.doing ?? [], waitingOnYou: $0.needsYou == true ? $0.waitingOnYou ?? [] : [])
        }
    }

    func inbox(_ input: String) -> AsyncThrowingStream<InboxSummary, any Error> {
        stream(instructions: CatchUp.inboxInstructions, input: input, generating: GeneratedInboxSummary.self) {
            InboxSummary(paragraph: $0.paragraph ?? "", top: $0.top ?? [])
        }
    }

    func stream<Content: Generable, Summary: Sendable>(
        instructions: String,
        input: String,
        generating: Content.Type,
        map: @escaping @Sendable (Content.PartiallyGenerated) -> Summary
    ) -> AsyncThrowingStream<Summary, any Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    let session = LanguageModelSession(instructions: instructions)
                    for try await snapshot in session.streamResponse(to: input, generating: Content.self) {
                        continuation.yield(map(snapshot.content))
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}
#endif
