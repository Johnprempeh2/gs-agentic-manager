import Foundation
import Testing
@testable import GSAM

@Suite struct WeekRecapTests {
    func calendar(_ zone: String = "UTC") -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        calendar.firstWeekday = 2 // Monday, as in the UK
        return calendar
    }

    func date(_ text: String) -> Date { ISO8601.parse(text)! }

    /// Thursday 17 December 2026, 15:00 UTC.
    var now: Date { date("2026-12-17T15:00:00Z") }

    func task(_ id: String, _ title: String = "Task", status: String = "done", agent: String? = "ag1",
              priority: String = "medium", completed: String? = nil, due: String? = nil) -> TaskItem {
        let at = completed.map(date) ?? now
        return TaskItem(
            id: id, companyId: "c1", identifier: nil, title: title, description: nil, status: status, priority: priority,
            assigneeAgentId: agent, assigneeUserId: nil, executionRunId: nil, updatedAt: at, lastActivityAt: nil,
            isUnreadForMe: nil, completedAt: completed.map(date), dueDate: due
        )
    }

    func agent(_ id: String, _ name: String, budget: Int? = nil, spent: Int? = nil) -> Agent {
        Agent(id: id, name: name, title: nil, role: nil, status: "idle", reportsTo: nil, budgetMonthlyCents: budget, spentMonthlyCents: spent)
    }

    func decision(_ wait: TimeInterval, answered: String = "2026-12-16T10:00:00Z") -> WeekDecision {
        WeekDecision(askedAt: date(answered).addingTimeInterval(-wait), answeredAt: date(answered))
    }

    var team: [Agent] { [agent("ag1", "Everest", budget: 50_000, spent: 20_000), agent("ag2", "Mica", budget: 30_000, spent: 10_000), agent("ag3", "Ridge")] }

    /// The plan page: agents' finished work in the last 30 days, each task once.
    @Test func thePlanCountsAMonthOfAgentWork() throws {
        let tasks = [
            task("t1", completed: "2026-12-16T10:00:00Z"), task("t1", completed: "2026-12-16T10:00:00Z"),
            task("t2", agent: "ag2", completed: "2026-11-18T10:00:00Z"), task("t3", agent: "ag2", completed: "2026-12-01T10:00:00Z"),
            task("old", completed: "2026-11-16T10:00:00Z"), task("person", agent: nil, completed: "2026-12-16T10:00:00Z"),
            task("gone", agent: "deleted", completed: "2026-12-16T10:00:00Z"), task("open", status: "todo"),
        ]
        let work = try #require(PlanWork(tasks: tasks, agents: team, now: now))
        #expect(work.finished == 4)
        #expect(work.agents.map(\.name) == ["Mica", "An agent since removed", "Everest"])
        #expect(work.agents.first?.tasks.map(\.id) == ["t3", "t2"])
        #expect(work.summary(company: "Acme") == """
        Acme: what our GSAM agents did in the last 30 days

        Tasks finished: 4
        - Mica: 2
        - An agent since removed: 1
        - Everest: 1
        """)
        #expect(!work.isAtLeast)
        #expect(PlanWork(tasks: [task("person", agent: nil)], agents: team, now: now) == nil)
        let many = (0 ..< 500).map { task("m\($0)") }
        #expect(try #require(PlanWork(tasks: many, agents: team, now: now)).isAtLeast)
    }

    // MARK: Stats

    @Test func anEmptyWeekHasNothingToShow() {
        let stats = WeekRecap.stats(WeekInput(), now: now, calendar: calendar())
        #expect(stats.shipped == 0)
        #expect(stats.topTitles.isEmpty)
        #expect(stats.team.isEmpty)
        #expect(stats.busiest == nil)
        #expect(stats.decisions == 0)
        #expect(stats.medianAnswer == nil)
        #expect(stats.fastestAnswer == nil)
        #expect(stats.deals == nil)
        #expect(stats.budgetShare == nil)
        #expect(stats.dueNextWeek.isEmpty)
        #expect(stats.start == date("2026-12-11T00:00:00Z"))
        #expect(stats.isQuiet)
        #expect(WeekRecap.cards(for: stats) == [.intro, .spend, .next], "no cards of zeros")
        #expect(WeekRecap.spoken(.intro, stats).hasSuffix(WeekRecap.quiet))
    }

    @Test func theWeekIsNamedAfterTheCustomersOwnCompanies() {
        #expect(WeekRecap.place(["Acme"]) == "Acme")
        #expect(WeekRecap.place(["Acme", "Beacon"]) == "Acme and Beacon")
        #expect(WeekRecap.place(["Acme", "Beacon", "Cove"]) == "your 3 companies")
    }

    @Test func aBusyWeekCountsShipsAndRanksTheTeam() {
        let input = WeekInput(
            finished: [
                task("t1", "Old work", completed: "2026-12-09T12:00:00Z"), // before the week
                task("t2", "Header", agent: "ag2", priority: "low", completed: "2026-12-16T09:00:00Z"),
                task("t3", "Release", agent: "ag1", priority: "critical", completed: "2026-12-12T09:00:00Z"),
                task("t4", "Portal", agent: "ag2", completed: "2026-12-17T08:00:00Z"),
                task("t5", "Invite", agent: "ag2", completed: "2026-12-14T08:00:00Z"),
                task("t6", "Backups", agent: "ag3", priority: "high", completed: "2026-12-13T08:00:00Z"),
                task("t6", "Backups", agent: "ag3", priority: "high", completed: "2026-12-13T08:00:00Z"), // twice
                task("t7", "Reopened", status: "in_progress", completed: "2026-12-15T08:00:00Z"),
                task("t8", "Unknown agent", agent: "ag9", completed: "2026-12-15T08:00:00Z"),
            ],
            agents: team
        )
        let stats = WeekRecap.stats(input, now: now, calendar: calendar())
        #expect(stats.shipped == 6)
        // Priority first, then newest.
        #expect(stats.topTitles == ["Release", "Backups", "Portal"])
        #expect(stats.team.map(\.name) == ["Mica", "Everest", "Ridge"])
        #expect(stats.team.map(\.finished) == [3, 1, 1])
        #expect(stats.busiest?.name == "Mica")
        #expect(stats.spentMonthCents == 30_000)
        #expect(stats.budgetMonthCents == 80_000)
        #expect(stats.budgetShare == 0.375)
    }

    @Test func tiesGoByName() {
        let input = WeekInput(
            finished: [task("a", agent: "ag3", completed: "2026-12-16T09:00:00Z"), task("b", agent: "ag2", completed: "2026-12-16T09:00:00Z")],
            agents: team
        )
        #expect(WeekRecap.stats(input, now: now, calendar: calendar()).team.map(\.name) == ["Mica", "Ridge"])
    }

    @Test func decisionsHaveAMedianAndAFastest() {
        let odd = WeekInput(decisions: [decision(600), decision(60), decision(7_200), decision(30, answered: "2026-12-01T10:00:00Z")])
        let stats = WeekRecap.stats(odd, now: now, calendar: calendar())
        #expect(stats.decisions == 3)
        #expect(stats.medianAnswer == 600)
        #expect(stats.fastestAnswer == 60)

        let even = WeekInput(decisions: [decision(600), decision(60), decision(7_200), decision(1_200)])
        #expect(WeekRecap.stats(even, now: now, calendar: calendar()).medianAnswer == 900)
        #expect(WeekRecap.median([]) == nil)
    }

    @Test func theWeekStartsAtMidnightInThePhonesTimeZone() {
        // 02:00 UTC on Friday 11 December is still Thursday evening in New York.
        let edge = WeekInput(finished: [task("t1", completed: "2026-12-11T02:00:00Z")], agents: team)
        #expect(WeekRecap.stats(edge, now: now, calendar: calendar("UTC")).shipped == 1)
        #expect(WeekRecap.stats(edge, now: now, calendar: calendar("America/New_York")).shipped == 0)

        // 23:30 UTC on Thursday 10 December is already Friday in Berlin.
        let east = WeekInput(finished: [task("t2", completed: "2026-12-10T23:30:00Z")], agents: team)
        #expect(WeekRecap.stats(east, now: now, calendar: calendar("UTC")).shipped == 0)
        #expect(WeekRecap.stats(east, now: now, calendar: calendar("Europe/Berlin")).shipped == 1)
    }

    @Test func nextWeekIsTheNextCalendarWeek() {
        let input = WeekInput(upcoming: [
            task("d1", "Tomorrow", status: "todo", due: "2026-12-18"),
            task("d2", "Wednesday", status: "todo", due: "2026-12-23"),
            task("d3", "Monday", status: "in_progress", due: "2026-12-21"),
            task("d4", "Sunday", status: "todo", due: "2026-12-27"),
            task("d5", "The Monday after", status: "todo", due: "2026-12-28"),
            task("d6", "Done already", status: "done", due: "2026-12-22"),
        ], waitingOnYou: 2)
        let stats = WeekRecap.stats(input, now: now, calendar: calendar())
        #expect(stats.dueNextWeek.map(\.title) == ["Monday", "Wednesday", "Sunday"])
        #expect(stats.waitingOnYou == 2)
        #expect(WeekRecap.isoDay(now, calendar: calendar("Pacific/Kiritimati")) == "2026-12-18")
    }

    @Test func theRecapLeadsTodayFromFridayAfternoon() {
        let utc = calendar()
        #expect(!WeekRecap.isRecapTime(date("2026-12-17T20:00:00Z"), calendar: utc)) // Thursday
        #expect(!WeekRecap.isRecapTime(date("2026-12-18T14:59:00Z"), calendar: utc)) // Friday morning
        #expect(WeekRecap.isRecapTime(date("2026-12-18T15:00:00Z"), calendar: utc))
        #expect(WeekRecap.isRecapTime(date("2026-12-19T09:00:00Z"), calendar: utc)) // Saturday
        #expect(WeekRecap.isRecapTime(date("2026-12-20T23:00:00Z"), calendar: utc)) // Sunday
        #expect(!WeekRecap.isRecapTime(date("2026-12-21T09:00:00Z"), calendar: utc)) // Monday
    }

    // MARK: Cards

    @Test func theDealsCardShowsOnlyWithPipelines() {
        let done = [task("t1", completed: "2026-12-16T09:00:00Z")]
        let without = WeekRecap.stats(WeekInput(finished: done, agents: team, decisions: [decision(60)], deals: WeekDeals(won: 2)), now: now, calendar: calendar())
        #expect(WeekRecap.cards(for: without) == [.intro, .shipped, .team, .decisions, .spend, .next])

        let with = WeekRecap.stats(WeekInput(finished: done, agents: team, decisions: [decision(60)], pipelines: 1), now: now, calendar: calendar())
        #expect(WeekRecap.cards(for: with) == [.intro, .shipped, .team, .decisions, .deals, .spend, .next])
        #expect(with.deals == WeekDeals())
    }

    // MARK: Deep link

    @Test func weekDeepLinkRoundTrips() {
        #expect(DeepLink(url: URL(string: "gsam://week")!) == .week)
        #expect(DeepLink.week.url.absoluteString == "gsam://week")
        #expect(DeepLink(url: DeepLink.week.url) == .week)
    }

    // MARK: VoiceOver

    @Test func eachCardReadsAsOneSummary() {
        let input = WeekInput(
            company: "Greatstone International",
            finished: [
                task("t1", "Release", agent: "ag1", priority: "critical", completed: "2026-12-12T09:00:00Z"),
                task("t2", "Header", agent: "ag2", completed: "2026-12-16T09:00:00Z"),
                task("t3", "Portal", agent: "ag2", completed: "2026-12-17T08:00:00Z"),
            ],
            agents: team,
            decisions: [decision(180), decision(2_400), decision(7_200)],
            pipelines: 1,
            deals: WeekDeals(won: 2, lost: 1, moved: 7, open: 6),
            weekSpentCents: 9_640,
            upcoming: [task("d1", "Run Innovation Day", status: "todo", due: "2026-12-22")],
            waitingOnYou: 1
        )
        var unchecked = input
        unchecked.waitingOnYou = nil
        #expect(!WeekRecap.spoken(.next, WeekRecap.stats(unchecked, now: now, calendar: calendar()), calendar: calendar()).contains("waits on you"))
        let stats = WeekRecap.stats(input, now: now, calendar: calendar())
        func say(_ card: RecapCard) -> String { WeekRecap.spoken(card, stats, calendar: calendar(), locale: Locale(identifier: "en_GB")) }

        #expect(say(.intro) == "Your week at Greatstone International, 11 December to 17 December.")
        #expect(say(.shipped) == "Your agents finished 3 tasks this week. Top: Release, Portal and Header.")
        #expect(say(.team) == "Mica was busiest, with 2 tasks finished. Then Everest with 1.")
        #expect(say(.decisions) == "You made 3 decisions. Your median answer time was 40 minutes, and the fastest was 3 minutes.")
        #expect(say(.deals) == "Deals and clients: 2 won, 1 lost, 7 moved stage. 6 deals open.")
        #expect(say(.spend) == "Your agents spent $300 of a $800 budget this month, 38 percent. $96 of it this week.")
        #expect(say(.next) == "1 task is due next week: Run Innovation Day. 1 decision waits on you.")
    }

    @Test func emptyCardsStillSaySomething() {
        let stats = WeekRecap.stats(WeekInput(), now: now, calendar: calendar())
        #expect(WeekRecap.spoken(.shipped, stats) == "No tasks finished this week yet.")
        #expect(WeekRecap.spoken(.team, stats) == "No agent finished a task this week yet.")
        #expect(WeekRecap.spoken(.decisions, stats) == "You made no decisions this week.")
        #expect(WeekRecap.spoken(.spend, stats) == "Your agents spent $0 this month. No budget is set.")
        #expect(WeekRecap.spoken(.next, stats) == "Nothing is due next week. Nothing waits on you.")
    }

    @Test func durationsReadNaturally() {
        #expect(WeekRecap.duration(20) == "under a minute")
        #expect(WeekRecap.duration(60) == "1 minute")
        #expect(WeekRecap.duration(45 * 60) == "45 minutes")
        #expect(WeekRecap.duration(3 * 3_600) == "3 hours")
        #expect(WeekRecap.duration(3 * 86_400) == "3 days")
    }
}
