#if DEBUG
import Foundation

/// `-GSAMDemo calendar`: a full week over four calendars in three accounts,
/// already allowed. Never touches EventKit.
struct DemoCalendarTab: CalendarSource {
    var access: CalendarAccess { .granted }
    func requestAccess() async -> Bool { true }

    func calendars() -> [DeviceCalendar] {
        [
            DeviceCalendar(id: "work", title: "Work", account: "Outlook", rgb: 0x0F6CBD),
            DeviceCalendar(id: "google", title: "john@gmail.com", account: "Google", rgb: 0x4285F4),
            DeviceCalendar(id: "personal", title: "Personal", account: "iCloud", rgb: 0xFF9500),
            DeviceCalendar(id: "family", title: "Family", account: "iCloud", rgb: 0xAF52DE),
            DeviceCalendar(id: "holidays", title: "UK Holidays", account: "Other", rgb: 0x34C759, allowsEdits: false),
        ]
    }

    var defaultCalendarId: String? { "work" }

    func events(from: Date, to: Date) -> [Meeting] {
        let calendar = Calendar.current
        // Days count from today, so today is the busy one in every screenshot.
        let today = calendar.startOfDay(for: .now)
        func at(_ day: Int, _ hour: Double, _ minutes: Double) -> (Date, Date) {
            let base = today
            let start = calendar.date(byAdding: .minute, value: Int(hour * 60), to: calendar.date(byAdding: .day, value: day, to: base)!)!
            return (start, start.addingTimeInterval(minutes * 60))
        }
        func event(_ id: String, _ title: String, _ day: Int, _ hour: Double, _ minutes: Double, _ calendarId: String,
                   location: String? = nil, notes: String? = nil, attendees: [String] = [], allDay: Bool = false) -> Meeting {
            let (start, end) = allDay
                ? (calendar.date(byAdding: .day, value: day, to: today)!, calendar.date(byAdding: .day, value: day + 1, to: today)!)
                : at(day, hour, minutes)
            return Meeting(id: id, title: title, start: start, end: end, isAllDay: allDay, location: location, notes: notes,
                           attendees: attendees, calendarId: calendarId)
        }
        let repeating = stride(from: -42, through: 42, by: 7).flatMap { shift in
            [
                event("standup\(shift)", "Team standup", shift - 4, 9, 15, "work", location: "https://teams.microsoft.com/l/meetup-join/19%3astandup"),
                event("standup2\(shift)", "Team standup", shift - 2, 9, 15, "work", location: "https://teams.microsoft.com/l/meetup-join/19%3astandup"),
                event("gym\(shift)", "Gym", shift - 5, 7, 60, "personal", location: "Third Space, Soho"),
                event("dinner\(shift)", "Family dinner", shift + 1, 18.5, 90, "family"),
            ]
        }
        return repeating + [
            event("off", "Innovation Day", -3, 0, 0, "work", allDay: true),
            event("nw", "Northwind pricing review", 0, 10, 60, "work", location: "https://us02web.zoom.us/j/81234567890",
                  notes: "Bring the revised deck. Ben wants the Q1 numbers.", attendees: ["Ben Carter", "Priya Shah", "ana@northwind.example"]),
            event("kofi", "Lunch with Kofi", 0, 12.5, 75, "google", location: "Dishoom, King's Cross", attendees: ["Kofi Mensah"]),
            event("board", "Board prep", 0, 14, 90, "work", attendees: ["Sarah Okafor"]),
            event("call", "Call with Accra office", 0, 14.5, 30, "google", location: "https://meet.google.com/abc-defg-hij"),
            event("drinks", "Drinks with Ama", 0, 19, 120, "personal", location: "The Connaught Bar"),
            event("dentist", "Dentist", -1, 11, 45, "personal", location: "Harley Street Dental"),
            event("design", "Design review: GSAM iPhone", -1, 14, 60, "google", location: "https://meet.google.com/abc-defg-hij",
                  attendees: ["Sam Wu", "Mica"]),
            event("plan", "Innovation Day planning", -2, 13, 60, "work", notes: "Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting",
                  attendees: ["Mica", "Leah Okafor", "Sam Wu", "Tom Hale"]),
            event("school", "School nativity", -3, 15, 60, "family"),
            event("ship", "Release review", -4, 11, 45, "work", location: "https://us02web.zoom.us/j/9988776655"),
            event("run", "Long run", 1, 8, 75, "personal"),
            event("kickoff", "Q1 kickoff", 3, 10, 120, "work", attendees: ["Everyone"]),
            event("xmas", "Christmas Day", Self.daysTo(month: 12, day: 25, from: today, calendar: calendar), 0, 0, "holidays", allDay: true),
        ].filter { $0.end > from && $0.start < to }
    }

    static func daysTo(month: Int, day: Int, from today: Date, calendar: Calendar) -> Int {
        let year = calendar.component(.year, from: today)
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return 0 }
        return calendar.dateComponents([.day], from: today, to: date).day ?? 0
    }

    /// The server's company calendar for the demo: John's own due dates, and
    /// with `mine` off his agents' tasks and routine runs too, around today.
    static func gsamJSON(mine: Bool = false, calendar: Calendar = .current) -> String {
        let today = calendar.startOfDay(for: .now)
        func day(_ n: Int) -> String { CalendarMath.iso(calendar.date(byAdding: .day, value: n, to: today)!, calendar: calendar) }
        let zone = calendar.timeZone.identifier
        func task(_ id: String, _ key: String, _ title: String, _ n: Int, _ agent: String, closed: Bool = false) -> String {
            #"{"kind":"task","id":"\#(id)","date":"\#(day(n))","title":"\#(title)","identifier":"\#(key)","status":"\#(closed ? "done" : "in_progress")","closed":\#(closed),"agentName":"\#(agent)","assigneeUserId":null,"assigneeAgentId":"a-\#(agent)","goalTitle":null,"times":[],"runCount":0,"timeZone":null}"#
        }
        func johns(_ id: String, _ key: String, _ title: String, _ n: Int) -> String {
            #"{"kind":"task","id":"\#(id)","date":"\#(day(n))","title":"\#(title)","identifier":"\#(key)","status":"todo","closed":false,"agentName":null,"assigneeUserId":"u1","assigneeAgentId":null,"goalTitle":null,"times":[],"runCount":0,"timeZone":null}"#
        }
        func routine(_ id: String, _ title: String, _ n: Int, _ times: [String], _ agent: String) -> String {
            let list = times.map { "\"\($0)\"" }.joined(separator: ",")
            return #"{"kind":"routine","id":"\#(id)","date":"\#(day(n))","title":"\#(title)","identifier":null,"status":"active","closed":false,"agentName":"\#(agent)","assigneeUserId":null,"assigneeAgentId":"a-\#(agent)","goalTitle":null,"times":[\#(list)],"runCount":\#(times.count),"timeZone":"\#(zone)"}"#
        }
        let own = [
            johns("m1", "GRE-4282", "Sign off the Northwind proposal", 0),
            johns("m2", "GRE-4290", "Approve year-end bonuses", 2),
            #"{"kind":"goal","id":"g1","date":"\#(day(6))","title":"Close Q4 at £1.2m","identifier":null,"status":"active","closed":false,"agentName":null,"assigneeUserId":"u1","assigneeAgentId":null,"goalTitle":null,"times":[],"runCount":0,"timeZone":null}"#,
        ]
        let agents = [
            task("t1", "GRE-4240", "Verify the December invoices", 0, "Everest"),
            task("t2", "GRE-4251", "Northwind proposal deck", -2, "Mica"),
            task("t3", "GRE-4263", "Ship iPhone build 79", 2, "Everest"),
            task("t4", "GRE-4270", "Year-end client letters", 4, "Leah"),
            task("t5", "GRE-4199", "Website pricing page", -1, "Mica", closed: true),
            routine("r1", "Morning brief", 0, ["07:30"], "Everest"),
            routine("r1", "Morning brief", -1, ["07:30"], "Everest"),
            routine("r1", "Morning brief", -2, ["07:30"], "Everest"),
            routine("r1", "Morning brief", -3, ["07:30"], "Everest"),
            routine("r1", "Morning brief", -4, ["07:30"], "Everest"),
            routine("r2", "Pipeline sweep", 0, ["16:00"], "Leah"),
            routine("r3", "Inbox watch", 0, (8...19).map { String(format: "%02d:00", $0) }, "Everest"),
        ]
        let items = mine ? own : own + agents
        return #"{"from":"\#(day(-7))","to":"\#(day(40))","items":[\#(items.joined(separator: ","))]}"#
    }
}
#endif
