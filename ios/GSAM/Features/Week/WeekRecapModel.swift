import Foundation
import Observation

/// Opens the recap from anywhere (`gsam://week`); Today shows it.
@MainActor
@Observable
final class WeekRecapLauncher {
    static let shared = WeekRecapLauncher()
    var isPresented = false
    /// A year's numbers to play instead of the week (Today's "Your 2026").
    var year: WeekStats?
}

/// An approval, as much as the recap needs (packages/shared/src/types/approval.ts).
struct WeekApproval: Decodable, Sendable {
    let createdAt: Date
    var decidedAt: Date? = nil
    var decidedByUserId: String? = nil
}

/// The parts of `GET /companies/:id/weekly-report` the recap uses. Newer servers only.
struct WeekReportLite: Decodable, Sendable {
    struct Costs: Decodable, Sendable { let totalCents: Int }
    struct Pipeline: Decodable, Sendable { let added: Int; let moved: Int; let won: Int; let lost: Int }
    var costs: Costs?
    var pipeline: Pipeline?
}

extension GSAMClient {
    /// Every done task touched since `since`, company-wide.
    func doneTasks(companyId: String, since: Date) async throws -> [TaskItem] {
        try await send("GET", "/api/companies/\(companyId)/issues", query: [
            "view": "compact", "status": "done", "updatedSince": since.formatted(.iso8601),
            "sortField": "updated", "sortDir": "desc", "limit": "500",
        ])
    }

    /// Open tasks due on or before `day` ("YYYY-MM-DD").
    func tasksDue(companyId: String, onOrBefore day: String) async throws -> [TaskItem] {
        try await send("GET", "/api/companies/\(companyId)/issues", query: [
            "view": "compact", "status": "backlog,todo,in_progress,in_review,blocked", "dueBefore": day, "limit": "500",
        ])
    }

    func approvals(companyId: String) async throws -> [WeekApproval] {
        try await send("GET", "/api/companies/\(companyId)/approvals")
    }

    func weeklyReport(companyId: String) async throws -> WeekReportLite {
        try await send("GET", "/api/companies/\(companyId)/weekly-report")
    }
}

@MainActor
@Observable
final class WeekRecapModel {
    private(set) var state: LoadState<WeekStats> = .loading
    @ObservationIgnored private let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    /// `ready`: numbers already worked out (a year's), so nothing is asked for.
    init(session: Session, ready: WeekStats? = nil, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        if let ready { state = .loaded(ready) }
        isReady = ready != nil
    }

    @ObservationIgnored private let isReady: Bool

    func load(now: Date = .now, calendar: Calendar = .current) async {
        guard !isReady else { return }
        if case .failed = state { state = .loading }
        do {
            let input = try await Self.fetch(session: session, now: now, calendar: calendar)
            state = .loaded(WeekRecap.stats(input, now: now, calendar: calendar))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Every company's week, added together. Done tasks and agents are
    /// required; the rest are extras a server may not offer.
    nonisolated static func fetch(session: Session, now: Date, calendar: Calendar) async throws -> WeekInput {
        let client = session.client
        let me = session.account.user?.id ?? session.account.userId
        let since = AgentProfileModel.weekStart(now: now, calendar: calendar)
        let lastDay = WeekRecap.nextWeek(now: now, calendar: calendar)
            .flatMap { calendar.date(byAdding: .day, value: -1, to: $0.end) } ?? now.addingTimeInterval(14 * 86_400)
        let lastDue = WeekRecap.isoDay(lastDay, calendar: calendar)

        let names = await MainActor.run { session.companies.map { $0.shownName } }
        var input = WeekInput(company: WeekRecap.place(names))
        try await withThrowingTaskGroup(of: WeekInput.self) { group in
            for company in session.companies {
                group.addTask {
                    let id = company.id
                    async let done = client.doneTasks(companyId: id, since: since)
                    async let agents = client.agents(companyId: id)
                    async let approvals = client.approvals(companyId: id)
                    async let report = try? client.weeklyReport(companyId: id)
                    async let pipelines = try? client.wsPipelines(companyId: id)
                    async let summary = try? client.morningSummary(companyId: id)
                    async let feed = try? client.decisionsFeed(companyId: id)
                    async let due = client.tasksDue(companyId: id, onOrBefore: lastDue)

                    let active = (await pipelines ?? []).filter { $0.archivedAt == nil }
                    let weekly = await report
                    let daily = await summary
                    // A role may not see approvals. Any other failure must not read as "no decisions".
                    let answered: [WeekApproval]
                    do { answered = try await approvals } catch GSAMError.forbidden { answered = [] }
                    return WeekInput(
                        finished: try await done,
                        agents: try await agents,
                        decisions: answered.compactMap { approval in
                            guard let at = approval.decidedAt, approval.decidedByUserId == me else { return nil }
                            return WeekDecision(askedAt: approval.createdAt, answeredAt: at)
                        },
                        pipelines: active.count,
                        deals: active.isEmpty ? nil : WeekDeals(
                            won: weekly?.pipeline?.won ?? daily?.deals?.won ?? 0,
                            lost: weekly?.pipeline?.lost ?? daily?.deals?.lost ?? 0,
                            moved: weekly?.pipeline?.moved ?? 0,
                            open: active.compactMap(\.openCaseCount).reduce(0, +)
                        ),
                        weekSpentCents: weekly?.costs?.totalCents,
                        upcoming: try await due,
                        waitingOnYou: await feed?.count
                    )
                }
            }
            for try await part in group {
                input.finished += part.finished
                input.agents += part.agents
                input.decisions += part.decisions
                input.pipelines += part.pipelines
                if let deals = part.deals {
                    var sum = input.deals ?? WeekDeals()
                    sum.won += deals.won; sum.lost += deals.lost; sum.moved += deals.moved; sum.open += deals.open
                    input.deals = sum
                }
                if let cents = part.weekSpentCents { input.weekSpentCents = (input.weekSpentCents ?? 0) + cents }
                input.upcoming += part.upcoming
                input.waitingOnYou = input.waitingOnYou.flatMap { all in part.waitingOnYou.map { all + $0 } }
            }
        }
        return input
    }
}
