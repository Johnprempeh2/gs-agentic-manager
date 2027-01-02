import Foundation
import Testing
@testable import GSAM

/// APP-23: the new tab bar, where links land, and the Calendar tab's maths and layers.
@Suite struct NavigationTests {
    @Test func tabsAreTodayMessagesDecisionsCalendarProjects() {
        #expect(HomeView.Tab.allCases.map(\.title) == ["Today", "Messages", "Desk", "Calendar", "Projects"])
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
        #expect(HomeView.route(.newMessage, from: .today) == .init(tab: .messages))
    }

    /// Command 1 to 5 land on the tab they name, and Search stays over the page that is open.
    @Test func keyboardShortcutsLandOnTheirTabs() {
        for tab in HomeView.Tab.allCases {
            #expect(HomeView.route(tab.link, from: .today).tab == tab)
            #expect(HomeView.route(.search, from: tab) == .init(tab: tab))
        }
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

    @Test func aLongWordBreaksWithAHyphen() {
        let british = Locale(identifier: "en_GB"), title = EventBlock.hyphenated("Northwind pricing", locale: british)
        #expect(title.contains("\u{AD}") && title.replacing("\u{AD}", with: "") == "Northwind pricing")
        #expect(EventBlock.hyphenated("Team standup", locale: british) == "Team standup" && EventBlock.hyphenated("", locale: british).isEmpty)
    }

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

/// Calendar 2: John's own work by default, his agents' on request; the
/// 3-day and week grid, pinch zoom, where Day opens, and Month to Day.
@MainActor
@Suite struct CalendarScopeTests {
    let transport = FakeTransport()
    let calendar = CalendarTests.london

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")]
        )
    }

    func date(_ iso: String, _ hour: Int = 0, _ minute: Int = 0) -> Date {
        calendar.date(bySettingHour: hour, minute: minute, second: 0, of: CalendarMath.day(iso, calendar: calendar)!)!
    }

    static let items = """
    {"from":"2026-11-30","to":"2027-01-10","scope":"all","items":[
     {"kind":"task","id":"m","date":"2026-12-18","title":"Mine","identifier":"GRE-1","status":"todo","closed":false,"times":[],"runCount":0,"agentName":null,"assigneeUserId":"u1","assigneeAgentId":null},
     {"kind":"task","id":"a","date":"2026-12-18","title":"Agent's","identifier":"GRE-2","status":"todo","closed":false,"times":[],"runCount":0,"agentName":"Everest","assigneeUserId":null,"assigneeAgentId":"a1"},
     {"kind":"routine","id":"r","date":"2026-12-18","title":"Brief","status":"active","closed":false,"agentName":"Everest","times":["07:30"],"runCount":1,"timeZone":"Europe/London"}
    ]}
    """

    func scopes() -> [String] {
        transport.sent.compactMap { request in
            URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "scope" }?.value
        }
    }

    @Test func asksForMineByDefaultAndAllWhenAgentsAreOn() async {
        transport.on("GET /api/companies/c1/calendar", json: Self.items)
        let defaults = UserDefaults(suiteName: "calendar-scope-\(UUID())")!
        let model = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: session, defaults: defaults,
                                  calendar: calendar, now: date("2026-12-18", 10))
        model.refresh()
        await model.loadGSAM()
        #expect(scopes() == ["mine"])
        // Even if a server ignored the scope, agents' work stays hidden.
        #expect(model.entries.filter(\.isGSAM).map(\.title) == ["Mine"])

        model.setShowsAgentWork(true)
        await model.loadGSAM()
        #expect(scopes() == ["mine", "all"])
        let gsam = model.entries.filter(\.isGSAM)
        #expect(Set(gsam.map(\.title)) == ["Mine", "Agent's", "Brief"])
        // Agents' work is labelled with the agent; John's own is not.
        #expect(gsam.first { $0.title == "Agent's" }?.agentLabel == "Everest")
        #expect(gsam.first { $0.title == "Mine" }?.agentLabel == nil)
        #expect(EntryStyle.calendarName(gsam.first { $0.title == "Brief" }!, model: model) == "Everest · Greatstone International")

        // Turning it off hides them at once, then asks for mine again.
        model.setShowsAgentWork(false)
        #expect(model.entries.filter(\.isGSAM).map(\.title) == ["Mine"])
        await model.loadGSAM()
        #expect(scopes() == ["mine", "all", "mine"])
    }

    /// What you paused is back on its day, whoever works on it; what someone else paused, only with everyone's work.
    @Test func pausedTasksAreBackOnTheirDay() async {
        let task = { (id: String, until: String?, by: String) -> String in
            let back = until.map { "\"\($0)\"" } ?? "null"
            return #"{"id":"\#(id)","companyId":"c1","identifier":"GRE-\#(id)","title":"T\#(id)","status":"backlog","assigneeAgentId":"a1","updatedAt":"2026-12-17T09:00:00Z","tabledAt":"2026-12-17T09:00:00Z","tabledUntil":\#(back),"tabledByUserId":"\#(by)"}"#
        }
        transport.on("GET /api/companies/c1/calendar", json: Self.items)
        transport.on("GET /api/companies/c1/tabled-issues",
                     json: "[\(task("7", "2026-12-19T07:00:00Z", "ME")),\(task("8", "2026-12-19T07:00:00Z", "other")),\(task("9", nil, "ME"))]"
                         .replacingOccurrences(of: "ME", with: session.account.userId))
        let model = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: session,
                                  defaults: UserDefaults(suiteName: "calendar-paused-\(UUID())")!, calendar: calendar, now: date("2026-12-18", 10))
        model.refresh()
        await model.loadGSAM()
        let back = model.entries(on: date("2026-12-19"))
        #expect(back.map(\.title) == ["T7"])
        #expect(back.first?.dayWord == "Back" && back.first?.href == "/GRE/issues/GRE-7")
        model.setShowsAgentWork(true)
        // Opened again, it asks again: a task paused meanwhile shows.
        await model.loadGSAM()
        #expect(model.entries(on: date("2026-12-19")).map(\.title) == ["T7", "T8"])
        let asked = transport.sent.count
        await model.loadGSAM()
        #expect(transport.sent.count == asked + 2)
    }

    /// From a card: each change is sent, the days are read again, and Undo puts back what was there.
    @Test func changesFromACardCanBeUndone() async throws {
        transport.on("GET /api/companies/c1/calendar", json: Self.items)
        transport.on("GET /api/companies/c1/tabled-issues", json: "[]")
        transport.on("PATCH /api/issues/", json: "{}")
        transport.on("POST /api/issues/", .init(status: 500, body: "{}"))
        let model = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: session,
                                  defaults: UserDefaults(suiteName: "calendar-change-\(UUID())")!, calendar: calendar, now: date("2026-12-18", 10))
        model.refresh()
        await model.loadGSAM()
        let entry = try #require(model.entries.first { $0.kind == .task })
        func patches() -> [String] { transport.sent.filter { $0.httpMethod == "PATCH" }.map { String(decoding: $0.httpBody ?? Data(), as: UTF8.self) } }
        let item = try #require(entry.item), asked = transport.sent.count
        try await model.change(entry, to: .due("2027-01-08"))
        #expect(patches() == [#"{"dueDate":"2027-01-08"}"#] && transport.sent.count == asked + 3)
        #expect(model.lastChange?.said.hasSuffix(": \(entry.title)") == true)
        await model.undoChange()
        #expect(patches().last == #"{"dueDate":"\#(item.date)"}"# && model.lastChange == nil)
        try await model.change(entry, to: .status("done"))
        await model.undoChange()
        #expect(patches().suffix(2) == [#"{"status":"done"}"#, #"{"status":"\#(item.status)"}"#])
        // Refused: nothing to undo.
        await #expect(throws: (any Error).self) { try await model.change(entry, to: .bringBack) }
        #expect(model.lastChange == nil)
    }

    @Test func agentToggleIsSavedOnlyWhenChanged() {
        let defaults = UserDefaults(suiteName: "calendar-agents-\(UUID())")!
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { _ = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar) }
        let model = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar)
        #expect(model.showsAgentWork == false && writes == 0)
        model.setShowsAgentWork(false)
        #expect(writes == 0)
        model.setShowsAgentWork(true)
        #expect(writes == 1)
        model.setShowsAgentWork(true)
        #expect(writes == 1)
        // Pinching the hours is for this launch only: no settings write.
        model.hourHeight = 120
        #expect(writes == 1)
        #expect(CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: nil, defaults: defaults, calendar: calendar).showsAgentWork)
    }

    @Test func overlapsSplitIntoColumnsAndRejoin() {
        func event(_ id: String, _ start: Date, _ minutes: Double) -> CalendarEntry {
            CalendarEntry(id: id, title: id, start: start, end: start.addingTimeInterval(minutes * 60), isAllDay: false, kind: .event)
        }
        // a overlaps b and c; b and c don't overlap each other, so c reuses b's column.
        let entries = [event("a", date("2026-12-18", 9), 120), event("b", date("2026-12-18", 9), 30),
                       event("c", date("2026-12-18", 10), 30), event("d", date("2026-12-18", 12), 15), event("e", date("2026-12-18", 12, 5), 5)]
        let slots = TimelineLayout.slots(entries)
        #expect(slots["a"] == .init(column: 0, columns: 2))
        #expect(slots["b"] == .init(column: 1, columns: 2))
        #expect(slots["c"] == .init(column: 1, columns: 2))
        // A 5-minute event still counts as 15 minutes tall, so it sits beside d.
        #expect(slots["d"] == .init(column: 0, columns: 2) && slots["e"] == .init(column: 1, columns: 2))
    }

    @Test func zoomStaysBetween40And160Points() {
        #expect(CalendarZoom.zoom(56, by: 2) == 112)
        #expect(CalendarZoom.zoom(56, by: 10) == 160)
        #expect(CalendarZoom.zoom(56, by: 0.1) == 40)
        #expect(CalendarZoom.settle(57.9) == 56)
        #expect(CalendarZoom.settle(170) == 160)
        #expect(CalendarZoom.settle(38) == 40)
    }

    @Test func dayOpensAboutTheCurrentHour() {
        let now = date("2026-12-18", 14, 40)
        let late = [CalendarEntry(id: "x", title: "x", start: date("2026-12-19", 16), end: date("2026-12-19", 17), isAllDay: false, kind: .event)]
        #expect(TimelineGrid.startHour(days: [date("2026-12-18")], entries: [], now: now, calendar: calendar) == 13)
        // Today in a week too; early in the morning it starts at midnight.
        #expect(TimelineGrid.startHour(days: CalendarMath.week(of: now, calendar: calendar), entries: late, now: date("2026-12-18", 0, 30), calendar: calendar) == 0)
        // Another day: an hour before its first event, else 7 am.
        #expect(TimelineGrid.startHour(days: [date("2026-12-19")], entries: late, now: now, calendar: calendar) == 15)
        #expect(TimelineGrid.startHour(days: [date("2026-12-20")], entries: [], now: now, calendar: calendar) == 7)
        // Late at night it stops short of the bottom.
        #expect(TimelineGrid.startHour(days: [date("2026-12-18")], entries: [], now: date("2026-12-18", 23, 50), calendar: calendar) == 22)
    }

    @Test func threeDayAndWeekColumnsAndPaging() {
        let wednesday = date("2025-12-31", 15)
        let three = CalendarMath.visibleDays(wednesday, mode: .threeDay, calendar: calendar)
        #expect(three.map { CalendarMath.iso($0, calendar: calendar) } == ["2025-12-31", "2026-01-01", "2026-01-02"])
        #expect(CalendarMath.visibleDays(wednesday, mode: .week, calendar: calendar).count == 7)
        #expect(CalendarMath.visibleDays(wednesday, mode: .day, calendar: calendar) == [date("2025-12-31")])
        // 3 Day pages three days at a time, across the clocks going forward.
        #expect(CalendarMath.iso(CalendarMath.step(date("2026-03-28"), mode: .threeDay, by: 1, calendar: calendar), calendar: calendar) == "2026-03-31")
        #expect(CalendarMath.iso(CalendarMath.step(date("2026-03-28"), mode: .threeDay, by: -1, calendar: calendar), calendar: calendar) == "2026-03-25")
        #expect(CalendarMath.iso(CalendarMath.step(wednesday, mode: .week, by: 1, calendar: calendar), calendar: calendar) == "2026-01-07")
        #expect(CalendarMode.allCases.map(\.label) == ["Day", "3 Day", "Week", "Month", "List"])
    }

    @Test func tappingADayInMonthOpensDay() {
        let defaults = UserDefaults(suiteName: "calendar-month-\(UUID())")!
        let model = CalendarModel(source: CalendarTests.FakeSource(access: .granted), session: nil, defaults: defaults,
                                  calendar: calendar, now: date("2026-12-18"))
        model.mode = .month
        model.openDay(date("2026-12-24", 9))
        #expect(model.mode == .day)
        #expect(model.selected == date("2026-12-24"))
        #expect(model.visibleDays == [date("2026-12-24")])
    }
}
