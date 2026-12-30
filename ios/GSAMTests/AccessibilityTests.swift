import Foundation
import Testing
@testable import GSAM

/// What VoiceOver reads for the core jobs, built from the same data the screen shows.
@MainActor
@Suite struct AccessibilityTests {
    static let at = "2026-12-15T12:00:00.000Z"
    static let twoHoursLater = ISO8601DateFormatter().date(from: "2026-12-15T14:00:00Z")!

    static func card(
        severity: String = "high", actions: String = "[\(DecisionsTests.approve),\(DecisionsTests.notNow)]",
        waiting: String = #"{"id":"ag1","name":"Everest"}"#, recommendation: String = "null", atDesk: String = "null"
    ) throws -> DecisionCard {
        let json = DecisionsTests.card(id: "a", severity: severity, at: at, actions: actions, recommendation: recommendation, atDesk: atDesk)
            .replacingOccurrences(of: #""waiting":null"#, with: #""waiting":\#(waiting)"#)
        return try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    @Test func decisionSummarySaysTheYesTheRiskWhoAsksAndHowLong() throws {
        let summary = try Self.card().spokenSummary(now: Self.twoHoursLater)
        #expect(summary.hasPrefix("Approve: T a, high risk, from Everest, waiting 2"))
        #expect(summary.hasSuffix("hours"))
    }

    @Test func decisionSummaryNamesTheCompanyWhenThereAreSeveral() throws {
        let summary = try Self.card(severity: "critical").spokenSummary(company: "Greatstone", now: Self.twoHoursLater)
        #expect(summary.hasPrefix("Approve: T a, critical risk, from Everest, in Greatstone, waiting 2"))
    }

    @Test func decisionSummaryFallsBackToTheAdvisingAgentThenToNobody() throws {
        let advised = try Self.card(waiting: "null", recommendation: #"{"by":{"id":"ag2","name":"Atlas"},"text":"Yes","actionId":null}"#)
        #expect(advised.spokenSummary(now: Self.twoHoursLater).contains("from Atlas"))
        let nobody = try Self.card(waiting: "null")
        #expect(!nobody.spokenSummary(now: Self.twoHoursLater).contains("from"))
    }

    /// A desk card cannot be approved on the phone: VoiceOver must not offer the yes.
    @Test func deskCardSummaryNamesItsKindNotAYes() throws {
        let desk = try Self.card(atDesk: #"{"command":"gh auth login"}"#)
        #expect(desk.spokenSummary(now: Self.twoHoursLater).hasPrefix("Approval: T a, high risk"))
    }

    @Test func decisionDetailHasOneFullStopBetweenSentences() throws {
        let json = DecisionsTests.card(id: "a", severity: "low", at: Self.at, actions: "[]").replacingOccurrences(of: "Decide a", with: "Send it now?")
            .replacingOccurrences(of: #""Why""#, with: #""They asked today.""#)
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
        #expect(card.spokenDetail == "Send it now? Why: They asked today.")
    }

    @Test func decisionDetailReadsWhatIsAskedWhyAndThePick() throws {
        let card = try Self.card(recommendation: #"{"by":{"id":"ag1","name":"Everest"},"text":"Ship it","actionId":"approve"}"#)
        #expect(card.spokenDetail == "Decide a. Why: Why. Everest recommends: Ship it")
    }

    @Test func clocksAreReadAsTimesNotDigits() {
        #expect(Spoken.clock(65).contains("minute"))
        #expect(Spoken.clock(65).contains("5 seconds"))
        #expect(!Spoken.clock(65).contains(":"))
    }

    @Test func everyChatBubbleSaysWhoWroteIt() {
        let mine = ChatModel.Message(id: "1", body: "Hi", createdAt: .now, fromMe: true, author: nil)
        let theirs = ChatModel.Message(id: "2", body: "Hello", createdAt: .now, fromMe: false, author: "Everest")
        #expect(MessageBubble.spokenSender(mine, showsAuthor: false) == "You")
        #expect(MessageBubble.spokenSender(theirs, showsAuthor: false) == "Everest")
        // The first of a run already shows the name: not said twice.
        #expect(MessageBubble.spokenSender(theirs, showsAuthor: true) == nil)
    }
}
