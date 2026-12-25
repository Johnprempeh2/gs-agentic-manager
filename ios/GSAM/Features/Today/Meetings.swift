import EventKit
import Observation
import SwiftUI
import UIKit

/// One calendar event, read on the phone. Nothing here goes to the server
/// unless John taps Prep and sends it.
struct Meeting: Identifiable, Equatable, Sendable {
    let id: String
    var title: String
    var start: Date
    var end: Date
    var isAllDay = false
    /// John said no to it.
    var declined = false
    var location: String?
    var url: URL?
    var notes: String?
    /// The other people invited: names, or emails when there is no name.
    var attendees: [String] = []
    /// The phone calendar it is in (EventKit's calendar identifier).
    var calendarId: String? = nil

    /// The calendar on this device.
    static var source: CalendarSource {
        #if DEBUG
        if DemoMode.meetingsDemo { return DemoCalendar() }
        #endif
        return EventKitCalendar()
    }

    /// How many meetings Today shows, and how far ahead it looks.
    static let shown = 3
    static let window: TimeInterval = 24 * 3600

    /// The next meetings: not ended, starting in the next 24 hours, no
    /// all-day or declined ones, soonest first, three at most.
    static func upcoming(_ events: [Meeting], now: Date) -> [Meeting] {
        events
            .filter { !$0.isAllDay && !$0.declined && $0.end > now && $0.start < now.addingTimeInterval(window) }
            .sorted { $0.start < $1.start }
            .prefix(shown)
            .map { $0 }
    }

    /// How long after a meeting Today still offers to write it up.
    static let writeUpWindow: TimeInterval = 3 * 3600

    /// Held with other people, so something may have been agreed.
    var canWriteUp: Bool { !isAllDay && !declined && !attendees.isEmpty }

    /// The meeting with other people that finished last, if that was recent.
    static func justFinished(_ events: [Meeting], now: Date) -> Meeting? {
        events
            .filter { $0.canWriteUp && $0.end <= now && $0.end > now.addingTimeInterval(-writeUpWindow) }
            .max { $0.end < $1.end }
    }

    /// One date of a repeating meeting: they all share an id.
    var occurrence: String { "\(id) \(Int(start.timeIntervalSince1970))" }

    // MARK: Meeting links

    enum Service: String, Equatable, Sendable { case zoom = "Zoom", teams = "Teams", meet = "Meet" }

    /// The video call link, found in the URL, then the location, then the notes.
    var meetingLink: (service: Service, url: URL)? {
        for text in [url?.absoluteString, location, notes].compactMap({ $0 }) {
            if let found = Self.meetingLink(in: text) { return found }
        }
        return nil
    }

    static func meetingLink(in text: String) -> (service: Service, url: URL)? {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return nil }
        for match in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            // Only links written out in full; a bare "zoom.us" in a sentence is not one.
            guard let range = Range(match.range, in: text), text[range].lowercased().hasPrefix("http"),
                  let url = match.url, let host = url.host()?.lowercased() else { continue }
            if host == "zoom.us" || host.hasSuffix(".zoom.us") { return (.zoom, url) }
            if host == "teams.microsoft.com" || host == "teams.live.com" { return (.teams, url) }
            if host == "meet.google.com" { return (.meet, url) }
        }
        return nil
    }

    /// Where it is: the location (unless it is just the call link), else the call's service.
    var place: String? {
        if let location = location?.trimmingCharacters(in: .whitespacesAndNewlines), !location.isEmpty, !location.hasPrefix("http") {
            return location
        }
        return meetingLink?.service.rawValue
    }

    // MARK: Prep

    /// What "Prep" sends the lead agent. John sees and can change it first.
    func prepMessage(locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let time = start.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: timeZone))
        var text = "Please prepare me for my meeting: \(title) at \(time), \(Self.duration(end.timeIntervalSince(start)))."
        if !attendees.isEmpty { text += " With: \(attendees.joined(separator: ", "))." }
        let notes = (notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // One full stop at the end, even when the notes already have one.
        let cut = String(notes.prefix(500)).trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
        if !cut.isEmpty { text += " Notes: \(cut)." }
        return text + " Give me a short brief: who they are, what we last discussed, open items, and two questions to ask."
    }

    /// Starts the note to the lead agent after a meeting; John adds what was agreed.
    var writeUpMessage: String {
        let people = attendees.isEmpty ? "" : " with \(attendees.formatted(.list(type: .and)))"
        return "My meeting \"\(title)\"\(people) has finished. Please make a task for each follow-up, and ask me if anything is unclear.\n\nWhat we agreed: "
    }

    /// "30 minutes", "1 hour", "1 hour 30 minutes".
    static func duration(_ seconds: TimeInterval) -> String {
        let minutes = max(0, Int((seconds / 60).rounded()))
        let hours = minutes / 60, rest = minutes % 60
        let h = hours == 1 ? "1 hour" : "\(hours) hours"
        let m = rest == 1 ? "1 minute" : "\(rest) minutes"
        if hours == 0 { return m }
        return rest == 0 ? h : "\(h) \(m)"
    }
}

// MARK: Calendar source

/// `writeOnly`: GSAM may add events but not read them (iOS 17's add-only access).
enum CalendarAccess: Sendable { case notAsked, granted, denied, writeOnly }

/// Where meetings come from: EventKit on the phone, or a fake in tests and demos.
protocol CalendarSource: Sendable {
    var access: CalendarAccess { get }
    func requestAccess() async -> Bool
    func events(from: Date, to: Date) -> [Meeting]
    /// Every calendar on the phone, from every account (iCloud, Google, Exchange…).
    func calendars() -> [DeviceCalendar]
    /// Where iOS puts new events unless John picks another calendar.
    var defaultCalendarId: String? { get }
}

extension CalendarSource {
    func calendars() -> [DeviceCalendar] { [] }
    var defaultCalendarId: String? { nil }
}

struct EventKitCalendar: CalendarSource {
    // EKEventStore is thread-safe for reads; one store for the app.
    nonisolated(unsafe) static let store = EKEventStore()

    var access: CalendarAccess {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .notDetermined: .notAsked
        case .fullAccess: .granted
        case .writeOnly: .writeOnly
        default: .denied
        }
    }

    func calendars() -> [DeviceCalendar] {
        Self.store.calendars(for: .event).map { calendar in
            DeviceCalendar(
                id: calendar.calendarIdentifier,
                title: calendar.title,
                account: calendar.source?.title ?? "On My \(UIDevice.current.model)",
                rgb: DeviceCalendar.rgb(calendar.cgColor),
                allowsEdits: calendar.allowsContentModifications
            )
        }
    }

    var defaultCalendarId: String? { Self.store.defaultCalendarForNewEvents?.calendarIdentifier }

    func requestAccess() async -> Bool {
        (try? await Self.store.requestFullAccessToEvents()) ?? false
    }

    func events(from: Date, to: Date) -> [Meeting] {
        let predicate = Self.store.predicateForEvents(withStart: from, end: to, calendars: nil)
        return Self.store.events(matching: predicate).map { event in
            let others = (event.attendees ?? []).filter { !$0.isCurrentUser }
            return Meeting(
                id: event.eventIdentifier ?? UUID().uuidString,
                title: event.title ?? "Untitled meeting",
                start: event.startDate,
                end: event.endDate,
                isAllDay: event.isAllDay,
                declined: event.attendees?.first(where: \.isCurrentUser)?.participantStatus == .declined,
                location: event.location,
                url: event.url,
                notes: event.notes,
                attendees: others.compactMap { person in
                    if let name = person.name, !name.isEmpty { return name }
                    let address = person.url.absoluteString
                    return address.hasPrefix("mailto:") ? String(address.dropFirst(7)) : address
                },
                calendarId: event.calendar?.calendarIdentifier
            )
        }
    }
}

// MARK: Model

@MainActor
@Observable
final class MeetingsModel {
    enum State: Equatable { case notAsked, denied, loaded([Meeting]) }

    private(set) var state: State = .notAsked
    /// Finished a short while ago, and not written up yet.
    private(set) var finished: Meeting?
    @ObservationIgnored let source: CalendarSource

    /// The Settings switch; on until John turns it off.
    static let showKey = "meetings.showOnToday"
    /// The last meeting written up or put away.
    static let writtenUpKey = "meetings.writtenUp"
    /// Words that did not send from an alert: the meeting, then what was said. Its write-up starts with them.
    static let unsentKey = "meetings.unsent"

    /// It is with the lead agent, or not needed.
    static func done(_ occurrence: String, defaults: UserDefaults = .standard) {
        defaults.set(occurrence, forKey: writtenUpKey)
        if defaults.stringArray(forKey: unsentKey)?.first == occurrence { defaults.removeObject(forKey: unsentKey) }
    }

    static func unsent(_ occurrence: String, defaults: UserDefaults = .standard) -> String {
        guard let saved = defaults.stringArray(forKey: unsentKey), saved.count == 2, saved[0] == occurrence else { return "" }
        return saved[1]
    }

    init(source: CalendarSource) {
        self.source = source
    }

    /// Reads the calendar again, only if John already allowed it.
    func refresh(now: Date = .now) {
        switch source.access {
        case .notAsked: state = .notAsked
        case .denied, .writeOnly: state = .denied
        case .granted: load(now: now)
        }
    }

    private func load(now: Date) {
        let events = source.events(from: now.addingTimeInterval(-Meeting.writeUpWindow), to: now.addingTimeInterval(Meeting.window))
        state = .loaded(Meeting.upcoming(events, now: now))
        let last = Meeting.justFinished(events, now: now)
        finished = last?.occurrence == UserDefaults.standard.string(forKey: Self.writtenUpKey) ? nil : last
    }

    /// Written up, or not needed: Today stops offering it.
    func putAway(_ meeting: Meeting) {
        Self.done(meeting.occurrence)
        finished = nil
    }

    /// Asks for calendar access (John tapped "Show my meetings"), then reads it.
    func ask(now: Date = .now) async {
        if await source.requestAccess() { load(now: now) } else { state = .denied }
    }

    /// Sends the prep text into the lead agent's chat. Returns "Sent to <lead>."
    static func sendPrep(_ text: String, client: GSAMClient) async throws -> String {
        try await SiriCommands(client: client).tell(agentId: nil, message: text)
    }
}

// MARK: Today card

/// "Next meetings" on Today: the next three in 24 hours, each with Join and Prep.
struct MeetingsCard: View {
    let session: Session
    let agents: AgentsModel
    /// Opens the Calendar tab.
    var openCalendar: () -> Void = {}
    @State private var model = MeetingsModel(source: Meeting.source)
    @AppStorage(MeetingsModel.showKey) private var shows = true
    @State private var prepping: Prep?
    @State private var writingUp: Meeting?
    @State private var note: String?
    @State private var failure: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    struct Prep: Identifiable { let id: String; var text: String }

    private var leadName: String {
        guard case let .loaded(rows) = agents.state, let lead = rows.first(where: \.isLead) else { return "your lead" }
        return lead.agent.name
    }

    var body: some View {
        if shows {
            content
                .task { model.refresh() }
                .onReceive(NotificationCenter.default.publisher(for: .EKEventStoreChanged)) { _ in model.refresh() }
                .sheet(item: $prepping) { prep in
                    PrepSheet(text: prep.text, lead: leadName) { text in await send(text) }
                }
                .sheet(item: $writingUp) { meeting in
                    PrepSheet(writeUp: meeting, lead: leadName) { text in
                        guard await send(text) else { return false }
                        model.putAway(meeting)
                        return true
                    }
                }
                .onChange(of: scenePhase) { _, phase in if phase == .active { model.refresh() } }
                .onChange(of: NotificationRouter.shared.meetingToWriteUp, initial: true) { openWriteUp() }
                .onChange(of: AppLock.shared.isLocked) { openWriteUp() }
        }
    }

    /// The reminder was tapped: straight to its note, once GSAM is unlocked.
    private func openWriteUp() {
        guard !AppLock.shared.isLocked, let wanted = NotificationRouter.shared.meetingToWriteUp else { return }
        NotificationRouter.shared.meetingToWriteUp = nil
        model.refresh()
        if let meeting = model.finished, meeting.occurrence == wanted { writingUp = meeting }
    }

    /// One row on Today's grouped card; the meetings, when there are any, under it.
    private var content: some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            if let meeting = model.finished {
                TodayRow(symbol: "square.and.pencil", title: meeting.title,
                         detail: "Finished at \(meeting.end.formatted(date: .omitted, time: .shortened))") {
                    action("Write up") { writingUp = meeting }
                        .accessibilityLabel("Write up \(meeting.title)")
                        .accessibilityHint("Sends what was agreed to \(leadName)")
                    Button { withAnimation { model.putAway(meeting) } } label: {
                        Image(systemName: "xmark").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
                            .gsIconButton().contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Nothing to write up")
                }
                Divider().overlay(GS.border).padding(.leading, GS.Size.icon + GS.Space.m)
            }
            switch model.state {
            case .notAsked:
                TodayRow(symbol: "calendar", title: "Meetings", detail: "So \(leadName) can prep you") {
                    action("Show") { Task { await model.ask() } }
                        .accessibilityLabel("Show my meetings")
                        .accessibilityHint("Your calendar stays on this device")
                }
            case .denied:
                TodayRow(symbol: "calendar", title: "Meetings", detail: "GSAM can't see your calendar") {
                    action("Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .accessibilityHint("Opens iOS Settings")
                }
            case let .loaded(meetings) where meetings.isEmpty:
                TodayRow(symbol: "calendar", title: "Meetings", detail: "None in the next 24 hours") {
                    action("Calendar", run: openCalendar).accessibilityHint("Opens Calendar")
                }
            case let .loaded(meetings):
                TodayRow(symbol: "calendar", title: "Meetings", detail: "Next 24 hours · \(meetings.count)") {
                    action("Calendar", run: openCalendar).accessibilityHint("Opens Calendar")
                }
                ForEach(meetings) { meeting in
                    row(meeting)
                    if meeting.id != meetings.last?.id { Divider().overlay(GS.border) }
                }
                .padding(.leading, GS.Size.icon + GS.Space.m)
                .padding(.bottom, GS.Space.xs)
            }
            if let note {
                Label(note, systemImage: "checkmark.circle.fill")
                    .font(GS.font(.footnote, .semibold))
                    .foregroundStyle(GS.primary)
                    .task(id: note) {
                        try? await Task.sleep(for: .seconds(4))
                        self.note = nil
                    }
            }
            if let failure {
                Text(failure)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.destructive)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .sensoryFeedback(.success, trigger: note) { _, new in new != nil }
    }

    /// The row's one action, in words.
    private func action(_ title: String, run: @escaping () -> Void) -> some View {
        Button(action: run) {
            Text(title)
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func row(_ meeting: Meeting) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(meeting.start, format: .dateTime.hour().minute())
                    .font(GS.font(.subheadline, .bold))
                    .monospacedDigit()
                    .foregroundStyle(GS.primary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(meeting.title)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(2)
                    Text(details(meeting))
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 8) {
                if let link = meeting.meetingLink {
                    Button { openURL(link.url) } label: {
                        Label("Join", systemImage: "video.fill").frame(minHeight: 32)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(GS.primary)
                    .foregroundStyle(GS.primaryForeground)
                    .accessibilityLabel("Join \(meeting.title) on \(link.service.rawValue)")
                }
                Button { prepping = Prep(id: meeting.id, text: meeting.prepMessage()) } label: {
                    Label("Prep with \(leadName)", systemImage: "sparkles").frame(minHeight: 32)
                }
                .buttonStyle(.bordered)
                .tint(GS.primary)
            }
            .font(GS.font(.footnote, .semibold))
        }
    }

    private func details(_ meeting: Meeting) -> String {
        var parts = [Meeting.duration(meeting.end.timeIntervalSince(meeting.start))]
        if let place = meeting.place { parts.append(place) }
        if !meeting.attendees.isEmpty {
            parts.append(meeting.attendees.count == 1 ? "1 person" : "\(meeting.attendees.count) people")
        }
        return parts.joined(separator: " · ")
    }

    private func send(_ text: String) async -> Bool {
        do {
            note = try await MeetingsModel.sendPrep(text, client: session.client)
            failure = nil
            return true
        } catch {
            failure = "Couldn't send it: \(error.localizedDescription)"
            return false
        }
    }
}

/// Shows exactly what Prep or a write-up sends, editable, before any calendar detail leaves the phone.
struct PrepSheet: View {
    @State private var text: String
    /// What it opened with, less any words kept from a write-up that did not send.
    private let start: String
    private let title: String
    private let intro: String
    /// A write-up's opening words: nothing to send until something is added.
    private let opening: String?
    private let send: (String) async -> Bool
    @State private var sending = false
    @State private var failed = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    init(text: String, lead: String, send: @escaping (String) async -> Bool) {
        _text = State(initialValue: text)
        start = text
        (title, opening, self.send) = ("Prep with \(lead)", nil, send)
        intro = "This sends these meeting details to \(lead) on your GSAM server. Change anything first."
    }

    init(writeUp meeting: Meeting, lead: String, send: @escaping (String) async -> Bool) {
        _text = State(initialValue: meeting.writeUpMessage + MeetingsModel.unsent(meeting.occurrence))
        start = meeting.writeUpMessage
        (title, opening, self.send) = ("Write up", meeting.writeUpMessage, send)
        intro = "Type or dictate what was agreed. All of this goes to \(lead) on your GSAM server, with a request to make the follow-up tasks."
    }

    /// A write-up is worth asking about; for a prep, only what was changed.
    private var unsaved: Bool { isReady && text != start }

    private var isReady: Bool {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return !words.isEmpty && words != opening?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text(intro)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                TextEditor(text: $text)
                    .font(GS.font(.body))
                    .focused($focused)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
                if opening != nil { MeetingReminderToggle().font(GS.font(.subheadline)).tint(GS.primary) }
                if failed {
                    Text("Not sent. Check your connection and try again.").font(GS.font(.footnote)).foregroundStyle(GS.destructive)
                }
            }
            .padding(16)
            .navigationTitle(title)
            .onAppear { focused = opening != nil }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") {
                        sending = true
                        Task {
                            failed = false
                            if await send(text) { dismiss() } else { failed = true }
                            sending = false
                        }
                    }
                    .disabled(sending || !isReady)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(unsaved || sending)
    }
}

/// The Settings switch for the card.
struct MeetingsSettingsToggle: View {
    @AppStorage(MeetingsModel.showKey) private var shows = true

    var body: some View {
        Toggle(isOn: $shows) { Label("Show meetings on Today", systemImage: "calendar") }
        MeetingReminderToggle()
    }
}

#if DEBUG
/// `-GSAMDemo meetings`: a calendar with a busy afternoon, already allowed.
struct DemoCalendar: CalendarSource {
    /// `-GSAMMeetingEnds YES`: one more meeting, over a minute or two after launch, for the reminder.
    private static let soon = Date(timeIntervalSince1970: (Date.now.timeIntervalSince1970 / 60).rounded(.down) * 60 + 120)

    var access: CalendarAccess { .granted }
    func requestAccess() async -> Bool { true }

    func events(from: Date, to: Date) -> [Meeting] {
        let ending = UserDefaults.standard.bool(forKey: "GSAMMeetingEnds")
            ? [Meeting(id: "d8", title: "Call with Accra office", start: Self.soon.addingTimeInterval(-1800), end: Self.soon, attendees: ["Ama Owusu"])] : []
        let base = Calendar.current.nextDate(after: .now, matching: DateComponents(minute: 0), matchingPolicy: .nextTime) ?? .now
        func at(_ hours: Double) -> Date { base.addingTimeInterval(hours * 3600) }
        return ending + [
            Meeting(id: "d9", title: "Meridian check-in", start: at(-1.75), end: at(-1), attendees: ["Sarah Okafor", "James Whitfield"]),
            Meeting(id: "d0", title: "Company offsite", start: at(-2), end: at(20), isAllDay: true),
            Meeting(
                id: "d1", title: "Northwind pricing review", start: at(0.5), end: at(1.25),
                location: "https://us02web.zoom.us/j/81234567890", notes: "Bring the revised deck. Ben wants the Q1 numbers.",
                attendees: ["Ben Carter", "Priya Shah", "ana@northwind.example"]
            ),
            Meeting(id: "d2", title: "Lunch with Kofi", start: at(2), end: at(3), location: "Dishoom, King's Cross", attendees: ["Kofi Mensah"]),
            Meeting(id: "d3", title: "Skipped standup", start: at(3), end: at(3.25), declined: true),
            Meeting(
                id: "d4", title: "Innovation Day planning", start: at(4), end: at(5),
                notes: "Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting", attendees: ["Mica", "Leah Okafor", "Sam Wu", "Tom Hale"]
            ),
        ]
    }
}
#endif
