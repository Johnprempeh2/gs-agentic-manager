import Foundation
import Testing
@testable import GSAM
#if canImport(FoundationModels)
import FoundationModels
#endif

@Suite struct CatchUpTests {
    private let utc: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func line(_ body: String, minutesAgo: Double, author: String = "Everest") -> CatchUp.Line {
        CatchUp.Line(author: author, date: now.addingTimeInterval(-minutesAgo * 60), body: body)
    }

    // MARK: Input

    /// A line in a list is for a person: no code, long ids, commit numbers, machine times or folders. All made up.
    @Test func aLineInAListLeavesOutWhatOnlyAMachineNeeds() throws {
        let id = "8f14e45f-ceea-467f-a1d6-0b9f3c2e7d15"
        let time = try Date("2026-12-30T21:14:06Z", strategy: .iso8601).formatted(.dateTime.day().month(.abbreviated).hour().minute().year())
            .replacingOccurrences(of: "\u{202F}", with: " ") // what stands before "PM" with US settings
        let cases = [
            ("Sam said yes (card \(id), 2026-12-30T21:14:06Z). The rule:\n\n```diff\n+ Be kind.\n```\n\nIt starts today.", "Sam said yes. The rule. It starts today."),
            ("Sam said yes.\n\n```diff\n+ Be kind to ev", "Sam said yes."),
            ("Updated the notes (`agent:\(id):instructions`), as agreed.", "Updated the notes, as agreed."),
            ("Sam still has to answer [the card](/GRE/issues/GRE-1#interaction-\(id)).", "Sam still has to answer the card."),
            ("Done (interaction 3b19adf5). Next: the deck.", "Done. Next: the deck."),
            ("Merged [#12](https://example.com/a/pull/12) as `7adde894d7`. Nothing else to do.", "Merged #12. Nothing else to do."),
            ("**Ready:** #12 at `59e92790a0`. A small change.", "Ready: #12. A small change."),
            ("The file is /Users/sam/work/notes/PLAN.md now.", "The file is PLAN.md now."),
            ("See `app/Features/Desk/DeskView.swift` first.", "See DeskView.swift first."),
            ("It ran at 2026-12-30T21:14:06.315Z.", "It ran at \(time)."),
            ("Read https://www.example.com/a/b?c=1 first.", "Read example.com first."),
            // What a person wrote stays.
            ("Ship and/or hold by 01/02/2027, 24/7. Call 0201234567 (Ada) about D:\\Work\\2027.", "Ship and/or hold by 01/02/2027, 24/7. Call 0201234567 (Ada) about D:\\Work\\2027."),
            ("The façade added 1234567 views (up 12%).", "The façade added 1234567 views (up 12%)."),
            ("- **Ada:** the deck\n- **Ben:** the notes", "Ada: the deck Ben: the notes"),
        ]
        for (text, line) in cases { #expect(CatchUp.gist(text) == line) }
        // Nothing but code: better the code than an empty line.
        #expect(CatchUp.gist("```\nmake build\n```") == "make build")
        // A huge message takes no longer than its start does.
        let start = ContinuousClock.now
        for piece in ["-", "a", "a/", "[", "(", "```", " ", "0a"] { _ = CatchUp.gist(String(repeating: piece, count: 200_000)) }
        #expect(ContinuousClock.now - start < .seconds(5))
    }

    @Test func stripsMarkdown() {
        let text = CatchUp.plainText("""
        ## Plan
        - **Pricing** moves to [slide two](https://x.test/deck), see `deck.key`
        > quoted *note*
        ```swift
        let x = 1
        ```
        """)
        #expect(text == "Plan Pricing moves to slide two, see deck.key quoted note let x = 1")
    }

    @Test func truncatesLongMessages() {
        let long = Array(repeating: "word", count: 500).joined(separator: " ")
        let input = CatchUp.chatInput([line(long, minutesAgo: 1)], now: now, calendar: utc)
        #expect(CatchUp.wordCount(input) <= CatchUp.wordsPerMessage + 3)
        #expect(input.hasSuffix("…"))
    }

    @Test func keepsNewestWithinTheWordCapAndReadsInOrder() {
        // Each message is 10 words; a cap of 25 keeps the newest two.
        let ten = "one two three four five six seven eight nine"
        let lines = [
            line("oldest \(ten)", minutesAgo: 30),
            line("newest \(ten)", minutesAgo: 1),
            line("middle \(ten)", minutesAgo: 10),
        ]
        let input = CatchUp.chatInput(lines, wordCap: 25, now: now, calendar: utc)
        let rows = input.split(separator: "\n")
        #expect(rows.count == 2)
        #expect(!input.contains("oldest"))
        #expect(rows[0].contains("middle"))
        #expect(rows[1].contains("newest"))
        #expect(rows[1].hasPrefix("Everest, Today "))
    }

    @Test func capsAtAboutThreeThousandWords() {
        let lines = (0 ..< 200).map { line(Array(repeating: "w", count: 100).joined(separator: " "), minutesAgo: Double($0)) }
        let input = CatchUp.chatInput(lines, now: now, calendar: utc)
        let bodyWords = input.split(separator: "\n").map { CatchUp.wordCount(String($0.split(separator: ":", maxSplits: 2).last ?? "")) }.reduce(0, +)
        #expect(bodyWords <= CatchUp.maxWords)
        #expect(bodyWords >= CatchUp.maxWords - 100)
    }

    @Test func wordCapFitsTheContextWindow() {
        #expect(CatchUp.wordCap(contextTokens: 4096) < 2100)
        #expect(CatchUp.wordCap(contextTokens: 32_000) == CatchUp.maxWords)
    }

    @Test func inboxInputIsNumberedFromOne() {
        let input = CatchUp.inboxInput([
            CatchUp.Item(title: "Release **v2**", status: "in review", who: "Everest", detail: "Ready to go."),
            CatchUp.Item(title: "Buy the domain", status: "blocked"),
        ])
        #expect(input == "1. Release v2 (in review, Everest): Ready to go.\n2. Buy the domain (blocked)")
    }

    // MARK: Since last read

    @Test func opensWithSummaryOnlyPastFifteenUnread() {
        #expect(!CatchUp.autoSummarises(unreadCount: 15, available: true))
        #expect(CatchUp.autoSummarises(unreadCount: 16, available: true))
        #expect(!CatchUp.autoSummarises(unreadCount: 0, available: true))
    }

    // MARK: Hidden when unavailable

    @Test func hiddenWithoutTheModel() {
        #expect(!CatchUp.autoSummarises(unreadCount: 40, available: false))
        #expect(!CatchUp.offers(available: false, count: 40))
        #expect(!CatchUp.offers(available: true, count: 0))
        #expect(CatchUp.offers(available: true, count: 1))
    }

    #if canImport(FoundationModels)
    @Test func onlyAnAvailableModelIsUsable() throws {
        guard #available(iOS 26, *) else { return }
        #expect(OnDeviceSummariser.isUsable(.available))
        #expect(!OnDeviceSummariser.isUsable(.unavailable(.appleIntelligenceNotEnabled)))
        #expect(!OnDeviceSummariser.isUsable(.unavailable(.deviceNotEligible)))
        #expect(!OnDeviceSummariser.isUsable(.unavailable(.modelNotReady)))
        print("CatchUp: simulator model availability = \(SystemLanguageModel.default.availability)")
    }
    #endif

    // MARK: Output

    @Test func inboxTopThreeMapBackToItems() {
        let items = ["a", "b", "c", "d", "e"]
        #expect(CatchUp.topItems([2, 5, 1], from: items) == ["b", "e", "a"])
        // Out of range, zero and repeats are dropped; never more than three.
        #expect(CatchUp.topItems([0, 9, 3, 3, 4, 1, 2], from: items) == ["c", "d", "a"])
        #expect(CatchUp.topItems([1], from: [String]()) == [])
    }

    @Test func bulletsAreAtMostFiveInOrder() {
        let summary = ChatSummary(decided: ["d1", " "], doing: ["g1", "g2", "g3"], waitingOnYou: ["w1", "w2"])
        let bullets = CatchUp.bullets(summary)
        #expect(bullets.map(\.text) == ["d1", "g1", "g2", "g3", "w1"])
        #expect(bullets.first?.kind == .decided)
    }

    /// Real answers of the on-device model.
    @Test func bulletsLeaveOutRepeatsAndFiller() {
        let twice = ChatSummary(decided: ["Noah finished the Lumen Events proposal."],
                                doing: ["Noah finished the Lumen Events proposal.", "Iris is answering two booking emails."],
                                waitingOnYou: ["Approve the Lumen Events proposal before noon."])
        #expect(CatchUp.bullets(twice).map(\.text) == [
            "Noah finished the Lumen Events proposal.", "Iris is answering two booking emails.", "Approve the Lumen Events proposal before noon.",
        ])
        #expect(CatchUp.bullets(twice).first?.kind == .doing)
        let filler = ChatSummary(decided: ["Go with 1,000", "No other choices"], doing: ["Nothing other than the lunch moved.", "No other tasks mentioned."], waitingOnYou: ["None.", "nothing"])
        #expect(CatchUp.bullets(filler).map(\.text) == ["Go with 1,000", "Nothing other than the lunch moved."])
    }

    // MARK: Errors

    struct Boom: Error {}

    /// One card from the first word to the last, so it fills in and nothing slides over it.
    @Test func writingAndDoneAreOneCard() {
        typealias Phase = CatchUpModel<ChatSummary>.Phase
        #expect(Phase.working(nil).card?.done == false)
        #expect(Phase.working(nil).card?.summary == nil)
        #expect(Phase.idle.card == nil && Phase.dismissed.card == nil && Phase.failed("No").card == nil)
    }

    @Test func errorsAreQuiet() {
        #expect(CatchUp.failureMessage(for: Boom()) == "Couldn't summarise this one")
        #expect(CatchUp.failureMessage(for: CancellationError()) == nil)
        #if canImport(FoundationModels)
        if #available(iOS 26, *) {
            let context = LanguageModelSession.GenerationError.Context(debugDescription: "too long")
            #expect(CatchUp.failureMessage(for: LanguageModelSession.GenerationError.exceededContextWindowSize(context)) == CatchUp.failure)
            #expect(CatchUp.failureMessage(for: LanguageModelSession.GenerationError.guardrailViolation(context)) == CatchUp.failure)
        }
        #endif
    }

    @MainActor @Test func failedGenerationHidesTheCard() async {
        let model = CatchUpModel<ChatSummary>()
        await model.run(FakeCatchUpSummariser(error: Boom()).chat("x"))
        #expect(model.phase == .failed(CatchUp.failure))
        model.dismiss()
        #expect(model.phase == .dismissed)
    }

    @MainActor @Test func streamsToTheFinalSummary() async {
        let answer = ChatSummary(decided: ["Ten slides"], doing: ["Notes"], waitingOnYou: ["Approve"])
        let model = CatchUpModel<ChatSummary>()
        await model.run(FakeCatchUpSummariser(chatAnswer: answer).chat("x"))
        #expect(model.phase == .ready(answer))
    }

    @MainActor @Test func aCardPutAwayWhileItIsWrittenStaysAway() async {
        let model = CatchUpModel<ChatSummary>()
        let (stream, words) = AsyncThrowingStream.makeStream(of: ChatSummary.self, throwing: (any Error).self)
        let run = Task { await model.run(stream) }
        while model.phase == .idle { await Task.yield() }
        model.dismiss()
        words.yield(ChatSummary(doing: ["Notes"]))
        words.finish()
        await run.value
        #expect(model.phase == .dismissed)
    }

    @MainActor @Test func anEmptyAnswerIsAFailure() async {
        let model = CatchUpModel<InboxSummary>()
        await model.run(AsyncThrowingStream { $0.finish() })
        #expect(model.phase == .failed(CatchUp.failure))
    }
}
