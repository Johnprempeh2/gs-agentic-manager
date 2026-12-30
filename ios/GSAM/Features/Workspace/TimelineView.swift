import SwiftUI

// MARK: Model

/// One bar on the timeline: a project or goal as dates and progress.
struct TimelineItem: Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    let start: Date
    /// Nil when there is no target date: the bar goes under Ongoing, open-ended.
    let due: Date?
    /// Done share, 0...1; nil when there is nothing to measure yet.
    let progress: Double?
    let isDone: Bool
    var colorHex: String?
    var agentId: String?

    init(id: String, title: String, start: Date, due: Date?, progress: Double?, isDone: Bool, colorHex: String? = nil, agentId: String? = nil) {
        self.id = id
        self.title = title
        // A target date before the start would draw a bar backwards.
        self.start = due.map { min(start, $0) } ?? start
        self.due = due
        self.progress = progress
        self.isDone = isDone
        self.colorHex = colorHex
        self.agentId = agentId
    }

    /// Nil for a cancelled project: it has no place on a plan.
    init?(project: WSProject, now: Date = Date()) {
        guard project.status != "cancelled" else { return nil }
        self.init(
            id: project.id, title: project.name, start: project.createdAt ?? now,
            due: project.targetDate.flatMap(WSDay.date), progress: project.progress,
            isDone: project.status == "completed", colorHex: project.color, agentId: project.leadAgentId
        )
    }

    /// Starts at the KPI baseline date when there is one, else when it was made.
    init?(goal: WSGoal, now: Date = Date()) {
        guard goal.status != "cancelled" else { return nil }
        self.init(
            id: goal.id, title: goal.title, start: goal.baselineDate.flatMap(WSDay.date) ?? goal.createdAt ?? now,
            due: goal.targetDate.flatMap(WSDay.date), progress: goal.fraction,
            isDone: goal.status == "achieved", agentId: goal.ownerAgentId
        )
    }

    enum Status: Equatable, Sendable {
        case onTrack, atRisk, late(days: Int), done
    }

    /// Late: past its target date and not done. At risk: under half done
    /// with under a quarter of its time left. No target date is on track.
    func status(now: Date = Date(), calendar: Calendar = .current) -> Status {
        if isDone || (progress ?? 0) >= 1 { return .done }
        guard let due else { return .onTrack }
        let today = calendar.startOfDay(for: now)
        let dueDay = calendar.startOfDay(for: due)
        if today > dueDay {
            return .late(days: max(1, calendar.dateComponents([.day], from: dueDay, to: today).day ?? 1))
        }
        let span = due.timeIntervalSince(start)
        let timeLeft = span > 0 ? due.timeIntervalSince(now) / span : 0
        return (progress ?? 0) < 0.5 && timeLeft < 0.25 ? .atRisk : .onTrack
    }

    /// What VoiceOver reads for the bar: "Innovation Day, 60% done, due 15 January, on track".
    func accessibilityLabel(now: Date = Date(), locale: Locale = .current, calendar: Calendar = .current) -> String {
        var parts = [title, progress.map { "\(Int(($0 * 100).rounded()))% done" } ?? "no tasks yet"]
        if let due {
            var style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone).day().month(.wide)
            if !calendar.isDate(due, equalTo: now, toGranularity: .year) { style = style.year() }
            parts.append("due \(due.formatted(style))")
        } else {
            parts.append("no target date")
        }
        let status = status(now: now, calendar: calendar)
        if due != nil || status == .done { parts.append(status.label.lowercased()) }
        return parts.joined(separator: ", ")
    }
}

extension TimelineItem.Status {
    var label: String {
        switch self {
        case .onTrack: "On track"
        case .atRisk: "At risk"
        case let .late(days): "Late by \(days) \(days == 1 ? "day" : "days")"
        case .done: "Done"
        }
    }

    var symbol: String {
        switch self {
        case .onTrack: "checkmark.circle.fill"
        case .atRisk: "exclamationmark.triangle.fill"
        case .late: "clock.badge.exclamationmark.fill"
        case .done: "checkmark.seal.fill"
        }
    }

    var color: Color {
        switch self {
        case .onTrack, .done: GS.status("done")
        case .atRisk: GS.status("todo")
        case .late: GS.destructive
        }
    }

    var isLate: Bool { if case .late = self { true } else { false } }
}

/// The header's counts. Done items are counted apart from the three.
struct TimelineSummary: Equatable {
    var onTrack = 0
    var atRisk = 0
    var late = 0
    var done = 0

    init(onTrack: Int = 0, atRisk: Int = 0, late: Int = 0, done: Int = 0) {
        (self.onTrack, self.atRisk, self.late, self.done) = (onTrack, atRisk, late, done)
    }

    init(_ items: [TimelineItem], now: Date = Date(), calendar: Calendar = .current) {
        for item in items {
            switch item.status(now: now, calendar: calendar) {
            case .onTrack: onTrack += 1
            case .atRisk: atRisk += 1
            case .late: late += 1
            case .done: done += 1
            }
        }
    }
}

enum TimelineZoom: String, CaseIterable, Identifiable {
    case week, month, quarter

    var id: String { rawValue }
    var title: String { rawValue.capitalized }

    var pointsPerDay: CGFloat {
        switch self {
        case .week: 22
        case .month: 6
        case .quarter: 2.2
        }
    }

    static let range: ClosedRange<CGFloat> = 1.5 ... 40

    /// The preset closest to a pinched zoom, on a log scale.
    static func nearest(_ pointsPerDay: CGFloat) -> TimelineZoom {
        allCases.min { abs(log($0.pointsPerDay / pointsPerDay)) < abs(log($1.pointsPerDay / pointsPerDay)) } ?? .month
    }
}

/// Dates to points along the axis, from the Monday-or-so the axis starts on.
struct TimelineScale: Equatable {
    let origin: Date
    let days: Int
    var pointsPerDay: CGFloat

    var width: CGFloat { CGFloat(days) * pointsPerDay }

    /// Clamped to the axis, so a date outside it sits on the edge.
    func x(_ date: Date) -> CGFloat {
        min(max(0, CGFloat(date.timeIntervalSince(origin) / 86_400) * pointsPerDay), width)
    }

    func date(atX x: CGFloat) -> Date {
        origin.addingTimeInterval(TimeInterval(x / pointsPerDay) * 86_400)
    }

    /// Where a bar sits; no target date runs to the end. Never narrower than
    /// `minWidth` (room for the avatar), and never past either edge.
    func bar(_ item: TimelineItem, minWidth: CGFloat = 30) -> (x: CGFloat, width: CGFloat) {
        let start = x(item.start)
        let end = item.due.map(x) ?? width
        let barWidth = min(width, max(minWidth, end - start))
        return (min(start, width - barWidth), barWidth)
    }

    /// Three weeks either side of the items, and of today.
    static func covering(_ items: [TimelineItem], now: Date = Date(), pointsPerDay: CGFloat, calendar: Calendar = .current) -> TimelineScale {
        let week: TimeInterval = 7 * 86_400
        let lower = (items.map(\.start) + [now]).min()!.addingTimeInterval(-3 * week)
        let upper = (items.compactMap(\.due) + [now.addingTimeInterval(3 * week)]).max()!.addingTimeInterval(3 * week)
        let origin = calendar.dateInterval(of: .weekOfYear, for: lower)?.start ?? calendar.startOfDay(for: lower)
        return TimelineScale(origin: origin, days: Int((upper.timeIntervalSince(origin) / 86_400).rounded(.up)), pointsPerDay: pointsPerDay)
    }

    /// The start of each week on the axis.
    var weeks: [Date] {
        stride(from: 0, to: days, by: 7).map { origin.addingTimeInterval(TimeInterval($0) * 86_400) }
    }

    /// The first of each month on the axis.
    func months(calendar: Calendar = .current) -> [Date] {
        let end = origin.addingTimeInterval(TimeInterval(days) * 86_400)
        guard var month = calendar.dateInterval(of: .month, for: origin)?.end else { return [] }
        var result: [Date] = []
        while month < end {
            result.append(month)
            month = calendar.date(byAdding: .month, value: 1, to: month) ?? end
        }
        return result
    }
}

// MARK: List or timeline

enum WSLayout: String {
    case list, timeline

    static let projectsKey = "workspace.projects.layout"
    static let goalsKey = "workspace.goals.layout"
}

/// The toolbar's List / Timeline switch.
struct WSLayoutMenu: View {
    @Binding var layout: WSLayout

    var body: some View {
        Menu {
            Picker("View", selection: $layout) {
                Label("List", systemImage: "list.bullet").tag(WSLayout.list)
                Label("Timeline", systemImage: "chart.bar.xaxis").tag(WSLayout.timeline)
            }
        } label: {
            Image(systemName: layout == .timeline ? "chart.bar.xaxis" : "list.bullet")
        }
        .accessibilityLabel("View: \(layout == .timeline ? "Timeline" : "List")")
    }
}

// MARK: Timeline

struct TimelineEntry<Item: Equatable & Identifiable & Sendable>: Identifiable where Item.ID == String {
    let link: WSLink<Item>
    let item: TimelineItem

    var id: String { link.id }

    static func make(_ sections: [CompanySection<Item>], _ convert: (Item) -> TimelineItem?) -> [TimelineEntry] {
        sections.flatMap { section in
            section.items.compactMap { item in
                convert(item).map { TimelineEntry(link: WSLink(company: section.company, item: item), item: $0) }
            }
        }
    }
}

/// Projects or goals as bars on a scrolling calendar, with Today marked.
/// Tapping a bar pushes the same detail the list does.
struct WSTimelineView<Item: Equatable & Identifiable & Sendable>: View where Item.ID == String {
    let entries: [TimelineEntry<Item>]
    let session: Session
    var now = Date()

    @State private var pointsPerDay = TimelineZoom.month.pointsPerDay
    @State private var position = ScrollPosition(edge: .leading)
    @State private var scrollX: CGFloat = 0
    @State private var viewport: CGFloat = 0
    @State private var pinch: (base: CGFloat, anchor: Date)?
    @State private var agents: [String: Agent] = [:]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    @ScaledMetric(relativeTo: .caption) private var axisHeight: CGFloat = 46

    private let barHeight: CGFloat = 30

    private var scale: TimelineScale {
        TimelineScale.covering(entries.map(\.item), now: now, pointsPerDay: pointsPerDay)
    }

    private var scheduled: [TimelineEntry<Item>] {
        entries.filter { $0.item.due != nil }.sorted { ($0.item.due!, $0.item.title) < ($1.item.due!, $1.item.title) }
    }

    private var ongoing: [TimelineEntry<Item>] {
        entries.filter { $0.item.due == nil }.sorted { $0.item.start < $1.item.start }
    }

    var body: some View {
        let scale = scale
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                summary.padding(.horizontal, 16)
                controls.padding(.horizontal, 16)
                chart(scale)
            }
            .padding(.vertical, 8)
            .padding(.bottom, 24)
        }
        .gsScrollEdgeFade()
        .task(id: entries.map(\.link.company.id)) { await loadAgents() }
    }

    // MARK: Header

    private var summary: some View {
        let counts = TimelineSummary(entries.map(\.item), now: now)
        return VStack(alignment: .leading, spacing: 12) {
            // One per row at accessibility sizes, so the labels do not break mid-word.
            let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
            row {
                stat(counts.onTrack, .onTrack)
                stat(counts.atRisk, .atRisk)
                stat(counts.late, .late(days: 1), label: "Late")
            }
            Text("At risk means less than half done with less than a quarter of the time left.")
                .font(GS.font(.caption))
                .foregroundStyle(GS.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(16)
        .gsGlass(cornerRadius: 24)
    }

    private func stat(_ count: Int, _ status: TimelineItem.Status, label: String? = nil) -> some View {
        let label = label ?? status.label
        return VStack(alignment: .leading, spacing: 4) {
            Text("\(count)")
                .font(GS.font(.title, .bold))
                .monospacedDigit()
                .contentTransition(.numericText())
                .foregroundStyle(count > 0 ? status.color : GS.mutedForeground)
            Label(label, systemImage: status.symbol)
                .font(GS.font(.caption, .semibold))
                .foregroundStyle(GS.foreground)
                .labelStyle(TimelineStatLabelStyle(tint: status.color))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(status.color.opacity(count > 0 ? 0.12 : 0.05)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(count) \(label.lowercased())")
    }

    private var controls: some View {
        HStack(spacing: 10) {
            Picker("Zoom", selection: Binding(get: { TimelineZoom.nearest(pointsPerDay) }, set: { zoom($0.pointsPerDay) })) {
                ForEach(TimelineZoom.allCases) { Text($0.title).tag($0) }
            }
            .pickerStyle(.segmented)
            Button {
                scrollToToday(animated: true)
            } label: {
                Text("Today").font(GS.font(.subheadline, .semibold))
            }
            .buttonStyle(.bordered)
            .tint(GS.primary)
            .accessibilityHint("Scrolls the timeline to today")
        }
    }

    // MARK: Chart

    private func chart(_ scale: TimelineScale) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                axis(scale)
                rows(scheduled, scale: scale)
                if !ongoing.isEmpty {
                    sectionHeader("Ongoing", detail: "No target date")
                    rows(ongoing, scale: scale)
                }
            }
            .padding(.bottom, 12)
            .frame(width: scale.width, alignment: .leading)
            // Behind the bars, so the line never covers a title or a percent.
            .background(alignment: .topLeading) { ZStack(alignment: .topLeading) { grid(scale); todayLine(scale, chip: false) } }
            .overlay(alignment: .topLeading) { todayLine(scale, chip: true) }
        }
        .scrollPosition($position)
        .onScrollGeometryChange(for: CGFloat.self, of: { $0.contentOffset.x }) { _, x in scrollX = x }
        .onScrollGeometryChange(for: CGFloat.self, of: { $0.containerSize.width }) { _, width in viewport = width }
        // Opens on Today, and again when the items arrive and move the axis.
        .task(id: "\(scale.origin.timeIntervalSince1970) \(viewport > 0)") {
            guard viewport > 0 else { return }
            await Task.yield()
            scrollToToday(animated: false)
        }
        .simultaneousGesture(
            MagnifyGesture()
                .onChanged { value in
                    if pinch == nil { pinch = (pointsPerDay, centreDate) }
                    guard let pinch else { return }
                    zoom(pinch.base * value.magnification, keeping: pinch.anchor)
                }
                .onEnded { _ in pinch = nil }
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Timeline")
    }

    private func axis(_ scale: TimelineScale) -> some View {
        let showsWeeks = pointsPerDay * 7 >= 26
        return Canvas { context, size in
            for month in scale.months() {
                let x = scale.x(month)
                let first = Calendar.current.component(.month, from: month) == 1
                let text = Text(month.formatted(first ? .dateTime.month(.abbreviated).year() : .dateTime.month(.abbreviated)))
                    .font(GS.font(.caption, .bold))
                    .foregroundStyle(GS.foreground)
                context.draw(text, at: CGPoint(x: x + 5, y: 4), anchor: .topLeading)
            }
            guard showsWeeks else { return }
            for week in scale.weeks {
                let text = Text(week.formatted(.dateTime.day()))
                    .font(GS.font(.caption2, .medium))
                    .foregroundStyle(GS.mutedForeground)
                context.draw(text, at: CGPoint(x: scale.x(week) + 4, y: size.height - 6), anchor: .bottomLeading)
            }
        }
        .frame(width: scale.width, height: axisHeight)
        // Week numbers a week apart overlap past this size.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityHidden(true)
    }

    private func grid(_ scale: TimelineScale) -> some View {
        Canvas { context, size in
            var weeks = Path()
            for week in scale.weeks {
                let x = scale.x(week)
                weeks.move(to: CGPoint(x: x, y: axisHeight - 18))
                weeks.addLine(to: CGPoint(x: x, y: size.height))
            }
            context.stroke(weeks, with: .color(GS.border.opacity(0.55)), lineWidth: 0.5)
            var months = Path()
            for month in scale.months() {
                let x = scale.x(month)
                months.move(to: CGPoint(x: x, y: 0))
                months.addLine(to: CGPoint(x: x, y: size.height))
            }
            context.stroke(months, with: .color(GS.border), lineWidth: 1)
        }
        .accessibilityHidden(true)
    }

    /// The line behind the bars; its chip over the axis.
    private func todayLine(_ scale: TimelineScale, chip: Bool) -> some View {
        let x = scale.x(now)
        return ZStack(alignment: .top) {
            if !chip {
                Rectangle()
                    .fill(GS.primary.opacity(0.6))
                    .frame(width: 2)
                    .padding(.top, axisHeight - 4)
            } else {
                Text("Today")
                    .font(GS.font(size: 11, .bold, relativeTo: .caption2))
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(GS.primaryForeground)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(GS.primary))
                    .fixedSize()
                    .padding(.top, axisHeight - 26)
            }
        }
        .frame(width: 2)
        .frame(maxHeight: .infinity, alignment: .top)
        .offset(x: x - 1)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    /// A section title that stays at the left edge as the chart scrolls.
    private func sectionHeader(_ title: String, detail: String) -> some View {
        HStack(spacing: 6) {
            Text(title).font(GS.font(.footnote, .bold)).foregroundStyle(GS.foreground)
            Text(detail).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
        // The Today line passes behind the words, not through them.
        .padding(.horizontal, 8)
        .background(GS.background.opacity(0.9), in: .capsule)
        .padding(.top, 18)
        .padding(.bottom, 2)
        .offset(x: scrollX + 8)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    private func rows(_ entries: [TimelineEntry<Item>], scale: TimelineScale) -> some View {
        ForEach(entries) { entry in
            NavigationLink(value: entry.link) {
                row(entry.item, scale: scale)
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(entry.item.accessibilityLabel(now: now))
            .accessibilityAddTraits(.isButton)
        }
    }

    private func row(_ item: TimelineItem, scale: TimelineScale) -> some View {
        let bar = scale.bar(item)
        let status = item.status(now: now)
        let labelWidth = max(140, viewport - 32)
        // The title stays in view while its bar does, as the chart scrolls.
        let labelX = min(max(bar.x, scrollX + 16), max(bar.x, bar.x + bar.width - 60))
        return VStack(alignment: .leading, spacing: 6) {
            TimelineRowLabel(item: item, status: status, wraps: typeSize.isAccessibilitySize)
                .frame(width: labelWidth, alignment: .leading)
                .offset(x: labelX)
            ZStack(alignment: .leading) {
                if status.isLate, let due = item.due {
                    // The days it has run over, from the target date to today.
                    let from = scale.x(due)
                    Capsule()
                        .fill(GS.destructive.opacity(0.55))
                        .frame(width: max(0, scale.x(now) - from), height: 4)
                        .offset(x: from)
                }
                TimelineBar(item: item, status: status, color: color(for: item), agent: item.agentId.flatMap { agents[$0] }, height: barHeight)
                    .frame(width: bar.width, height: barHeight)
                    .offset(x: bar.x)
            }
            .frame(width: scale.width, height: barHeight, alignment: .leading)
        }
        .padding(.vertical, 9)
        .frame(width: scale.width, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func color(for item: TimelineItem) -> Color {
        guard let hex = item.colorHex?.trimmingCharacters(in: CharacterSet(charactersIn: "# ")), hex.count == 6,
              let value = UInt32(hex, radix: 16) else { return GS.primary }
        return Color(uiColor: UIColor(rgb: value))
    }

    // MARK: Zoom and scroll

    private var centreDate: Date { scale.date(atX: scrollX + viewport / 2) }

    private func zoom(_ value: CGFloat, keeping anchor: Date? = nil) {
        let anchor = anchor ?? centreDate
        pointsPerDay = min(max(value, TimelineZoom.range.lowerBound), TimelineZoom.range.upperBound)
        position.scrollTo(x: max(0, scale.x(anchor) - viewport / 2))
    }

    private func scrollToToday(animated: Bool) {
        let x = max(0, scale.x(now) - viewport * 0.3)
        if animated, !reduceMotion {
            withAnimation(.smooth) { position.scrollTo(x: x) }
        } else {
            position.scrollTo(x: x)
        }
    }

    private func loadAgents() async {
        var companies: [String: Company] = [:]
        for entry in entries { companies[entry.link.company.id] = entry.link.company }
        for company in companies.values {
            // Without the team the bars just go without avatars.
            guard let team = try? await session.client.agents(companyId: company.id) else { continue }
            for agent in team { agents[agent.id] = agent }
        }
    }
}

/// The glyph in the status's colour, the word in the label's.
private struct TimelineStatLabelStyle: LabelStyle {
    let tint: Color

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon.foregroundStyle(tint)
            configuration.title
        }
    }
}

/// Title, then how it is doing, above its bar.
private struct TimelineRowLabel: View {
    let item: TimelineItem
    let status: TimelineItem.Status
    let wraps: Bool

    var body: some View {
        let layout = wraps ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Text(item.title)
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.foreground)
                .lineLimit(wraps ? 4 : 1)
                .layoutPriority(1)
            HStack(spacing: 4) {
                Image(systemName: status.symbol).font(.system(size: 11, weight: .bold))
                Text(detail).font(GS.font(.caption, .semibold))
            }
            .foregroundStyle(status == .onTrack ? GS.mutedForeground : status.color)
            .lineLimit(wraps ? 3 : 1)
        }
    }

    private var detail: String {
        switch status {
        case .onTrack: item.due.map { "Due \($0.formatted(.dateTime.day().month(.abbreviated)))" } ?? "Ongoing"
        default: status.label
        }
    }
}

/// The bar: a soft track, the done share filled in the item's colour, the
/// lead agent at the start. Late bars get a red edge; open-ended ones fade out.
private struct TimelineBar: View {
    let item: TimelineItem
    let status: TimelineItem.Status
    let color: Color
    let agent: Agent?
    let height: CGFloat

    var body: some View {
        GeometryReader { proxy in
            let width = proxy.size.width
            let filled = width * (item.progress ?? 0)
            ZStack(alignment: .leading) {
                Capsule().fill(color.opacity(0.16))
                if filled > 0 {
                    Capsule()
                        .fill(LinearGradient(colors: [color.opacity(0.7), color], startPoint: .leading, endPoint: .trailing))
                        .frame(width: max(height, filled))
                }
                HStack(spacing: 6) {
                    if let agent {
                        Avatar(name: agent.name, imagePath: agent.avatarPath, size: height - 6)
                            .overlay(Circle().strokeBorder(GS.card, lineWidth: 1.5))
                    }
                    Spacer(minLength: 0)
                    if width >= 96, let progress = item.progress {
                        Text(status == .done ? "Done" : "\(Int((progress * 100).rounded()))%")
                            .font(GS.font(size: 11, .bold, relativeTo: .caption2))
                            .monospacedDigit()
                            .foregroundStyle(GS.foreground)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(GS.card.opacity(0.92)))
                    }
                }
                .padding(.horizontal, 3)
                .dynamicTypeSize(...DynamicTypeSize.xLarge)
            }
            .overlay {
                Capsule().strokeBorder(status.isLate ? GS.destructive : color.opacity(0.35), lineWidth: status.isLate ? 2 : 0.75)
            }
            .mask {
                if item.due == nil {
                    HStack(spacing: 0) {
                        Color.black
                        LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: min(80, width / 3))
                    }
                } else {
                    Color.black
                }
            }
            .opacity(status == .done ? 0.7 : 1)
        }
    }
}
