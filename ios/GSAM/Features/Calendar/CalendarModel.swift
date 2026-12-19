import CoreGraphics
import Foundation
import Observation
import SwiftUI
import UIKit

// MARK: Phone calendars

/// One calendar on the phone: iCloud, Google, Outlook/Exchange, Yahoo or any
/// account added in iOS Settings, as EventKit lists it.
struct DeviceCalendar: Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    /// The account it belongs to ("iCloud", "john@gmail.com", "Exchange").
    let account: String
    /// The account's colour for it, as 0xRRGGBB.
    let rgb: UInt32
    var allowsEdits = true

    var color: Color { Color(uiColor: UIColor(rgb: rgb)) }

    static func rgb(_ color: CGColor?) -> UInt32 {
        guard let color, let rgb = color.converted(to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil),
              let parts = rgb.components, parts.count >= 3 else { return 0x8E8E93 }
        func byte(_ value: CGFloat) -> UInt32 { UInt32(max(0, min(255, (value * 255).rounded()))) }
        return byte(parts[0]) << 16 | byte(parts[1]) << 8 | byte(parts[2])
    }
}

// MARK: GSAM layer

/// One item of the server's company calendar (`GET /api/companies/:id/calendar`):
/// a task due date, a goal target date or a routine's scheduled runs that day.
struct GSAMCalendarItem: Decodable, Equatable, Sendable {
    let kind: String
    let id: String
    /// YYYY-MM-DD; for a routine, in `timeZone`.
    let date: String
    let title: String
    var identifier: String?
    var status: String
    var closed = false
    var agentName: String?
    var goalTitle: String?
    /// Routine run times that day, HH:MM in `timeZone`.
    var times: [String] = []
    var runCount = 0
    var timeZone: String?
}

struct CompanyCalendarResponse: Decodable, Sendable {
    let items: [GSAMCalendarItem]
}

extension GSAMClient {
    /// Task due dates, goal dates and routine runs from `from` to `to` (YYYY-MM-DD, at most 62 days).
    func companyCalendar(companyId: String, from: String, to: String) async throws -> CompanyCalendarResponse {
        try await send("GET", "/api/companies/\(companyId)/calendar", query: ["from": from, "to": to])
    }
}

// MARK: Entries

/// Anything the Calendar tab draws: a phone event, or a GSAM item.
struct CalendarEntry: Identifiable, Equatable, Sendable {
    enum Kind: Equatable, Sendable { case event, task, routine, goal }

    let id: String
    var title: String
    var start: Date
    var end: Date
    var isAllDay: Bool
    var kind: Kind
    /// Phone events: the event as Today's meetings read it.
    var meeting: Meeting?
    /// GSAM items: the server's item and its company.
    var item: GSAMCalendarItem?
    var company: Company?

    var isGSAM: Bool { kind != .event }
    var calendarId: String? { meeting?.calendarId }

    var symbol: String {
        switch kind {
        case .event: "calendar"
        case .task: "checkmark.circle"
        case .routine: "arrow.triangle.2.circlepath"
        case .goal: "flag"
        }
    }

    /// "Task due", "Routine", "Goal", "Event".
    var kindLabel: String {
        switch kind {
        case .event: "Event"
        case .task: "Task due"
        case .routine: "Routine"
        case .goal: "Goal"
        }
    }

    /// The web path that opens it in GSAM, for tasks with a key.
    var href: String? {
        guard kind == .task, let prefix = company?.issuePrefix, let key = item?.identifier else { return nil }
        return "/\(prefix)/issues/\(key)"
    }
}

enum CalendarLayers {
    /// Routines that run more often than this in a day show as one all-day
    /// line ("Runs 24 times"), not 24 blocks.
    static let maxTimedRuns = 4
    /// How long a scheduled run is drawn.
    static let runLength: TimeInterval = 15 * 60

    /// The server's items as entries in `calendar` (John's time zone): tasks
    /// and goals all day on their date, routine runs at their times.
    static func entries(_ items: [(Company, GSAMCalendarItem)], calendar: Calendar = .current) -> [CalendarEntry] {
        items.flatMap { company, item -> [CalendarEntry] in
            let kind: CalendarEntry.Kind = switch item.kind {
            case "routine": .routine
            case "goal": .goal
            default: .task
            }
            func allDay(_ title: String) -> [CalendarEntry] {
                guard let day = CalendarMath.day(item.date, calendar: calendar),
                      let next = calendar.date(byAdding: .day, value: 1, to: day) else { return [] }
                return [CalendarEntry(id: "\(item.kind):\(item.id):\(item.date)", title: title, start: day, end: next, isAllDay: true,
                                      kind: kind, item: item, company: company)]
            }
            guard kind == .routine, !item.times.isEmpty, item.runCount <= maxTimedRuns else {
                return allDay(kind == .routine && item.runCount > 1 ? "\(item.title) · runs \(item.runCount) times" : item.title)
            }
            var local = calendar
            local.timeZone = item.timeZone.flatMap(TimeZone.init(identifier:)) ?? calendar.timeZone
            return item.times.compactMap { time in
                let parts = time.split(separator: ":").compactMap { Int($0) }
                let day = item.date.split(separator: "-").compactMap { Int($0) }
                guard parts.count == 2, day.count == 3,
                      let start = local.date(from: DateComponents(year: day[0], month: day[1], day: day[2], hour: parts[0], minute: parts[1]))
                else { return nil }
                return CalendarEntry(id: "routine:\(item.id):\(item.date)T\(time)", title: item.title, start: start,
                                     end: start.addingTimeInterval(runLength), isAllDay: false, kind: .routine, item: item, company: company)
            }
        }
    }

    /// The phone's events (from calendars John shows, declined ones left out)
    /// and, when the GSAM layer is on, GSAM's items: all-day first, then by time.
    static func merge(events: [Meeting], gsam: [CalendarEntry], hidden: Set<String>, showsGSAM: Bool) -> [CalendarEntry] {
        let phone = events
            .filter { !$0.declined && !($0.calendarId.map(hidden.contains) ?? false) }
            .map { CalendarEntry(id: "event:\($0.id):\($0.start.timeIntervalSince1970)", title: $0.title, start: $0.start, end: $0.end,
                                 isAllDay: $0.isAllDay, kind: .event, meeting: $0) }
        return (phone + (showsGSAM ? gsam : [])).sorted {
            if $0.isAllDay != $1.isAllDay { return $0.isAllDay }
            if $0.start != $1.start { return $0.start < $1.start }
            return $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
    }
}

// MARK: Date maths

enum CalendarMode: String, CaseIterable, Identifiable, Sendable {
    case day, week, month, list
    var id: String { rawValue }
    var label: String {
        switch self {
        case .day: "Day"
        case .week: "Week"
        case .month: "Month"
        case .list: "List"
        }
    }
}

/// Days, weeks and month grids in a `Calendar`, so they hold across month
/// ends and daylight saving (a day is not always 24 hours).
enum CalendarMath {
    /// "2026-12-19" as the start of that day.
    static func day(_ iso: String, calendar: Calendar) -> Date? {
        let parts = iso.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    static func iso(_ date: Date, calendar: Calendar) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    /// `count` consecutive day starts from `start`'s day.
    static func days(from start: Date, count: Int, calendar: Calendar) -> [Date] {
        let first = calendar.startOfDay(for: start)
        return (0..<count).compactMap { calendar.date(byAdding: .day, value: $0, to: first) }
    }

    /// The seven days of `date`'s week, from the calendar's first weekday.
    static func week(of date: Date, calendar: Calendar) -> [Date] {
        let start = calendar.dateInterval(of: .weekOfYear, for: date)?.start ?? calendar.startOfDay(for: date)
        return days(from: start, count: 7, calendar: calendar)
    }

    /// Whole weeks covering `date`'s month: 4 to 6 rows of 7.
    static func monthGrid(for date: Date, calendar: Calendar) -> [Date] {
        guard let month = calendar.dateInterval(of: .month, for: date),
              let last = calendar.date(byAdding: .day, value: -1, to: month.end) else { return [] }
        let first = week(of: month.start, calendar: calendar)[0]
        let end = week(of: last, calendar: calendar)[6]
        let count = (calendar.dateComponents([.day], from: first, to: end).day ?? 0) + 1
        return days(from: first, count: count, calendar: calendar)
    }

    /// The day, week or month before or after.
    static func step(_ date: Date, mode: CalendarMode, by n: Int, calendar: Calendar) -> Date {
        let component: Calendar.Component = switch mode {
        case .day: .day
        case .week, .list: .weekOfYear
        case .month: .month
        }
        return calendar.date(byAdding: component, value: n, to: date) ?? date
    }

    /// Entries that touch `day` (an all-day or overnight one shows on each of its days).
    static func entries(_ all: [CalendarEntry], on day: Date, calendar: Calendar) -> [CalendarEntry] {
        let start = calendar.startOfDay(for: day)
        guard let end = calendar.date(byAdding: .day, value: 1, to: start) else { return [] }
        return all.filter { $0.start < end && ($0.end > start || ($0.end == $0.start && $0.start >= start)) }
    }

    /// What one load reads: the month grid around `date`, and three weeks
    /// ahead for the list, at most 61 days (the server's limit is 62).
    static func window(for date: Date, calendar: Calendar) -> DateInterval {
        let grid = monthGrid(for: date, calendar: calendar)
        let start = grid.first ?? calendar.startOfDay(for: date)
        let gridEnd = grid.last.flatMap { calendar.date(byAdding: .day, value: 1, to: $0) } ?? start
        let listEnd = calendar.date(byAdding: .day, value: 22, to: calendar.startOfDay(for: date)) ?? gridEnd
        let cap = calendar.date(byAdding: .day, value: 61, to: start) ?? gridEnd
        return DateInterval(start: start, end: min(max(gridEnd, listEnd), cap))
    }
}

// MARK: Sharing with agents

/// "Let my agents see my calendar". Off by default. GSAM has no endpoint to
/// receive it yet, so even when on, nothing is sent: `payload` is nil until
/// `serverAccepts` is true.
enum AgentCalendarSharing {
    static let key = "calendar.shareWithAgents"
    /// Flip when the server can take it (see the APP-23 report).
    static let serverAccepts = false
    static let days = 7

    struct Block: Equatable, Encodable, Sendable {
        let start: Date
        let end: Date
        let title: String
    }

    static func isOn(_ defaults: UserDefaults = .standard) -> Bool { defaults.bool(forKey: key) }

    /// The next seven days' busy times with titles, and nothing else
    /// (no notes, places or people). Nil when off or not yet possible.
    static func payload(enabled: Bool, events: [Meeting], now: Date) -> [Block]? {
        guard serverAccepts, enabled else { return nil }
        let end = now.addingTimeInterval(TimeInterval(days) * 86_400)
        return events
            .filter { !$0.declined && !$0.isAllDay && $0.end > now && $0.start < end }
            .sorted { $0.start < $1.start }
            .map { Block(start: $0.start, end: $0.end, title: $0.title) }
    }
}

// MARK: Model

@MainActor
@Observable
final class CalendarModel {
    enum Permission: Equatable, Sendable {
        case notAsked, denied, writeOnly, granted

        init(_ access: CalendarAccess) {
            switch access {
            case .notAsked: self = .notAsked
            case .denied: self = .denied
            case .writeOnly: self = .writeOnly
            case .granted: self = .granted
            }
        }
    }

    static let hiddenKey = "calendar.hiddenIds"
    static let gsamKey = "calendar.showsGSAM"
    static let newEventKey = "calendar.newEventCalendarId"
    static let modeKey = "calendar.mode"

    private(set) var permission: Permission = .notAsked
    var selected: Date
    // Each setter writes only a real change. The setters also run in init,
    // and a write there posts a defaults change, which redraws every view
    // that reads @AppStorage, which makes Home build this model again: a loop
    // that left the app stuck on "Signing in".
    var mode: CalendarMode { didSet { if defaults.string(forKey: Self.modeKey) != mode.rawValue { defaults.set(mode.rawValue, forKey: Self.modeKey) } } }
    private(set) var calendars: [DeviceCalendar] = []
    var hidden: Set<String> { didSet { if Set(defaults.stringArray(forKey: Self.hiddenKey) ?? []) != hidden { defaults.set(Array(hidden).sorted(), forKey: Self.hiddenKey) } } }
    var showsGSAM: Bool { didSet { if defaults.object(forKey: Self.gsamKey) as? Bool != showsGSAM { defaults.set(showsGSAM, forKey: Self.gsamKey) } } }
    var newEventCalendarId: String? { didSet { if defaults.string(forKey: Self.newEventKey) != newEventCalendarId { defaults.set(newEventCalendarId, forKey: Self.newEventKey) } } }
    private(set) var events: [Meeting] = []
    private(set) var gsam: [CalendarEntry] = []
    private(set) var gsamFailed = false
    private(set) var window: DateInterval?
    private var gsamWindow: DateInterval?

    @ObservationIgnored let source: CalendarSource
    @ObservationIgnored let session: Session?
    @ObservationIgnored let defaults: UserDefaults
    @ObservationIgnored let calendar: Calendar

    init(source: CalendarSource, session: Session?, defaults: UserDefaults = .standard, calendar: Calendar = .current, now: Date = .now) {
        self.source = source
        self.session = session
        self.defaults = defaults
        self.calendar = calendar
        selected = calendar.startOfDay(for: now)
        mode = defaults.string(forKey: Self.modeKey).flatMap(CalendarMode.init(rawValue:)) ?? .week
        hidden = Set(defaults.stringArray(forKey: Self.hiddenKey) ?? [])
        showsGSAM = defaults.object(forKey: Self.gsamKey) as? Bool ?? true
        newEventCalendarId = defaults.string(forKey: Self.newEventKey)
    }

    /// Everything to draw in the loaded window.
    var entries: [CalendarEntry] { CalendarLayers.merge(events: events, gsam: gsam, hidden: hidden, showsGSAM: showsGSAM) }

    func entries(on day: Date) -> [CalendarEntry] { CalendarMath.entries(entries, on: day, calendar: calendar) }

    /// Calendars grouped by account, accounts in name order.
    var accounts: [(account: String, calendars: [DeviceCalendar])] {
        Dictionary(grouping: calendars, by: \.account)
            .map { ($0.key, $0.value.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }) }
            .sorted { $0.0.localizedStandardCompare($1.0) == .orderedAscending }
    }

    func calendar(_ id: String?) -> DeviceCalendar? { id.flatMap { id in calendars.first { $0.id == id } } }

    /// Reads the phone's calendars for the window, only if John allowed it.
    func refresh() {
        permission = Permission(source.access)
        let window = CalendarMath.window(for: selected, calendar: calendar)
        self.window = window
        guard permission == .granted else { events = []; calendars = []; return }
        calendars = source.calendars()
        events = source.events(from: window.start, to: window.end)
    }

    /// John tapped "Show my calendars".
    func ask() async {
        _ = await source.requestAccess()
        refresh()
    }

    /// Moves to `date`, reading again when it falls outside what is loaded.
    func select(_ date: Date) {
        selected = calendar.startOfDay(for: date)
        let needed = CalendarMath.window(for: selected, calendar: calendar)
        if let window, window.start <= needed.start, window.end >= needed.end { return }
        refresh()
    }

    /// GSAM's tasks, routines and goals for the window, from every company.
    func loadGSAM() async {
        guard let session, let window, gsamWindow != window else { return }
        let from = CalendarMath.iso(window.start, calendar: calendar)
        let to = CalendarMath.iso(window.end.addingTimeInterval(-1), calendar: calendar)
        let client = session.client
        do {
            let pairs = try await withThrowingTaskGroup(of: [(Company, GSAMCalendarItem)].self) { group in
                for company in session.companies {
                    group.addTask { try await client.companyCalendar(companyId: company.id, from: from, to: to).items.map { (company, $0) } }
                }
                var all: [(Company, GSAMCalendarItem)] = []
                for try await items in group { all += items }
                return all
            }
            gsam = CalendarLayers.entries(pairs, calendar: calendar)
            gsamWindow = window
            gsamFailed = false
        } catch is CancellationError {
        } catch {
            gsamFailed = true
        }
    }
}
