import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct AgentsTests {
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
    [{"id":"ag3","name":"Zed","title":null,"role":"engineer","status":"idle","reportsTo":"ag1"},
     {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1","budgetMonthlyCents":1000,"spentMonthlyCents":250},
     {"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null},
     {"id":"ag4","name":"Old","title":null,"role":"general","status":"terminated","reportsTo":"ag1"}]
    """

    static let tasks = """
    [{"id":"t1","companyId":"c1","identifier":"GRE-1","title":"Header","description":null,"status":"in_progress","priority":"medium",
      "assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"r1","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"isUnreadForMe":false},
     {"id":"t2","companyId":"c1","identifier":"GRE-2","title":"Later","description":null,"status":"todo","priority":"low",
      "assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-15T11:00:00.000Z","lastActivityAt":null,"isUnreadForMe":false}]
    """

    @Test func leadFirstThenWorkingThenByNameWithCurrentTask() async {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", json: Self.tasks)
        let model = AgentsModel(session: session)

        await model.load()

        guard case let .loaded(rows) = model.state else {
            Issue.record("Expected loaded, got \(model.state)")
            return
        }
        #expect(rows.map(\.agent.name) == ["Everest", "Mica", "Zed"])
        #expect(rows[0].isLead)
        #expect(rows[1].current?.task.title == "Header")
        #expect(rows[1].tasks.count == 2)
        #expect(rows[1].budgetShare == 0.25)
        #expect(model.workingCount == 1)
    }

    @Test func pausingShowsTheNewStatus() async throws {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("POST /api/agents/ag3/pause", json: #"{"id":"ag3","name":"Zed","title":null,"role":"engineer","status":"paused","reportsTo":"ag1"}"#)
        let model = AgentsModel(session: session)
        await model.load()
        let zed = try #require(model.row(id: "ag3"))

        let ok = await model.setPaused(true, zed)

        #expect(ok)
        #expect(model.row(id: "ag3")?.isPaused == true)
        guard case let .loaded(rows) = model.state else { return }
        #expect(rows.last?.agent.name == "Zed")
    }
}
