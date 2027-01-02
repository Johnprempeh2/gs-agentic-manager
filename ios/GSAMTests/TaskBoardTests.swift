import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TaskBoardTests {
    let transport = FakeTransport()
    let defaults = UserDefaults(suiteName: "TaskBoardTests-\(UUID().uuidString)")!

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static func task(_ id: String, status: String, priority: String = "medium", at: String) -> String {
        TasksTests.task(id, "Task \(id)", status: status, at: at).replacingOccurrences(of: #""priority":"medium""#, with: #""priority":"\#(priority)""#)
    }

    /// A board model loaded with one active task and one done task.
    func boardModel() async throws -> TasksModel {
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + Self.task("1", status: "todo", at: "2026-12-15T10:00:00.000Z") + "]")
        let model = TasksModel(session: session, defaults: defaults)
        model.layout = .board
        await model.load()
        return model
    }

    @Test func groupsIntoColumnsUrgentFirstThenNewest() {
        let company = try! GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        func row(_ json: String) -> TaskRow {
            TaskRow(company: company, task: try! GSAMClient.decoder.decode(TaskItem.self, from: Data(json.utf8)), agent: nil, names: [:])
        }
        let rows = [
            row(Self.task("old", status: "todo", at: "2026-12-10T10:00:00.000Z")),
            row(Self.task("new", status: "todo", at: "2026-12-15T10:00:00.000Z")),
            row(Self.task("urgent", status: "todo", priority: "critical", at: "2026-12-01T10:00:00.000Z")),
            row(Self.task("low", status: "todo", priority: "low", at: "2026-12-16T10:00:00.000Z")),
            row(Self.task("review", status: "in_review", at: "2026-12-15T10:00:00.000Z")),
            row(Self.task("done", status: "done", at: "2026-12-15T10:00:00.000Z")),
            row(Self.task("gone", status: "cancelled", at: "2026-12-15T10:00:00.000Z")),
        ]

        let columns = TaskBoard.columns(rows)

        #expect(columns.map(\.status) == ["todo", "in_progress", "in_review", "blocked", "done"])
        #expect(columns[0].rows.map(\.id) == ["urgent", "new", "old", "low"])
        #expect(columns[1].rows.isEmpty)
        #expect(columns[2].rows.map(\.id) == ["review"])
        #expect(columns[4].rows.map(\.id) == ["done"])
        #expect(!columns.flatMap(\.rows).contains { $0.id == "gone" })
    }

    @Test func theBoardLoadsActiveTasksAndRecentDoneAndRemembersTheLayout() async throws {
        _ = try await boardModel()

        let queries = transport.sent.filter { $0.url?.path() == "/api/companies/c1/issues" }.compactMap { $0.url?.query() }
        #expect(queries.contains { $0.contains("status=todo,in_progress,in_review,blocked") })
        #expect(queries.contains { $0.contains("status=done") && $0.contains("limit=\(TaskBoard.recentDone)") })
        #expect(TasksModel(session: session, defaults: defaults).layout == .board)
    }

    @Test func movingACardSendsTheNewStatusAndKeepsIt() async throws {
        let model = try await boardModel()
        transport.on("PATCH /api/issues/1", json: "{}")
        let row = try #require(model.row(id: "1"))

        let ok = await model.change(.status("in_review"), for: [row])

        #expect(ok)
        #expect(model.row(id: "1")?.task.status == "in_review")
        #expect(TaskBoard.columns(model.visible)[2].rows.map(\.id) == ["1"])
        let patch = try #require(transport.sent.last { $0.httpMethod == "PATCH" })
        #expect(patch.url?.path() == "/api/issues/1")
        let body = try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: String]
        #expect(body?["status"] == "in_review")
        #expect(model.lastMove?.rows.map(\.task.status) == ["todo"])
    }

    @Test func undoPutsTheOldStatusBack() async throws {
        let model = try await boardModel()
        transport.on("PATCH /api/issues/1", json: "{}")
        await model.change(.status("done"), for: [try #require(model.row(id: "1"))])

        await model.undoMove()

        #expect(model.lastMove == nil)
        #expect(model.row(id: "1")?.task.status == "todo")
        let patches = transport.sent.filter { $0.httpMethod == "PATCH" }
        let statuses = patches.compactMap { (try? JSONSerialization.jsonObject(with: $0.httpBody ?? Data())) as? [String: String] }.map { $0["status"] }
        #expect(statuses == ["done", "todo"])
    }

    @Test func undoAfterASwipeToDoneBringsTheRowBackToTheList() async throws {
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + Self.task("1", status: "todo", at: "2026-12-15T10:00:00.000Z") + "]")
        transport.on("PATCH /api/issues/1", json: "{}")
        let model = TasksModel(session: session, defaults: defaults)
        await model.load()
        await model.change(.status("done"), for: [try #require(model.row(id: "1"))])
        #expect(model.row(id: "1") == nil)

        await model.undoMove()

        #expect(model.row(id: "1")?.task.status == "todo")
    }

    @Test func pausingTakesATaskOffTheListAndUndoBringsItBack() async throws {
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + Self.task("1", status: "in_review", at: "2026-12-15T10:00:00.000Z") + "]")
        transport.on("POST /api/issues/1/table", .init(status: 422, body: #"{"error":"returnAt must be in the future"}"#), .init(body: Self.task("1", status: "backlog", at: "2026-12-15T10:00:00.000Z")))
        transport.on("PATCH /api/issues/1", json: "{}")
        let model = TasksModel(session: session, defaults: defaults)
        await model.load()
        let row = try #require(model.row(id: "1"))

        #expect(await !model.change(.pause(until: .now), for: [row]))
        #expect(model.row(id: "1")?.task.status == "in_review")
        #expect(model.actionError?.hasPrefix("The pause was not saved.") == true)

        #expect(await model.change(.pause(until: nil), for: [row]))
        #expect(model.row(id: "1") == nil)
        #expect(model.lastMove?.change.label == "Paused")

        await model.undoMove()
        #expect(model.row(id: "1")?.task.status == "in_review")
        // Undone after a look at Mine, an agent's task stays out of it.
        #expect(await model.change(.status("done"), for: [row]))
        model.filter = .mine
        await model.undoMove()
        #expect(model.row(id: "1") == nil)
        model.filter = .active
        await model.load()
        // The same from the task's own page.
        var paused = row
        paused.task.status = "backlog"
        model.replace(paused)
        #expect(model.row(id: "1") == nil)
        model.replace(row)
        #expect(model.row(id: "1")?.task.status == "in_review")
        // What is finished or paused already stays as it is.
        for status in ["done", "cancelled", "backlog"] {
            var other = row
            other.task.status = status
            #expect(await !model.change(.pause(until: nil), for: [other]))
        }
        #expect(transport.sent.filter { $0.url?.path().hasSuffix("/table") == true }.count == 2)
    }

    @Test func pausedTasksAreAListOfTheirOwn() async throws {
        let at = "2026-12-15T10:00:00.000Z"
        func paused(_ id: String, _ until: String?) -> String {
            String(Self.task(id, status: "backlog", at: at).dropLast()) + #","tabledAt":"\#(at)","tabledUntil":\#(until.map { "\"\($0)\"" } ?? "null")}"#
        }
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/tabled-issues", json: "[\(paused("1", nil)),\(paused("2", "2027-03-09T09:00:00.000Z")),\(paused("3", "2027-02-09T09:00:00.000Z"))]")
        transport.on("POST /api/issues/3/bring-back", .init(status: 500, body: "{}"), .init(status: 409, body: #"{"error":"Issue is not tabled"}"#))
        transport.on("GET /api/issues/3", json: Self.task("3", status: "in_review", at: at))
        transport.on("POST /api/issues/3/table", json: paused("3", "2027-02-09T09:00:00.000Z"))
        transport.on("POST /api/issues/1/table", json: paused("1", "2027-01-09T09:00:00.000Z"))
        let model = TasksModel(session: session, defaults: defaults)
        model.filter = .paused
        await model.load()
        // The soonest back first, and last what waits for a person.
        #expect(model.visible.map(\.id) == ["3", "2", "1"])
        let row = try #require(model.row(id: "3"))

        #expect(await !model.change(.bringBack, for: [row]))
        #expect(model.row(id: "3")?.task.isPaused == true && model.row(id: "3")?.task.tabledUntil == row.task.tabledUntil)
        #expect(model.actionError?.hasPrefix("The task did not come back.") == true)

        // Back already counts as done, and Undo pauses it until the same day.
        #expect(await model.change(.bringBack, for: [row]))
        #expect(model.visible.map(\.id) == ["2", "1"])
        await model.undoMove()
        #expect(model.visible.map(\.id) == ["3", "2", "1"])
        #expect(model.row(id: "3")?.task.tabledUntil == row.task.tabledUntil)

        // Another day moves it, and it keeps its place by day.
        let last = try #require(model.row(id: "1"))
        #expect(await model.change(.pause(until: Date(timeIntervalSince1970: 1_799_485_200)), for: [last]))
        #expect(model.visible.map(\.id) == ["1", "3", "2"])
    }

    @Test func aFailedMoveSnapsTheCardBack() async throws {
        let model = try await boardModel()
        transport.on("PATCH /api/issues/1", json: #"{"error":"Not allowed"}"#, status: 403)

        let ok = await model.change(.status("blocked"), for: [try #require(model.row(id: "1"))])

        #expect(!ok)
        #expect(model.lastMove == nil)
        #expect(TaskBoard.columns(model.visible)[0].rows.map(\.id) == ["1"])
        #expect(model.actionError?.hasPrefix("Could not change the status.") == true)
    }

    // MARK: Select tasks

    /// A list with three tasks to do, each with its own priority.
    func listOfThree() async -> TasksModel {
        let tasks = [("1", "low"), ("2", "high"), ("3", "medium")].map { Self.task($0, status: "todo", priority: $1, at: "2026-12-15T10:00:00.000Z") }
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + tasks.joined(separator: ",") + "]")
        let model = TasksModel(session: session, defaults: defaults)
        await model.load()
        return model
    }

    var patched: [String] {
        transport.sent.filter { $0.httpMethod == "PATCH" }.map { request in
            let body = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data())) as? [String: String] ?? [:]
            return "\(request.url?.lastPathComponent ?? "") \(body.values.joined())"
        }
    }

    @Test func oneChangeForSeveralTasksIsUndoneToWhatEachHad() async {
        let model = await listOfThree()
        transport.on("PATCH /api/issues/", json: "{}")

        #expect(await model.change(.priority("high"), for: model.visible))
        // Task 2 has it already, so it is not sent again.
        #expect(patched.sorted() == ["1 high", "3 high"])
        #expect(model.lastMove?.rows.count == 2)

        await model.undoMove()
        #expect(patched.suffix(2).sorted() == ["1 low", "3 medium"])
        #expect(model.row(id: "1")?.task.priority == "low")
        #expect(model.row(id: "2")?.task.priority == "high")
        #expect(model.lastMove == nil)
    }

    @Test func aRefusedTaskGoesBackAndTheRestStayChanged() async {
        let model = await listOfThree()
        transport.on("PATCH /api/issues/2", json: #"{"error":"Finish its sub-tasks first"}"#, status: 409)
        transport.on("PATCH /api/issues/", json: "{}")

        #expect(await !model.change(.status("done"), for: model.visible))

        #expect(model.visible.map(\.id) == ["2"])
        #expect(model.row(id: "2")?.task.status == "todo")
        #expect(model.actionError == "1 of 3 tasks did not change. GSAM said: Finish its sub-tasks first")
        #expect(model.lastMove?.rows.count == 2)
    }

    @Test func withNoConnectionItStopsAtTheFirstTask() async {
        let model = await listOfThree()
        transport.on("PATCH /api/issues/", .init(error: URLError(.notConnectedToInternet)))

        #expect(await !model.change(.status("done"), for: model.visible))

        #expect(Set(patched).count == 1)
        #expect(model.visible.map(\.task.status) == ["todo", "todo", "todo"])
        #expect(model.actionError?.hasPrefix("3 of 3 tasks did not change.") == true)
        #expect(model.lastMove == nil)
    }
}
