import Foundation
import Observation

/// One calendar year (UTC) as the server adds it up: `YearReport` in packages/shared/src/types/weekly-report.ts.
struct YearReport: Decodable, Equatable, Sendable {
    struct Day: Decodable, Equatable, Sendable { let date: String; let finished: Int }
    struct AgentWork: Decodable, Equatable, Sendable { let agentId: String; let name: String; let finished: Int }
    struct Decisions: Decodable, Equatable, Sendable { let count: Int; let medianSeconds: Double?; let fastestSeconds: Double? }
    struct Deals: Decodable, Equatable, Sendable { let won: Int; let lost: Int; let wonValueByCurrency: [SalesMoney] }

    let year: Int
    let finished: Int
    let finishedByMonth: [Int]
    let busiestDay: Day?
    let agents: [AgentWork]
    let decisions: Decisions
    /// Nil when the company has no pipeline.
    let deals: Deals?
    let spentCents: Double
}

/// What a year adds to the recap's cards; the rest goes where the week's numbers go.
struct RecapYear: Equatable, Sendable {
    let year: Int
    /// Finished tasks by month, January first.
    let months: [Int]
    let busiestDay: (date: Date, finished: Int)?
    /// Finished tasks a day, on average; nil under two.
    let perDay: Int?
    /// "£31,000 + €4,200".
    let wonMoney: String?

    static func == (a: Self, b: Self) -> Bool {
        a.year == b.year && a.months == b.months && a.busiestDay?.date == b.busiestDay?.date
            && a.busiestDay?.finished == b.busiestDay?.finished && a.perDay == b.perDay && a.wonMoney == b.wonMoney
    }
}

extension GSAMClient {
    func yearReport(companyId: String, year: Int) async throws -> YearReport {
        try await send("GET", "/api/companies/\(companyId)/year-report", query: ["year": "\(year)"])
    }
}

enum YearRecap {
    /// The year to look back on: this one from 15 December, last year through January.
    static func year(now: Date, calendar: Calendar) -> Int? {
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        guard let year = c.year, let month = c.month, let day = c.day else { return nil }
        return month == 12 && day >= 15 ? year : month == 1 ? year - 1 : nil
    }

    /// Every company's year, added together, in the shape of the week's numbers. Nil for a year with nothing finished.
    static func stats(_ reports: [YearReport], agents: [Agent] = [], company: String, now: Date, calendar: Calendar) -> WeekStats? {
        let finished = reports.map(\.finished).reduce(0, +)
        guard finished > 0, let year = reports.first?.year,
              let start = calendar.date(from: DateComponents(year: year)),
              let lastDay = calendar.date(from: DateComponents(year: year, month: 12, day: 31)) else { return nil }
        let end = min(now, lastDay)
        let days = (calendar.dateComponents([.day], from: start, to: end).day ?? 0) + 1
        let faces = Dictionary(agents.map { ($0.id, $0.awakePath) }, uniquingKeysWith: { first, _ in first })
        // A middle cannot be worked out from two middles, so with several companies only one that decided anything gives it.
        let decided = reports.map(\.decisions).filter { $0.count > 0 }
        let deals = reports.compactMap(\.deals)
        let money = Dictionary(grouping: deals.flatMap(\.wonValueByCurrency), by: \.currency)
            .map { SalesMoney(currency: $0.key, value: $0.value.map(\.value).reduce(0, +)) }
            .sorted { ($0.value, $1.currency ?? "") > ($1.value, $0.currency ?? "") }
        // Two companies' busiest days are two different days: the bigger one is shown only when there is one company.
        let busiest = reports.count == 1 ? reports[0].busiestDay : nil
        return WeekStats(
            company: company,
            start: start,
            end: end,
            shipped: finished,
            topTitles: [],
            team: reports.flatMap(\.agents)
                .map { WeekStats.AgentWork(id: $0.agentId, name: $0.name, avatarPath: faces[$0.agentId] ?? nil, finished: $0.finished) }
                .sorted { ($0.finished, $1.name) > ($1.finished, $0.name) },
            decisions: decided.map(\.count).reduce(0, +),
            medianAnswer: decided.count == 1 ? decided[0].medianSeconds : nil,
            fastestAnswer: decided.compactMap(\.fastestSeconds).min(),
            deals: deals.isEmpty ? nil : WeekDeals(won: deals.map(\.won).reduce(0, +), lost: deals.map(\.lost).reduce(0, +)),
            spentMonthCents: 0,
            budgetMonthCents: 0,
            spentWeekCents: Int(reports.map(\.spentCents).reduce(0, +)),
            dueNextWeek: [],
            waitingOnYou: nil,
            year: RecapYear(
                year: year,
                months: (0 ..< 12).map { month in reports.map { month < $0.finishedByMonth.count ? $0.finishedByMonth[month] : 0 }.reduce(0, +) },
                busiestDay: busiest.flatMap { day in WeekRecap.day(day.date, calendar: calendar).map { ($0, day.finished) } },
                perDay: finished / days >= 2 ? finished / days : nil,
                wonMoney: money.text
            )
        )
    }

    static func monthName(_ index: Int) -> String { DateFormatter.recapMonths[index] }

    /// The month with the most finished work, the first of equals.
    static func bestMonth(_ year: RecapYear) -> Int { year.months.firstIndex(of: year.months.max() ?? 0) ?? 0 }

    static func day(_ date: Date, calendar: Calendar) -> String {
        date.formatted(Date.FormatStyle(locale: Locale(identifier: "en_GB"), calendar: calendar, timeZone: calendar.timeZone).day().month(.wide))
    }

    /// What VoiceOver reads for a year's card; nil where the week's words fit.
    static func spoken(_ card: RecapCard, _ stats: WeekStats, _ year: RecapYear, calendar: Calendar) -> String? {
        switch card {
        case .intro: return "Your \(year.year) at \(stats.company)."
        case .shipped:
            let pace = year.perDay.map { " About \($0) a day." } ?? ""
            let best = year.busiestDay.map { " The busiest day was \(day($0.date, calendar: calendar)), with \($0.finished)." } ?? ""
            return "Your agents finished \(WeekRecap.count(stats.shipped, "task")) in \(year.year).\(pace)\(best)"
        case .months:
            let list = year.months.enumerated().filter { $0.element > 0 }.map { "\(monthName($0.offset)) \($0.element)" }
            return "\(monthName(bestMonth(year))) was the biggest month. Tasks finished: \(list.joined(separator: ", "))."
        case .team: return nil
        case .decisions:
            let median = stats.medianAnswer.map { " Your median answer time was \(WeekRecap.duration($0))." } ?? ""
            let fastest = stats.fastestAnswer.map { " The fastest was \(WeekRecap.duration($0))." } ?? ""
            return "You made \(WeekRecap.count(stats.decisions, "decision")).\(median)\(fastest)"
        case .deals:
            let deals = stats.deals ?? WeekDeals()
            return "Deals and clients: \(deals.won) won\(year.wonMoney.map { ", worth \($0)" } ?? ""), \(deals.lost) lost."
        case .spend: return "Your agents spent \(Money.dollars(stats.spentWeekCents ?? 0)) in \(year.year)."
        case .next: return "Ready for \(year.year + 1)? Tell your lead agent what matters most, and start the year with a plan."
        }
    }
}

private extension DateFormatter {
    static let recapMonths: [String] = {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_GB")
        return formatter.standaloneMonthSymbols
    }()
}

/// Today's "Your 2026": the numbers behind the row, asked for once while the app is open.
@MainActor
@Observable
final class YearRecapModel {
    private(set) var stats: WeekStats?
    @ObservationIgnored private let session: Session

    init(session: Session) { self.session = session }

    /// No row on a failure or an older server: it is a look back, and nothing on Today depends on it.
    func load(force: Bool = false, calendar: Calendar = .current) async {
        let now = session.client.now()
        guard let year = YearRecap.year(now: now, calendar: calendar) else { stats = nil; return }
        guard force || stats?.year?.year != year else { return }
        let client = session.client
        let companies = session.companies
        let parts = try? await withThrowingTaskGroup(of: (Int, YearReport, [Agent]).self) { group in
            for (index, company) in companies.enumerated() {
                group.addTask {
                    async let agents = try? client.agents(companyId: company.id)
                    return (index, try await client.yearReport(companyId: company.id, year: year), await agents ?? [])
                }
            }
            return try await group.reduce(into: []) { $0.append($1) }.sorted { $0.0 < $1.0 }
        }
        guard let parts else { return }
        stats = YearRecap.stats(parts.map(\.1), agents: parts.flatMap(\.2), company: WeekRecap.place(companies.map { $0.shownName }), now: now, calendar: calendar)
    }
}
