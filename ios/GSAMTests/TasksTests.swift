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
