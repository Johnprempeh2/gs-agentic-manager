import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TasksTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let agents = """
    [{"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null},
     {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1"}]
    """

    static func task(_ id: String, _ title: String, status: String = "in_progress", agent: String? = "ag2", at: String, run: String? = nil) -> String {
        """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title)","description":null,"status":"\(status)",
         "priority":"medium","assigneeAgentId":\(agent.map { "\"\($0)\"" } ?? "null"),"assigneeUserId":null,
         "executionRunId":\(run.map { "\"\($0)\"" } ?? "null"),"updatedAt":"\(at)","lastActivityAt":null,"isUnreadForMe":false}
        """
    }

    @Test func aFormSaysWhenItsChoicesDidNotArrive() async throws {
        let model = await TasksModel(session: session)
        transport.on("GET /api/companies/c1/agents", .init(error: URLError(.notConnectedToInternet)), .init(body: Self.agents))
        #expect(await !model.loadAgents(for: session.companies[0]))
        #expect(await model.loadAgents(for: session.companies[0]))
        #expect(await model.agents.first?.agents.map(\.id) == ["ag1", "ag2"])
        // Not theirs to see, or a server without it: nothing to choose, and nothing to try again.
        for error in [GSAMError.forbidden, .server(status: 404, message: nil)] {
            #expect(await choices { () -> [Int] in throw error } == [])
        }
        #expect(await choices { () -> [Int] in throw GSAMError.server(status: 500, message: nil) } == nil)
    }

    @Test func listsActiveTasksNewestFirstWithTheirAgent() async throws {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + [
            Self.task("1", "Old one", at: "2026-12-14T10:00:00.000Z"),
            Self.task("2", "New one", agent: "ag1", at: "2026-12-15T10:00:00.000Z", run: "r1"),
        ].joined(separator: ",") + "]")
        let model = TasksModel(session: session, defaults: .fresh)

        await model.load()

        #expect(model.visible.map(\.task.title) == ["New one", "Old one"])
        #expect(model.visible.first?.assigneeName == "Everest")
        #expect(model.visible.first?.isWorking == true)
        // Beside the list: which of them are unread.
        let queries = transport.sent.filter { $0.url?.path() == "/api/companies/c1/issues" }.compactMap { $0.url?.query() }
        #expect(queries.count == 2 && queries.contains { $0.contains("unreadForUserId=me") })
        let query = try #require(queries.first { !$0.contains("unreadForUserId") })
        #expect(query.contains("status=todo,in_progress,in_review,blocked"))
        #expect(query.contains("view=compact"))
        #expect(!query.contains("assigneeUserId"))

        model.search = "old"
        #expect(model.visible.map(\.task.title) == ["Old one"])
    }

    @Test func mineAsksForTheSignedInUsersTasks() async throws {
        transport.on("/agents", json: Self.agents)
        transport.on("/issues", json: "[]")
        let model = TasksModel(session: session, defaults: .fresh)
        model.filter = .mine

        await model.load()

        #expect(transport.sent.contains { $0.url?.path() == "/api/companies/c1/issues" && $0.url?.query()?.contains("assigneeUserId=me") == true })
    }

    /// The latest first, whoever asked for it. A new date moves it, no date takes it off, and Undo puts both back.
    @Test func dueListsWhatIsLateFirstAndMovesIt() async throws {
        func due(_ id: String, _ day: String?) -> String {
            Self.task(id, "Task \(id)", at: "2026-12-1\(id)T10:00:00.000Z").replacingOccurrences(of: "\"description\":null", with: "\"description\":null,\"dueDate\":\(day.map { "\"\($0)\"" } ?? "null")")
        }
        transport.on("/agents", json: Self.agents)
        transport.on("/tabled-issues", json: "[]")
        transport.on("PATCH /api/issues/", json: "{}")
        transport.on("/issues", json: "[" + [due("1", "2027-01-09"), due("2", nil), due("3", "2026-12-30")].joined(separator: ",") + "]")
        let model = TasksModel(session: session, defaults: .fresh)
        model.filter = .due
        await model.load()
        // An older server ignores the filter and sends what has no date as well.
        #expect(transport.sent.contains { $0.url?.query()?.contains("dueBefore=9999-12-31") == true })
        #expect(model.visible.map(\.id) == ["3", "1"])
        let late = try #require(model.row(id: "3"))
        await model.change(.due("2027-01-15"), for: [late])
        // The day is written in the phone's own order: "Jan 15" in the US, which is how GitHub's simulator is set.
        let day = try #require(WSDay.label("2027-01-15"))
        #expect(model.visible.map(\.id) == ["1", "3"] && model.lastMove?.change.label == "Now due \(day)")
        await model.undoMove()
        #expect(model.visible.map(\.id) == ["3", "1"] && model.row(id: "3")?.task.dueDate == "2026-12-30")
        await model.change(.due(nil), for: [late])
        #expect(model.visible.map(\.id) == ["1"])
        await model.undoMove()
        #expect(model.visible.map(\.id) == ["3", "1"])
        let sent = transport.sent.filter { $0.httpMethod == "PATCH" }.map { String(decoding: $0.httpBody ?? Data(), as: UTF8.self) }
        #expect(sent == [#"{"dueDate":"2027-01-15"}"#, #"{"dueDate":"2026-12-30"}"#, #"{"dueDate":null}"#, #"{"dueDate":"2026-12-30"}"#])
    }

    @Test func aTaskSaysWhenItIsDueUntilItIsOver() throws {
        let now = try #require(TaskEditSheet.date("2027-01-02")).addingTimeInterval(20 * 3600)
        var task = try GSAMClient.decoder.decode(TaskItem.self, from: Data(Self.task("1", "One", at: "2026-12-14T10:00:00.000Z").utf8))
        #expect(task.dueWords(now: now) == nil)
        task.dueDate = "2027-01-02"
        #expect(task.dueWords(now: now)?.isLate == false)
        task.dueDate = "2027-01-01"
        #expect(task.dueWords(now: now)?.isLate == true && task.dueWords(now: now)?.text.hasPrefix("Was due") == true)
        task.status = "done"
        #expect(task.dueWords(now: now) == nil)
    }

    /// The lists send the first 1,200 characters and do not say so; the page then asks for the rest.
    @Test func aLongDescriptionMayBeCut() throws {
        func task(_ text: String) throws -> TaskItem {
            try GSAMClient.decoder.decode(TaskItem.self, from: Data(#"{"id":"t1","companyId":"c1","title":"Plan","status":"todo","updatedAt":"2026-12-19T09:00:00.000Z","description":"\#(text)"}"#.utf8))
        }
        #expect(try task(String(repeating: "a", count: 1_200)).mayBeCut)
        #expect(try !task(String(repeating: "a", count: 1_199)).mayBeCut)
    }

    @Test func chipsThatDoNotFitGoOnToTheNextLine() {
        let chip = CGSize(width: 100, height: 44)
        let two = GSWrap.frames([chip, chip, chip], width: 250)
        #expect(two.frames.map(\.origin) == [CGPoint(x: 0, y: 0), CGPoint(x: 108, y: 0), CGPoint(x: 0, y: 44)])
        #expect(two.size == CGSize(width: 208, height: 88))
        #expect(GSWrap.frames([chip, chip], width: 208).size.height == 44)
    }

    @Test func aFailedStatusChangePutsTheOldStatusBack() async throws {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + Self.task("1", "A", at: "2026-12-15T10:00:00.000Z") + "]")
        transport.on("PATCH /api/issues/1", json: #"{"error":"Not allowed"}"#, status: 403)
        let model = TasksModel(session: session, defaults: .fresh)
        await model.load()
        let row = try #require(model.visible.first)

        let ok = await model.setStatus("done", for: row)

        #expect(!ok)
        #expect(model.visible.first?.task.status == "in_progress")
        #expect(model.actionError?.hasPrefix("Could not change the status.") == true)
        let patch = try #require(transport.sent.first { $0.httpMethod == "PATCH" })
        let body = try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: String]
        #expect(body?["status"] == "done")
    }
}
