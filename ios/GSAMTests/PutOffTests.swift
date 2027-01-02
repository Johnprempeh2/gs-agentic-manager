import Foundation
import Testing
@testable import GSAM

/// Not now pauses a task: until when, where it waits, and the way back.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct PutOffTests {
    let transport = FakeTransport()

    private var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    private static func action(path: String) throws -> DecisionCardAction {
        try GSAMClient.decoder.decode(DecisionCardAction.self, from: Data("""
        {"id":"not_now","label":"Not now","description":"d","type":"request",
         "requests":[{"method":"POST","path":"\(path)","body":{"returnAt":null}}]}
        """.utf8))
    }

    private static func paused(until: String = "null") -> String {
        """
        {"id":"i1","companyId":"c1","identifier":"GRE-1","title":"Ship it","status":"backlog","updatedAt":"2026-12-30T07:00:00.000Z",
         "tabledAt":"2026-12-30T07:00:00.000Z","tabledUntil":\(until)}
        """
    }

    /// Nine o'clock on the day, across the change to summer time too.
    @Test func itComesBackAtNineOnItsDay() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "Europe/London"))
        let evening = try Date("2027-03-27T22:30:00Z", strategy: .iso8601)
        #expect(PutOff.tomorrow.day(from: evening, calendar: calendar) == (try Date("2027-03-28T08:00:00Z", strategy: .iso8601)))
        #expect(PutOff.inAWeek.day(from: evening, calendar: calendar) == (try Date("2027-04-03T08:00:00Z", strategy: .iso8601)))
        #expect(PutOff.untilBack.day(from: evening, calendar: calendar) == nil)
        // Any other day is from tomorrow, and the server takes the last one too.
        let days = PutOff.days(from: evening, calendar: calendar)
        #expect(calendar.isDate(days.lowerBound, inSameDayAs: try Date("2027-03-28T12:00:00Z", strategy: .iso8601)))
        #expect(days.upperBound.timeIntervalSince(evening) < 5 * 366 * 24 * 60 * 60)
    }

    @Test func theDayGoesWithTheRequest() async throws {
        let action = try Self.action(path: "/issues/i1/table")
        #expect(action.asksUntilWhen)
        let day = try Date("2027-01-06T09:00:00Z", strategy: .iso8601)
        transport.on("POST /api/issues/i1/table", json: Self.paused())
        try await session.client.run(action.until(day))
        try await session.client.run(action.until(day).until(nil))
        let sent = try transport.sent.map { try #require(try JSONSerialization.jsonObject(with: $0.httpBody ?? Data()) as? [String: Any]) }
        #expect(sent.first?["returnAt"] as? String == "2027-01-06T09:00:00Z")
        #expect(sent.last?["returnAt"] is NSNull)

        // An older server hides the card and takes no day: one tap, nothing added.
        let old = try Self.action(path: "/issues/i1/snooze")
        #expect(!old.asksUntilWhen && old.until(day) == old)
    }

    @Test func aTaskComesBackAndAFailureSaysWhy() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([]))
        transport.on("GET /api/companies/c1/tabled-issues",
                     .init(body: "[\(Self.paused(until: #""2027-01-06T09:00:00.000Z""#))]"), .init(error: URLError(.notConnectedToInternet)))
        transport.on("POST /api/issues/i1/bring-back", .init(status: 500, body: "{}"), .init(status: 409, body: #"{"error":"Issue is not tabled"}"#))
        transport.on("GET /api/issues/i1", json: TaskBoardTests.task("i1", status: "todo", at: "2026-12-15T10:00:00.000Z"))
        let model = DecisionsModel(session: session)
        await model.loadPutOff()
        // One failed read keeps what is there.
        await model.loadPutOff()
        let row = try #require(model.putOff.first)
        #expect(PutOff.label(until: row.task.tabledUntil) != PutOff.label(until: nil))

        #expect(await !model.bringBack(row))
        #expect(model.putOff.count == 1 && model.actionError?.hasPrefix("Ship it did not come back.") == true)
        model.actionError = nil
        // Someone else brought it back meanwhile: that is what was asked for.
        #expect(await model.bringBack(row))
        #expect(model.putOff.isEmpty && model.actionError == nil && model.working.isEmpty)
    }

    /// The whole way round, in the sample company.
    @Test func theSampleCompanyPutsOffAndBringsBack() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let card = try #require(try await client.decisionsFeed(companyId: "harbour").cards.first { $0.kind == "question" })
        let notNow = try #require(card.notNowAction)
        #expect(notNow.asksUntilWhen)
        let before = try await client.task(id: "t42").status
        // The list opens a task by its number.
        let number = try #require(try await client.task(id: "t42").identifier)
        #expect(try await client.task(id: number).id == "t42")
        try await client.run(notNow.until(PutOff.tomorrow.day()))
        #expect(try await client.decisionsFeed(companyId: "harbour").cards.count == 2)
        let paused = try #require(try await client.putOffTasks(companyId: "harbour").first)
        #expect(paused.id == "t42" && paused.status == "backlog" && paused.tabledUntil == PutOff.tomorrow.day())

        // Paused again, it only changes the day.
        #expect(try await client.putOff(taskId: "t42", until: PutOff.inAWeek.day()).tabledUntil == PutOff.inAWeek.day())
        #expect(try await client.putOff(taskId: "t42", until: nil).tabledUntil == nil)

        #expect(try await client.bringBack(taskId: "t42").status == before)
        #expect(try await client.putOffTasks(companyId: "harbour").isEmpty)
        #expect(try await client.decisionsFeed(companyId: "harbour").cards.count == 3)
    }
}
