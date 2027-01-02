import Foundation
import SwiftUI
import Testing
@testable import GSAM

@MainActor
@Suite struct AgentProfileTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    func calendar(_ zone: String) -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: zone)!
        return calendar
    }

    func date(_ text: String) -> Date { ISO8601.parse(text)! }

    // MARK: Budget

    @Test func budgetWarnsFromEightyAndIsUsedUpAtAHundred() {
        #expect(BudgetLevel(share: 0) == .fine)
        #expect(BudgetLevel(share: 0.799) == .fine)
        #expect(BudgetLevel(share: 0.8) == .warning)
        #expect(BudgetLevel(share: 0.9999) == .warning)
        #expect(BudgetLevel(share: 1) == .usedUp)
        #expect(BudgetLevel(share: 1.4) == .usedUp)

        // Compared as drawn: each dynamic colour is a new value.
        let environment = EnvironmentValues()
        func drawn(_ color: Color) -> Color.Resolved { color.resolve(in: environment) }
        #expect(drawn(BudgetLevel.fine.color) == drawn(GS.primary))
        #expect(drawn(BudgetLevel.warning.color) == drawn(GS.severity(.medium)))
        #expect(drawn(BudgetLevel.usedUp.color) == drawn(GS.destructive))
        #expect(drawn(BudgetLevel.warning.color) != drawn(BudgetLevel.fine.color))
    }

    @Test func moneyIsDollarsWithPenceLikeTheWebsite() {
        #expect(BudgetLevel.money(31_200) == "$312.00")
        #expect(BudgetLevel.money(123_456) == "$1,234.56")
        #expect(BudgetLevel.money(0) == "$0.00")
    }

    // MARK: The week

    @Test func weekBucketsFollowTheLocalDayNotUTC() {
        // Auckland is UTC+13 in December: 23:30 UTC on the 16th is the 17th there.
        let auckland = calendar("Pacific/Auckland")
        let now = date("2026-12-17T03:00:00Z") // 16:00 on the 17th in Auckland
        let dates = [
            date("2026-12-16T11:30:00Z"), // 00:30 on the 17th: today
            date("2026-12-16T10:30:00Z"), // 23:30 on the 16th: yesterday
            date("2026-12-10T11:05:00Z"), // 00:05 on the 11th: six days back, the first bar
            date("2026-12-10T10:55:00Z"), // 23:55 on the 10th: outside the week
            date("2026-12-17T12:00:00Z"), // 01:00 on the 18th: tomorrow there, not counted
        ]
        #expect(AgentProfileModel.weekBuckets(dates, now: now, calendar: auckland) == [1, 0, 0, 0, 0, 1, 1])
        #expect(AgentProfileModel.weekStart(now: now, calendar: auckland) == date("2026-12-10T11:00:00Z"))

        // The same instants in UTC fall on other days.
        #expect(AgentProfileModel.weekBuckets(dates, now: now, calendar: calendar("UTC")) == [0, 0, 0, 0, 0, 2, 1])
    }

    @Test func weekBucketsSurviveTheClockChange() {
        // London springs forward on 29 March 2026: that day is 23 hours long.
        let london = calendar("Europe/London")
        let now = date("2026-03-31T08:00:00Z")
        let dates = [
            date("2026-03-29T00:30:00Z"), // 00:30 GMT on the 29th
            date("2026-03-29T22:30:00Z"), // 23:30 BST on the 29th
            date("2026-03-30T23:30:00Z"), // 00:30 BST on the 31st: today
        ]
        #expect(AgentProfileModel.weekBuckets(dates, now: now, calendar: london) == [0, 0, 0, 0, 2, 0, 1])
    }

    // MARK: Recent activity

    static let runs = """
    [{"id":"r2","companyId":"c1","agentId":"ag2","status":"running","invocationSource":"assignment","startedAt":"2026-12-17T09:58:00.000Z",
      "finishedAt":null,"createdAt":"2026-12-17T09:57:30.000Z","error":null,"usageJson":null,"resultJson":null,
      "contextSnapshot":{"issueId":"t1","wakeReason":"assignment","taskKey":"t1"}},
     {"id":"r1","companyId":"c1","agentId":"ag2","status":"failed","startedAt":"2026-12-17T08:00:00.000Z",
      "finishedAt":"2026-12-17T08:04:00.000Z","createdAt":"2026-12-17T07:59:00.000Z","error":"Process lost","contextSnapshot":{"issueId":"t9"}},
     {"id":"r0","companyId":"c1","agentId":"ag2","status":"succeeded","startedAt":null,"finishedAt":null,
      "createdAt":"2026-12-16T07:00:00Z","contextSnapshot":null}]
    """

    @Test func runsDecodeWithTheirTaskOutcomeAndTime() throws {
        let runs = try GSAMClient.decoder.decode([AgentRun].self, from: Data(Self.runs.utf8))
        #expect(runs.map(\.id) == ["r2", "r1", "r0"])
        #expect(runs.map(\.issueId) == ["t1", "t9", nil])
        #expect(runs.map(\.outcome) == ["Working now", "Failed", "Finished"])
        #expect(runs[0].at == date("2026-12-17T09:58:00Z"))
        #expect(runs[1].at == date("2026-12-17T08:04:00Z"))
        #expect(runs[2].at == date("2026-12-16T07:00:00Z"))
        #expect(runs[1].error == "Process lost")
    }

    @Test func instructionsPeekSkipsBlankLinesAndStopsEarly() {
        let text = "\n\n# Mica\n" + (1 ... 20).map { "line \($0)" }.joined(separator: "\n")
        let peek = AgentProfileModel.peek(text, lines: 3)
        #expect(peek == "# Mica\nline 1\nline 2")
        #expect(AgentProfileModel.peek("  \n\n") == nil)
    }

    // MARK: Requests

    static let done = """
    [{"id":"d1","companyId":"c1","identifier":"GRE-7","title":"Shipped","description":null,"status":"done","priority":"low",
      "assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-17T09:00:00.000Z","lastActivityAt":null,
      "isUnreadForMe":false,"completedAt":"2026-12-16T15:00:00.000Z"},
     {"id":"d0","companyId":"c1","identifier":"GRE-3","title":"Old","description":null,"status":"done","priority":"low",
      "assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-16T09:00:00.000Z","lastActivityAt":null,
      "isUnreadForMe":false,"completedAt":"2026-11-01T15:00:00.000Z"}]
    """

    static let fetched = """
    {"id":"t9","companyId":"c1","identifier":"GRE-9","title":"Fetched for a run","description":null,"status":"todo","priority":"low",
     "assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-15T09:00:00.000Z","lastActivityAt":null,"isUnreadForMe":false}
    """

    func mica() throws -> AgentRow {
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        let agent = Agent(id: "ag2", name: "Mica", title: "Designer", role: "designer", status: "running", reportsTo: "ag1")
        let open = try GSAMClient.decoder.decode([TaskItem].self, from: Data(AgentsTests.tasks.utf8))
        return AgentRow(company: company, agent: agent, tasks: open.map { TaskRow(company: company, task: $0, agent: agent, names: [:]) }, isLead: false)
    }

    @Test func loadsTheWeekRunsAndInstructionsFromTheBoardRoutes() async throws {
        transport.on("GET /api/companies/c1/heartbeat-runs", json: Self.runs)
        transport.on("GET /api/companies/c1/issues", json: Self.done)
        transport.on("GET /api/agents/ag2/instructions-bundle/file", json: #"{"path":"AGENTS.md","content":"\n# Mica\nDesigns things."}"#)
        transport.on("GET /api/agents/ag2/instructions-bundle", json: #"{"entryFile":"AGENTS.md","files":[]}"#)
        transport.on("GET /api/issues/", json: Self.fetched)
        let model = AgentProfileModel(session: session)
        let london = calendar("Europe/London")

        await model.load(try mica(), now: date("2026-12-17T10:00:00Z"), calendar: london)

        guard case let .loaded(profile) = model.state else {
            Issue.record("Expected loaded, got \(model.state)")
            return
        }
        // The November one is outside the week even though the server sent it.
        #expect(profile.finished.map(\.id) == ["d1"])
        #expect(profile.week == [0, 0, 0, 0, 0, 1, 0])
        #expect(profile.runs?.count == 3)
        #expect(profile.tasks["t1"]?.title == "Header")
        #expect(profile.tasks["t9"]?.title == "Fetched for a run")
        #expect(profile.instructions == "# Mica\nDesigns things.")

        let urls = transport.sent.compactMap { $0.url }
        let runs = try #require(urls.first { $0.path() == "/api/companies/c1/heartbeat-runs" })
        #expect(runs.query() == "agentId=ag2&limit=10&summary=true")
        let issues = try #require(urls.first { $0.path() == "/api/companies/c1/issues" })
        let query = Dictionary(uniqueKeysWithValues: (URLComponents(url: issues, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        #expect(query["status"] == "done")
        #expect(query["assigneeAgentId"] == "ag2")
        #expect(query["view"] == "compact")
        // Midnight six days back in London (GMT in December).
        #expect(query["updatedSince"].flatMap(ISO8601.parse) == date("2026-12-11T00:00:00Z"))
        let file = try #require(urls.first { $0.path() == "/api/agents/ag2/instructions-bundle/file" })
        #expect(file.query()?.contains("path=AGENTS.md") == true)
        #expect(file.query()?.contains("companyId=c1") == true)
        // Only the run's unknown task is fetched; t1 is already in hand.
        #expect(urls.filter { $0.path().hasPrefix("/api/issues/") }.map { $0.path() } == ["/api/issues/t9"])
    }

    @Test func refusedRunsAndInstructionsLeaveTheRestStanding() async throws {
        transport.on("GET /api/companies/c1/heartbeat-runs", json: #"{"error":"Run telemetry is outside this actor's authorization boundary"}"#, status: 403)
        transport.on("GET /api/companies/c1/issues", json: Self.done)
        transport.on("GET /api/agents/", json: #"{"error":"Not allowed"}"#, status: 403)
        let model = AgentProfileModel(session: session)

        await model.load(try mica(), now: date("2026-12-17T10:00:00Z"), calendar: calendar("Europe/London"))

        guard case let .loaded(profile) = model.state else {
            Issue.record("Expected loaded, got \(model.state)")
            return
        }
        #expect(profile.runs == nil)
        #expect(profile.instructions == nil)
        #expect(profile.finished.count == 1)
    }

    @Test func aFailedTaskListShowsTheError() async throws {
        transport.on("GET /api/companies/c1/issues", json: #"{"error":"Database is busy"}"#, status: 500)
        transport.on("GET /", json: "[]")
        let model = AgentProfileModel(session: session)

        await model.load(try mica())

        guard case let .failed(message) = model.state else {
            Issue.record("Expected failed, got \(model.state)")
            return
        }
        #expect(!message.isEmpty)
    }

    // MARK: In trouble

    /// The run list leaves the reason out, so the newest failed run is read on its own.
    @Test func anAgentInTroubleSaysWhy() async throws {
        transport.on("GET /api/companies/c1/heartbeat-runs", json: #"[{"id":"r3","status":"cancelled","createdAt":"2026-12-17T09:00:00.000Z"},{"id":"r2","status":"failed","createdAt":"2026-12-17T08:00:00.000Z","contextSnapshot":{"issueId":"t1"}},{"id":"r1","status":"failed","createdAt":"2026-12-17T07:00:00.000Z"}]"#)
        transport.on("GET /api/heartbeat-runs/r2", json: #"{"id":"r2","status":"failed","createdAt":"2026-12-17T08:00:00.000Z","errorCode":"provider_quota","error":"You've hit your limit","contextSnapshot":{"issueId":"t1"}}"#)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        func problem(_ status: String) async throws -> AgentRun? {
            let row = try mica(), model = AgentProfileModel(session: session)
            let agent = Agent(id: "ag2", name: "Mica", title: nil, role: nil, status: status, reportsTo: nil)
            await model.load(AgentRow(company: row.company, agent: agent, tasks: row.tasks, isLead: false))
            guard case let .loaded(profile) = model.state else { return nil }
            return profile.problem
        }
        let found = try await problem("error")
        #expect(found?.id == "r2" && found?.error == "You've hit your limit" && found?.issueId == "t1")
        #expect(found?.reason?.contains("limit") == true)
        #expect(try await problem("idle") == nil)
        func reason(_ status: String, _ code: String?) -> String? { AgentRun(id: "r", status: status, createdAt: .now, errorCode: code).reason }
        #expect(reason("failed", "claude_auth_required") == reason("failed", "codex_auth_required") && reason("failed", "claude_auth_required") != nil)
        #expect(reason("timed_out", nil) != nil && reason("failed", nil) == nil && reason("failed", "adapter_failed") == nil)
    }

    @Test func tryingAgainSaysWhenNothingStarted() async throws {
        let client = session.client
        transport.on("POST /api/agents/ag2/wakeup", [
            .init(status: 202, body: #"{"id":"r4","status":"queued"}"#),
            .init(status: 202, body: #"{"actionId":"a1","status":"queued"}"#),
            .init(status: 202, body: #"{"status":"skipped","message":"Another agent has this task now."}"#),
            .init(status: 202, body: #"{"status":"skipped","message":"Wakeup was skipped."}"#),
            .init(status: 202, body: #"{"id":"r4","status":"failed"}"#),
        ])
        try await client.retryRun("r2", agentId: "ag2")
        let sent = try #require(transport.sent.last?.httpBody)
        let fields = try JSONDecoder().decode([String: String].self, from: sent)
        #expect(fields == ["source": "on_demand", "triggerDetail": "manual", "reason": "retry_failed_run", "failedRunId": "r2"])
        try await client.retryRun("r2", agentId: "ag2")
        var said: [String] = []
        for _ in 0 ..< 3 {
            do { try await client.retryRun("r2", agentId: "ag2") } catch { said.append(error.localizedDescription) }
        }
        #expect(said.count == 3 && said[0] == "Another agent has this task now.")
        #expect(!said[1].contains("Wakeup") && said[2].contains("already"))
    }
}
