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
    @Guide(description: "What was decided. 0 to 2 short bullets.", .maximumCount(2))
    var decided: [String]
    @Guide(description: "What the agent did or is doing. 1 to 2 short bullets.", .maximumCount(2))
    var doing: [String]
    @Guide(description: "What is waiting on the reader: answers, approvals, files. 0 to 2 short bullets.", .maximumCount(2))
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
            ChatSummary(decided: $0.decided ?? [], doing: $0.doing ?? [], waitingOnYou: $0.waitingOnYou ?? [])
        }
    }

    func inbox(_ input: String) -> AsyncThrowingStream<InboxSummary, any Error> {
        stream(instructions: CatchUp.inboxInstructions, input: input, generating: GeneratedInboxSummary.self) {
            InboxSummary(paragraph: $0.paragraph ?? "", top: $0.top ?? [])
        }
    }

    private func stream<Content: Generable, Summary: Sendable>(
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
