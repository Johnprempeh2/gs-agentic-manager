import EventKit
import EventKitUI
import SwiftUI
import UIKit

// MARK: Permission

/// Above the calendar until John lets GSAM read it. GSAM's own layer still shows.
struct CalendarPermissionCard: View {
    let permission: CalendarModel.Permission
    let ask: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(title, systemImage: permission == .notAsked ? "calendar.badge.plus" : "calendar.badge.exclamationmark")
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.foreground)
            Text(message)
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
            if permission == .notAsked {
                Label("Your GSAM tasks show here too; your agents' work is a tap away.", systemImage: "sparkles")
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
                Button(action: ask) {
                    Text("Show my calendars").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            } else {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.gsTap)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: 20)
    }

    private var title: String {
        switch permission {
        case .notAsked: "See all your calendars here"
        case .writeOnly: "GSAM can add events, not see them"
        case .denied, .granted: "GSAM can't see your calendar"
        }
    }

    private var message: String {
        switch permission {
        case .notAsked:
            "iCloud, Google, Outlook and any account on this \(UIDevice.current.model), beside your own GSAM tasks. Your calendar stays on this device."
        case .writeOnly:
            "To show your events, open Settings › Apps › GSAM › Calendars and choose Full Access."
        case .denied, .granted:
            "To show your events, open Settings › Apps › GSAM › Calendars and choose Full Access. Your GSAM tasks still show."
        }
    }
}

// MARK: Event details

/// Time, place, notes, people and the call link for an event; for a GSAM
/// item, what it is and who owns it.
struct CalendarEntrySheet: View {
    let entry: CalendarEntry
    let model: CalendarModel
    let session: Session
    let lead: AgentRow?
    let canEdit: Bool
    let edit: (String) -> Void
    @State private var prepping = false
    @State private var client: WSOrganisation?
    @State private var note: String?
    @State private var failure: String?
    @State private var changing = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    if let note {
                        Label(note, systemImage: "checkmark.circle.fill")
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.primary)
                            .task(id: note) { AccessibilityNotification.Announcement(note).post() }
                    }
                    if let failure {
                        Text(failure).font(GS.font(.footnote)).foregroundStyle(GS.destructive)
                    }
                    heading
                    if let meeting = entry.meeting { event(meeting) } else { gsam }
                }
                .padding(20)
            }
            .background(GS.background)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                if canEdit, let meeting = entry.meeting, model.calendar(meeting.calendarId)?.allowsEdits != false {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Edit") {
                            dismiss()
                            edit(meeting.id)
                        }
                    }
                }
            }
            .sheet(isPresented: $prepping) {
                if let meeting = entry.meeting {
                    if meeting.end <= .now {
                        PrepSheet(writeUp: meeting, lead: lead, session: session, note: $note) { text in
                            guard await send(text) else { return false }
                            MeetingsModel.done(meeting.occurrence)
                            return true
                        }
                    } else {
                        PrepSheet(text: meeting.prepMessage(client: client), lead: leadName) { text in await send(text) }
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .sensoryFeedback(.success, trigger: note) { _, new in new != nil }
        .task(id: lead?.company.id) {
            guard let meeting = entry.meeting, !meeting.attendees.isEmpty, let company = lead?.company,
                  let clients = await session.client.meetingClients(of: company) else { return }
            withAnimation(.snappy) { client = meeting.client(among: clients) }
        }
    }

    private var leadName: String { lead?.agent.name ?? "your lead" }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Circle().fill(EntryStyle.color(entry, model: model)).frame(width: 10, height: 10).accessibilityHidden(true)
                Text(EntryStyle.calendarName(entry, model: model).uppercased())
                    .font(GS.font(.caption2, .bold))
                    .kerning(0.8)
                    .foregroundStyle(GS.mutedForeground)
            }
            Text(entry.title)
                .font(GS.font(.title2, .bold))
                .foregroundStyle(GS.foreground)
                .fixedSize(horizontal: false, vertical: true)
            Text(when)
                .font(GS.font(.subheadline, .medium))
                .foregroundStyle(GS.mutedForeground)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private var when: String {
        let day = entry.start.formatted(.dateTime.weekday(.wide).day().month(.wide))
        if entry.kind == .task || entry.kind == .paused { return "\(entry.dayWord) \(day)" }
        if entry.isAllDay { return "\(day), all day" }
        if entry.kind == .routine { return "\(day) at \(entry.start.formatted(date: .omitted, time: .shortened))" }
        return "\(day), \(EntryStyle.time(entry)) (\(Meeting.duration(entry.end.timeIntervalSince(entry.start))))"
    }

    @ViewBuilder
    private func event(_ meeting: Meeting) -> some View {
        GSAdaptiveStack(spacing: 10) {
            if let link = meeting.meetingLink {
                Button { openURL(link.url) } label: {
                    Label("Join on \(link.service.rawValue)", systemImage: "video.fill").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            }
            Button { prepping = true } label: {
                Label(meeting.end <= .now ? "Write it up" : "Ask \(leadName) to prep me", systemImage: "sparkles")
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .buttonStyle(.bordered)
            .tint(GS.primary)
            .buttonBorderShape(.capsule)
        }
        .font(GS.font(.subheadline, .semibold))
        if let client, let company = lead?.company, let href = client.href(in: company) {
            MeetingClientCard(client: client, company: company, session: session) {
                dismiss()
                NotificationRouter.shared.pendingLink = .open(href)
            }
        }
        if let place = meeting.place, meeting.meetingLink?.service.rawValue != place {
            detail("Location", symbol: "mappin.and.ellipse", place)
        }
        if !meeting.attendees.isEmpty {
            detail("\(meeting.attendees.count) \(meeting.attendees.count == 1 ? "person" : "people")", symbol: "person.2", meeting.attendees.joined(separator: "\n"))
        }
        if let notes = meeting.notes?.trimmingCharacters(in: .whitespacesAndNewlines), !notes.isEmpty {
            detail("Notes", symbol: "note.text", notes)
        }
    }

    @ViewBuilder
    private var gsam: some View {
        if let item = entry.item {
            detail("What", symbol: entry.symbol, [entry.kindLabel, item.identifier, entry.kind == .paused ? nil : item.closed ? "Closed" : TaskItem.statusLabel(item.status)].compactMap { $0 }.joined(separator: " · "))
            if let agent = item.agentName { detail("Agent", symbol: "cpu", agent) }
            if let goal = item.goalTitle { detail("Goal", symbol: "flag", goal) }
            if entry.kind == .routine, item.runCount > 1 {
                detail("Runs", symbol: "clock", "\(item.runCount) times that day: \(item.times.prefix(8).joined(separator: ", "))\(item.times.count > 8 ? "…" : "")")
            }
            if entry.kind == .routine {
                Button {
                    dismiss()
                    NotificationRouter.shared.pendingLink = .open("gsam://settings/routines")
                } label: {
                    Label("Change routines", systemImage: "slider.horizontal.3").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            }
            if entry.kind == .paused {
                PausedTaskActions(title: entry.title, isWorking: changing, onDay: { change(.pause(until: $0)) }) { change(.bringBack) }
            } else if !item.closed, [.task, .goal].contains(entry.kind) {
                GSAdaptiveStack(spacing: GS.Space.l) {
                    NewDateMenu(about: entry.title, now: session.client.now(), due: item.date, soon: entry.kind == .task) { change(.due($0)) }
                    if entry.kind == .task {
                        WatchAction(label: "Mark as done", symbol: "checkmark.circle", spoken: "Mark \(entry.title) as done") { change(.status("done")) }
                    }
                }
                .disabled(changing)
            }
            if let href = entry.href {
                Button {
                    dismiss()
                    NotificationRouter.shared.pendingLink = .open(href)
                } label: {
                    Label("Open task", systemImage: "arrow.up.forward").frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
            }
        }
    }

    private func detail(_ title: String, symbol: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(title, systemImage: symbol)
                .font(GS.font(.caption, .bold))
                .foregroundStyle(GS.mutedForeground)
            Text(text)
                .font(GS.font(.body))
                .foregroundStyle(GS.foreground)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.border))
        .accessibilityElement(children: .combine)
    }

    /// The calendar says what changed, and offers Undo.
    private func change(_ change: CalendarEntry.Change) {
        Task {
            changing = true
            defer { changing = false }
            do {
                try await model.change(entry, to: change)
                dismiss()
            } catch {
                failure = error.localizedDescription
            }
        }
    }

    private func send(_ text: String) async -> Bool {
        do {
            note = try await MeetingsModel.sendPrep(text, to: lead?.id, client: session.client)
            failure = nil
            return true
        } catch {
            failure = "Couldn't send it: \(error.localizedDescription)"
            return false
        }
    }
}

// MARK: Calendars

/// Which calendars show, where new events go, adding an account, and the
/// (off, not yet possible) sharing with agents.
struct CalendarsSheet: View {
    @Bindable var model: CalendarModel
    @AppStorage(AgentCalendarSharing.key) private var shares = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL

    var body: some View {
        NavigationStack {
            SettingsScroll {
                Text("Calendars from any app you add to your \(UIDevice.current.model) show here: iCloud, Google, Outlook and more.")
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, 8)
                ForEach(model.accounts, id: \.account) { group in
                    SettingsSection(group.account) {
                        ForEach(group.calendars) { calendar in
                            Toggle(isOn: Binding(
                                get: { !model.hidden.contains(calendar.id) },
                                set: { shown in if shown { model.hidden.remove(calendar.id) } else { model.hidden.insert(calendar.id) } }
                            )) {
                                Label {
                                    Text(calendar.title).foregroundStyle(GS.foreground)
                                } icon: {
                                    Circle().fill(calendar.color).frame(width: 12, height: 12)
                                }
                            }
                            .tint(calendar.color)
                        }
                    }
                }
                if model.permission != .granted {
                    SettingsSection {
                        Text("Allow GSAM to see your calendar to choose calendars here.")
                            .font(GS.font(.footnote))
                            .foregroundStyle(GS.mutedForeground)
                    }
                }
                SettingsSection {
                    Toggle(isOn: $model.showsGSAM) {
                        SettingsLabel(title: "My tasks and goals", symbol: "sparkles", subtitle: "What you own in GSAM, tinted")
                    }
                    .tint(GS.primary)
                    // Saved only when John flips it (never in an init or a view body).
                    Toggle(isOn: Binding(get: { model.showsAgentWork }, set: { model.setShowsAgentWork($0) })) {
                        SettingsLabel(title: "Show my agents' work", symbol: "cpu", subtitle: "Their tasks and scheduled routines, dashed and labelled with the agent")
                    }
                    .tint(GS.primary)
                    .disabled(!model.showsGSAM)
                } header: {
                    Text("GSAM")
                }
                if model.permission == .granted, !model.calendars.isEmpty {
                    SettingsSection("New events") {
                        SettingsPicker("Add new events to", selection: $model.newEventCalendarId) {
                            Text("\(UIDevice.current.model) default").tag(String?.none)
                            ForEach(model.calendars.filter(\.allowsEdits)) { calendar in
                                Text("\(calendar.title) (\(calendar.account))").tag(Optional(calendar.id))
                            }
                        }
                    }
                }
                SettingsSection {
                    Button { openCalendarAccounts() } label: {
                        SettingsLabel(
                            title: "Add an account", symbol: "person.crop.circle.badge.plus",
                            subtitle: "In Settings › Apps › Calendar › Calendar Accounts, add Google, Outlook, Yahoo or another account. Its calendars then show here."
                        )
                    }
                    .buttonStyle(.plain)
                }
                SettingsSection {
                    Toggle(isOn: $shares) {
                        VStack(alignment: .leading, spacing: 2) {
                            GSAdaptiveStack(spacing: 6) {
                                Text("Let my agents see my calendar")
                                Text("Coming soon")
                                    .font(GS.font(.caption2, .bold))
                                    .padding(.horizontal, 6).padding(.vertical, 2)
                                    .background(Capsule().fill(GS.limeWash))
                                    .foregroundStyle(GS.primary)
                            }
                            Text("When it's ready: only the next 7 days of busy and free times, with titles, go to your lead. Nothing leaves this \(UIDevice.current.model) now.")
                                .font(GS.font(.caption))
                                .foregroundStyle(GS.mutedForeground)
                        }
                    }
                    .tint(GS.primary)
                    .disabled(!AgentCalendarSharing.serverAccepts)
                } header: {
                    Text("Privacy")
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle("Calendars")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .presentationDetents([.large])
    }

    /// iOS has no public link to Calendar Accounts: try the Calendar app's
    /// settings page, then GSAM's own.
    private func openCalendarAccounts() {
        // Public API only: private Settings links risk App Review. The sheet spells out the path.
        openURL(URL(string: UIApplication.openSettingsURLString)!)
    }
}

// MARK: Create and edit

enum EventEdit: Identifiable {
    case new(start: Date)
    case existing(String)

    var id: String {
        switch self {
        case let .new(start): "new-\(start.timeIntervalSince1970)"
        case let .existing(id): id
        }
    }
}

/// Apple's own event editor, in the calendar John picks (it has a calendar
/// row). It runs in its own process, so adding works even before GSAM may
/// read the calendar.
struct EventEditor: UIViewControllerRepresentable {
    let edit: EventEdit
    let calendarId: String?
    let saved: () -> Void

    func makeUIViewController(context: Context) -> EKEventEditViewController {
        let store = EventKitCalendar.store
        let controller = EKEventEditViewController()
        controller.eventStore = store
        controller.editViewDelegate = context.coordinator
        switch edit {
        case let .new(start):
            let event = EKEvent(eventStore: store)
            event.startDate = start
            event.endDate = start.addingTimeInterval(3600)
            if let calendarId, let calendar = store.calendar(withIdentifier: calendarId) { event.calendar = calendar }
            controller.event = event
        case let .existing(id):
            controller.event = store.event(withIdentifier: id)
        }
        return controller
    }

    func updateUIViewController(_ controller: EKEventEditViewController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(saved: saved) }

    final class Coordinator: NSObject, EKEventEditViewDelegate {
        let saved: () -> Void
        init(saved: @escaping () -> Void) { self.saved = saved }

        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            if action != .canceled { saved() }
            controller.dismiss(animated: true)
        }
    }
}
