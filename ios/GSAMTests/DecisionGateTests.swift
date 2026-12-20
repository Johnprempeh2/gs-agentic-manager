import Foundation
import Testing
@testable import GSAM

/// Says what the test tells it to, and counts how often it was asked.
final class FakeAuthenticator: DeviceAuthenticator, @unchecked Sendable {
    let result: DeviceAuthResult
    private(set) var reasons: [String] = []
    init(_ result: DeviceAuthResult) { self.result = result }
    func authenticate(reason: String) async -> DeviceAuthResult {
        reasons.append(reason)
        return result
    }
}

@MainActor
@Suite struct DecisionGateTests {
    static func decision(severity: String) throws -> CompanyDecision {
        let json = DecisionsTests.card(
            id: "a", severity: severity, at: "2026-12-15T12:00:00.000Z",
            actions: "[\(DecisionsTests.approve),\(DecisionsTests.notNow)]"
        )
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        return CompanyDecision(company: company, card: card, agents: [])
    }

    final class Ran { var count = 0 }

    func approve(_ severity: String, _ result: DeviceAuthResult) async throws -> (ran: Ran, gate: DecisionGate, fake: FakeAuthenticator) {
        let decision = try Self.decision(severity: severity)
        let fake = FakeAuthenticator(result)
        let gate = DecisionGate(authenticator: fake)
        let ran = Ran()
        await gate.ask(decision.card.primaryAction!, on: decision) { ran.count += 1 }?.value
        return (ran, gate, fake)
    }

    @Test func faceIDSuccessRunsTheAction() async throws {
        let (ran, gate, fake) = try await approve("critical", .approved)
        #expect(ran.count == 1)
        #expect(fake.reasons == ["Approve \"T a\""])
        #expect(gate.confirming == nil && !gate.notApproved)
    }

    @Test func cancelDoesNothingAndSaysNothing() async throws {
        let (ran, gate, _) = try await approve("high", .cancelled)
        #expect(ran.count == 0)
        #expect(gate.confirming == nil && !gate.notApproved)
    }

    @Test func realFailureSaysNotApproved() async throws {
        let (ran, gate, _) = try await approve("high", .failed)
        #expect(ran.count == 0)
        #expect(gate.notApproved)
    }

    @Test func noPasscodeFallsBackToTheDialog() async throws {
        let (ran, gate, _) = try await approve("critical", .unavailable)
        #expect(ran.count == 0)
        #expect(gate.confirming?.action.id == "approve")
        // The dialog's yes runs the same action.
        gate.confirming?.run()
        #expect(ran.count == 1)
    }

    @Test(arguments: ["low", "medium"])
    func lowAndMediumNeverAsk(severity: String) async throws {
        let (ran, _, fake) = try await approve(severity, .failed)
        #expect(ran.count == 1)
        #expect(fake.reasons.isEmpty)
    }

    @Test func notNowNeverAsksEvenWhenCritical() async throws {
        let decision = try Self.decision(severity: "critical")
        let fake = FakeAuthenticator(.failed)
        var ran = false
        await DecisionGate(authenticator: fake).ask(decision.card.notNowAction!, on: decision) { ran = true }?.value
        #expect(ran)
        #expect(fake.reasons.isEmpty)
    }
}

@Suite struct DictationMergeTests {
    @Test func spokenWordsFollowTheDraft() {
        #expect(Dictation.merge("", "Ship it") == "Ship it")
        #expect(Dictation.merge("Please", "ship it") == "Please ship it")
        #expect(Dictation.merge("Please ", "ship it") == "Please ship it")
        #expect(Dictation.merge("Line one\n", "two") == "Line one\ntwo")
        #expect(Dictation.merge("Keep this", "") == "Keep this")
    }
}

/// GRE-9114: a pause must never remove words already shown.
@Suite struct DictationTranscriptTests {
    @Test func aFinalResultAfterAPauseKeepsBothRuns() {
        var transcript = DictationTranscript()
        transcript.heard("Book the")
        transcript.heard("Book the venue")
        transcript.settle()
        transcript.heard("for")
        transcript.heard("for Friday")
        #expect(Dictation.merge("Typed first", transcript.text) == "Typed first Book the venue for Friday")
    }

    @Test func partialsThatBeginAgainAfterAPauseKeepBothRuns() {
        var transcript = DictationTranscript()
        transcript.heard("Book the venue")
        transcript.heard("for Friday")
        transcript.heard("for Friday please")
        #expect(transcript.text == "Book the venue for Friday please")
    }

    @Test func revisionsReplaceTheirOwnRun() {
        var transcript = DictationTranscript()
        transcript.heard("I think we should sheep")
        transcript.heard("I think we should ship it")
        #expect(transcript.text == "I think we should ship it")
    }

    @Test func anEmptyRunAddsNothing() {
        var transcript = DictationTranscript()
        transcript.heard("Ship it")
        transcript.settle()
        transcript.settle()
        #expect(transcript.text == "Ship it")
    }
}
