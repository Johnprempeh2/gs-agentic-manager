import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct WorkspaceTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    // MARK: Sparse decoding

    @Test func sparseListsDecode() throws {
        let decoder = GSAMClient.decoder
        let orgs = try decoder.decode([WSOrganisation].self, from: Data(#"[{"id":"o1","name":"Hult","extra":1}]"#.utf8))
        #expect(orgs[0].status == nil)
        let pipelines = try decoder.decode([WSPipeline].self, from: Data(#"[{"id":"p1","name":"New business"}]"#.utf8))
        #expect(pipelines[0].stages == nil)
        let deals = try decoder.decode([WSCaseRow].self, from: Data(#"[{"case":{"id":"d1","title":"Deal","stageId":"s1","version":2}}]"#.utf8))
        #expect(deals[0].case.version == 2)
        let projects = try decoder.decode([WSProject].self, from: Data(#"[{"id":"pr1","name":"App","targetDate":"2027-01-22"}]"#.utf8))
        #expect(projects[0].progress == nil)
        #expect(WSDay.label(projects[0].targetDate) != nil)
        let goals = try decoder.decode([WSGoal].self, from: Data(#"[{"id":"g1","title":"Win","targetValue":"5","currentValue":2,"progress":{"percent":null}}]"#.utf8))
        #expect(goals[0].fraction == 0.4)
        let page = try decoder.decode(WSDeliverablePage.self, from: Data(#"{"deliverables":[{"id":"w1","title":"Deck","openPath":"/api/x"}]}"#.utf8))
        #expect(page.deliverables[0].href == "/api/x")
    }

    @Test func organisationDetailReadsBothShapes() throws {
        let decoder = GSAMClient.decoder
        let flat = try decoder.decode(WSOrganisationDetail.self, from: Data(#"{"id":"o1","name":"Hult","contacts":[{"id":"k1","name":"Sarah"}]}"#.utf8))
        #expect(flat.organisation.name == "Hult")
        #expect(flat.contacts.count == 1)
        let nested = try decoder.decode(WSOrganisationDetail.self, from: Data(#"{"organisation":{"id":"o1","name":"Hult"}}"#.utf8))
        #expect(nested.contacts.isEmpty)
    }

    @Test func goalRootsKeepTopLevelLiveFirst() {
        func goal(_ id: String, status: String, parent: String? = nil) -> WSGoal {
            try! GSAMClient.decoder.decode(WSGoal.self, from: Data(#"{"id":"\#(id)","title":"\#(id)","status":"\#(status)","parentId":\#(parent.map { "\"\($0)\"" } ?? "null")}"#.utf8))
        }
        let roots = WSGoalTree.roots([goal("a", status: "achieved"), goal("b", status: "active"), goal("c", status: "active", parent: "b"), goal("d", status: "planned", parent: "gone")])
        #expect(roots.map(\.id) == ["b", "d", "a"])
    }

    // MARK: Clients switched off

    @Test func clientsOffShowsOffNotError() async {
        transport.on("GET /api/companies/c1/organisations", json: #"{"error":"Not found"}"#, status: 404)
        let model = WorkspaceListModel.clients(session: session)

        await model.load()

        #expect(model.isOff)
        #expect(model.state == .loaded([]))
    }

    // MARK: Pipeline board

    static let pipeline = """
    {"id":"p1","name":"New business","stages":[
      {"id":"s2","key":"qualified","name":"Qualified","position":1},
      {"id":"s1","key":"lead","name":"Lead","position":0},
      {"id":"s3","key":"won","name":"Won","position":2}]}
    """

    static let deals = """
    [{"case":{"id":"d1","title":"Newer lead","stageId":"s1","version":1},"stageEnteredAt":"2026-12-10T10:00:00.000Z"},
     {"case":{"id":"d2","title":"Older lead","stageId":"s1","version":1},"stageEnteredAt":"2026-12-01T10:00:00.000Z"},
     {"case":{"id":"d3","title":"Qualified one","stageId":"s2","version":4}},
     {"case":{"id":"d4","title":"Unknown stage","stageId":"sX","version":1}}]
    """

    @Test func boardGroupsDealsByStageInOrder() throws {
        let stages = try GSAMClient.decoder.decode(WSPipeline.self, from: Data(Self.pipeline.utf8)).stages ?? []
        let rows = try GSAMClient.decoder.decode([WSCaseRow].self, from: Data(Self.deals.utf8))

        let columns = PipelineBoardModel.columns(stages: stages, deals: rows)

        #expect(columns.map(\.stage.name) == ["Lead", "Qualified", "Won"])
        #expect(columns[0].deals.map(\.case.title) == ["Older lead", "Newer lead"])
        #expect(columns[1].deals.count == 1)
        #expect(columns[2].deals.isEmpty)
    }

    @Test func movingADealSendsVersionAndMovesIt() async throws {
        transport.on("GET /api/pipelines/p1/cases", json: Self.deals)
        transport.on("GET /api/pipelines/p1", json: Self.pipeline)
        transport.on("POST /api/cases/d3/transition", json: #"{"case":{"id":"d3","title":"Qualified one","stageId":"s3","version":5}}"#)
        let model = try boardModel()
        await model.load()
        let deal = try #require(model.columns[1].deals.first)

        await model.move(deal, to: model.stages[2])

        #expect(model.columns[2].deals.first?.case.version == 5)
        #expect(model.columns[1].deals.isEmpty)
        #expect(model.moves == 1)
        let sent = try #require(transport.sent.last { $0.url?.path().hasSuffix("/transition") == true })
        let body = try JSONSerialization.jsonObject(with: sent.httpBody ?? Data()) as? [String: Any]
        #expect(body?["toStageKey"] as? String == "won")
        #expect(body?["expectedVersion"] as? Int == 4)
    }

    @Test func conflictReloadsAndSaysSo() async throws {
        transport.on("GET /api/pipelines/p1/cases", Reply(body: Self.deals), Reply(body: Self.deals.replacingOccurrences(of: #""stageId":"s2","version":4"#, with: #""stageId":"s1","version":5"#)))
        transport.on("GET /api/pipelines/p1", json: Self.pipeline)
        transport.on("POST /api/cases/d3/transition", json: #"{"error":"Pipeline case version conflict"}"#, status: 409)
        let model = try boardModel()
        await model.load()
        let deal = try #require(model.columns[1].deals.first)

        await model.move(deal, to: model.stages[2])

        #expect(model.notice?.contains("changed") == true)
        #expect(model.columns[0].deals.contains { $0.id == "d3" && $0.case.version == 5 })
        #expect(model.columns[2].deals.isEmpty)
        #expect(model.moves == 0)
    }

    @Test func failedMoveIsUndone() async throws {
        transport.on("GET /api/pipelines/p1/cases", json: Self.deals)
        transport.on("GET /api/pipelines/p1", json: Self.pipeline)
        transport.on("POST /api/cases/d3/transition", json: #"{"error":"boom"}"#, status: 500)
        let model = try boardModel()
        await model.load()
        let deal = try #require(model.columns[1].deals.first)

        await model.move(deal, to: model.stages[2])

        #expect(model.columns[1].deals.map(\.id) == ["d3"])
        #expect(model.notice != nil)
    }

    private typealias Reply = FakeTransport.Reply

    private func boardModel() throws -> PipelineBoardModel {
        let pipeline = try GSAMClient.decoder.decode(WSPipeline.self, from: Data(Self.pipeline.utf8))
        return PipelineBoardModel(pipeline: pipeline, session: session)
    }
}
