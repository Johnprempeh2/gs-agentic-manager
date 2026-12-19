import Foundation
import Testing
@testable import GSAM

/// APP-23: the new tab bar, where links land, and the Calendar tab's maths and layers.
@Suite struct NavigationTests {
    @Test func tabsAreTodayMessagesDecisionsCalendarProjects() {
        #expect(HomeView.Tab.allCases.map(\.title) == ["Today", "Messages", "Decisions", "Calendar", "Projects"])
        #expect(HomeView.Tab.allCases.last == .projects)
    }

    @Test func tasksAndInboxLinksOpenMyTasksInProjects() {
        #expect(HomeView.route(.tasks, from: .today) == .init(tab: .projects, projects: .myTasks, tasks: .tasks))
        #expect(HomeView.route(DeepLink(url: URL(string: "gsam://tasks")!), from: .calendar).tasks == .tasks)
        // The Inbox tab is gone: its links open Updates.
        #expect(HomeView.route(.inbox, from: .messages) == .init(tab: .projects, projects: .myTasks, tasks: .updates))
        #expect(HomeView.route(DeepLink(url: URL(string: "gsam://inbox")!), from: .today).tasks == .updates)
        #expect(HomeView.route(.newTask, from: .today).projects == .myTasks)
    }

    @Test func otherLinksLandOnTheirTabs() {
        #expect(HomeView.route(.projects, from: .today) == .init(tab: .projects, projects: .projects))
        #expect(HomeView.route(.open("/GRE/projects/p1"), from: .today).tab == .projects)
        #expect(HomeView.route(.open("/GRE/issues/GRE-1"), from: .messages) == .init(tab: .messages))
        #expect(HomeView.route(.decision("d1"), from: .projects) == .init(tab: .needsYou))
        #expect(HomeView.route(.chat("i1"), from: .today) == .init(tab: .messages))
        #expect(HomeView.route(DeepLink(url: URL(string: "gsam://calendar")!), from: .today) == .init(tab: .calendar))
        #expect(DeepLink.calendar.url.absoluteString == "gsam://calendar")
        #expect(DeepLink(url: DeepLink.projects.url) == .projects)
    }
}

@Suite struct CalendarTests {
    static let london: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/London")!
        calendar.firstWeekday = 2
        calendar.locale = Locale(identifier: "en_GB")
        return calendar
    }()

    let calendar = CalendarTests.london
    func date(_ iso: String, _ hour: Int = 0, _ minute: Int = 0) -> Date {
        // Clock time that day (adding hours would drift on a daylight-saving day).
        calendar.date(bySettingHour: hour, minute: minute, second: 0, of: CalendarMath.day(iso, calendar: calendar)!)!
    }

    func meeting(_ id: String, _ start: Date, minutes: Double = 60, calendarId: String? = "work", declined: Bool = false) -> Meeting {
        Meeting(id: id, title: id, start: start, end: start.addingTimeInterval(minutes * 60), declined: declined, calendarId: calendarId)
    }

    let company = Company(id: "c1", name: "Greatstone", issuePrefix: "GRE")

    // MARK: Layers

    @Test func mergesPhoneEventsAndGSAMItemsAllDayFirst() {
        let gsam = CalendarLayers.entries([
            (company, GSAMCalendarItem(kind: "task", id: "t1", date: "2026-12-18", title: "Invoices", identifier: "GRE-1", status: "todo")),
            (company, GSAMCalendarItem(kind: "routine", id: "r1", date: "2026-12-18", title: "Brief", status: "active",
                                       times: ["07:30"], runCount: 1, timeZone: "Europe/London")),
        ], calendar: calendar)
        let events = [meeting("late", date("2026-12-18", 15)), meeting("early", date("2026-12-18", 9)), meeting("no", date("2026-12-18", 10), declined: true)]
        let merged = CalendarLayers.merge(events: events, gsam: gsam, hidden: [], showsGSAM: true)
        #expect(merged.map(\.title) == ["Invoices", "Brief", "early", "late"])
        #expect(merged[0].isAllDay && merged[0].kind == .task && merged[0].href == "/GRE/issues/GRE-1")
        #expect(merged[1].start == date("2026-12-18", 7, 30))
        // The GSAM layer can be turned off.
        #expect(CalendarLayers.merge(events: events, gsam: gsam, hidden: [], showsGSAM: false).map(\.title) == ["early", "late"])
    }

    @Test func routineTimesAreInTheirOwnTimeZoneAndBusyOnesCollapse() {
        let ny = GSAMCalendarItem(kind: "routine", id: "r", date: "2026-12-18", title: "Sweep", status: "active",
                                  times: ["09:00"], runCount: 1, timeZone: "America/New_York")
        #expect(CalendarLayers.entries([(company, ny)], calendar: calendar).first?.start == date("2026-12-18", 14))
        let hourly = GSAMCalendarItem(kind: "routine", id: "h", date: "2026-12-18", title: "Watch", status: "active",
                                      times: (0..<24).map { String(format: "%02d:00", $0) }, runCount: 24, timeZone: "Europe/London")
        let entries = CalendarLayers.entries([(company, hourly)], calendar: calendar)
        #expect(entries.count == 1 && entries[0].isAllDay && entries[0].title == "Watch · runs 24 times")
    }

    @Test func hiddenCalendarsAreLeftOut() {
        let events = [meeting("w", date("2026-12-18", 9)), meeting("p", date("2026-12-18", 10), calendarId: "personal"),
                      meeting("none", date("2026-12-18", 11), calendarId: nil)]
        #expect(CalendarLayers.merge(events: events, gsam: [], hidden: ["personal"], showsGSAM: true).map(\.title) == ["w", "none"])
        #expect(CalendarLayers.merge(events: events, gsam: [], hidden: ["personal", "work"], showsGSAM: true).map(\.title) == ["none"])
    }

    /// Home builds these models on every redraw. Writing settings in init
    /// redrew every @AppStorage view, which rebuilt Home: the "Signing in" hang.
    @Test @MainActor func makingModelsWritesNoSettings() {
        let defaults = UserDefaults(suiteName: "calendar-tests-\(UUID())")!
        defaults.set(["work"], forKey: CalendarModel.hiddenKey)
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 {
            _ = CalendarModel(source: FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
            _ = TasksModel(session: TaskBoardTests().session, defaults: defaults)
        }
        #expect(writes == 0)
        let model = CalendarModel(source: FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
        model.showsGSAM = false
        #expect(writes == 1)
    }

    @Test @MainActor func modelKeepsHiddenCalendarsAcrossLaunches() {
        let defaults = UserDefaults(suiteName: "calendar-tests-\(UUID())")!
        let model = CalendarModel(source: FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
        model.hidden.insert("personal")
        model.showsGSAM = false
        let again = CalendarModel(source: FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
        #expect(again.hidden == ["personal"] && again.showsGSAM == false)
    }

    // MARK: Date maths

    @Test func weekAndMonthGridAcrossMonthEdges() {
        // Wednesday 31 December 2025: its week runs into January.
        let week = CalendarMath.week(of: date("2025-12-31", 15), calendar: calendar)
        #expect(week.map { CalendarMath.iso($0, calendar: calendar) } ==
            ["2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"])
        // February 2027 starts on a Monday and has 28 days: exactly four rows.
        let feb = CalendarMath.monthGrid(for: date("2027-02-14"), calendar: calendar)
        #expect(feb.count == 28 && CalendarMath.iso(feb[0], calendar: calendar) == "2027-02-01")
        // March 2026 needs six rows (Sunday the 1st).
        let march = CalendarMath.monthGrid(for: date("2026-03-10"), calendar: calendar)
        #expect(march.count == 42 && CalendarMath.iso(march[0], calendar: calendar) == "2026-02-23")
        // A month on from 31 January is the end of February, not March.
        #expect(CalendarMath.iso(CalendarMath.step(date("2026-01-31"), mode: .month, by: 1, calendar: calendar), calendar: calendar) == "2026-02-28")
        #expect(CalendarMath.window(for: date("2026-12-31"), calendar: calendar).duration <= 61 * 86_400 + 3_600)
    }

    @Test func daylightSavingDaysStillStartAtMidnight() {
        // Clocks go forward on 29 March 2026 and back on 25 October 2026 in London.
        for iso in ["2026-03-29", "2026-10-25"] {
            let days = CalendarMath.week(of: date(iso, 12), calendar: calendar)
            #expect(Set(days).count == 7)
            #expect(days.allSatisfy { calendar.component(.hour, from: $0) == 0 })
            let next = CalendarMath.step(date(iso), mode: .day, by: 1, calendar: calendar)
            #expect(calendar.component(.hour, from: next) == 0 && calendar.isDate(next, inSameDayAs: date(iso).addingTimeInterval(30 * 3600)))
        }
        // An event late on the short day belongs to it, not the next.
        let late = CalendarLayers.merge(events: [meeting("late", date("2026-03-29", 23))], gsam: [], hidden: [], showsGSAM: true)
        #expect(CalendarMath.entries(late, on: date("2026-03-29"), calendar: calendar).count == 1)
        #expect(CalendarMath.entries(late, on: date("2026-03-30"), calendar: calendar).isEmpty)
    }

    @Test func overlappingEventsShareTheWidth() {
        let entries = CalendarLayers.merge(events: [
            meeting("a", date("2026-12-18", 9)), meeting("b", date("2026-12-18", 9, 30)), meeting("c", date("2026-12-18", 11)),
        ], gsam: [], hidden: [], showsGSAM: true)
        let slots = TimelineLayout.slots(entries)
        #expect(slots[entries[0].id] == .init(column: 0, columns: 2))
        #expect(slots[entries[1].id] == .init(column: 1, columns: 2))
        #expect(slots[entries[2].id] == .init(column: 0, columns: 1))
    }

    // MARK: Sharing with agents

    @Test func agentSharingIsOffByDefaultAndSendsNothing() {
        let defaults = UserDefaults(suiteName: "calendar-share-\(UUID())")!
        #expect(AgentCalendarSharing.isOn(defaults) == false)
        let events = [meeting("m", .now.addingTimeInterval(3600))]
        #expect(AgentCalendarSharing.payload(enabled: false, events: events, now: .now) == nil)
        // No server endpoint yet: even switched on, nothing is built to send.
        defaults.set(true, forKey: AgentCalendarSharing.key)
        #expect(AgentCalendarSharing.payload(enabled: AgentCalendarSharing.isOn(defaults), events: events, now: .now) == nil)
        #expect(AgentCalendarSharing.serverAccepts == false)
    }

    // MARK: Permission

    struct FakeSource: CalendarSource {
        var access: CalendarAccess
        var grants = true
        func requestAccess() async -> Bool { grants }
        func events(from: Date, to: Date) -> [Meeting] {
            [Meeting(id: "e", title: "e", start: from.addingTimeInterval(3600), end: from.addingTimeInterval(7200), calendarId: "work")]
        }
        func calendars() -> [DeviceCalendar] { [DeviceCalendar(id: "work", title: "Work", account: "Outlook", rgb: 0x0F6CBD)] }
    }

    @Test @MainActor func onlyFullAccessReadsEvents() {
        let defaults = UserDefaults(suiteName: "calendar-perm-\(UUID())")!
        for (access, permission) in [(CalendarAccess.notAsked, CalendarModel.Permission.notAsked), (.denied, .denied), (.writeOnly, .writeOnly)] {
            let model = CalendarModel(source: FakeSource(access: access), session: nil, defaults: defaults, calendar: calendar)
            model.refresh()
            #expect(model.permission == permission)
            #expect(model.events.isEmpty && model.calendars.isEmpty)
        }
        let granted = CalendarModel(source: FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
        granted.refresh()
        #expect(granted.permission == .granted && granted.events.count == 1 && granted.accounts.map(\.account) == ["Outlook"])
    }

    /// Stands in for EventKit's prompt: the answer flips what `access` reports.
    final class Prompt: CalendarSource, @unchecked Sendable {
        var answered: CalendarAccess = .notAsked
        let grants: Bool
        init(grants: Bool) { self.grants = grants }
        var access: CalendarAccess { answered }
        func requestAccess() async -> Bool { answered = grants ? .granted : .denied; return grants }
        func events(from: Date, to: Date) -> [Meeting] { [] }
    }

    @Test @MainActor func askingMovesToGrantedOrDenied() async {
        let defaults = UserDefaults(suiteName: "calendar-ask-\(UUID())")!
        let yes = CalendarModel(source: Prompt(grants: true), session: nil, defaults: defaults, calendar: calendar)
        yes.refresh()
        #expect(yes.permission == .notAsked)
        await yes.ask()
        #expect(yes.permission == .granted)
        let no = CalendarModel(source: Prompt(grants: false), session: nil, defaults: defaults, calendar: calendar)
        await no.ask()
        #expect(no.permission == .denied)
        // Meetings on Today treat add-only access as "can't see".
        let meetings = MeetingsModel(source: FakeSource(access: .writeOnly))
        meetings.refresh()
        #expect(meetings.state == .denied)
    }
}
