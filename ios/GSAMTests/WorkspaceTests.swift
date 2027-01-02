import Contacts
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
        let orgs = try decoder.decode([WSOrganisation].self, from: Data(#"[{"id":"o1","name":"Harbour","extra":1}]"#.utf8))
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
        let flat = try decoder.decode(WSOrganisationDetail.self, from: Data(#"{"id":"o1","name":"Harbour","contacts":[{"id":"k1","name":"Sarah"}]}"#.utf8))
        #expect(flat.organisation.name == "Harbour")
        #expect(flat.contacts.count == 1)
        let nested = try decoder.decode(WSOrganisationDetail.self, from: Data(#"{"organisation":{"id":"o1","name":"Harbour"}}"#.utf8))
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
        let model = ClientsModel(session: session)

        await model.load()

        #expect(model.isOff)
        #expect(model.state == .loaded([]))
    }

    // MARK: Clients, a page at a time (APP-57)

    private func asked(_ index: Int) -> [String: String] {
        let items = URLComponents(url: transport.sent[index].url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
    }

    @Test func clientsOpenOnOnePageOfClientsThenCount() async {
        transport.on("GET /api/companies/c1/organisations/counts", json: #"{"all":13410,"client":1680,"prospect":5,"target":11725,"former":0}"#)
        transport.on("GET /api/companies/c1/organisations",
                     .init(body: #"{"items":[{"id":"o1","name":"Harbour","status":"client"}],"nextCursor":"n1"}"#),
                     .init(body: #"{"items":[{"id":"o1","name":"Harbour"},{"id":"o2","name":"Meridian"}],"nextCursor":null}"#))
        let model = ClientsModel(session: session)
        await model.load()

        #expect(asked(0) == ["status": "client", "limit": "50"])
        #expect(model.counts?["client"] == 1680 && model.counts?[""] == 13410)
        #expect(model.hasMore)

        await model.loadMore()
        #expect(asked(2) == ["status": "client", "limit": "50", "cursor": "n1"])
        #expect(model.sections[0].items.map(\.id) == ["o1", "o2"], "no client twice")
        #expect(!model.hasMore)
        await model.loadMore()
        #expect(transport.sent.count == 3)
    }

    /// Today's live server refuses `limit` and has no counts.
    @Test func anOlderServerIsAskedForClientsOnly() async {
        transport.on("GET /api/companies/c1/organisations/counts", json: #"{"error":"Organisation not found"}"#, status: 404)
        transport.on("GET /api/companies/c1/organisations",
                     .init(status: 400, body: #"{"error":"Invalid query"}"#),
                     .init(body: #"[{"id":"o2","name":"Meridian"},{"id":"o1","name":"Harbour"}]"#))
        let model = ClientsModel(session: session)
        await model.load()

        #expect(asked(1) == ["status": "client"])
        #expect(model.sections[0].items.map(\.name) == ["Harbour", "Meridian"])
        #expect(model.counts == nil && !model.hasMore && !model.isOff)
    }

    @Test func aCompanyWithNoClientsOpensOnEverything() async {
        transport.on("GET /api/companies/c1/organisations/counts", json: #"{"all":1,"prospect":1}"#)
        transport.on("GET /api/companies/c1/organisations",
                     .init(body: #"{"items":[],"nextCursor":null}"#),
                     .init(body: #"{"items":[{"id":"o3","name":"Lumen","status":"prospect"}],"nextCursor":null}"#))
        let model = ClientsModel(session: session)
        await model.load()
        #expect(model.status == "" && model.sections[0].items.count == 1)
    }

    /// The old answer is held until the search has landed, and the search waits
    /// for the old request however long that takes: with a 60 s deadline and a
    /// 300 ms delay, a stalled runner sent both loads after the search was set,
    /// they shared one request and the "old" answer won (runs 52743336683, 52823256550).
    @Test(.timeLimit(.minutes(5))) func clientSearchGoesToTheServerAndAnOldAnswerIsDropped() async {
        let (old, answerOld) = AsyncStream<Void>.makeStream()
        transport.on("GET /api/companies/c1/organisations/counts", json: #"{"all":1}"#)
        transport.on("GET /api/companies/c1/organisations",
                     .init(body: #"{"items":[{"id":"slow","name":"Old"}]}"#, hold: old),
                     .init(body: #"{"items":[{"id":"new","name":"A&B + Co"}]}"#))
        let model = ClientsModel(session: session)
        let first = Task { await model.load() }
        await waitFor { !transport.sent.isEmpty }
        model.search = "A&B + Co "
        await model.load()
        answerOld.finish()
        await first.value
        #expect(asked(1)["q"] == "A&B + Co")
        #expect(transport.sent[1].url?.query()?.contains("q=A%26B%20%2B%20Co") == true)
        #expect(model.sections[0].items.map(\.id) == ["new"])
    }

    @Test func aBoardAsksOnlyForItsOwnClients() async throws {
        transport.on("GET /api/companies/c1/organisations", json: #"[{"id":"o1","name":"Harbour"}]"#)
        _ = try await session.client.wsOrganisations(companyId: "c1", pipelineId: "p1")
        #expect(asked(0) == ["pipelineId": "p1"])
    }

    // MARK: Pipelines with the server's raw dates (APP-56)

    /// Both live samples from 22 December 2026.
    @Test func pipelinesReadPostgresDates() throws {
        let json = #"[{"id":"a","name":"A","lastActivityAt":"2026-12-15 14:29:47.19+00"},{"id":"b","name":"B","lastActivityAt":"2026-10-18 11:46:05.365083+01"},{"id":"c","name":"C","lastActivityAt":null}]"#
        let rows = try GSAMClient.decoder.decode([WSPipeline].self, from: Data(json.utf8))
        #expect(rows[0].lastActivityAt == ISO8601.parse("2026-12-15T14:29:47.190Z"))
        #expect(rows[1].lastActivityAt == ISO8601.parse("2026-10-18T10:46:05.365Z"))
        #expect(ISO8601.parse("2026-12-15 14:29:47+05:30") == ISO8601.parse("2026-12-15T08:59:47Z"))
        #expect(ISO8601.parse("15 December") == nil)
    }

    // MARK: Pipeline board

    static let pipeline = """
    {"id":"p1","name":"New business","stages":[
      {"id":"s2","key":"qualified","name":"Qualified","position":1},
      {"id":"s1","key":"lead","name":"Lead","position":0},
      {"id":"s3","key":"won","name":"Won","kind":"done","position":2}]}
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
        #expect(model.goodMoment?.title == "Won" && model.goodMoment?.detail == "Qualified one")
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
        #expect(model.goodMoment == nil)
    }

    // MARK: Deal cards and Needs you

    @Test func dealReadsValueStaleAndAttention() throws {
        let rows = try GSAMClient.decoder.decode([WSCaseRow].self, from: Data(#"""
        [{"case":{"id":"a","title":"A","stageId":"s1","version":1,"fields":{"amount":"12500","currency":"gbp"},"pendingSuggestion":{"to":"x"}},
          "stageEnteredAt":"2026-11-01T10:00:00.000Z"},
         {"case":{"id":"b","title":"B","stageId":"s1","version":1,"fields":{"country":"UK"},"pendingSuggestion":null},
          "stage":{"id":"s1","kind":"review"},"stageEnteredAt":"2026-12-10T10:00:00.000Z"},
         {"case":{"id":"c","title":"C","stageId":"s1","version":1}}]
        """#.utf8))
        let now = try #require(ISO8601.parse("2026-12-16T10:00:00.000Z"))

        #expect(rows[0].amount?.value == 12500)
        #expect(rows[0].amount?.currency == "GBP")
        #expect(rows[1].amount == nil)
        #expect(rows[0].isStale(now: now))
        #expect(!rows[1].isStale(now: now))
        #expect(!rows[2].isStale(now: now))
        #expect(rows.map(\.needsYou) == [true, true, false])
    }

    @Test func needsYouPicksOldestThreeFlagged() throws {
        let pipeline = try GSAMClient.decoder.decode(WSPipeline.self, from: Data(Self.pipeline.utf8))
        let link = WSLink(company: session.companies[0], item: pipeline)
        func row(_ id: String, days: Int?, flagged: Bool) throws -> WSNeedsYou {
            let entered = days.map { #","stageEnteredAt":"2026-12-\#(String(format: "%02d", $0))T10:00:00.000Z""# } ?? ""
            let suggestion = flagged ? #","pendingSuggestion":{}"# : ""
            let json = #"{"case":{"id":"\#(id)","title":"\#(id)","stageId":"s1","version":1\#(suggestion)}\#(entered)}"#
            return WSNeedsYou(pipeline: link, deal: try GSAMClient.decoder.decode(WSCaseRow.self, from: Data(json.utf8)))
        }
        let items = try [row("new", days: 12, flagged: true), row("quiet", days: 1, flagged: false), row("old", days: 2, flagged: true),
                         row("undated", days: nil, flagged: true), row("mid", days: 5, flagged: true)]

        #expect(WSNeedsYou.pick(items).map(\.id) == ["old", "mid", "new"])
    }

    @Test func goalReasonExplainsStatus() throws {
        func goal(_ json: String) throws -> WSGoal { try GSAMClient.decoder.decode(WSGoal.self, from: Data(json.utf8)) }
        let now = try #require(WSDay.date("2026-12-16"))

        #expect(try goal(#"{"id":"a","title":"A","status":"active","targetDate":"2027-01-22","progress":{"blocked":1}}"#).reason(now: now) == "1 blocked · due in 5 weeks")
        #expect(try goal(#"{"id":"b","title":"B","status":"active","targetDate":"2026-12-01"}"#).reason(now: now) == "due date passed")
        #expect(try goal(#"{"id":"c","title":"C","status":"active"}"#).reason(now: now) == nil)
        #expect(try goal(#"{"id":"d","title":"D","status":"achieved","targetDate":"2026-12-01"}"#).reason(now: now) == nil)
    }

    private typealias Reply = FakeTransport.Reply

    private func boardModel() throws -> PipelineBoardModel {
        let pipeline = try GSAMClient.decoder.decode(WSPipeline.self, from: Data(Self.pipeline.utf8))
        return PipelineBoardModel(pipeline: pipeline, session: session, company: Company(id: "c1", name: "Acme", issuePrefix: "ACM"))
    }
}

@Suite struct ContactCardTests {
    @Test func theCardHasWhatContactsNeeds() {
        let contact = WSContact(id: "1", name: "Sarah Okafor", role: "Head of Partnerships", email: "sarah@example.com", phone: "+44 20 7946 0011")
        let card = contact.card(company: "Meridian")
        #expect([card.givenName, card.familyName] == ["Sarah", "Okafor"])
        #expect([card.organizationName, card.jobTitle] == ["Meridian", "Head of Partnerships"])
        #expect(card.phoneNumbers.map(\.value.stringValue) == ["+44 20 7946 0011"])
        #expect(card.emailAddresses.map { $0.value as String } == ["sarah@example.com"])
        #expect(WSContactLink.text(contact.phone)?.absoluteString == "sms:+442079460011")
        #expect(WSContactLink.text("ask reception") == nil)
    }

    /// A single name still gives a card with that name on it.
    @Test func oneNameIsKept() {
        let contact = WSContact(id: "2", name: "Reception", role: nil, email: nil, phone: nil)
        let card = contact.card(company: "Meridian")
        #expect((card.givenName + card.familyName) == "Reception")
    }
}
