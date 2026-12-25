import Foundation
import Testing
import UserNotifications
@testable import GSAM

/// Keeps pending requests by identifier, as iOS does (adding an id replaces it).
final class FakeRhythmCenter: RhythmNotificationCenter, @unchecked Sendable {
    var pending: [String: UNNotificationRequest] = [:]
    var adds = 0

    func add(_ request: UNNotificationRequest) async throws {
        adds += 1
        pending[request.identifier] = request
    }

    func removePendingNotificationRequests(withIdentifiers identifiers: [String]) {
        for id in identifiers { pending[id] = nil }
    }
}

@Suite struct DailyRhythmTests {
    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    /// Monday 14 December 2026, 07:00 UTC.
    static let monday7am = calendar.date(from: DateComponents(year: 2026, month: 12, day: 14, hour: 7))!

    static func defaults(morning: Bool = false, evening: Bool = false, eveningMinutes: Int? = nil) -> UserDefaults {
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        defaults.set(morning, forKey: DailyRhythm.Slot.morning.onKey)
        defaults.set(evening, forKey: DailyRhythm.Slot.evening.onKey)
        if let eveningMinutes { defaults.set(eveningMinutes, forKey: DailyRhythm.Slot.evening.minutesKey) }
        return defaults
    }

    // MARK: Schedule

    @Test func morningIsEveryWeekdayAtEightByDefault() throws {
        let requests = DailyRhythm.requests(
            morning: DailyRhythm.setting(.morning, defaults: Self.defaults(morning: true)),
            evening: DailyRhythm.setting(.evening, defaults: Self.defaults()),
            counts: nil, now: Self.monday7am, calendar: Self.calendar
        )
        #expect(requests.map(\.identifier) == (2 ... 6).map { "gsam.rhythm.morning.\($0)" })
        for (request, weekday) in zip(requests, 2 ... 6) {
            let trigger = try #require(request.trigger as? UNCalendarNotificationTrigger)
            #expect(trigger.repeats)
            #expect(trigger.dateComponents.weekday == weekday)
            #expect(trigger.dateComponents.hour == 8)
            #expect(trigger.dateComponents.minute == 0)
            #expect(request.content.title == "Your briefing is ready")
            #expect(request.content.body == "Tap to hear your day")
            #expect(request.content.threadIdentifier == "gsam.rhythm")
            #expect(request.content.userInfo["link"] as? String == "gsam://briefing")
        }
    }

    @Test func eveningKeepsItsPickedTimeAndOpensToday() throws {
        let requests = DailyRhythm.requests(
            morning: .init(on: false, minutes: 480), evening: .init(on: true, minutes: 18 * 60 + 30),
            counts: nil, now: Self.monday7am, calendar: Self.calendar
        )
        #expect(requests.count == 5)
        #expect(requests.allSatisfy { $0.identifier.hasPrefix("gsam.rhythm.evening.") })
        let trigger = try #require(requests.first?.trigger as? UNCalendarNotificationTrigger)
        #expect(trigger.dateComponents.hour == 18)
        #expect(trigger.dateComponents.minute == 30)
        #expect(requests.first?.content.userInfo["link"] as? String == "gsam://today")
        // Apart from server pushes: own ids and thread.
        #expect(requests.allSatisfy { $0.content.threadIdentifier != "decisions" })
    }

    @Test func reschedulingNeverDuplicatesAndOffRemoves() async {
        let center = FakeRhythmCenter()
        let both = Self.defaults(morning: true, evening: true)
        await DailyRhythm.reschedule(center: center, defaults: both, now: Self.monday7am, calendar: Self.calendar)
        await DailyRhythm.reschedule(center: center, defaults: both, now: Self.monday7am, calendar: Self.calendar)
        #expect(center.pending.count == 10)
        #expect(Set(center.pending.keys) == Set(DailyRhythm.allIdentifiers))

        // Evening off: its five go, the morning stays.
        await DailyRhythm.reschedule(center: center, defaults: Self.defaults(morning: true), now: Self.monday7am, calendar: Self.calendar)
        #expect(Set(center.pending.keys) == Set((2 ... 6).map { "gsam.rhythm.morning.\($0)" }))

        // Both off: nothing left.
        await DailyRhythm.reschedule(center: center, defaults: Self.defaults(), now: Self.monday7am, calendar: Self.calendar)
        #expect(center.pending.isEmpty)
    }

    @Test func reschedulingLeavesOtherNotificationsAlone() async {
        let center = FakeRhythmCenter()
        let other = UNNotificationRequest(identifier: "card-1", content: UNMutableNotificationContent(), trigger: nil)
        try? await center.add(other)
        await DailyRhythm.reschedule(center: center, defaults: Self.defaults(), now: Self.monday7am, calendar: Self.calendar)
        #expect(center.pending.keys.sorted() == ["card-1"])
    }

    @Test func onlyAlertsWithFreshCountsGetTheTeaser() {
        let counts = DailyRhythm.Counts(decisions: 3, working: 2, late: 1, at: Self.monday7am)
        let requests = DailyRhythm.requests(
            morning: .init(on: true, minutes: 480), evening: .init(on: false, minutes: 0),
            counts: counts, now: Self.monday7am, calendar: Self.calendar
        )
        // Monday 08:00 is an hour away; Tuesday's is more than a day after the counts.
        #expect(requests[0].content.body == "3 decisions wait, 2 agents working, 1 late task")
        #expect(requests[1].content.body == "Tap to hear your day")
    }

    @Test func rescheduleUsesTheSavedCounts() async {
        let center = FakeRhythmCenter()
        let defaults = Self.defaults(morning: true)
        DailyRhythm.save(.init(decisions: 1, at: Self.monday7am), defaults: defaults)
        await DailyRhythm.reschedule(center: center, defaults: defaults, now: Self.monday7am, calendar: Self.calendar)
        #expect(center.pending["gsam.rhythm.morning.2"]?.content.body == "1 decision waits")
    }

    // MARK: Teasers

    @Test func morningTeaser() {
        let at = Self.monday7am
        #expect(DailyRhythm.morningBody(nil) == "Tap to hear your day")
        #expect(DailyRhythm.morningBody(.init(at: at)) == "Nothing waits on you. Tap to hear your day")
        #expect(DailyRhythm.morningBody(.init(decisions: 1, working: 1, late: 1, at: at)) == "1 decision waits, 1 agent working, 1 late task")
        #expect(DailyRhythm.morningBody(.init(decisions: 3, working: 2, late: 4, at: at)) == "3 decisions wait, 2 agents working, 4 late tasks")
        #expect(DailyRhythm.morningBody(.init(decisions: 0, working: 2, late: 0, at: at)) == "2 agents working")
        #expect(DailyRhythm.morningBody(.init(decisions: 1, headline: "GPT-6 is here", at: at)) == "1 decision waits. In the news: GPT-6 is here")
        #expect(DailyRhythm.morningBody(.init(headline: "GPT-6 is here", at: at)) == "Nothing waits on you. In the news: GPT-6 is here")
    }

    @Test func eveningTeaser() {
        let at = Self.monday7am
        #expect(DailyRhythm.eveningBody(nil) == "Tap to see what got done today")
        #expect(DailyRhythm.eveningBody(.init(at: at)) == "Today: no tasks finished, no decisions waiting.")
        #expect(DailyRhythm.eveningBody(.init(decisions: 1, finished: 1, at: at)) == "Today: 1 task finished, 1 decision waiting.")
        #expect(DailyRhythm.eveningBody(.init(decisions: 2, finished: 5, at: at)) == "Today: 5 tasks finished, 2 decisions waiting.")
    }
}

@Suite struct AskAboutTests {
    @Test func referencesNameTheItem() throws {
        #expect(AskAbout.reference(.task, title: "Draft the January client newsletter", id: "GRE-4231")
            == "About GRE-4231 \"Draft the January client newsletter\": ")
        #expect(AskAbout.client(WSLink(
            company: Company(id: "c1", name: "Acme", issuePrefix: nil),
            item: try JSONDecoder().decode(WSOrganisation.self, from: Data(#"{"id":"o9","name":"Northwind","status":"client"}"#.utf8))
        )).draft.hasPrefix("Catch me up on the client \"Northwind\" before I speak to them"))
        #expect(AskAbout.reference(.task, title: "Tidy the inbox") == "About the task \"Tidy the inbox\": ")
        #expect(AskAbout.reference(.deliverable, title: "Q1 deck", id: "GRE-12") == "About the deliverable \"Q1 deck\" (GRE-12): ")
        #expect(AskAbout.reference(.deliverable, title: "Q1 deck") == "About the deliverable \"Q1 deck\": ")
        #expect(AskAbout.reference(.project, title: "Website relaunch") == "About the project \"Website relaunch\": ")
        #expect(AskAbout.reference(.goal, title: "Grow revenue 20%") == "About the goal \"Grow revenue 20%\": ")
        #expect(AskAbout.reference(.decision, title: "Ship the header", id: "GRE-7") == "About the decision \"Ship the header\" (GRE-7): ")
    }

    @Test func aDecisionCardUsesItsTitleAndTask() throws {
        let card = try DecisionAlertsTests.card("a")
        let decision = CompanyDecision(company: try Self.company(), card: card, agents: [])
        #expect(AskAbout.decision(decision) == .init(companyId: "c1", draft: "About the decision \"Ship a\": "))
    }

    static func company() throws -> Company {
        try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
    }
}
