import SwiftUI

// MARK: Overlaps

/// Side-by-side columns for events that overlap, as Calendar does.
enum TimelineLayout {
    struct Slot: Equatable { let column: Int; let columns: Int }

    static func slots(_ entries: [CalendarEntry]) -> [String: Slot] {
        let sorted = entries.sorted { $0.start != $1.start ? $0.start < $1.start : $0.end > $1.end }
        var result: [String: Slot] = [:]
        var cluster: [(id: String, column: Int)] = []
        var columnEnds: [Date] = []
        var clusterEnd = Date.distantPast
        func close() {
            for item in cluster { result[item.id] = Slot(column: item.column, columns: columnEnds.count) }
            cluster = []; columnEnds = []
        }
        for entry in sorted {
            let end = max(entry.end, entry.start.addingTimeInterval(15 * 60))
            if entry.start >= clusterEnd { close() }
            if let free = columnEnds.firstIndex(where: { $0 <= entry.start }) {
                columnEnds[free] = end
                cluster.append((entry.id, free))
            } else {
                columnEnds.append(end)
                cluster.append((entry.id, columnEnds.count - 1))
            }
            clusterEnd = max(clusterEnd, end)
        }
        close()
        return result
    }
}

// MARK: Day and week

/// Hours down the side, one column per day, an all-day row on top.
struct TimelineGrid: View {
    let days: [Date]
    let model: CalendarModel
    let open: (CalendarEntry) -> Void
    @ScaledMetric(relativeTo: .body) private var hourHeight: CGFloat = 52
    @ScaledMetric(relativeTo: .caption) private var gutter: CGFloat = 46
    @Environment(\.horizontalSizeClass) private var sizeClass
    @ScaledMetric(relativeTo: .subheadline) private var dayCircle: CGFloat = 30

    private var calendar: Calendar { model.calendar }
    private var isWeek: Bool { days.count > 1 }
    /// Narrow week columns show titles only; iPad's wide ones have room for times too.
    private var compact: Bool { isWeek && sizeClass != .regular }

    var body: some View {
        VStack(spacing: 0) {
            if isWeek { weekHeader }
            allDayRow
            Divider().overlay(GS.border)
            ScrollViewReader { proxy in
                ScrollView {
                    ZStack(alignment: .topLeading) {
                        hourLines
                        HStack(spacing: 0) {
                            Color.clear.frame(width: gutter)
                            ForEach(days, id: \.self) { day in
                                column(day)
                                    .frame(maxWidth: .infinity)
                                    .overlay(alignment: .leading) { if isWeek { Rectangle().fill(GS.border).frame(width: 0.5) } }
                            }
                        }
                    }
                    .padding(.trailing, 8)
                    .padding(.bottom, 24)
                }
                .scrollIndicators(.hidden)
                .onAppear {
                    // Today in the day: an hour before now. Otherwise (and in the small
                    // hours) the first event, else 8 am.
                    let nowHour = calendar.component(.hour, from: .now)
                    let first = days.flatMap { model.entries(on: $0) }.filter { !$0.isAllDay }
                        .map { calendar.component(.hour, from: $0.start) }.min()
                    let hour = days.contains { calendar.isDateInToday($0) } && nowHour >= 7 ? nowHour - 1 : max(0, (first ?? 8) - 1)
                    proxy.scrollTo(hour, anchor: .top)
                }
            }
        }
    }

    private var weekHeader: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: gutter)
            ForEach(days, id: \.self) { day in
                let selected = calendar.isDate(day, inSameDayAs: model.selected)
                let today = calendar.isDateInToday(day)
                Button { model.mode = .day; model.select(day) } label: {
                    VStack(spacing: 2) {
                        Text(day.formatted(.dateTime.weekday(.narrow)))
                            .font(GS.font(.caption2, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                        Text(day.formatted(.dateTime.day()))
                            .font(GS.font(.subheadline, today || selected ? .bold : .medium))
                            .monospacedDigit()
                            .foregroundStyle(today ? GS.primaryForeground : GS.foreground)
                            .frame(width: dayCircle, height: dayCircle)
                            .background(Circle().fill(today ? GS.primary : selected ? GS.muted : Color.clear))
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .accessibilityValue(Spoken.count(model.entries(on: day).count, "event"))
                .accessibilityHint("Opens the day")
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(.trailing, 8)
        .padding(.bottom, 4)
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var allDayRow: some View {
        let perDay = days.map { day in model.entries(on: day).filter(\.isAllDay) }
        if perDay.contains(where: { !$0.isEmpty }) {
            HStack(alignment: .top, spacing: 0) {
                Text("all-day")
                    .font(GS.font(.caption2, .medium))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.leading, 8)
                    .frame(width: gutter, alignment: .leading)
                    .padding(.top, 4)
                ForEach(Array(zip(days, perDay)), id: \.0) { _, entries in
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(entries.prefix(isWeek ? 2 : 4)) { entry in
                            Button { open(entry) } label: { EntryChip(entry: entry, model: model, compact: isWeek) }
                                .buttonStyle(.plain)
                                .accessibilityLabel(EntryStyle.accessibilityLabel(entry, model: model))
                        }
                        if entries.count > (isWeek ? 2 : 4) {
                            Text("+\(entries.count - (isWeek ? 2 : 4))")
                                .font(GS.font(.caption2, .semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .accessibilityLabel("\(entries.count - (isWeek ? 2 : 4)) more")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .padding(.horizontal, 1)
                }
            }
            .padding(.trailing, 8)
            .padding(.vertical, 4)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// Hour rules and labels, placed by offset (scroll anchors are plain rows).
    private var hourLines: some View {
        VStack(spacing: 0) {
            ForEach(0..<24, id: \.self) { hour in
                Color.clear.frame(height: hourHeight).id(hour)
            }
        }
        .frame(maxWidth: .infinity)
        .overlay(alignment: .topLeading) {
            ZStack(alignment: .topLeading) {
            ForEach(0..<24, id: \.self) { hour in
                Rectangle().fill(GS.border)
                    .frame(height: 0.5)
                    .padding(.leading, gutter)
                    .offset(y: CGFloat(hour) * hourHeight)
                if hour > 0 {
                    Text(hourLabel(hour))
                        .font(GS.font(.caption2, .medium))
                        .monospacedDigit()
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                        .frame(width: gutter - 6, alignment: .trailing)
                        .offset(y: CGFloat(hour) * hourHeight - 7)
                }
            }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .accessibilityHidden(true)
    }

    private func hourLabel(_ hour: Int) -> String {
        let date = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: days[0]) ?? days[0]
        return date.formatted(.dateTime.hour())
    }

    private func column(_ day: Date) -> some View {
        let start = calendar.startOfDay(for: day)
        let timed = model.entries(on: day).filter { !$0.isAllDay }
        let slots = TimelineLayout.slots(timed)
        return GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                ForEach(timed) { entry in
                    let slot = slots[entry.id] ?? .init(column: 0, columns: 1)
                    let width = geo.size.width / CGFloat(slot.columns)
                    let top = max(0, offset(entry.start, from: start))
                    let bottom = min(24 * hourHeight, offset(entry.end, from: start))
                    Button { open(entry) } label: {
                        EventBlock(entry: entry, model: model, compact: compact)
                    }
                    .buttonStyle(.plain)
                    .frame(width: max(0, width - 2), height: max(hourHeight / 3, bottom - top - 2))
                    .offset(x: CGFloat(slot.column) * width + 1, y: top + 1)
                    .accessibilityLabel(EntryStyle.accessibilityLabel(entry, model: model))
                    .accessibilityHint("Shows details")
                }
                if calendar.isDateInToday(day) {
                    NowLine()
                        .offset(y: offset(.now, from: start) - 4)
                }
            }
        }
        .frame(height: 24 * hourHeight)
    }

    /// Points from the day's start, by clock time, so a daylight-saving day still fits 24 rows.
    private func offset(_ date: Date, from dayStart: Date) -> CGFloat {
        if date <= dayStart { return 0 }
        let parts = calendar.dateComponents([.day, .hour, .minute], from: dayStart, to: date)
        if (parts.day ?? 0) >= 1 { return 24 * hourHeight }
        let clock = calendar.dateComponents([.hour, .minute], from: date)
        return (CGFloat(clock.hour ?? 0) + CGFloat(clock.minute ?? 0) / 60) * hourHeight
    }
}

private struct NowLine: View {
    var body: some View {
        HStack(spacing: 0) {
            Circle().fill(GS.destructive).frame(width: 8, height: 8)
            Rectangle().fill(GS.destructive).frame(height: 1.5)
        }
        .offset(x: -4)
        .accessibilityHidden(true)
    }
}

/// A timed event in the grid.
private struct EventBlock: View {
    let entry: CalendarEntry
    let model: CalendarModel
    let compact: Bool

    var body: some View {
        let color = EntryStyle.color(entry, model: model)
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        HStack(spacing: 0) {
            Rectangle().fill(color).frame(width: 3)
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 3) {
                    if entry.isGSAM { Image(systemName: entry.symbol).font(.caption2.weight(.bold)) }
                    Text(entry.title)
                        .font(GS.font(compact ? .caption2 : .caption, .semibold))
                        .lineLimit(compact ? 3 : 2)
                }
                .foregroundStyle(GS.foreground)
                if !compact {
                    Text([EntryStyle.time(entry), entry.meeting?.place].compactMap { $0 }.joined(separator: " · "))
                        .font(GS.font(.caption2))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, compact ? 3 : 6)
            .padding(.vertical, 3)
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(shape.fill(entry.isGSAM ? GS.limeWash : color.opacity(0.18)))
        .overlay { if entry.isGSAM { shape.strokeBorder(GS.primary.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3, 2])) } }
        .clipShape(shape)
        .contentShape(shape)
    }
}

/// An all-day event or a GSAM date, as a slim chip.
struct EntryChip: View {
    let entry: CalendarEntry
    let model: CalendarModel
    var compact = false

    var body: some View {
        let color = EntryStyle.color(entry, model: model)
        HStack(spacing: 4) {
            Image(systemName: entry.isGSAM ? entry.symbol : "circle.fill")
                .font(.system(size: entry.isGSAM ? 10 : 6, weight: .bold))
                .foregroundStyle(color)
            Text(entry.title)
                .font(GS.font(.caption2, .semibold))
                .foregroundStyle(GS.foreground)
                .strikethrough(entry.item?.closed == true)
                .lineLimit(1)
        }
        .padding(.horizontal, compact ? 3 : 6)
        .padding(.vertical, 3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 5, style: .continuous).fill(entry.isGSAM ? GS.limeWash : color.opacity(0.18)))
    }
}

// MARK: Month

struct MonthView: View {
    let model: CalendarModel
    let select: (Date) -> Void
    let open: (CalendarEntry) -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let calendar = model.calendar
        let grid = CalendarMath.monthGrid(for: model.selected, calendar: calendar)
        let month = calendar.component(.month, from: model.selected)
        ScrollView {
            VStack(spacing: 14) {
                VStack(spacing: 6) {
                    HStack(spacing: 0) {
                        ForEach(grid.prefix(7), id: \.self) { day in
                            Text(day.formatted(.dateTime.weekday(.narrow)))
                                .font(GS.font(.caption2, .semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .frame(maxWidth: .infinity)
                        }
                    }
                    .accessibilityHidden(true)
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 4) {
                        ForEach(grid, id: \.self) { day in
                            MonthCell(day: day, inMonth: calendar.component(.month, from: day) == month, model: model, select: select)
                        }
                    }
                }
                .padding(10)
                .gsGlass(cornerRadius: 22)
                // Seven columns cannot hold the accessibility sizes; the day's list below keeps growing.
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .padding(.horizontal, 16)

                DayList(day: model.selected, model: model, open: open)
                    .padding(.horizontal, 16)
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
    }

}

/// A day in the month grid. Its own view, so its scaled circle reads the grid's capped text size.
private struct MonthCell: View {
    let day: Date
    let inMonth: Bool
    let model: CalendarModel
    let select: (Date) -> Void
    @ScaledMetric(relativeTo: .callout) private var dayCircle: CGFloat = 34
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let calendar = model.calendar
        let selected = calendar.isDate(day, inSameDayAs: model.selected)
        let today = calendar.isDateInToday(day)
        let entries = model.entries(on: day)
        return Button { select(day) } label: {
            VStack(spacing: 4) {
                Text(day.formatted(.dateTime.day()))
                    .font(GS.font(.callout, today || selected ? .bold : .regular))
                    .monospacedDigit()
                    // Other months' days in muted ink, not faded: at 60% they fell to 2.7:1.
                    .foregroundStyle(selected ? GS.primaryForeground : today ? GS.primary : inMonth ? GS.foreground : GS.mutedForeground)
                    .frame(width: dayCircle, height: dayCircle)
                    .background(Circle().fill(selected ? GS.primary : Color.clear))
                HStack(spacing: 2) {
                    ForEach(entries.prefix(3)) { entry in
                        Circle().fill(EntryStyle.color(entry, model: model)).frame(width: 5, height: 5)
                    }
                }
                .frame(height: 5)
            }
            // iPad: taller days, so the month fills the wide screen rather than a strip.
            .frame(maxWidth: .infinity, minHeight: sizeClass == .regular ? 72 : 50)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
        .accessibilityValue(entries.isEmpty ? "No events" : Spoken.count(entries.count, "event"))
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// One day's entries as rows (under the month grid, and in List).
struct DayList: View {
    let day: Date
    let model: CalendarModel
    let open: (CalendarEntry) -> Void
    var showsEmpty = true

    var body: some View {
        let entries = model.entries(on: day)
        VStack(alignment: .leading, spacing: 8) {
            Text(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .font(GS.font(.footnote, .bold))
                .textCase(.uppercase)
                .kerning(0.8)
                .foregroundStyle(model.calendar.isDateInToday(day) ? GS.primary : GS.mutedForeground)
                .accessibilityAddTraits(.isHeader)
            if entries.isEmpty, showsEmpty {
                Text("Nothing on this day.")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.vertical, 6)
            }
            ForEach(entries) { entry in
                Button { open(entry) } label: { EntryRow(entry: entry, model: model) }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(EntryStyle.accessibilityLabel(entry, model: model))
                    .accessibilityAddTraits(.isButton)
                    .accessibilityHint("Shows details")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct EntryRow: View {
    let entry: CalendarEntry
    let model: CalendarModel
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the accessibility sizes the time goes above, so the title has the width.
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 6) {
                time(alignment: .leading)
                HStack(spacing: 12) { bar; titles }
            }
            .modifier(EntryRowCard(entry: entry))
        } else {
            HStack(spacing: 12) {
                time(alignment: .trailing).frame(minWidth: 54, alignment: .trailing)
                bar
                titles
                Spacer(minLength: 0)
                if entry.meeting?.meetingLink != nil {
                    Image(systemName: "video.fill").font(.caption).foregroundStyle(GS.primary).accessibilityHidden(true)
                }
            }
            .modifier(EntryRowCard(entry: entry))
        }
    }

    private var bar: some View {
        RoundedRectangle(cornerRadius: 2).fill(EntryStyle.color(entry, model: model)).frame(width: 4)
    }

    private func time(alignment: HorizontalAlignment) -> some View {
            VStack(alignment: alignment, spacing: 2) {
                if entry.isAllDay || entry.kind == .task {
                    Text(entry.kind == .task ? "Due" : "All day")
                } else {
                    Text(entry.start, format: .dateTime.hour().minute())
                    if entry.kind == .event {
                        Text(entry.end, format: .dateTime.hour().minute()).foregroundStyle(GS.mutedForeground)
                    }
                }
            }
            .font(GS.font(.caption, .semibold))
            .monospacedDigit()
            .foregroundStyle(GS.foreground)
    }

    private var titles: some View {
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                    if entry.isGSAM { Image(systemName: entry.symbol).foregroundStyle(GS.primary) }
                    Text(entry.title)
                        .strikethrough(entry.item?.closed == true)
                        .gsLineLimit(2)
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.foreground)
                Text(subtitle)
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .gsLineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var subtitle: String {
        if entry.isGSAM {
            return [entry.kindLabel, entry.item?.identifier, entry.item?.agentName].compactMap { $0 }.joined(separator: " · ")
        }
        return [EntryStyle.calendarName(entry, model: model), entry.meeting?.place].compactMap { $0 }.joined(separator: " · ")
    }
}

private struct EntryRowCard: ViewModifier {
    let entry: CalendarEntry
    func body(content: Content) -> some View {
        content
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(entry.isGSAM ? GS.limeWash : GS.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.border))
            .contentShape(Rectangle())
    }
}

// MARK: List

/// The agenda: every day with something on it, from the selected day on.
struct AgendaList: View {
    let model: CalendarModel
    let open: (CalendarEntry) -> Void

    var body: some View {
        let calendar = model.calendar
        let end = model.window?.end ?? model.selected
        let count = max(1, calendar.dateComponents([.day], from: model.selected, to: end).day ?? 1)
        let days = CalendarMath.days(from: model.selected, count: count, calendar: calendar).filter { !model.entries(on: $0).isEmpty }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20) {
                if days.isEmpty {
                    GSEmptyState(title: "Nothing coming up", symbol: "calendar", message: "Events from your calendars and GSAM's due dates show here.") {}
                        .padding(.top, 40)
                }
                ForEach(days, id: \.self) { day in
                    DayList(day: day, model: model, open: open, showsEmpty: false)
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
    }
}
