import Foundation
import Testing
@testable import GSAM
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Counts reply calls, so the per-message cache can be checked.
private final class CountingReplier: CatchUpSummarising, @unchecked Sendable {
    var calls = 0
    var answer = ["Yes", "No"]
    let wordCap = CatchUp.maxWords
    func chat(_ input: String) -> AsyncThrowingStream<ChatSummary, any Error> { FakeCatchUpSummariser().chat(input) }
    func inbox(_ input: String) -> AsyncThrowingStream<InboxSummary, any Error> { FakeCatchUpSummariser().inbox(input) }
    func explain(_ input: String, of subject: ExplainDecision.Subject) -> AsyncThrowingStream<DecisionExplanation, any Error> { FakeCatchUpSummariser().explain(input) }
    func replies(_ input: String) async throws -> [String] {
        calls += 1
        return answer
    }
}

@MainActor
@Suite struct SmartOnDeviceTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    struct Boom: Error {}

    private func line(_ body: String, _ minutesAgo: Double, author: String = "Everest") -> CatchUp.Line {
        CatchUp.Line(author: author, date: now.addingTimeInterval(-minutesAgo * 60), body: body)
    }

    private func message(_ id: String, _ body: String, fromMe: Bool = false) -> ChatModel.Message {
        ChatModel.Message(id: id, body: body, createdAt: now, fromMe: fromMe, author: fromMe ? nil : "Everest")
    }

    // MARK: Smart replies

    @Test func replyInputKeepsTheLastFewMessagesInOrder() {
        let lines = (0 ..< 10).map { line("message \($0)", Double(10 - $0)) } + [line("Can you **check** it?", 0, author: "You")]
        let input = SmartReplies.input(lines)
        let rows = input.split(separator: "\n")
        #expect(rows.count == SmartReplies.maxMessages)
        #expect(rows.first == "Everest: message 5")
        #expect(rows.last == "You: Can you check it?")
    }

    @Test func replyInputIsCapped() {
        let long = Array(repeating: "word", count: 500).joined(separator: " ")
        let input = SmartReplies.input([line(long, 2), line(long, 1)])
        #expect(CatchUp.wordCount(input) <= 2 * (SmartReplies.wordsPerMessage + 1))
        // A small cap keeps only the newest.
        let small = SmartReplies.input([line("old one two", 2), line("new one two", 1)], wordCap: 5)
        #expect(small == "Everest: new one two")
    }

    @Test func cleanUpTrimsDedupesAndCaps() {
        let raw = ["  Yes, send it Friday ", "\"Use the Harbour quote\"", "", "yes, send it friday",
                   String(repeating: "x", count: 41), "Hold until Monday", "One too many"]
        #expect(SmartReplies.clean(raw) == ["Yes, send it Friday", "Use the Harbour quote", "Hold until Monday"])
        #expect(SmartReplies.clean(["   ", ""]) == [])
    }

    @Test func fallsBackToTheStaticChips() async {
        // No model: nothing generated, so the static chips show.
        let none = SmartRepliesModel(replier: nil, debounce: .zero)
        await none.update([message("m1", "Done.")])
        #expect(none.replies(for: "m1") == nil)

        // A failure leaves the static chips, quietly.
        let failing = SmartRepliesModel(replier: FakeCatchUpSummariser(error: Boom()), debounce: .zero)
        await failing.update([message("m1", "Done.")])
        #expect(failing.replies(for: "m1") == nil)
        #expect(failing.cache["m1"] == [])

        // Your own last message: no suggestions.
        let fake = SmartRepliesModel(replier: FakeCatchUpSummariser(repliesAnswer: ["A", "B", "C"]), debounce: .zero)
        await fake.update([message("m1", "Thanks", fromMe: true)])
        #expect(fake.replies(for: "m1") == nil)
        await fake.update([message("m1", "Thanks", fromMe: true), message("m2", "Ready.")])
        #expect(fake.replies(for: "m2") == ["A", "B", "C"])
        #expect(fake.replies(for: nil) == nil)
    }

    @Test func cachesPerMessage() async {
        let replier = CountingReplier()
        let model = SmartRepliesModel(replier: replier, debounce: .zero)
        await model.update([message("m1", "Ready.")])
        await model.update([message("m1", "Ready.")])
        #expect(replier.calls == 1)
        replier.answer = ["Later"]
        await model.update([message("m1", "Ready."), message("m2", "Next one.")])
        #expect(replier.calls == 2)
        #expect(model.replies(for: "m1") == ["Yes", "No"])
        #expect(model.replies(for: "m2") == ["Later"])
    }

    @Test func aCancelledUpdateCachesNothing() async {
        let model = SmartRepliesModel(replier: FakeCatchUpSummariser(repliesAnswer: ["A"]), debounce: .seconds(5))
        let task = Task { await model.update([message("m1", "Ready.")]) }
        task.cancel()
        await task.value
        #expect(model.cache["m1"] == nil)
    }

    // MARK: Explain

    private func decisionCard() throws -> DecisionCard {
        let json = """
        {"id":"task:i9","kind":"approval","task":null,"title":"Release v2026.12.2 to live",
         "decision":"Approve the **December** release.","why":{"text":"It holds up GRE-4211.","waitingSince":null},
         "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. All checks passed.","actionId":"approve"},
         "questions":[{"prompt":"Which night?","options":[{"id":"o1","label":"Tonight","description":null,"recommended":true},{"id":"o2","label":"Friday","description":null,"recommended":false}]}],
         "reason":"r","waiting":null,"nextStep":"Everest ships it at 8 PM.","severity":"high","activityAt":"2026-12-01T10:00:00Z",
         "actions":[{"id":"approve","label":"Approve","description":"Everest ships the release.","recommended":true,"disabledReason":null,"type":"request","requests":[],"href":null,"input":null}],
         "atDesk":null}
        """
        return try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    @Test func explainInputComesFromTheCard() throws {
        let input = ExplainDecision.input(try decisionCard())
        #expect(input == """
        Title: Release v2026.12.2 to live
        Asked: Approve the December release.
        Why: It holds up GRE-4211.
        Everest recommends: Approve. All checks passed.
        Question: Which night? Options: Tonight, Friday
        Choice "Approve": Everest ships the release.
        Next: Everest ships it at 8 PM.
        """)
        // Capped: a tiny cap keeps only what fits.
        #expect(ExplainDecision.input(try decisionCard(), wordCap: 10) == "Title: Release v2026.12.2 to live\nAsked: Approve the December release.")
    }

    @Test func explainCleanUp() {
        #expect(ExplainDecision.clean(DecisionExplanation(asked: "  ", ifYes: "", watchOut: "\n")) == nil)
        let lines = ExplainDecision.lines(DecisionExplanation(asked: " Ship it? ", ifYes: "", watchOut: "Clients see it."))
        #expect(lines.map(\.label) == ["What you're asked:", "Watch out for:"])
        #expect(lines.map(\.text) == ["Ship it?", "Clients see it."])
        #expect(ExplainDecision.lines(nil).isEmpty)
    }

    @Test func explainStreamsFromTheFake() async throws {
        let model = CatchUpModel<DecisionExplanation>()
        let fake = FakeCatchUpSummariser.demo
        await model.run(FakeCatchUpSummariser(explainAnswer: fake.explainAnswer).explain(ExplainDecision.input(try decisionCard())))
        #expect(model.phase == .ready(fake.explainAnswer))
    }

    @Test func explainErrorIsQuiet() async {
        let model = CatchUpModel<DecisionExplanation>()
        await model.run(FakeCatchUpSummariser(error: Boom()).explain("x"))
        #expect(model.phase == .failed(CatchUp.failure))
    }

    // MARK: The real model, when the simulator has it

    #if canImport(FoundationModels)
    nonisolated static var realModelAvailable: Bool {
        // CI simulators report the model as available but have no model
        // assets, so generation fails. ios.yml sets this to skip the test.
        if ProcessInfo.processInfo.environment["GSAM_NO_REAL_MODEL"] != nil { return false }
        if #available(iOS 26, *) { return SystemLanguageModel.default.availability == .available }
        return false
    }

    @Test(.enabled(if: realModelAvailable, "Apple Intelligence is not available here"))
    func realModelWritesRepliesAndAnExplanation() async throws {
        guard #available(iOS 26, *) else { return }
        let model = OnDeviceSummariser()
        let chat = [
            line("I drafted the Innovation Day deck. Ten slides, pricing second.", 30),
            line("Harbour sent a quote for the venue: £4,200 for the day.", 20),
            line("Should I send the deck to the client on Friday, or wait for your review?", 1),
        ]
        let replies = SmartReplies.clean(try await model.replies(SmartReplies.input(chat, wordCap: model.wordCap)))
        print("REAL smart replies: \(replies)")
        #expect(!replies.isEmpty)
        var last: DecisionExplanation?
        for try await value in model.explain(ExplainDecision.input(try decisionCard(), wordCap: model.wordCap), of: .decision) { last = value }
        print("REAL explanation: \(String(describing: last))")
        #expect(!ExplainDecision.lines(last).isEmpty)
    }
    #endif

    @Test func aWatchOutThatRepeatsTheYesLineIsDropped() {
        let repeated = DecisionExplanation(asked: "Approve the December release.", ifYes: "Everest ships the release at 8 PM.", watchOut: "The release ships at 8 PM.")
        #expect(ExplainDecision.clean(repeated)?.watchOut == "")
        #expect(ExplainDecision.lines(repeated).map(\.label) == ["What you're asked:", "If you say yes:"])
        let real = DecisionExplanation(asked: "Approve the December release.", ifYes: "Everest ships the release at 8 PM.", watchOut: "A release to live cannot be undone without a rollback.")
        #expect(ExplainDecision.clean(real)?.watchOut == real.watchOut)
    }
}

