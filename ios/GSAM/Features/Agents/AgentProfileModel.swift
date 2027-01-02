import Foundation
import Observation

/// One heartbeat run of an agent: the board's run list in summary form
/// (`GET /api/companies/:id/heartbeat-runs?summary=true`).
struct AgentRun: Decodable, Equatable, Identifiable, Sendable {
    struct Context: Decodable, Equatable, Sendable {
        var issueId: String? = nil
    }

    let id: String
    let status: String
    var startedAt: Date? = nil
    var finishedAt: Date? = nil
    let createdAt: Date
    /// Only in the run on its own (`GET /api/heartbeat-runs/:id`); the list leaves it out.
    var error: String? = nil
    var errorCode: String? = nil
    var contextSnapshot: Context? = nil

    /// The task the run worked on, when it had one.
    var issueId: String? { contextSnapshot?.issueId }
    /// When it ended, or started if it has not.
    var at: Date { finishedAt ?? startedAt ?? createdAt }

    var outcome: String {
        switch status {
        case "succeeded": "Finished"
        case "failed": "Failed"
        case "timed_out": "Timed out"
        case "cancelled": "Cancelled"
        case "interrupted": "Interrupted"
        case "running": "Working now"
        case "queued", "scheduled_retry": "Waiting to start"
        default: status.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    /// It ended on a problem, so it can be tried again.
    var failed: Bool { ["failed", "timed_out"].contains(status) }

    /// Why it failed in plain words, for the server's commonest codes. Nil for the rest: the server's own text says it.
    var reason: String? {
        switch errorCode {
        case "provider_quota": "Its AI plan has reached its limit. It can work again when the limit resets."
        case let code? where code.hasSuffix("auth_required"): "It is no longer signed in to its AI provider. Whoever looks after your GSAM needs to sign it in again."
        case "process_lost", "server_shutdown_interrupted": "GSAM restarted while it was working."
        case "timeout": "It ran out of time."
        default: status == "timed_out" ? "It ran out of time." : nil
        }
    }

    var outcomeSymbol: String {
        switch status {
        case "succeeded": "checkmark"
        case "failed", "timed_out": "exclamationmark"
        case "cancelled", "interrupted": "stop.fill"
        case "running": "bolt.fill"
        default: "clock"
        }
    }
}

/// How much of its monthly budget an agent has used, with the website's
/// thresholds (`budgetUseLabel`): a warning from 80%, used up at 100%.
enum BudgetLevel: Equatable {
    case fine, warning, usedUp

    init(share: Double) {
        let percent = Int((share * 100).rounded(.down))
        self = percent >= 100 ? .usedUp : percent >= 80 ? .warning : .fine
    }

    /// Cents as the website writes them: always US dollars, two decimals.
    static func money(_ cents: Int) -> String {
        let amount = (Double(cents) / 100).formatted(
            .number.precision(.fractionLength(2)).grouping(.automatic).locale(Locale(identifier: "en_GB"))
        )
        return "$" + amount
    }
}

/// What the profile adds to an agent's row: the week's finished work, its
/// recent runs, and the start of its instructions.
struct AgentProfile: Equatable {
    /// Tasks it finished since the start of the day six days ago.
    var finished: [TaskItem]
    /// Finished per day, oldest first; the last is today.
    var week: [Int]
    /// Its last runs, newest first; nil when the server would not list them.
    var runs: [AgentRun]?
    /// Tasks by id, for the runs' links.
    var tasks: [String: TaskItem]
    /// The first lines of its instructions file, when the server shares it.
    var instructions: String?
    /// The run that left it in trouble, with the reason; nil while it is well.
    var problem: AgentRun?
}

/// GSAM took the request and started nothing.
struct RetryRefused: LocalizedError {
    var message: String?
    var errorDescription: String? { message ?? "GSAM did not start it again. Open the task to see what it is waiting for." }
}

extension GSAMClient {
    func agentRuns(companyId: String, agentId: String, limit: Int = 10) async throws -> [AgentRun] {
        try await send("GET", "/api/companies/\(companyId)/heartbeat-runs", query: [
            "agentId": agentId, "limit": String(limit), "summary": "true",
        ])
    }

    /// The website's "Retry": the same work again, as a new run.
    func retryRun(_ runId: String, agentId: String) async throws {
        // A run, a chat retry, or `skipped` with a message.
        struct Answer: Decodable { var id: String?, actionId: String?, status: String?, message: String? }
        let answer: Answer = try await send("POST", "/api/agents/\(agentId)/wakeup", body: [
            "source": "on_demand", "triggerDetail": "manual", "reason": "retry_failed_run", "failedRunId": runId,
        ])
        guard answer.id != nil || answer.actionId != nil else {
            throw RetryRefused(message: answer.message == "Wakeup was skipped." ? nil : answer.message)
        }
        if ["failed", "timed_out", "cancelled", "interrupted"].contains(answer.status) {
            throw RetryRefused(message: "It was tried again already, and that stopped too. Open the task to see why.")
        }
    }

    /// Back to idle without starting anything.
    func clearAgentError(id: String) async throws -> Agent {
        try await send("POST", "/api/agents/\(id)/clear-error")
    }

    /// An agent's done tasks touched since `since`. The server filters on
    /// `updatedAt`; callers trim by `completedAt`.
    func finishedTasks(companyId: String, agentId: String, since: Date) async throws -> [TaskItem] {
        try await send("GET", "/api/companies/\(companyId)/issues", query: [
            "view": "compact", "status": "done", "assigneeAgentId": agentId,
            "updatedSince": since.formatted(.iso8601), "sortField": "updated", "sortDir": "desc", "limit": "200",
        ])
    }

    /// The agent's entry instructions file (AGENTS.md by default), read-only.
    func agentInstructions(agentId: String, companyId: String) async throws -> String {
        struct Bundle: Decodable { let entryFile: String }
        struct File: Decodable { let content: String }
        let bundle: Bundle = try await send("GET", "/api/agents/\(agentId)/instructions-bundle", query: ["companyId": companyId])
        let file: File = try await send("GET", "/api/agents/\(agentId)/instructions-bundle/file", query: [
            "path": bundle.entryFile, "companyId": companyId,
        ])
        return file.content
    }
}

@MainActor
@Observable
final class AgentProfileModel {
    private(set) var state: LoadState<AgentProfile> = .loading

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    func load(_ row: AgentRow, now: Date = .now, calendar: Calendar = .current) async {
        if case .failed = state { state = .loading }
        let client = session.client
        let company = row.company.id
        let since = Self.weekStart(now: now, calendar: calendar)
        do {
            async let finished = client.finishedTasks(companyId: company, agentId: row.id, since: since)
            // Runs and instructions are extras: a refusal hides them, not the page.
            async let runs: [AgentRun]? = try? client.agentRuns(companyId: company, agentId: row.id)
            async let instructions: String? = try? client.agentInstructions(agentId: row.id, companyId: company)

            let done = try await finished.filter { ($0.completedAt ?? $0.updatedAt) >= since }
            let recent = await runs
            var problem = row.agent.status == "error" ? recent?.first(where: \.failed) : nil
            if let id = problem?.id, let whole = try? await client.heartbeatRun(id: id) { problem = whole.run }
            var tasks = Dictionary((row.tasks.map(\.task) + done).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
            // Runs on tasks the page does not hold yet: at most ten, best effort.
            let missing = Set((recent ?? []).compactMap(\.issueId)).subtracting(tasks.keys)
            let fetched = await withTaskGroup(of: TaskItem?.self) { group in
                for id in missing { group.addTask { try? await client.task(id: id) } }
                var found: [TaskItem] = []
                for await task in group { if let task { found.append(task) } }
                return found
            }
            for task in fetched { tasks[task.id] = task }

            state = .loaded(AgentProfile(
                finished: done,
                week: Self.weekBuckets(done.map { $0.completedAt ?? $0.updatedAt }, now: now, calendar: calendar),
                runs: recent,
                tasks: tasks,
                instructions: await instructions.flatMap { Self.peek($0) },
                problem: problem
            ))
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// The start of the day six days before `now`: seven calendar days with today.
    nonisolated static func weekStart(now: Date, calendar: Calendar) -> Date {
        calendar.date(byAdding: .day, value: -6, to: calendar.startOfDay(for: now)) ?? now
    }

    /// Counts per calendar day in `calendar`'s time zone, oldest first, today last.
    nonisolated static func weekBuckets(_ dates: [Date], now: Date, calendar: Calendar) -> [Int] {
        let today = calendar.startOfDay(for: now)
        var buckets = Array(repeating: 0, count: 7)
        for date in dates {
            guard let back = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: today).day,
                  (0 ..< 7).contains(back) else { continue }
            buckets[6 - back] += 1
        }
        return buckets
    }

    /// The first lines worth reading: no leading blanks, at most `lines`.
    nonisolated static func peek(_ text: String, lines: Int = 12) -> String? {
        let kept = text.split(separator: "\n", omittingEmptySubsequences: false)
            .drop { $0.trimmingCharacters(in: .whitespaces).isEmpty }
            .prefix(lines)
            .joined(separator: "\n")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return kept.isEmpty ? nil : kept
    }
}
