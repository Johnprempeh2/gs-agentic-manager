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

// MARK: Day, 3 Day and Week

/// Hours down the side, one column per day, an all-day strip on top.
/// Pinch to zoom the hours; it opens at about the current hour.
struct TimelineGrid: View {
    let days: [Date]
    let model: CalendarModel
    let open: (CalendarEntry) -> Void
    /// Text scaling for the hour height (the grid stops at xxxLarge).
    @ScaledMetric(relativeTo: .body) private var typeScale: CGFloat = 1
    @ScaledMetric(relativeTo: .caption) private var baseGutter: CGFloat = 50
    /// The hour labels' column; narrower in Week, so seven columns get the room.
    private var gutter: CGFloat { isDense ? baseGutter * 0.8 : baseGutter }
    @ScaledMetric(relativeTo: .subheadline) private var dayCircle: CGFloat = 30
    @State private var position = ScrollPosition(edge: .top)
    /// The scroll offset, kept in a plain box: writing it redraws nothing.
    @State private var scrolled = ScrollOffset()
    @State private var pinch: Pinch?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Where a pinch began, so the hour under the fingers stays put.
    struct Pinch { let base: CGFloat; let offset: CGFloat; let anchor: CGFloat }
    final class ScrollOffset { var y: CGFloat = 0 }

    private static let topInset: CGFloat = 10
    private var calendar: Calendar { model.calendar }
    private var isMulti: Bool { days.count > 1 }
    /// Seven columns: titles first, times only when there's room.
    private var isDense: Bool { days.count > 3 }
    private var hourHeight: CGFloat { model.hourHeight * typeScale }

    /// The hour the grid opens on: an hour before now when today shows, else
    /// an hour before the first timed event, else 7 am.
    static func startHour(days: [Date], entries: [CalendarEntry], now: Date, calendar: Calendar) -> Int {
        if days.contains(where: { calendar.isDate($0, inSameDayAs: now) }) {
            return min(22, max(0, calendar.component(.hour, from: now) - 1))
        }
        let first = entries.filter { !$0.isAllDay }.map { calendar.component(.hour, from: $0.start) }.min()
        return min(22, max(0, (first ?? 8) - 1))
    }

    var body: some View {
        let perDay = days.map { model.entries(on: $0) }
        VStack(spacing: 0) {
            if isMulti { dayHeader }
            allDayStrip(perDay)
            Divider().overlay(GS.border)
            ScrollView {
                ZStack(alignment: .topLeading) {
                    hourLines
                    HStack(spacing: 0) {
                        Color.clear.frame(width: gutter)
                        ForEach(Array(zip(days, perDay)), id: \.0) { day, entries in
                            column(day, entries: entries.filter { !$0.isAllDay })
                                .frame(maxWidth: .infinity)
                                .overlay(alignment: .leading) { if isMulti { Rectangle().fill(GS.border).frame(width: 0.5) } }
                        }
                    }
                    nowMarker
                }
                .frame(height: 24 * hourHeight)
                .padding(.top, Self.topInset)
                .padding(.trailing, 8)
                .padding(.bottom, GS.Space.xl)
                .contentShape(Rectangle())
                .simultaneousGesture(zoom)
            }
            .scrollPosition($position)
            .gsScrollEdgeFade()
            .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.y }) { _, y in scrolled.y = y }
            .scrollIndicators(.hidden)
            // After the first layout: a scroll asked for in onAppear lands before the content has a height.
            .task {
                var hour = Self.startHour(days: days, entries: perDay.flatMap { $0 }, now: .now, calendar: calendar)
                #if DEBUG
                // `-GSAMCalendarHour 9`: screenshots open at a set hour, whatever the time.
                if DemoMode.calendarDemo, UserDefaults.standard.object(forKey: "GSAMCalendarHour") != nil { hour = UserDefaults.standard.integer(forKey: "GSAMCalendarHour") }
                #endif
                position.scrollTo(y: CGFloat(hour) * hourHeight)
            }
            // Pinching, for VoiceOver and Voice Control.
            .accessibilityAction(named: Text("Zoom in")) { model.hourHeight = CalendarZoom.zoom(model.hourHeight, by: 1.25) }
            .accessibilityAction(named: Text("Zoom out")) { model.hourHeight = CalendarZoom.zoom(model.hourHeight, by: 0.8) }
        }
    }

    // MARK: Zoom

    private var zoom: some Gesture {
        MagnifyGesture()
            .onChanged { value in
                let start = pinch ?? Pinch(base: model.hourHeight, offset: scrolled.y, anchor: max(0, value.startLocation.y - Self.topInset))
                if pinch == nil { pinch = start }
                let height = CalendarZoom.zoom(start.base, by: value.magnification)
                guard height != model.hourHeight else { return }
                model.hourHeight = height
                // Keep the time under the fingers where it was.
                position.scrollTo(y: max(0, start.offset + start.anchor * (height / start.base - 1)))
            }
            .onEnded { _ in
                pinch = nil
                let settled = CalendarZoom.settle(model.hourHeight)
                withAnimation(reduceMotion ? nil : .snappy(duration: 0.2)) { model.hourHeight = settled }
            }
    }

    // MARK: Headers

    private var dayHeader: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: gutter)
            ForEach(days, id: \.self) { day in
                let today = calendar.isDateInToday(day)
                Button { model.openDay(day) } label: {
                    VStack(spacing: 2) {
                        Text(day.formatted(.dateTime.weekday(isDense ? .narrow : .abbreviated)))
                            .font(GS.font(.caption2, .semibold))
                            .textCase(.uppercase)
                            .foregroundStyle(today ? GS.primary : GS.mutedForeground)
                        Text(day.formatted(.dateTime.day()))
                            .font(GS.font(.subheadline, today ? .bold : .semibold))
                            .monospacedDigit()
                            .foregroundStyle(today ? GS.primaryForeground : GS.foreground)
                            .frame(width: dayCircle, height: dayCircle)
                            .background(Circle().fill(today ? GS.primary : Color.clear))
                    }
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
                .accessibilityValue(Spoken.count(model.entries(on: day).count, "event"))
                .accessibilityHint("Opens the day")
            }
        }
        .padding(.trailing, 8)
        .padding(.bottom, 4)
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private func allDayStrip(_ perDay: [[CalendarEntry]]) -> some View {
        let allDay = perDay.map { $0.filter(\.isAllDay) }
        let limit = isDense ? 2 : isMulti ? 3 : 4
        if perDay.allSatisfy(\.isEmpty), !model.missesGSAM {
            Label(isMulti ? "Nothing scheduled these days" : "Nothing scheduled", systemImage: "calendar")
                .font(GS.font(.footnote, .medium))
                .foregroundStyle(GS.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.leading, gutter)
                .padding(.vertical, 8)
        } else if allDay.contains(where: { !$0.isEmpty }) {
            HStack(alignment: .top, spacing: 0) {
                Text("all-day")
                    .font(GS.font(.caption2, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .padding(.leading, 4)
                    .frame(width: gutter - 6, alignment: .trailing)
                    .padding(.top, 4)
                    .padding(.trailing, 6)
                ForEach(Array(zip(days, allDay)), id: \.0) { _, entries in
                    VStack(alignment: .leading, spacing: 3) {
                        ForEach(entries.prefix(limit)) { entry in
                            Button { open(entry) } label: { EntryChip(entry: entry, model: model, compact: isMulti) }
                                .buttonStyle(.plain)
                                .accessibilityLabel(EntryStyle.accessibilityLabel(entry, model: model))
                        }
                        if entries.count > limit {
                            Text("+\(entries.count - limit)")
                                .font(GS.font(.caption2, .semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .accessibilityLabel("\(entries.count - limit) more")
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                    .padding(.horizontal, 1)
                }
            }
            .padding(.trailing, 8)
            .padding(.vertical, 6)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    // MARK: Grid

    /// Hour rules and labels; half hours too once there's room.
    private var hourLines: some View {
        let height = hourHeight
        return ZStack(alignment: .topLeading) {
            ForEach(0 ... 24, id: \.self) { hour in
                Rectangle().fill(GS.border)
                    .frame(height: 0.5)
                    .padding(.leading, gutter)
                    .offset(y: CGFloat(hour) * height)
                if hour < 24, height >= 80 {
                    Rectangle().fill(GS.border.opacity(0.5))
                        .frame(height: 0.5)
                        .padding(.leading, gutter + 4)
                        .offset(y: (CGFloat(hour) + 0.5) * height)
                }
                if hour < 24 {
                    Text(hourLabel(hour))
                        .font(GS.font(.caption2, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .frame(width: gutter - 8, alignment: .trailing)
                        .offset(y: CGFloat(hour) * height - 7)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityHidden(true)
    }

    private func hourLabel(_ hour: Int) -> String {
        let date = calendar.date(bySettingHour: hour, minute: 0, second: 0, of: days[0]) ?? days[0]
        return date.formatted(.dateTime.hour())
    }

    private func column(_ day: Date, entries timed: [CalendarEntry]) -> some View {
        let start = calendar.startOfDay(for: day)
        let slots = TimelineLayout.slots(timed)
        let height = hourHeight
        return GeometryReader { geo in
            ZStack(alignment: .topLeading) {
                ForEach(timed) { entry in
                    let slot = slots[entry.id] ?? .init(column: 0, columns: 1)
                    let width = geo.size.width / CGFloat(slot.columns)
                    let top = max(0, offset(entry.start, from: start, hour: height))
                    let bottom = min(24 * height, offset(entry.end, from: start, hour: height))
                    Button { open(entry) } label: {
                        EventBlock(entry: entry, model: model, dense: isDense, showsTime: width >= 36, narrow: width < 40)
                    }
                    .buttonStyle(.plain)
                    .frame(width: max(0, width - 2), height: max(18, bottom - top - 2))
                    .offset(x: CGFloat(slot.column) * width + 1, y: top + 1)
                    .accessibilityLabel(EntryStyle.accessibilityLabel(entry, model: model))
                    .accessibilityHint("Shows details")
                }
            }
        }
        .frame(height: 24 * height)
    }

    /// A red line at the time now: strong in today's column, faint across the others.
    @ViewBuilder
    private var nowMarker: some View {
        if let today = days.firstIndex(where: { calendar.isDateInToday($0) }) {
            TimelineView(.everyMinute) { context in
                HStack(spacing: 0) {
                    Text(context.date.formatted(date: .omitted, time: .shortened))
                        .font(GS.font(.caption2, .bold))
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .foregroundStyle(GS.primaryForeground)
                        .padding(.horizontal, 4)
                        .padding(.vertical, 1)
                        .background(Capsule().fill(GS.destructive))
                        .frame(width: gutter, alignment: .trailing)
                    ForEach(days.indices, id: \.self) { index in
                        Rectangle()
                            .fill(GS.destructive.opacity(index == today ? 1 : 0.3))
                            .frame(height: index == today ? 2 : 1)
                            .overlay(alignment: .leading) {
                                if index == today { Circle().fill(GS.destructive).frame(width: 8, height: 8).offset(x: -4) }
                            }
                            .frame(maxWidth: .infinity)
                    }
                }
                .frame(height: 16)
                .offset(y: offset(context.date, from: calendar.startOfDay(for: days[today]), hour: hourHeight) - 8)
            }
            .padding(.trailing, 0)
            .accessibilityHidden(true)
        }
    }

    /// Points from the day's start, by clock time, so a daylight-saving day still fits 24 rows.
    private func offset(_ date: Date, from dayStart: Date, hour: CGFloat) -> CGFloat {
        if date <= dayStart { return 0 }
        let parts = calendar.dateComponents([.day], from: dayStart, to: date)
        if (parts.day ?? 0) >= 1 { return 24 * hour }
        let clock = calendar.dateComponents([.hour, .minute], from: date)
        return (CGFloat(clock.hour ?? 0) + CGFloat(clock.minute ?? 0) / 60) * hour
    }
}

/// A timed event in the grid: title, then time and place as the height allows.
struct EventBlock: View {
    let entry: CalendarEntry
    let model: CalendarModel
    let dense: Bool
    let showsTime: Bool
    /// Side by side with another in a Week column: one line, cut, never broken mid-word.
    var narrow = false

    var body: some View {
        let color = EntryStyle.color(entry, model: model)
        let shape = RoundedRectangle(cornerRadius: 6, style: .continuous)
        HStack(spacing: 0) {
            Rectangle().fill(color).frame(width: dense ? 2 : GS.Size.accent)
            ViewThatFits(in: .vertical) {
                lines(time: showsTime, place: !dense)
                lines(time: showsTime, place: false)
                lines(time: false, place: false)
            }
            .padding(.horizontal, dense ? 2 : 6)
            .padding(.vertical, 3)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .background(shape.fill(EntryStyle.fill(entry, color: color)))
        .overlay { EntryStyle.outline(entry, shape: shape) }
        .clipShape(shape)
        .contentShape(shape)
        // A week column is a seventh of the screen: at accessibility sizes the title
        // broke into "Fam ily din ner". Cap it there, as Calendar does; VoiceOver reads it whole.
        .dynamicTypeSize(...(dense ? DynamicTypeSize.large : .accessibility5))
    }

    /// Places where a long word may break, with a hyphen, in a column too narrow for it. They show only when used.
    static func hyphenated(_ title: String, locale: Locale = .current) -> String {
        guard CFStringIsHyphenationAvailableForLocale(locale as CFLocale) else { return title }
        return title.split(separator: " ", omittingEmptySubsequences: false).map { word in
            // A shorter one fits on a line once the text has shrunk a little.
            guard word.count > 7 else { return String(word) }
            let whole = NSMutableString(string: String(word))
            var end = whole.length
            while end > 0 {
                let place = CFStringGetHyphenationLocationBeforeIndex(whole, end, CFRange(location: 0, length: whole.length), 0, locale as CFLocale, nil)
                guard place > 0, place < end else { break }
                whole.insert("\u{AD}", at: place)
                end = place
            }
            return whole as String
        }.joined(separator: " ")
    }

    private func lines(time: Bool, place: Bool) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                if entry.isGSAM, !dense { Image(systemName: entry.symbol).font(GS.font(.caption2, .bold)) }
                // No room for the time line: the agent's name goes beside the title.
                Group {
                    let title = dense && !narrow ? Self.hyphenated(entry.title) : entry.title
                    if !time, let agent = entry.agentLabel {
                        Text("\(title)  \(Text(agent).foregroundStyle(GS.mutedForeground))")
                    } else {
                        Text(title)
                    }
                }
                .font(GS.font(dense ? .caption2 : .caption, .semibold))
                .strikethrough(entry.item?.closed == true)
                .lineLimit(narrow ? 1 : dense ? 4 : 3)
                // Narrow week columns: shrink a little before breaking a word.
                .minimumScaleFactor(dense ? 0.8 : 1)
            }
            .foregroundStyle(GS.foreground)
            if time {
                Text([entry.agentLabel, EntryStyle.blockTime(entry, short: dense)].compactMap { $0 }.joined(separator: " · "))
                    .font(GS.font(.caption2, .medium))
                    .monospacedDigit()
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.85)
            }
            if place, let spot = entry.meeting?.place {
                Text(spot)
                    .font(GS.font(.caption2))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
            }
        }
    }
}

/// An all-day event or a GSAM date, as a slim chip.
struct EntryChip: View {
    let entry: CalendarEntry
    let model: CalendarModel
    var compact = false

    var body: some View {
        let color = EntryStyle.color(entry, model: model)
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        HStack(spacing: 4) {
            Image(systemName: entry.isGSAM ? entry.symbol : "circle.fill")
                .font(GS.font(.caption2, .bold))
                .imageScale(entry.isGSAM ? .medium : .small)
                .foregroundStyle(color)
            Text(entry.title)
                .font(GS.font(.caption2, .semibold))
                .foregroundStyle(GS.foreground)
                .strikethrough(entry.item?.closed == true)
                .lineLimit(1)
            if !compact, let agent = entry.agentLabel {
                Text(agent)
                    .font(GS.font(.caption2, .medium))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
                    .layoutPriority(-1)
            }
        }
        .padding(.horizontal, compact ? 3 : 6)
        .padding(.vertical, 3)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(shape.fill(EntryStyle.fill(entry, color: color)))
        .overlay { EntryStyle.outline(entry, shape: shape) }
    }
}

// MARK: Month

/// The month as a full grid: each day shows its first few titles; tap a day to open it.
struct MonthView: View {
    let model: CalendarModel
    let select: (Date) -> Void

    var body: some View {
        let calendar = model.calendar
        let grid = CalendarMath.monthGrid(for: model.selected, calendar: calendar)
        let month = calendar.component(.month, from: model.selected)
        ScrollView {
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    ForEach(grid.prefix(7), id: \.self) { day in
                        Text(day.formatted(.dateTime.weekday(.abbreviated)))
                            .font(GS.font(.caption2, .semibold))
                            .textCase(.uppercase)
                            .foregroundStyle(GS.mutedForeground)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                            .frame(maxWidth: .infinity)
                    }
                }
                .padding(.bottom, 6)
                .accessibilityHidden(true)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 0) {
                    ForEach(grid, id: \.self) { day in
                        MonthCell(day: day, inMonth: calendar.component(.month, from: day) == month, model: model, select: select)
                    }
                }
                .overlay(alignment: .bottom) { Rectangle().fill(GS.border).frame(height: 0.5) }
            }
            // Seven columns cannot hold the accessibility sizes; the Day view and List keep growing.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .padding(.horizontal, GS.Space.s)
            .padding(.bottom, GS.Space.xl)
        }
        .scrollIndicators(.hidden)
        .gsScrollEdgeFade()
    }
}

/// A day in the month grid. Its own view, so its scaled sizes read the grid's capped text size.
private struct MonthCell: View {
    let day: Date
    let inMonth: Bool
    let model: CalendarModel
    let select: (Date) -> Void
    @ScaledMetric(relativeTo: .callout) private var dayCircle: CGFloat = 28
    @ScaledMetric(relativeTo: .caption2) private var cellHeight: CGFloat = 92

    var body: some View {
        let calendar = model.calendar
        let selected = calendar.isDate(day, inSameDayAs: model.selected)
        let today = calendar.isDateInToday(day)
        let entries = model.entries(on: day)
        let shown = 3
        return Button { select(day) } label: {
            VStack(spacing: 2) {
                Text(day.formatted(.dateTime.day()))
                    .font(GS.font(.callout, today || selected ? .bold : .medium))
                    .monospacedDigit()
                    // Other months' days in muted ink, not faded: at 60% they fell to 2.7:1.
                    .foregroundStyle(today ? GS.primaryForeground : inMonth ? GS.foreground : GS.mutedForeground)
                    .frame(width: dayCircle, height: dayCircle)
                    .background(Circle().fill(today ? GS.primary : Color.clear))
                    .overlay { if selected, !today { Circle().strokeBorder(GS.primary, lineWidth: 1.5) } }
                ForEach(entries.prefix(shown)) { entry in
                    MonthChip(entry: entry, model: model)
                }
                if entries.count > shown {
                    Text("+\(entries.count - shown)")
                        .font(GS.font(.caption2, .bold))
                        .foregroundStyle(GS.mutedForeground)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, 3)
                }
                Spacer(minLength: 0)
            }
            .padding(.top, 4)
            .padding(.horizontal, 1)
            .frame(maxWidth: .infinity, minHeight: cellHeight, alignment: .top)
            .background(inMonth ? Color.clear : GS.muted.opacity(0.5))
            .overlay(alignment: .top) { Rectangle().fill(GS.border).frame(height: 0.5) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(day.formatted(.dateTime.weekday(.wide).day().month(.wide)))
        .accessibilityValue(entries.isEmpty ? "No events" : "\(Spoken.count(entries.count, "event")): \(entries.prefix(3).map(\.title).joined(separator: ", "))")
        .accessibilityHint("Opens the day")
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A short title in a month cell, in its calendar's colour.
private struct MonthChip: View {
    let entry: CalendarEntry
    let model: CalendarModel

    var body: some View {
        let color = EntryStyle.color(entry, model: model)
        HStack(spacing: 2) {
            RoundedRectangle(cornerRadius: 1).fill(color).frame(width: 2)
            Text(entry.title)
                .font(GS.font(.caption2, .medium))
                .foregroundStyle(GS.foreground)
                .lineLimit(1)
        }
        .padding(.vertical, 1)
        .padding(.trailing, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 3, style: .continuous).fill(EntryStyle.fill(entry, color: color)))
        .fixedSize(horizontal: false, vertical: true)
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
            if entries.isEmpty, showsEmpty, !model.missesGSAM {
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
                    Text(entry.dayWord)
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
    private let shape = RoundedRectangle(cornerRadius: 16, style: .continuous)
    func body(content: Content) -> some View {
        content
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            // GSAM's tint is see-through in dark mode: on a card, the background's lines stay out of the small text.
            .background(shape.fill(entry.isGSAM ? GS.limeWash : .clear))
            .background(CardGround(shape: shape))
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
                if days.isEmpty, !model.missesGSAM {
                    GSEmptyState(title: "Nothing coming up", symbol: "calendar", message: "Events from your calendars and GSAM's due dates show here.") {}
                        .padding(.top, 40)
                }
                ForEach(days, id: \.self) { day in
                    DayList(day: day, model: model, open: open, showsEmpty: false)
                }
            }
            .padding(.horizontal, GS.Space.margin)
            .padding(.top, GS.Space.m)
            .padding(.bottom, GS.Space.xl)
        }
        .scrollIndicators(.hidden)
        .gsScrollEdgeFade()
    }
}
