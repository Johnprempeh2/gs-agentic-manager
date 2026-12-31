import Foundation
import Testing
@testable import GSAM

/// "Your 2026": the server's year in the week's story.
@MainActor
struct YearRecapTests {
    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private func date(_ text: String) -> Date { ISO8601.parse(text)! }

    /// As `weeklyReportService(db).buildYear` answers.
    private func report(_ finished: Int = 730, decisions: Int = 3, deals: String = #"{"won":2,"lost":1,"wonValueByCurrency":[{"currency":"GBP","value":1200},{"currency":"EUR","value":300}]}"#) -> String {
        #"""
        {"companyId":"c1","year":2026,"finished":\#(finished),"finishedByMonth":[0,0,0,0,0,0,0,0,0,\#(finished),0,0],"busiestDay":{"date":"2026-10-14","finished":47},
         "agents":[{"agentId":"ag1","name":"Everest","finished":\#(finished - 1)},{"agentId":"ag2","name":"Mica","finished":1}],
         "decisions":{"count":\#(decisions),"medianSeconds":\#(decisions > 0 ? "120" : "null"),"fastestSeconds":\#(decisions > 0 ? "60" : "null")},"deals":\#(deals),"spentCents":684250}
        """#
    }

    private func decode(_ text: String) throws -> YearReport { try JSONDecoder().decode(YearReport.self, from: Data(text.utf8)) }

    @Test func itLooksBackFromMidDecemberThroughJanuary() {
        func year(_ text: String) -> Int? { YearRecap.year(now: date(text), calendar: calendar) }
        #expect(year("2026-12-14T23:00:00Z") == nil)
        #expect(year("2026-12-15T00:00:00Z") == 2026)
        #expect(year("2026-12-31T23:59:00Z") == 2026)
        #expect(year("2027-01-31T23:00:00Z") == 2026, "in January it is last year")
        #expect(year("2027-02-01T00:00:00Z") == nil)
    }

    @Test func aYearFillsTheWeeksCards() throws {
        let now = date("2026-12-31T14:00:00Z")
        let stats = try #require(YearRecap.stats([try decode(report())], company: "Acme", now: now, calendar: calendar))
        #expect(stats.title == "Your 2026")
        #expect(stats.planMessage == "Let's plan 2027")
        #expect(WeekRecap.cards(for: stats) == [.intro, .shipped, .months, .team, .decisions, .deals, .spend, .next])
        #expect(stats.year?.perDay == 2)
        func say(_ card: RecapCard) -> String { WeekRecap.spoken(card, stats, calendar: calendar, locale: Locale(identifier: "en_GB")) }
        #expect(say(.intro) == "Your 2026 at Acme.")
        #expect(say(.shipped) == "Your agents finished 730 tasks in 2026. About 2 a day. The busiest day was 14 October, with 47.")
        #expect(say(.months) == "October was the biggest month. Tasks finished: October 730.")
        #expect(say(.team) == "Everest was busiest, with 729 tasks finished. Then Mica with 1.")
        #expect(say(.decisions) == "You made 3 decisions. Your median answer time was 2 minutes. The fastest was 1 minute.")
        #expect(say(.deals) == "Deals and clients: 2 won, worth £1,200 + €300, 1 lost.")
        #expect(say(.spend) == "Your agents spent \(Money.dollars(684_250)) in 2026.")
        #expect(say(.next).hasPrefix("Ready for 2027?"))
        // In January the year is over: it ends on its last day.
        #expect(try #require(YearRecap.stats([try decode(report())], company: "Acme", now: date("2027-01-20T09:00:00Z"), calendar: calendar)).end == date("2026-12-31T00:00:00Z"))
    }

    @Test func anEmptyYearIsNotShownAndEmptyCardsAreLeftOut() throws {
        let now = date("2026-12-31T14:00:00Z")
        #expect(YearRecap.stats([try decode(report(0))], company: "Acme", now: now, calendar: calendar) == nil)
        let quiet = try #require(YearRecap.stats([try decode(report(5, decisions: 0, deals: "null"))], company: "Acme", now: now, calendar: calendar))
        #expect(WeekRecap.cards(for: quiet) == [.intro, .shipped, .months, .team, .spend, .next])
        #expect(quiet.year?.perDay == nil)
    }

    @Test func severalCompaniesAddUpWithoutInventingAMiddle() throws {
        let both = try [decode(report()), decode(report(20))]
        let stats = try #require(YearRecap.stats(both, company: "Acme and Beacon", now: date("2026-12-31T14:00:00Z"), calendar: calendar))
        #expect(stats.shipped == 750)
        #expect(stats.year?.months[9] == 750)
        #expect(stats.year?.wonMoney == "£2,400 + €600")
        #expect(stats.medianAnswer == nil)
        #expect(stats.fastestAnswer == 60)
        #expect(stats.year?.busiestDay == nil)
    }

    @Test func anOlderServerShowsNoRowAndTheYearIsAskedForOnce() async {
        let transport = FakeTransport()
        transport.on("/agents", .init(body: "[]"))
        transport.on("/year-report", .init(status: 404, body: "{}"), .init(body: report()))
        // The session's clock is the phone's, so outside December and January there is nothing to ask for.
        guard YearRecap.year(now: .now, calendar: .current) != nil else { return }
        let model = YearRecapModel(session: TaskThreadsTests.session(transport))
        await model.load()
        #expect(model.stats == nil)
        await model.load()
        #expect(model.stats?.title == "Your 2026")
        let asked = transport.sent.count
        if YearRecap.year(now: .now, calendar: .current) == 2026 { await model.load(); #expect(transport.sent.count == asked) }
    }

    @Test func theSampleCompanyHasAYear() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let year = try await client.yearReport(companyId: "harbour", year: 2026)
        #expect(year.finished == year.finishedByMonth.reduce(0, +) && year.finished == year.agents.map(\.finished).reduce(0, +))
        #expect(year.agents.first?.name == "Iris")
        #expect(year.deals?.wonValueByCurrency.text?.hasPrefix("£") == true)
    }
}
