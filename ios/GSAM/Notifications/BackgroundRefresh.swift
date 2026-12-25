import BackgroundTasks
import Foundation

/// Keeps the Lock Screen current with the app closed. When iOS wakes the app
/// (background refresh, or a silent push) it loads the team and the decisions
/// with the saved sign-in, then updates the Live Activity, the widgets, the
/// decision alerts and the badge. No screen is involved.
/// ponytail: iOS decides when a refresh runs (often 15-60 min, less on low
/// battery or when the app is rarely opened); live-activity pushes would be exact.
@MainActor
enum BackgroundRefresh {
    nonisolated static let taskId = "com.greatstone.gsam.refresh"
    nonisolated static let interval: TimeInterval = 15 * 60
    /// iOS allows a refresh about 30 seconds.
    static let timeLimit: Duration = .seconds(25)

    enum Outcome {
        /// `decisions` is every card; `state` is what the Live Activity shows.
        case refreshed(rows: [AgentRow], decisions: [(Company, DecisionCard)], state: AgentActivityAttributes.ContentState)
        /// No answer (or a server error): the activity keeps its "Updated" line.
        case offline
        /// A 401: the Live Activity ends.
        case signedOut
    }

    // MARK: Scheduling

    /// Once, at launch, before the app finishes launching.
    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: taskId, using: nil) { @Sendable task in
            // iOS hands the task over once; only the run below touches it.
            guard let refresh = task as? BGAppRefreshTask else { return }
            nonisolated(unsafe) let task = refresh
            schedule()
            let work = Task { @MainActor in
                let outcome = await run()
                task.setTaskCompleted(success: outcome.map { if case .offline = $0 { false } else { true } } ?? true)
            }
            task.expirationHandler = { work.cancel() }
        }
        schedule()
    }

    /// At launch, when the app goes to the background, and after each run.
    nonisolated static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: taskId)
        request.earliestBeginDate = Date(timeIntervalSinceNow: interval)
        try? BGTaskScheduler.shared.submit(request)
    }

    // MARK: The refresh

    /// The whole refresh with the saved sign-in; nil when nobody is signed in.
    @discardableResult
    static func run() async -> Outcome? {
        guard let client = try? SiriCommands.live().client else { return nil }
        let work = Task {
            let outcome = await load(client: client)
            // The daily rhythm's teasers, only when one is on (it costs a request per company).
            if case let .refreshed(_, _, state) = outcome, DailyRhythm.Slot.allCases.contains(where: { DailyRhythm.setting($0).on }) {
                await DailyRhythm.refresh(client: client, decisions: state.decisions, working: state.working)
            }
            return outcome
        }
        let timer = Task { try? await Task.sleep(for: timeLimit); work.cancel() }
        let outcome = await work.value
        timer.cancel()
        await apply(outcome)
        await MeetingReminder.sync()
        return outcome
    }

    /// Loads the team (as AgentsModel does) and every company's decisions.
    static func load(client: GSAMClient, now: Date = Date()) async -> Outcome {
        do {
            let companies = try await client.companies()
            async let team = AgentsModel.rows(client: client, companies: companies, me: "", myName: "You")
            async let cards = decisions(client: client, companies: companies)
            async let plan: Void = FollowedPlan.refresh(client: client, now: now)
            let (rows, all) = try await (team, cards)
            await plan
            let waiting = all.filter { $0.1.atDesk == nil }.count
            return .refreshed(rows: rows, decisions: all, state: LiveActivityController.state(rows: rows, decisions: waiting, now: now))
        } catch GSAMError.signedOut {
            return .signedOut
        } catch {
            return .offline
        }
    }

    static func apply(_ outcome: Outcome) async {
        switch outcome {
        case let .refreshed(rows, decisions, state):
            await DecisionAlerts.post(decisions)
            await LiveActivityController.sync(rows: rows, decisions: state.decisions).value
            WidgetBridge.refresh()
        case .signedOut:
            await LiveActivityController.endAll().value
        case .offline:
            break
        }
    }

    private nonisolated static func decisions(client: GSAMClient, companies: [Company]) async throws -> [(Company, DecisionCard)] {
        var all: [(Company, DecisionCard)] = []
        for company in companies {
            all += try await client.decisionsFeed(companyId: company.id).cards.map { (company, $0) }
        }
        return all
    }
}
