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
    /// Who owns it (GRE-9241): a person, an agent, or neither on an older server.
    var assigneeUserId: String?
    var assigneeAgentId: String?
    var goalTitle: String?
    /// Routine run times that day, HH:MM in `timeZone`.
    var times: [String] = []
    var runCount = 0
    var timeZone: String?

    /// An agent's task, goal or routine rather than the person's own. Routines
    /// are always agent work; an older server sends no owner ids, so a task
    /// with an agent's name and no person is an agent's. A return from a pause is
    /// neither: whoever paused the task wants to see it back.
    var isAgentWork: Bool { kind != "paused" && (kind == "routine" || assigneeAgentId != nil || (assigneeUserId == nil && agentName != nil)) }
}

extension GSAMCalendarItem {
    /// A paused task on the day it comes back; nil without a day.
    init?(back task: TaskItem, calendar: Calendar) {
        guard task.isPaused, let day = task.tabledUntil else { return nil }
        self.init(kind: "paused", id: task.id, date: CalendarMath.iso(day, calendar: calendar), title: task.title,
                  identifier: task.identifier, status: task.status)
    }
}

/// `scope` for the company calendar: the person's own work, or everyone's.
enum CalendarScope: String, Sendable { case mine, all }

struct CompanyCalendarResponse: Decodable, Sendable {
    let items: [GSAMCalendarItem]
}

extension GSAMClient {
    /// Task due dates, goal dates and routine runs from `from` to `to` (YYYY-MM-DD, at most 62 days).
    func companyCalendar(companyId: String, from: String, to: String, scope: CalendarScope) async throws -> CompanyCalendarResponse {
        try await send("GET", "/api/companies/\(companyId)/calendar", query: ["from": from, "to": to, "scope": scope.rawValue])
    }
}

// MARK: Entries

/// Anything the Calendar tab draws: a phone event, or a GSAM item.
struct CalendarEntry: Identifiable, Equatable, Sendable {
    enum Kind: Equatable, Sendable { case event, task, paused, routine, goal }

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
    /// An agent's work: drawn dashed and labelled with the agent.
    var isAgentWork: Bool { item?.isAgentWork == true }
    /// The agent's name, for agent work only.
    var agentLabel: String? { isAgentWork ? item?.agentName : nil }
    var calendarId: String? { meeting?.calendarId }

    var symbol: String {
        switch kind {
        case .event: "calendar"
        case .task: "checkmark.circle"
        case .paused: "pause.circle"
        case .routine: "arrow.triangle.2.circlepath"
        case .goal: "flag"
        }
    }

    /// "Task due", "Paused", "Routine", "Goal", "Event".
    var kindLabel: String {
        switch kind {
        case .event: "Event"
        case .task: "Task due"
        case .paused: "Paused"
        case .routine: "Routine"
        case .goal: "Goal"
        }
    }

    /// What its day means: a task is due, a paused one is back.
    var dayWord: String {
        switch kind {
        case .task: "Due"
        case .paused: "Back"
        default: "All day"
        }
    }

    /// The web path that opens it in GSAM, for tasks with a key.
    var href: String? {
        guard kind == .task || kind == .paused, let prefix = company?.issuePrefix, let key = item?.identifier else { return nil }
        return "/\(prefix)/issues/\(key)"
    }
}

extension CalendarEntry {
    /// What its card can change on the server.
    enum Change: Equatable, Sendable { case due(String), status(String), pause(until: Date?), bringBack }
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
            case "paused": .paused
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
    static func merge(events: [Meeting], gsam: [CalendarEntry], hidden: Set<String>, showsGSAM: Bool, showsAgentWork: Bool = true) -> [CalendarEntry] {
        let phone = events
            .filter { !$0.declined && !($0.calendarId.map(hidden.contains) ?? false) }
            .map { CalendarEntry(id: "event:\($0.id):\($0.start.timeIntervalSince1970)", title: $0.title, start: $0.start, end: $0.end,
                                 isAllDay: $0.isAllDay, kind: .event, meeting: $0) }
        // Agent work is left out at once when turned off, before the reload lands
        // (and if an older server ignored `scope=mine`).
        let ours = showsGSAM ? gsam.filter { showsAgentWork || !$0.isAgentWork } : []
        return (phone + ours).sorted {
            if $0.isAllDay != $1.isAllDay { return $0.isAllDay }
            if $0.start != $1.start { return $0.start < $1.start }
            return $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
    }
}

// MARK: Date maths

enum CalendarMode: String, CaseIterable, Identifiable, Sendable {
    case day, threeDay, week, month, list
    var id: String { rawValue }
    var label: String {
        switch self {
        case .day: "Day"
        case .threeDay: "3 Day"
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
        case .day, .threeDay: .day
        case .week, .list: .weekOfYear
        case .month: .month
        }
        return calendar.date(byAdding: component, value: mode == .threeDay ? 3 * n : n, to: date) ?? date
    }

    /// The columns of the time grid: the day, three days from it, or its week.
    static func visibleDays(_ date: Date, mode: CalendarMode, calendar: Calendar) -> [Date] {
        switch mode {
        case .threeDay: days(from: date, count: 3, calendar: calendar)
        case .week: week(of: date, calendar: calendar)
        default: [calendar.startOfDay(for: date)]
        }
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

/// Pinch to zoom the time grid: points per hour, before text scaling.
enum CalendarZoom {
    static let range: ClosedRange<CGFloat> = 40 ... 160
    static let standard: CGFloat = 56

    /// `base` pinched by `scale`, kept in range.
    static func zoom(_ base: CGFloat, by scale: CGFloat) -> CGFloat {
        min(range.upperBound, max(range.lowerBound, base * scale))
    }

    /// Where a pinch settles: the nearest 4 points, so rows line up.
    static func settle(_ height: CGFloat) -> CGFloat {
        zoom((height / 4).rounded() * 4, by: 1)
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
    static let agentWorkKey = "calendar.showsAgentWork"
    /// The last pinch, kept for this launch only (no settings write).
    private static var sessionHourHeight = CalendarZoom.standard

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
    /// "Show my agents' work". Off: only the person's own GSAM work
    /// (`scope=mine`). Written only by `setShowsAgentWork`, never in init.
    private(set) var showsAgentWork: Bool
    /// Points per hour in the time grid, before text scaling.
    var hourHeight: CGFloat { didSet { Self.sessionHourHeight = hourHeight } }
    var newEventCalendarId: String? { didSet { if defaults.string(forKey: Self.newEventKey) != newEventCalendarId { defaults.set(newEventCalendarId, forKey: Self.newEventKey) } } }
    private(set) var events: [Meeting] = []
    private(set) var gsam: [CalendarEntry] = []
    private(set) var gsamFailed = false
    /// What was just changed from a card, for the Undo bar, and why an Undo did not work.
    var lastChange: WatchChange?
    var undoFailure: String?
    @ObservationIgnored private var wayBack: (item: GSAMCalendarItem, change: CalendarEntry.Change)?
    /// Tasks are missing, so an empty day may not be empty.
    var missesGSAM: Bool { gsamFailed && showsGSAM }
    private(set) var window: DateInterval?
    private var hasLoaded = false

    /// What `loadGSAM` reads; a change reloads.
    struct GSAMRequest: Hashable { let window: DateInterval; let scope: CalendarScope }
    var gsamRequest: GSAMRequest? { window.map { GSAMRequest(window: $0, scope: showsAgentWork ? .all : .mine) } }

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
        showsAgentWork = defaults.bool(forKey: Self.agentWorkKey)
        hourHeight = Self.sessionHourHeight
    }

    /// John flipped "Show my agents' work": save it, and the next load asks for that scope.
    func setShowsAgentWork(_ on: Bool) {
        guard on != showsAgentWork else { return }
        showsAgentWork = on
        defaults.set(on, forKey: Self.agentWorkKey)
    }

    /// The days the time grid shows.
    var visibleDays: [Date] { CalendarMath.visibleDays(selected, mode: mode, calendar: calendar) }

    /// A tapped day in Month opens that day.
    func openDay(_ date: Date) {
        mode = .day
        select(date)
    }

    /// Everything to draw in the loaded window.
    var entries: [CalendarEntry] {
        CalendarLayers.merge(events: events, gsam: gsam, hidden: hidden, showsGSAM: showsGSAM, showsAgentWork: showsAgentWork)
    }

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

    /// A new date, done, another day or back now, from an entry's card.
    func change(_ entry: CalendarEntry, to change: CalendarEntry.Change) async throws {
        guard let item = entry.item else { return }
        // A pause ends at nine in the morning, here and on the website.
        let paused = CalendarEntry.Change.pause(until: PutOff.nine(on: entry.start, calendar: calendar))
        let (said, before): (String, CalendarEntry.Change) = switch change {
        case let .due(day): ("Now due \(WSDay.label(day) ?? day)", .due(item.date))
        case .status: ("Done", .status(item.status))
        case let .pause(day): (PutOff.done(until: day), paused)
        case .bringBack: ("Brought back", paused)
        }
        try await send(item, change)
        wayBack = (item, before)
        lastChange = WatchChange(id: item.id, said: "\(said): \(entry.title)", undo: [:])
    }

    func undoChange() async {
        guard let wayBack, lastChange != nil else { return }
        lastChange = nil
        do { try await send(wayBack.item, wayBack.change) } catch { undoFailure = error.localizedDescription }
    }

    /// Saves, then reads the days again: it may belong on another one now.
    private func send(_ item: GSAMCalendarItem, _ change: CalendarEntry.Change) async throws {
        guard let client = session?.client else { return }
        switch change {
        case let .due(day) where item.kind == "goal": _ = try await client.updateGoal(item.id, ["targetDate": .string(day)])
        case let .due(day): try await client.updateTask(id: item.id, fields: ["dueDate": .string(day)])
        case let .status(status): try await client.updateTask(id: item.id, fields: ["status": .string(status)])
        case let .pause(day): _ = try await client.putOff(taskId: item.id, until: day)
        case .bringBack: _ = try await client.bringBack(taskId: item.id)
        }
        await loadGSAM()
    }

    /// GSAM's tasks, routines and goals for the window, from every company:
    /// John's own, or everyone's when he shows his agents' work.
    func loadGSAM() async {
        guard let session, let request = gsamRequest else { return }
        await SavedAnswers.first(if: !hasLoaded) { await loadGSAM() }
        let window = request.window, scope = request.scope
        let from = CalendarMath.iso(window.start, calendar: calendar)
        let to = CalendarMath.iso(window.end.addingTimeInterval(-1), calendar: calendar)
        let client = session.client, calendar = calendar, me = session.account.userId
        do {
            let pairs = try await withThrowingTaskGroup(of: [(Company, GSAMCalendarItem)].self) { group in
                for company in session.companies {
                    group.addTask {
                        // A bonus: without it, the calendar is as it was.
                        async let paused = (try? await client.putOffTasks(companyId: company.id)) ?? []
                        let items = try await client.companyCalendar(companyId: company.id, from: from, to: to, scope: scope).items
                        let back = await paused.filter { scope == .all || [$0.tabledByUserId, $0.assigneeUserId].contains(me) }
                        return (items + back.compactMap { GSAMCalendarItem(back: $0, calendar: calendar) }).map { (company, $0) }
                    }
                }
                var all: [(Company, GSAMCalendarItem)] = []
                for try await items in group { all += items }
                return all
            }
            // The days or the switch moved on meanwhile: that load has the say.
            guard request == gsamRequest else { return }
            gsam = CalendarLayers.entries(pairs, calendar: calendar)
            // From the saved copies, the server is still to be asked.
            if !SavedAnswers.only { hasLoaded = true }
            gsamFailed = false
        } catch is CancellationError {
        } catch {
            gsamFailed = true
        }
    }
}
