import Foundation
import Testing
@testable import GSAM

/// "Goals to look after": each goal once, for the most pressing reason, in the server's words.
@MainActor
struct GoalWatchTests {
    private let company = Company(id: "c1", name: "Acme", issuePrefix: "ACM")
    private let now = ISO8601DateFormatter().date(from: "2026-12-31T12:00:00Z")!

    private func watch(_ goals: String) throws -> GoalWatch {
        GoalWatch([(company, try GSAMClient.decoder.decode([WSGoal].self, from: Data("[\(goals)]".utf8)))], now: now)
    }

    /// As `listWithProgress` answers.
    private let late = #"{"id":"late","title":"Renew","status":"active","targetDate":"2026-12-19","progress":{"percent":100,"done":4,"open":0,"blocked":0,"total":4},"kpiStatus":null,"latestCheckIn":null,"latestReading":null}"#
    private let later = #"{"id":"later","title":"Hire","status":"planned","targetDate":"2026-12-29"}"#
    private let red = #"{"id":"red","title":"Calls","status":"active","kind":"kpi","targetDate":"2027-01-05","targetValue":20,"currentValue":4,"unit":"calls","kpiStatus":{"status":"red","reason":"behind_plan","plannedValue":10,"gapPercent":24.6,"latestValue":4,"latestDate":"2026-12-28"}}"#
    private let amber = #"{"id":"amber","title":"Leads","status":"active","kind":"kpi","kpiStatus":{"status":"amber","reason":"behind_plan","gapPercent":12}}"#
    private let soon = #"{"id":"soon","title":"Event","status":"active","targetDate":"2027-01-08","progress":{"percent":71}}"#
    private let quiet = #"{"id":"quiet","title":"Method","status":"active","createdAt":"2026-10-01T09:00:00.000Z","updatedAt":"2026-10-01T09:00:00.000Z","latestCheckIn":{"id":"k","body":"Going well","blockers":[],"createdAt":"2026-11-16T09:00:00.000Z"}}"#

    @Test func eachGoalIsListedOnceForItsMostPressingReason() throws {
        let watch = try watch([soon, amber, later, quiet, red, late].joined(separator: ","))
        #expect(watch.of(.late).map(\.id) == ["late", "later"], "the longest overdue first")
        #expect(watch.of(.behind).map(\.id) == ["red", "amber"], "due in five days too, but only here")
        #expect(watch.of(.soon).map(\.id) == ["soon"])
        #expect(watch.of(.quiet).map(\.id) == ["quiet"])
        #expect(watch.of(.late)[0].reason == "Was due \(WSDay.label("2026-12-19")!), 12 days ago. Its tasks are all done")
        #expect(watch.of(.behind).map(\.reason) == ["Off track, 25% behind plan", "At risk, 12% behind plan"])
        #expect(watch.of(.soon)[0].reason == "Due \(WSDay.label("2027-01-08")!), in 8 days")
        #expect(watch.of(.quiet)[0].reason == "Not updated for 45 days")
        #expect(watch.summary() == "2 past their date · 2 behind plan · 1 due soon")
        #expect(watch.summary(quiet: true) == "2 past their date · 2 behind plan · 1 due soon · 1 not updated")
        #expect(watch.of(.behind)[0].question == AskAbout.Item(companyId: "c1", draft: "The goal \"Calls\" is behind plan. Tell me why, and the two or three things that would bring it back."))
    }

    @Test func aGoalThatIsFineOrOverIsLeftOut() throws {
        let watch = try watch([
            #"{"id":"done","title":"A","status":"achieved","targetDate":"2026-01-01"}"#,
            #"{"id":"draft","title":"B","status":"draft","targetDate":"2026-01-01"}"#,
            #"{"id":"green","title":"C","status":"active","targetDate":"2027-06-01","updatedAt":"2026-12-20T09:00:00.000Z","kpiStatus":{"status":"green","reason":"on_track"}}"#,
            // An old goal with a number from this week is not quiet; nor is a vision, which stands as it is.
            #"{"id":"read","title":"D","status":"active","createdAt":"2026-01-01T09:00:00.000Z","latestReading":{"id":"r","value":3,"createdAt":"2026-12-28T09:00:00.000Z"}}"#,
            #"{"id":"vision","title":"E","status":"active","kind":"vision","createdAt":"2026-01-01T09:00:00.000Z"}"#,
            // From a server that says nothing about when.
            #"{"id":"bare","title":"F","status":"active"}"#,
        ].joined(separator: ","))
        #expect(watch.rows.isEmpty && !watch.isOff)
        #expect(watch.summary(quiet: true) == nil)
        #expect(GoalWatch([]).isOff)
    }

    /// The server turns an old number amber; what the goal needs is a new one, not a rescue.
    @Test func anOldNumberAsksForANewOne() throws {
        let row = try #require(try watch(#"{"id":"k","title":"Leads","status":"active","kind":"kpi","kpiStatus":{"status":"amber","reason":"no_current_reading","gapPercent":40,"latestDate":"2026-11-03"}}"#).rows.first)
        #expect(row.kind == .quiet)
        #expect(row.reason == "No new number since \(WSDay.label("2026-11-03")!)")
    }

    @Test func aRefusalIsNotAFailure() async {
        func model(_ reply: FakeTransport.Reply) -> GoalWatchModel {
            let transport = FakeTransport()
            transport.on("/api/companies/c1/goals", reply)
            return GoalWatchModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        }
        let refused = model(.init(status: 403, body: #"{"error":"no"}"#))
        await refused.load()
        #expect(refused.summary == nil)
        let offline = model(.init(error: URLError(.notConnectedToInternet)))
        await offline.load()
        #expect(offline.summary == "Could not check your goals")
    }

    /// In the sample a goal nobody touched is quiet until somebody checks in, or changes its number.
    @Test func aCheckInTakesAGoalOffTheList() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = try #require(try await client.companies().first)
        func quiet() async throws -> [String] { GoalWatch([(company, try await client.wsGoals(companyId: company.id))]).of(.quiet).map(\.id) }
        #expect(try await quiet() == ["g2"])
        try await client.checkIn(on: "g2", "All answered this week.", blockers: [])
        #expect(try await quiet().isEmpty)
    }

    /// Settled from the list, each with a way back.
    /// Something late counts on from today, something still to come from the date it has.
    @Test func aNewDateIsNeverEarlierThanTheOldOne() throws {
        let now = try #require(TaskEditSheet.date("2027-01-01"))
        #expect(WSDay.near(now: now, due: "2026-12-20").map(\.day) == ["2027-01-08", "2027-01-15", "2027-01-31"])
        let ahead = WSDay.near(now: now, due: "2027-01-12")
        #expect(ahead.map(\.day) == ["2027-01-19", "2027-01-26", "2027-02-11"])
        #expect(ahead.first?.label == "A week later")
        // A task can be due today or tomorrow, but not on the day it has already.
        #expect(WSDay.near(now: now, due: "2027-01-02", soon: true).map(\.day) == ["2027-01-01", "2027-01-09", "2027-01-16", "2027-02-01"])
    }

    @Test func aLateGoalIsAchievedOrGetsANewDate() async throws {
        let transport = FakeTransport()
        func goals(_ body: String) -> FakeTransport.Reply { .init(body: "[\(body)]") }
        let active = #"{"id":"g","title":"Renew","status":"active","targetDate":"2026-01-10","progress":{"percent":100}}"#
        let over = active.replacing("active", with: "achieved"), moved = active.replacing("2026-01-10", with: "2099-01-10")
        transport.on("GET /api/companies/c1/goals", goals(active), goals(over), goals(active), goals(moved))
        transport.on("PATCH /api/goals/g", .init(body: over), .init(body: active), .init(body: moved), .init(status: 403, body: #"{"error":"Viewers cannot change goals"}"#))
        let model = GoalWatchModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        func rows() -> [GoalWatch.Row] { if case let .loaded(watch) = model.state { watch.rows } else { [] } }
        await model.load()
        let row = try #require(rows().first)
        #expect(row.isReached)

        await model.markAchieved(row.goal, of: row.company)
        #expect(model.goodMoment?.detail == "Renew")
        #expect(rows().isEmpty)
        #expect(model.lastChange == .init(id: "g", said: "Achieved: Renew", undo: ["status": .string("active")]))
        await model.undo()
        #expect(rows().count == 1 && model.lastChange == nil && model.goodMoment == nil)

        await model.move(row.goal, to: "2099-01-10")
        #expect(rows().isEmpty)
        #expect(model.lastChange?.undo == ["targetDate": .string("2026-01-10")])

        // Refused: the way back stays, and the page says why.
        await model.undo()
        #expect(model.lastChange != nil)
        #expect(model.actionError != nil)
    }
}
