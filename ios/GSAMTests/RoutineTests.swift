import Foundation
import Testing
@testable import GSAM

@MainActor
struct RoutineTests {
    @Test func aCronLineReadsAndWritesBackTheSame() {
        for (cron, repeats) in [("5 * * * *", RoutineSchedule.Repeats.hourly), ("30 7 * * *", .daily), ("0 9 * * 1-5", .weekdays), ("0 16 * * 0", .weekly),
                                ("15 8 31 * *", .monthly), ("*/10 * * * *", .custom), ("0 9 1 1 *", .custom), ("0 9 1 * 1", .custom), ("0 9 * * 1,3", .custom), ("0 25 * * *", .custom)] {
            let schedule = RoutineSchedule(cron: cron)
            #expect(schedule.repeats == repeats && schedule.cron == cron, "\(cron)")
        }
        #expect(RoutineSchedule(cron: "0 16 * * 0").words.hasPrefix("Every Sunday"))
    }

    @Test func aFailedTimeIsNotAddedTwiceOnRetry() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/routines", json: #"{"id":"r1","latestRevisionId":"v1"}"#)
        var draft = RoutineDraft()
        draft.title = "Brief"
        #expect(draft.problem != nil)
        draft.agent = "a1"
        #expect(draft.problem == nil)
        let saver = RoutineSaver(client: ConnectorSetupTests.client(transport), companyId: "c1", saved: nil, draft: draft)
        await #expect(throws: (any Error).self) { try await saver.save(draft) }
        transport.on("POST /api/routines/r1/triggers", json: #"{"trigger":{"id":"t1"}}"#)
        try await saver.save(draft)
        try await saver.save(draft)
        let sent = transport.sent.map { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")" }
        #expect(sent.filter { $0 == "POST /api/companies/c1/routines" }.count == 1 && sent.filter { $0.hasSuffix("/triggers") }.count == 2)
    }

    /// Saving an archived routine without touching the switch keeps it archived.
    @Test func theStatusIsSentOnlyWhenTheSwitchMoves() {
        var draft = RoutineDraft()
        draft.on = false
        #expect(draft.fields(from: draft)["status"] == nil)
        var on = draft
        on.on = true
        #expect(on.fields(from: draft)["status"] == .string("active"))
    }
}
