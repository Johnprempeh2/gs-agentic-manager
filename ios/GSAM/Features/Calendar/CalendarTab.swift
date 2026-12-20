import EventKit
import SwiftUI

/// The Calendar tab: every calendar on the phone (any account John added in
/// iOS Settings) with John's own GSAM tasks and goals as a tinted layer, and
/// his agents' work (dashed) when he turns it on. Day, 3 Day, Week, Month and
/// List; swipe to move, pinch to zoom the hours, tap an event for its details.
/// The calendar stays on the phone.
struct CalendarTab: View {
    let session: Session
    let agents: AgentsModel
    @State private var model: CalendarModel
    @State private var opened: CalendarEntry?
    @State private var showsCalendars = false
    @State private var editing: EventEdit?
    /// +1 forward, -1 back: which way the last swipe slid.
    @State private var direction = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL

    init(session: Session, agents: AgentsModel) {
        self.session = session
        self.agents = agents
        _model = State(initialValue: CalendarModel(source: Self.source, session: session))
    }

    static var source: CalendarSource {
        #if DEBUG
        if DemoMode.calendarDemo { return DemoCalendarTab() }
        #endif
        return EventKitCalendar()
    }

    private var isDemo: Bool {
        #if DEBUG
        DemoMode.calendarDemo
        #else
        false
        #endif
    }

    private var calendar: Calendar { model.calendar }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                header
                if model.permission != .granted {
                    CalendarPermissionCard(permission: model.permission) { Task { await model.ask() } }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 8)
                }
                content
                    .id(pageKey)
                    .gsTransition(.asymmetric(
                        insertion: .move(edge: direction > 0 ? .trailing : .leading).combined(with: .opacity),
                        removal: .move(edge: direction > 0 ? .leading : .trailing).combined(with: .opacity)
                    ))
                    .frame(maxHeight: .infinity, alignment: .top)
                    .clipped()
                    .simultaneousGesture(swipe)
                    // The swipe, for VoiceOver and Voice Control.
                    .accessibilityAction(named: Text(pageName(1))) { page(1) }
                    .accessibilityAction(named: Text(pageName(-1))) { page(-1) }
            }
            .background(GS.background)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Today") { go(to: .now) }
                        .fontWeight(.semibold)
                        .disabled(calendar.isDateInToday(model.selected) && model.mode != .month)
                }
                ToolbarItem(placement: .principal) {
                    // The inline title cut to "Sun 20 D…" on a small phone and "Dec 2…" at large text:
                    // shrink it to fit instead, as one line.
                    Text(title)
                        .font(GS.font(.headline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(1)
                        .minimumScaleFactor(0.6)
                        .accessibilityAddTraits(.isHeader)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Toggle(isOn: Binding(get: { model.showsAgentWork }, set: { model.setShowsAgentWork($0) })) {
                        Label("Show my agents' work", systemImage: "cpu")
                    }
                    .toggleStyle(.button)
                    .disabled(!model.showsGSAM)
                    .accessibilityHint("Adds your agents' tasks and routines, dashed")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showsCalendars = true } label: { Label("Calendars", systemImage: "square.stack") }
                        .accessibilityHint("Choose which calendars show")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { newEvent() } label: { Label("New event", systemImage: "plus") }
                }
            }
            .sheet(item: $opened) { entry in
                CalendarEntrySheet(entry: entry, model: model, session: session, leadName: leadName,
                                   canEdit: model.permission == .granted && !isDemo) { editing = .existing($0) }
            }
            .sheet(isPresented: $showsCalendars) {
                CalendarsSheet(model: model)
            }
            .sheet(item: $editing) { edit in
                EventEditor(edit: edit, calendarId: model.newEventCalendarId) { model.refresh() }
                    .ignoresSafeArea()
            }
        }
        .task {
            model.refresh()
            #if DEBUG
            if isDemo, UserDefaults.standard.bool(forKey: "GSAMCalendarSheet") { showsCalendars = true }
            #endif
        }
        .task(id: model.gsamRequest) { await model.loadGSAM() }
        .onReceive(NotificationCenter.default.publisher(for: .EKEventStoreChanged)) { _ in model.refresh() }
        .sensoryFeedback(.selection, trigger: model.selected)
    }

    private var leadName: String {
        guard case let .loaded(rows) = agents.state, let lead = rows.first(where: \.isLead) else { return "your lead" }
        return lead.agent.name
    }

    /// "Sat 19 Dec", "14 – 20 Dec", "Dec 2026".
    private var title: String {
        switch model.mode {
        case .day:
            return model.selected.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
        case .threeDay, .week:
            let days = model.visibleDays
            guard let first = days.first, let last = days.last else { return "" }
            return (first ..< last).formatted(.interval.day().month(.abbreviated))
        case .month, .list:
            // "Dec 2026": the wide month runs into the toolbar on a small phone.
            return model.selected.formatted(.dateTime.month(.abbreviated).year())
        }
    }

    /// Changes with each page: a new day, week or month slides in.
    private var pageKey: String {
        let unit: Calendar.Component = switch model.mode {
        case .day, .threeDay: .day
        case .week, .list: .weekOfYear
        case .month: .month
        }
        let start = calendar.dateInterval(of: unit, for: model.selected)?.start ?? model.selected
        return "\(model.mode.rawValue)-\(start.timeIntervalSince1970)"
    }

    // MARK: Header

    private var header: some View {
        VStack(spacing: 10) {
            ModeSwitcher(mode: model.mode) { mode in withAnimation(reduceMotion ? nil : .snappy) { model.mode = mode } }
            if model.mode == .day || model.mode == .list {
                DateStrip(model: model) { date in go(to: date) }
                    // Seven days in a row cannot hold the accessibility sizes.
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
            if model.gsamFailed, model.showsGSAM {
                Label(model.showsAgentWork ? "GSAM tasks and agents' work could not load." : "Your GSAM tasks could not load.", systemImage: "wifi.exclamationmark")
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 4)
        .padding(.bottom, 8)
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        switch model.mode {
        // A timeline of columns cannot hold the accessibility sizes: it stops
        // at xxxLarge; List and the event sheet keep growing.
        case .day, .threeDay, .week:
            TimelineGrid(days: model.visibleDays, model: model, open: { opened = $0 })
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        case .month:
            MonthView(model: model, select: { openDay($0) })
        case .list:
            AgendaList(model: model, open: { opened = $0 })
        }
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 30)
            .onEnded { value in
                let dx = value.translation.width, dy = value.translation.height
                guard abs(dx) > 60, abs(dx) > abs(dy) * 1.5 else { return }
                page(dx < 0 ? 1 : -1)
            }
    }

    /// "Next week", "Previous month".
    private func pageName(_ n: Int) -> String {
        let unit = switch model.mode {
        case .day: "day"
        case .threeDay: "3 days"
        case .week, .list: "week"
        case .month: "month"
        }
        return "\(n > 0 ? "Next" : "Previous") \(unit)"
    }

    private func page(_ n: Int) {
        direction = n
        let target = CalendarMath.step(model.selected, mode: model.mode, by: n, calendar: calendar)
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { model.select(target) }
    }

    private func go(to date: Date) {
        direction = date >= model.selected ? 1 : -1
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { model.select(date) }
    }

    /// Month: a tapped day opens in Day.
    private func openDay(_ date: Date) {
        direction = date >= model.selected ? 1 : -1
        withAnimation(reduceMotion ? nil : .snappy(duration: 0.3)) { model.openDay(date) }
    }

    private func newEvent() {
        if isDemo { return }
        let hour = calendar.component(.hour, from: .now) + 1
        let start = calendar.date(bySettingHour: min(hour, 23), minute: 0, second: 0, of: model.selected) ?? model.selected
        editing = .new(start: start)
    }
}

// MARK: Mode switcher

/// Day, 3 Day, Week, Month, List as a branded pill bar; a menu when the
/// text is too large for five in a row.
private struct ModeSwitcher: View {
    let mode: CalendarMode
    let choose: (CalendarMode) -> Void
    @Namespace private var pill

    var body: some View {
        ViewThatFits(in: .horizontal) {
            segments
            menu
        }
    }

    private var segments: some View {
        HStack(spacing: 2) {
            ForEach(CalendarMode.allCases) { option in
                let on = option == mode
                Button { choose(option) } label: {
                    Text(option.label)
                        .font(GS.font(.subheadline, .semibold))
                        .lineLimit(1)
                        .fixedSize()
                        .foregroundStyle(on ? GS.primaryForeground : GS.foreground)
                        .padding(.horizontal, 8)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background {
                            if on { Capsule().fill(GS.primary).matchedGeometryEffect(id: "selected", in: pill) }
                        }
                        .contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(3)
        .background(Capsule().fill(GS.card))
        .overlay(Capsule().strokeBorder(GS.border))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("View")
    }

    private var menu: some View {
        Menu {
            Picker("View", selection: Binding(get: { mode }, set: { choose($0) })) {
                ForEach(CalendarMode.allCases) { Text($0.label).tag($0) }
            }
        } label: {
            HStack(spacing: 8) {
                Text("View: \(mode.label)")
                Image(systemName: "chevron.up.chevron.down").accessibilityHidden(true)
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primaryForeground)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(Capsule().fill(GS.primary))
        }
    }
}

// MARK: Date strip

/// The week around the selected day: tap a day, swipe for the next week.
private struct DateStrip: View {
    let model: CalendarModel
    let select: (Date) -> Void
    @ScaledMetric(relativeTo: .callout) private var dayCircle: CGFloat = 34

    var body: some View {
        let calendar = model.calendar
        HStack(spacing: 4) {
            ForEach(CalendarMath.week(of: model.selected, calendar: calendar), id: \.self) { day in
                let isSelected = calendar.isDate(day, inSameDayAs: model.selected)
                let isToday = calendar.isDateInToday(day)
                let dots = Array(model.entries(on: day).prefix(3))
                Button { select(day) } label: {
                    VStack(spacing: 3) {
                        Text(day.formatted(.dateTime.weekday(.narrow)))
                            .font(GS.font(.caption2, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                        Text(day.formatted(.dateTime.day()))
                            .font(GS.font(.callout, isSelected || isToday ? .bold : .medium))
                            .monospacedDigit()
                            .foregroundStyle(isSelected ? GS.primaryForeground : isToday ? GS.primary : GS.foreground)
                            .frame(width: dayCircle, height: dayCircle)
                            .background(Circle().fill(isSelected ? GS.primary : Color.clear))
                        HStack(spacing: 2) {
                            ForEach(dots) { entry in
                                Circle().fill(EntryStyle.color(entry, model: model)).frame(width: 4, height: 4)
                            }
                        }
                        .frame(height: 4)
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .accessibilityValue(dots.isEmpty ? "No events" : Spoken.count(model.entries(on: day).count, "event"))
                .accessibilityAddTraits(isSelected ? .isSelected : [])
            }
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 4)
        .fixedSize(horizontal: false, vertical: true)
        .gsGlass(cornerRadius: 22)
    }
}

/// How an entry is coloured: its calendar's colour, or GSAM's own tint.
enum EntryStyle {
    @MainActor
    static func color(_ entry: CalendarEntry, model: CalendarModel) -> Color {
        entry.isGSAM ? GS.primary : model.calendar(entry.calendarId)?.color ?? GS.mutedForeground
    }

    /// Phone events in their calendar's colour; John's own GSAM items solid
    /// in GSAM's tint; agents' work in the same tint, dashed.
    static func fill(_ entry: CalendarEntry, color: Color) -> Color {
        entry.isGSAM ? GS.limeWash : color.opacity(0.2)
    }

    @ViewBuilder
    static func outline(_ entry: CalendarEntry, shape: some InsettableShape) -> some View {
        if entry.isAgentWork {
            shape.strokeBorder(GS.primary.opacity(0.55), style: StrokeStyle(lineWidth: 1, dash: [3, 2]))
        } else if entry.isGSAM {
            shape.strokeBorder(GS.primary.opacity(0.45), lineWidth: 1)
        }
    }

    /// The time line in a grid block: "09:15" in narrow columns, "10:00 – 11:00" otherwise.
    static func blockTime(_ entry: CalendarEntry, short: Bool) -> String {
        let start = entry.start.formatted(date: .omitted, time: .shortened)
        if short || entry.kind == .routine { return start }
        return "\(start) – \(entry.end.formatted(date: .omitted, time: .shortened))"
    }

    @MainActor
    static func calendarName(_ entry: CalendarEntry, model: CalendarModel) -> String {
        if let agent = entry.agentLabel { return "\(agent) · \(entry.company?.name ?? "GSAM")" }
        if entry.isGSAM { return entry.company?.name ?? "GSAM" }
        return model.calendar(entry.calendarId)?.title ?? "Calendar"
    }

    /// "9:00 to 9:45", "All day", "Due today".
    static func time(_ entry: CalendarEntry) -> String {
        if entry.kind == .task { return "Due" }
        if entry.isAllDay { return "All day" }
        let start = entry.start.formatted(date: .omitted, time: .shortened)
        if entry.kind == .routine { return start }
        return "\(start) to \(entry.end.formatted(date: .omitted, time: .shortened))"
    }

    /// What VoiceOver reads: title, time, calendar.
    @MainActor
    static func accessibilityLabel(_ entry: CalendarEntry, model: CalendarModel) -> String {
        let day = entry.start.formatted(.dateTime.weekday(.wide).day().month(.wide))
        let when = entry.isAllDay || entry.kind == .task ? "\(time(entry)), \(day)" : "\(day), \(time(entry))"
        return spoken(title: entry.title, kind: entry.kindLabel, when: when, calendar: calendarName(entry, model: model), closed: entry.item?.closed == true)
    }

    /// "Design review. Friday 18 December, 9:00 to 9:45. Work": title, time, calendar; done items say so.
    static func spoken(title: String, kind: String, when: String, calendar: String, closed: Bool) -> String {
        "\(title). \(kind == "Event" ? "" : kind + ". ")\(closed ? "Done. " : "")\(when). \(calendar)"
    }
}
