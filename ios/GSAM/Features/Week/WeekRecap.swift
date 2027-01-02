import Foundation

/// One decision John answered: when it was asked and when he answered.
struct WeekDecision: Equatable, Sendable {
    let askedAt: Date
    let answeredAt: Date
}

/// The client pipeline's week.
struct WeekDeals: Equatable, Sendable {
    var won = 0
    var lost = 0
    var moved = 0
    var open = 0
}

/// Everything the recap is built from, as fetched. The stats are worked out
/// from it by `WeekRecap.stats`, a pure function the tests can drive.
struct WeekInput: Equatable, Sendable {
    /// Whose week it is, after "Your week at" (`WeekRecap.place`).
    var company = ""
    /// Done tasks touched this week (the server filters on `updatedAt`).
    var finished: [TaskItem] = []
    var agents: [Agent] = []
    var decisions: [WeekDecision] = []
    /// Active pipelines; zero means the company does not use them.
    var pipelines = 0
    var deals: WeekDeals?
    /// The server's spend for the last seven days, when it offers one.
    var weekSpentCents: Int?
    /// Open tasks with a due date.
    var upcoming: [TaskItem] = []
    /// Decisions waiting on John now.
    /// Nil when it could not be checked.
    var waitingOnYou: Int? = 0
}

struct WeekStats: Equatable, Sendable {
    struct AgentWork: Equatable, Identifiable, Sendable {
        let id: String
        let name: String
        let avatarPath: String?
        let finished: Int
    }

    struct Due: Equatable, Identifiable, Sendable {
        let id: String
        let title: String
        let due: Date
    }

    var company: String
    /// The start of the day six days ago, and now: seven calendar days.
    var start: Date
    var end: Date
    var shipped: Int
    var topTitles: [String]
    /// Agents that finished something, most first.
    var team: [AgentWork]
    var decisions: Int
    var medianAnswer: TimeInterval?
    var fastestAnswer: TimeInterval?
    var deals: WeekDeals?
    var spentMonthCents: Int
    var budgetMonthCents: Int
    var spentWeekCents: Int?
    var dueNextWeek: [Due]
    var waitingOnYou: Int?
    /// Set when these are a year's numbers (`YearRecap.stats`); `spentWeekCents` is then the year's spend.
    var year: RecapYear?

    var title: String { year.map { "Your \($0.year)" } ?? "Your week" }
    var planMessage: String { year.map { "Let's plan \($0.year + 1)" } ?? WeekRecap.planMessage }
    var busiest: AgentWork? { team.first }
    var hasPipelines: Bool { deals != nil }
    var isQuiet: Bool { shipped == 0 && decisions == 0 }
    /// Share of the month's budget spent; nil with no budget.
    var budgetShare: Double? { budgetMonthCents > 0 ? Double(spentMonthCents) / Double(budgetMonthCents) : nil }
}

extension WeekStats: Identifiable { var id: Date { start } }

/// The recap's cards, in order.
enum RecapCard: String, CaseIterable, Identifiable, Sendable {
    case intro, shipped, months, team, decisions, deals, spend, next
    var id: String { rawValue }
}

enum WeekRecap {
    // MARK: Stats

    /// The week's numbers. Days are calendar days in `calendar`'s time zone.
    static func stats(_ input: WeekInput, now: Date, calendar: Calendar) -> WeekStats {
        let start = AgentProfileModel.weekStart(now: now, calendar: calendar)
        let inWeek = { (date: Date) in date >= start && date <= now }

        var seen = Set<String>()
        let done = input.finished.filter { task in
            task.status == "done" && inWeek(task.completedAt ?? task.updatedAt) && seen.insert(task.id).inserted
        }
        let top = done.sorted {
            let (a, b) = (priorityRank($0.priority), priorityRank($1.priority))
            return a != b ? a < b : ($0.completedAt ?? $0.updatedAt) > ($1.completedAt ?? $1.updatedAt)
        }

        let names = Dictionary(input.agents.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let counts = Dictionary(grouping: done.compactMap(\.assigneeAgentId), by: { $0 }).mapValues(\.count)
        let team = counts.compactMap { id, count in
            names[id].map { WeekStats.AgentWork(id: id, name: $0.name, avatarPath: $0.awakePath, finished: count) }
        }
        .sorted { ($0.finished, $1.name) > ($1.finished, $0.name) }

        let waits = input.decisions.filter { inWeek($0.answeredAt) }
            .map { max(0, $0.answeredAt.timeIntervalSince($0.askedAt)) }
            .sorted()

        return WeekStats(
            company: input.company,
            start: start,
            end: now,
            shipped: done.count,
            topTitles: top.prefix(3).map(\.title),
            team: team,
            decisions: waits.count,
            medianAnswer: median(waits),
            fastestAnswer: waits.first,
            deals: input.pipelines > 0 ? (input.deals ?? WeekDeals()) : nil,
            spentMonthCents: input.agents.compactMap(\.spentMonthlyCents).reduce(0, +),
            budgetMonthCents: input.agents.compactMap(\.budgetMonthlyCents).reduce(0, +),
            spentWeekCents: input.weekSpentCents,
            dueNextWeek: dueNextWeek(input.upcoming, now: now, calendar: calendar),
            waitingOnYou: input.waitingOnYou
        )
    }

    /// The middle of sorted values; the mean of the two middles for an even count.
    static func median(_ sorted: [TimeInterval]) -> TimeInterval? {
        guard !sorted.isEmpty else { return nil }
        let mid = sorted.count / 2
        return sorted.count.isMultiple(of: 2) ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid]
    }

    private static func priorityRank(_ priority: String?) -> Int {
        ["critical": 0, "high": 1, "medium": 2, "low": 3][priority ?? ""] ?? 4
    }

    /// The calendar week after this one, in `calendar` (its first weekday).
    static func nextWeek(now: Date, calendar: Calendar) -> DateInterval? {
        calendar.date(byAdding: .weekOfYear, value: 1, to: now).flatMap { calendar.dateInterval(of: .weekOfYear, for: $0) }
    }

    /// A "YYYY-MM-DD" due date as the start of that day in `calendar`.
    static func day(_ text: String, calendar: Calendar) -> Date? {
        let parts = text.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// "YYYY-MM-DD" for `date` in `calendar`: the server's `dueBefore`.
    static func isoDay(_ date: Date, calendar: Calendar) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    private static func dueNextWeek(_ tasks: [TaskItem], now: Date, calendar: Calendar) -> [WeekStats.Due] {
        guard let week = nextWeek(now: now, calendar: calendar) else { return [] }
        return tasks.compactMap { task -> WeekStats.Due? in
            guard !["done", "cancelled"].contains(task.status), let text = task.dueDate,
                  let due = day(text, calendar: calendar), due >= week.start, due < week.end else { return nil }
            return WeekStats.Due(id: task.id, title: task.listTitle, due: due)
        }
        .sorted { ($0.due, $0.title) < ($1.due, $1.title) }
    }

    // MARK: Cards

    /// The cards to show: only those with something on them, so a new
    /// company's first week is not a row of zeros.
    static func cards(for stats: WeekStats) -> [RecapCard] {
        RecapCard.allCases.filter { card in
            switch card {
            case .shipped: stats.shipped > 0
            case .team: stats.busiest != nil
            case .decisions: stats.decisions > 0
            case .months: stats.year != nil
            case .deals: stats.year == nil ? stats.hasPipelines : (stats.deals.map { $0.won + $0.lost } ?? 0) > 0
            case .spend: stats.year == nil || (stats.spentWeekCents ?? 0) >= 100
            case .intro, .next: true
            }
        }
    }

    /// The recap is the headline on Today from Friday 15:00 through Sunday.
    static func isRecapTime(_ now: Date, calendar: Calendar = .current) -> Bool {
        let weekday = calendar.component(.weekday, from: now) // 1 Sunday … 7 Saturday
        return weekday == 1 || weekday == 7 || (weekday == 6 && calendar.component(.hour, from: now) >= 15)
    }

    // MARK: Words

    /// One company by name, two by both names, more by how many.
    static func place(_ companies: [String]) -> String {
        companies.count > 2 ? "your \(companies.count) companies" : companies.formatted(.list(type: .and).locale(Locale(identifier: "en_GB")))
    }

    static let quiet = "A quiet week. Give your agents something to ship."

    static func range(_ stats: WeekStats, calendar: Calendar, locale: Locale = .current, wide: Bool = false) -> String {
        let style = Date.FormatStyle(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
            .day().month(wide ? .wide : .abbreviated)
        return wide
            ? "\(stats.start.formatted(style)) to \(stats.end.formatted(style))"
            : "\(stats.start.formatted(style)) – \(stats.end.formatted(style))"
    }

    /// "under a minute", "1 minute", "45 minutes", "3 hours", "2 days".
    static func duration(_ seconds: TimeInterval) -> String {
        func unit(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }
        if seconds < 60 { return "under a minute" }
        if seconds < 90 * 60 { return unit(Int((seconds / 60).rounded()), "minute") }
        if seconds < 36 * 3_600 { return unit(Int((seconds / 3_600).rounded()), "hour") }
        return unit(Int((seconds / 86_400).rounded()), "day")
    }

    static func count(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }

    /// "A", "A and B", "A, B and C".
    static func list(_ items: [String]) -> String {
        guard let last = items.last else { return "" }
        return items.count == 1 ? last : items.dropLast().joined(separator: ", ") + " and " + last
    }

    /// What VoiceOver reads for a card: the whole card in one go.
    static func spoken(_ card: RecapCard, _ stats: WeekStats, calendar: Calendar = .current, locale: Locale = .current) -> String {
        if let year = stats.year, let words = YearRecap.spoken(card, stats, year, calendar: calendar) { return words }
        switch card {
        case .months: return "" // A year's card only.
        case .intro:
            return "Your week at \(stats.company), \(range(stats, calendar: calendar, locale: locale, wide: true)).\(stats.isQuiet ? " \(quiet)" : "")"
        case .shipped:
            guard stats.shipped > 0 else { return "No tasks finished this week yet." }
            return "Your agents finished \(count(stats.shipped, "task")) this week. Top: \(list(stats.topTitles))."
        case .team:
            guard let busiest = stats.busiest else { return "No agent finished a task this week yet." }
            let rest = stats.team.dropFirst().prefix(4).map { "\($0.name) with \($0.finished)" }
            let then = rest.isEmpty ? "" : " Then \(list(Array(rest)))."
            return "\(busiest.name) was busiest, with \(count(busiest.finished, "task")) finished.\(then)"
        case .decisions:
            guard stats.decisions > 0, let median = stats.medianAnswer, let fastest = stats.fastestAnswer else {
                return "You made no decisions this week."
            }
            return "You made \(count(stats.decisions, "decision")). Your median answer time was \(duration(median)), and the fastest was \(duration(fastest))."
        case .deals:
            let deals = stats.deals ?? WeekDeals()
            return "Deals and clients: \(deals.won) won, \(deals.lost) lost, \(deals.moved) moved stage. \(count(deals.open, "deal")) open."
        case .spend:
            let week = stats.spentWeekCents.map { " \(Money.dollars($0)) of it this week." } ?? ""
            guard let share = stats.budgetShare else {
                return "Your agents spent \(Money.dollars(stats.spentMonthCents)) this month. No budget is set.\(week)"
            }
            return "Your agents spent \(Money.dollars(stats.spentMonthCents)) of a \(Money.dollars(stats.budgetMonthCents)) budget this month, \(Int((share * 100).rounded())) percent.\(week)"
        case .next:
            let due = stats.dueNextWeek.isEmpty
                ? "Nothing is due next week."
                : "\(stats.dueNextWeek.count == 1 ? "1 task is" : "\(stats.dueNextWeek.count) tasks are") due next week: \(list(stats.dueNextWeek.prefix(3).map(\.title)))."
            let waiting = stats.waitingOnYou.map { $0 == 0 ? " Nothing waits on you." : $0 == 1 ? " 1 decision waits on you." : " \($0) decisions wait on you." }
            return due + (waiting ?? "")
        }
    }

    /// The message "Plan with Everest" starts the lead's chat with.
    static let planMessage = "Let's plan next week"
}
