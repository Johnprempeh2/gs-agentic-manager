import Foundation
import Testing
@testable import GSAM

/// Checking in on a goal: its number, a few words, and what is in the way.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct CheckInTests {
    private static func goal(_ fields: String) throws -> WSGoal {
        try GSAMClient.decoder.decode(WSGoal.self, from: Data(#"{"id":"g1","title":"T",\#(fields)}"#.utf8))
    }

    /// Eight complaints against an aim of two is not 100%.
    @Test func lowerIsBetterCountsDown() throws {
        let down = #""kpiDirection":"down","targetValue":"2","unit":"complaints""#
        let start = try Self.goal(down + #","currentValue":"8","baselineValue":"10""#)
        #expect(start.fraction == 0.25)
        #expect(start.kpiLine == "8 complaints now, aiming for 2 or less")
        #expect(try Self.goal(down + #","currentValue":"1","baselineValue":"10""#).fraction == 1)
        #expect(try Self.goal(down + #","currentValue":"12","baselineValue":"10""#).fraction == 0)
        // Nothing to measure from: say so, rather than guess.
        #expect(try Self.goal(down + #","currentValue":"8","progress":{"percent":100}"#).fraction == nil)
        #expect(try Self.goal(#""targetValue":"5","currentValue":"3""#).fraction == 0.6)
    }

    @Test func itSaysWhatIsMissing() throws {
        let counted = try Self.goal(#""targetValue":5,"currentValue":3"#)
        var draft = CheckInDraft(counted)
        #expect(draft.number == "3")
        #expect(draft.problem(for: counted, last: 3) == "Change the number, or say how it is going.")
        draft.number = "4"
        #expect(draft.problem(for: counted, last: 3) == nil)
        draft.blockers = "No room yet\n\n  No date "
        #expect(draft.blockerList == ["No room yet", "No date"])
        // The server takes what is in the way only with a note.
        #expect(draft.problem(for: counted, last: 3) == "Say how it is going.")
        draft.note = "One more signed"
        #expect(draft.problem(for: counted, last: 3) == nil)
        draft.number = "four"
        #expect(draft.problem(for: counted, last: 3) == "Write the number in figures.")

        let plain = try Self.goal(#""status":"active""#)
        #expect(CheckInDraft(plain).problem(for: plain, last: nil) == "Say how it is going.")
    }

    /// A KPI keeps dated readings; a plain goal has one number to change.
    @Test func theNumberGoesToTheRightPlace() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/goals/g1/readings", json: "{}", status: 201)
        transport.on("PATCH /api/goals/g1", json: #"{"id":"g1","title":"T"}"#)
        transport.on("POST /api/goals/g1/check-ins", json: "{}", status: 201)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport)
        try await client.setNumber(4, of: Self.goal(#""kind":"kpi""#), on: "2026-12-30")
        try await client.setNumber(4.5, of: Self.goal(#""targetValue":5"#), on: "2026-12-30")
        try await client.checkIn(on: "g1", "Going well", blockers: ["No room yet"])
        let bodies = try transport.sent.map { try JSONDecoder().decode([String: JSONValue].self, from: $0.httpBody ?? Data()) }
        #expect(bodies == [
            ["value": .number(4), "readingDate": .string("2026-12-30")],
            ["currentValue": .number(4.5)],
            ["body": .string("Going well"), "blockers": .array([.string("No room yet")])],
        ])
    }

    @Test func theSampleCompanyKeepsACheckIn() async throws {
        let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let goal = try await sample.wsGoal(id: "g1")
        // Its milestones are real tasks, so each one opens.
        for milestone in try #require(goal.milestones) { _ = try await sample.task(id: milestone.id) }
        #expect(goal.milestones?.count == 3)
        let before = try await sample.goalCheckIns("g1")
        try await sample.setNumber(4, of: goal, on: "2026-12-30")
        try await sample.checkIn(on: "g1", "Lumen said yes", blockers: [])
        #expect(try await sample.wsGoal(id: "g1").fraction == 0.8)
        let after = try await sample.goalCheckIns("g1")
        #expect(after.count == before.count + 1 && after.first?.body == "Lumen said yes")
    }
}
