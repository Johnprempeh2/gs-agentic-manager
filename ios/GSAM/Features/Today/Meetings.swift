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
    var emails: [String] = []
    /// The phone calendar it is in (EventKit's calendar identifier).
    var calendarId: String? = nil

    /// The calendar on this device.
    static var source: CalendarSource {
        #if DEBUG
        if DemoMode.meetingsDemo || UserDefaults.standard.bool(forKey: "GSAMMeetingEnds") { return DemoCalendar() }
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
    func prepMessage(client: WSOrganisation? = nil, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let time = start.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale, timeZone: timeZone))
        var text = "Please prepare me for my meeting: \(title) at \(time), \(Self.duration(end.timeIntervalSince(start)))."
        if !attendees.isEmpty { text += " With: \(attendees.joined(separator: ", "))." }
        if let client { text += " Client: \(client.name)." }
        let notes = (notes ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // One full stop at the end, even when the notes already have one.
        let cut = String(notes.prefix(500)).trimmingCharacters(in: CharacterSet(charactersIn: ".").union(.whitespacesAndNewlines))
        if !cut.isEmpty { text += " Notes: \(cut)." }
        return text + " Give me a short brief: who they are, what we last discussed, open items, and two questions to ask."
    }

    /// Starts the note to the lead agent after a meeting; John adds what was agreed.
    var writeUpMessage: String {
        let people = attendees.isEmpty ? "" : " with \(attendees.formatted(.list(type: .and)))"
        return "My meeting \"\(title)\"\(people) has finished. Please make a task for each follow-up, and ask me if anything is unclear.\n\n\(Self.agreedMark) "
    }

    private static let agreedMark = "What we agreed:"

    /// What was agreed, without the words that ask the agent for tasks.
    func agreed(in text: String) -> String {
        let after = text.range(of: Self.agreedMark).map { String(text[$0.upperBound...]).trimmed } ?? ""
        return after.isEmpty ? text.trimmed : after
    }

    // MARK: The client it was with

    /// Worked out on this device: nobody invited is sent anywhere to find out. Nil unless it can only be one.
    func client(among clients: [WSOrganisation]) -> WSOrganisation? {
        let domains = Set(emails.compactMap { $0.split(separator: "@").last.map { Self.plain(String($0)) } })
        let found = clients.filter { org in
            let sites = [org.domain, org.websiteURL?.host()].compactMap { $0.map(Self.plain) }.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
            return !domains.isDisjoint(with: sites) || !met(org.keyContacts ?? []).isEmpty
        }
        return found.count == 1 ? found[0] : nil
    }

    /// Which of a client's people were invited.
    func met(_ people: [WSContact]) -> [WSContact] {
        let invited = Set((attendees + emails).map(Self.plain))
        return people.filter { person in
            invited.contains(Self.plain(person.name)) || person.email.map { invited.contains(Self.plain($0)) } == true
        }
    }

    private static func plain(_ text: String) -> String {
        text.trimmed.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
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
            let email = { (person: EKParticipant) -> String? in
                let address = person.url.absoluteString
                return address.hasPrefix("mailto:") ? String(address.dropFirst(7)) : nil
            }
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
                    return email(person) ?? person.url.absoluteString
                },
                emails: others.compactMap(email),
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

    /// Sends the prep text into the chat of the lead the sheet named, else the first lead's. Returns "Sent to <lead>."
    static func sendPrep(_ text: String, to leadId: String? = nil, client: GSAMClient) async throws -> String {
        try await SiriCommands(client: client).tell(agentId: leadId, message: text)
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
    @State private var clients: [WSOrganisation] = []
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    struct Prep: Identifiable { let id: String; var text: String }

    private var leadName: String { agents.lead?.agent.name ?? "your lead" }

    var body: some View {
        if shows {
            content
                .task { model.refresh() }
                .task(id: clientsKey) { await loadClients() }
                .onReceive(NotificationCenter.default.publisher(for: .EKEventStoreChanged)) { _ in model.refresh() }
                .sheet(item: $prepping) { prep in
                    PrepSheet(text: prep.text, lead: leadName) { text in await send(text) }
                }
                .sheet(item: $writingUp) { meeting in
                    PrepSheet(writeUp: meeting, lead: agents.lead, session: session, note: $note) { text in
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

    /// The company whose clients are wanted: none until there is a meeting with other people.
    private var clientsKey: String? {
        guard case let .loaded(meetings) = model.state, meetings.contains(where: { !$0.attendees.isEmpty }) else { return nil }
        return agents.lead?.company.id
    }

    private func loadClients() async {
        guard clientsKey != nil, let company = agents.lead?.company, let found = await session.client.meetingClients(of: company) else { return }
        withAnimation(.snappy) { clients = found }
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
            // First, where the write-up's row was: under the meetings nobody sees it.
            if let note {
                Label(note, systemImage: "checkmark.circle.fill")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .padding(.vertical, GS.Space.s)
                    .task(id: note) {
                        AccessibilityNotification.Announcement(note).post()
                        try? await Task.sleep(for: .seconds(6))
                        if !Task.isCancelled { withAnimation { self.note = nil } }
                    }
            }
            if let failure {
                Text(failure)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.destructive)
            }
            if let meeting = model.finished {
                TodayRow(symbol: "square.and.pencil", title: meeting.title,
                         detail: "Finished at \(meeting.end.formatted(date: .omitted, time: .shortened))", endsInWords: true) {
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
                TodayRow(symbol: "calendar", title: "Meetings", detail: "So \(leadName) can prep you", endsInWords: true) {
                    action("Show") { Task { await model.ask() } }
                        .accessibilityLabel("Show my meetings")
                        .accessibilityHint("Your calendar stays on this device")
                }
            case .denied:
                TodayRow(symbol: "calendar", title: "Meetings", detail: "GSAM can't see your calendar", endsInWords: true) {
                    action("Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .accessibilityHint("Opens iOS Settings")
                }
            case let .loaded(meetings) where meetings.isEmpty:
                TodayRow(symbol: "calendar", title: "Meetings", detail: "None in the next 24 hours", endsInWords: true) {
                    action("Calendar", run: openCalendar).accessibilityHint("Opens Calendar")
                }
            case let .loaded(meetings):
                TodayRow(symbol: "calendar", title: "Meetings", detail: "Next 24 hours · \(meetings.count)", endsInWords: true) {
                    action("Calendar", run: openCalendar).accessibilityHint("Opens Calendar")
                }
                ForEach(meetings) { meeting in
                    row(meeting)
                    if meeting.id != meetings.last?.id { Divider().overlay(GS.border) }
                }
                .padding(.leading, GS.Size.icon + GS.Space.m)
                .padding(.bottom, GS.Space.xs)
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
        let client = meeting.client(among: clients)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(meeting.start, format: .dateTime.hour().minute())
                    .font(GS.font(.subheadline, .bold))
                    .monospacedDigit()
                    .foregroundStyle(GS.primary)
                VStack(alignment: .leading, spacing: 2) {
                    Text(meeting.title)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .gsLineLimit(2)
                    Text(details(meeting))
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .gsLineLimit(2)
                }
            }
            .accessibilityElement(children: .combine)
            if let client, let href = agents.lead.flatMap({ client.href(in: $0.company) }) {
                MeetingClientLine(client: client) { NotificationRouter.shared.pendingLink = .open(href) }
            }
            GSAdaptiveStack(spacing: 8) {
                if let link = meeting.meetingLink {
                    Button { openURL(link.url) } label: {
                        Label("Join", systemImage: "video.fill").frame(minHeight: 32)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(GS.primary)
                    .foregroundStyle(GS.primaryForeground)
                    .accessibilityLabel("Join \(meeting.title) on \(link.service.rawValue)")
                }
                Button { prepping = Prep(id: meeting.id, text: meeting.prepMessage(client: client)) } label: {
                    Label("Prep with \(leadName)", systemImage: "sparkles").frame(minHeight: 32)
                }
                .buttonStyle(.bordered)
                .tint(GS.primary)
                .accessibilityLabel("Prep with \(leadName) for \(meeting.title)")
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
            note = try await MeetingsModel.sendPrep(text, to: agents.lead?.id, client: session.client)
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
    private let lead: String
    private let send: (String) async -> Bool
    /// A write-up can go on a client's page as well. Nil for a prep.
    private var writeUp: (meeting: Meeting, session: Session, note: Binding<String?>)?
    @State private var hasClients = false
    @State private var client: WSOrganisation?
    @State private var picking = false
    /// Sent, but not on the client's page: why.
    @State private var notKept: String?
    /// The lead's own: its clients, never another company's.
    private var company: Company?
    @State private var sending = false
    @State private var failed = false
    @FocusState private var focused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.dismiss) private var dismiss

    init(text: String, lead: String, send: @escaping (String) async -> Bool) {
        _text = State(initialValue: text)
        start = text
        (title, opening, self.lead, self.send) = ("Prep with \(lead)", nil, lead, send)
        intro = "This sends these meeting details to \(lead) on your GSAM server. Change anything first."
    }

    init(writeUp meeting: Meeting, lead: AgentRow?, session: Session, note: Binding<String?>, send: @escaping (String) async -> Bool) {
        writeUp = (meeting, session, note)
        company = lead?.company
        let lead = lead?.agent.name ?? "your lead"
        _text = State(initialValue: meeting.writeUpMessage + MeetingsModel.unsent(meeting.occurrence))
        start = meeting.writeUpMessage
        (title, opening, self.lead, self.send) = ("Write up", meeting.writeUpMessage, lead, send)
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
            Group {
                // Large text needs more than one screen; else the words get all the room there is.
                if typeSize.isAccessibilitySize { ScrollView { fields } } else { fields }
            }
            .navigationTitle(title)
            .onAppear { focused = opening != nil }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { Task { await deliver() } }
                        .disabled(sending || !isReady)
                }
            }
            .sheet(isPresented: $picking) {
                if let writeUp, let company { ClientPickerSheet(session: writeUp.session, company: company) { client = $0 } }
            }
            .alert("Sent to \(lead)", isPresented: .constant(notKept != nil), presenting: notKept) { _ in
                Button("OK") { dismiss() }
            } message: { Text($0) }
            .task(id: company?.id) { await findClient() }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(unsaved || sending)
    }

    private var fields: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(intro)
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
            TextEditor(text: $text)
                .font(GS.font(.body))
                .frame(minHeight: typeSize.isAccessibilitySize ? 280 : nil)
                .focused($focused)
                .scrollContentBackground(.hidden)
                .padding(8)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
            if hasClients { keepRow }
            if opening != nil { MeetingReminderToggle().font(GS.font(.subheadline)) }
            if failed {
                Text("Not sent. Check your connection and try again.").font(GS.font(.footnote)).foregroundStyle(GS.destructive)
            }
        }
        .padding(16)
    }

    private var keepRow: some View {
        Group {
            if let client {
                Menu {
                    Button("Choose another client", systemImage: "building.2") { picking = true }
                    Button("Do not keep it", systemImage: "xmark") { self.client = nil }
                } label: { keepLabel("\(client.name)\u{2019}s page", symbol: "chevron.up.chevron.down") }
            } else {
                Button { picking = true } label: { keepLabel("Choose a client", symbol: "chevron.forward") }
            }
        }
        .buttonStyle(.plain)
    }

    private func keepLabel(_ value: String, symbol: String) -> some View {
        GSAdaptiveStack(spacing: GS.Space.s) {
            Text("Also keep it on").foregroundStyle(GS.foreground)
            Spacer(minLength: 0)
            HStack(spacing: GS.Space.s) {
                Text(value).foregroundStyle(GS.mutedForeground).multilineTextAlignment(.trailing)
                Image(systemName: symbol).foregroundStyle(GS.primary).accessibilityHidden(true)
            }
        }
        .font(GS.font(.subheadline))
        .frame(minHeight: GS.Size.control)
        .contentShape(Rectangle())
    }

    /// Suggests one when only one fits. Any other can still be chosen.
    private func findClient() async {
        guard let writeUp, let company, let clients = await writeUp.session.client.meetingClients(of: company) else { return }
        client = writeUp.meeting.client(among: clients)
        withAnimation(.snappy) { hasClients = !clients.isEmpty }
    }

    /// To the lead first: the words are then safe, whatever the client's page says.
    private func deliver() async {
        (sending, failed) = (true, false)
        defer { sending = false }
        guard await send(text) else { return failed = true }
        if let (meeting, session, note) = writeUp, let company, let client {
            do {
                // The list has only the key contacts.
                let people = (try? await session.client.wsOrganisation(companyId: company.id, id: client.id))?.contacts ?? client.keyContacts ?? []
                try await session.client.logContact(ContactLog(after: meeting, saying: meeting.agreed(in: text), with: meeting.met(people)),
                                                    companyId: company.id, clientId: client.id, dealId: nil)
                note.wrappedValue = "Sent to \(lead), and kept on \(client.name)\u{2019}s page."
            } catch {
                return notKept = "It could not be kept on \(client.name)\u{2019}s page. \(error.localizedDescription)"
            }
        }
        dismiss()
    }
}

/// The Settings switch for the card.
struct MeetingsSettingsToggle: View {
    @AppStorage(MeetingsModel.showKey) private var shows = true

    var body: some View {
        Toggle(isOn: $shows) { SettingsLabel(title: "Show meetings on Today", symbol: "calendar") }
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
                notes: "Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting", attendees: ["Mica", "Sarah Okafor", "Sam Wu", "Tom Hale"]
            ),
        ]
    }
}
#endif
