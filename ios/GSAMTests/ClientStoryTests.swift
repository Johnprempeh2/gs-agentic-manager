import Foundation
import Testing
@testable import GSAM

/// The work, the calls and the files on a client's and a deal's page, and a deal the board does not hold.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct ClientStoryTests {
    /// As `organisation-history.ts` answers after an import: every key there, most of them null.
    @Test func aClientsHistoryReadsAsTheServerSendsIt() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/organisations/o1/history", json: #"""
        {"organisationId":"o1","lastContactAt":"2026-12-20T09:00:00.000Z","cases":[
          {"id":"d1","caseKey":"NB-1","title":"A","pipelineId":"p1","pipelineName":"New","stageName":"Proposal","stageKind":"open","terminalKind":null,"ndaStatus":"required","engagementStatus":"not_sent","details":[],"people":[],"createdAt":"2026-11-20T09:00:00.000Z","updatedAt":"2026-12-20T09:00:00.000Z","stageChanges":[],
           "projects":[{"id":"pr1","name":"Launch","status":"in_progress"}],"tasks":[{"id":"t1","identifier":"GRE-1","title":"Done one","status":"done","updatedAt":"2026-12-20T09:00:00.000Z"},{"id":"t2","identifier":null,"title":"Open one","status":"todo","updatedAt":"2026-12-19T09:00:00.000Z"}]},
          {"id":"d2","caseKey":"NB-2","title":"B","pipelineId":"p1","pipelineName":"New","stageName":"Won","stageKind":"done","terminalKind":"done","stageChanges":[],"projects":[{"id":"pr1","name":"Launch","status":"in_progress"}],"tasks":[]}],
         "timeline":[
          {"id":"e1","source":"pipedrive","kind":"activity","activityType":"call","subject":null,"body":null,"occurredAt":"2027-01-04T10:00:00.000Z","durationMinutes":15,"done":false,"ownerName":"Ben","contactId":"k1","contactName":"Dana","caseId":"d1","caseTitle":"A","details":{}},
          {"id":"e2","source":"pipedrive","kind":"note","activityType":null,"subject":"Venue","body":"Too loud last year.","occurredAt":null,"durationMinutes":null,"done":null,"ownerName":null,"contactId":null,"contactName":null,"caseId":null,"caseTitle":null,"details":{}},
          {"id":"e3","source":"pipedrive","kind":"stage_change","activityType":null,"subject":"Moved","body":null,"occurredAt":"2026-12-01T10:00:00.000Z","durationMinutes":null,"done":null,"ownerName":null,"contactId":null,"contactName":null,"caseId":"d1","caseTitle":"A","details":{}}],
         "files":[
          {"id":"f1","source":"pipedrive","name":"Plan.pdf","contentType":"application/pdf","byteSize":1000,"description":null,"ownerName":null,"addedAt":"2026-12-01T10:00:00.000Z","contentPath":"/api/companies/c1/crm-files/f1/content","remoteUrl":null,"notCopied":null,"contactName":null,"caseId":null,"caseTitle":null},
          {"id":"f2","source":"pipedrive","name":"Old","contentType":null,"byteSize":null,"description":null,"ownerName":null,"addedAt":null,"contentPath":null,"remoteUrl":"javascript:alert(1)","notCopied":"Too large","contactName":null,"caseId":null,"caseTitle":null}]}
        """#)
        let history = try await TaskThreadsTests.session(transport).client.wsClientHistory(companyId: "c1", id: "o1")
        #expect(history.contact.map(\.title) == ["Call", "Venue"])
        #expect(history.contact.map(\.isPlanned) == [true, false])
        #expect(history.contact[0].detail.hasPrefix("Planned · ") && history.contact[0].detail.hasSuffix("15 min · Ben with Dana"))
        #expect(history.contact[1].detail == "Note")
        #expect(history.contact.filter { $0.matches("LOUD") }.map(\.id) == ["e2"] && history.contact.filter { $0.matches("call") }.map(\.id) == ["e1"])
        #expect(history.work.projects.map(\.id) == ["pr1"] && history.work.tasks.map(\.isOpen) == [false, true])
        #expect(history.files?.map { $0.attachment?.contentPath } == ["/api/companies/c1/crm-files/f1/content", nil])
        // Only a web address opens.
        #expect(history.files?.last?.webURL == nil && history.files?.last?.detail == "Not copied into GSAM")
    }

    /// A server from before deals had this answers 404.
    @Test func anOlderServerHasNoDealHistory() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cases/d1/crm-history", json: #"{"error":"API route not found"}"#, status: 404)
        #expect(try await TaskThreadsTests.session(transport).client.wsDealHistory(id: "d1").contact.isEmpty)
    }

    /// The board has open deals only; a client's page links to the finished ones too.
    @Test func aFinishedDealOpensAndCanBeMovedBack() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = try #require(try await client.companies().first)
        let history = try await client.wsClientHistory(companyId: company.id, id: "brook")
        #expect(history.cases?.filter { $0.terminalKind == "done" }.map(\.id) == ["d5"])

        let model = PipelineBoardModel(pipeline: try await client.wsPipeline(id: "work"), session: Session(client: client, account: try await client.account(), companies: [company]), company: company)
        try await model.find("d5")
        #expect(model.deal("d5")?.case.title == "Brook & Co, first year")
        await model.load()
        let deal = try #require(model.deal("d5"))
        #expect(!model.columns.flatMap(\.deals).contains { $0.id == "d5" } && model.client(for: deal)?.item.id == "brook")
        #expect(deal.stageEnteredAt != nil && !deal.isStale())

        await model.move(deal, to: model.stages[0])
        #expect(model.notice == nil && model.deal("d5")?.case.stageId == "lead")
        await model.load()
        #expect(model.columns[0].deals.contains { $0.id == "d5" })
    }

    @Test func aFinishedDealThatWouldNotMoveStaysWhereItWas() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cases/d9", json: #"{"case":{"id":"d9","title":"Old","stageId":"s2","version":3},"stage":{"id":"s2","key":"won","name":"Won","kind":"done"},"stageEnteredAt":null}"#)
        transport.on("POST /api/cases/d9/transition", json: #"{"error":"No"}"#, status: 403)
        transport.on("GET /api/pipelines/p1/cases", json: "[]")
        transport.on("GET /api/pipelines/p1", json: #"{"id":"p1","name":"New","stages":[{"id":"s1","key":"lead","name":"Lead"},{"id":"s2","key":"won","name":"Won","kind":"done"}]}"#)
        let session = TaskThreadsTests.session(transport)
        let model = PipelineBoardModel(pipeline: try await session.client.wsPipeline(id: "p1"), session: session)
        await model.load()
        try await model.find("d9")
        await model.move(try #require(model.deal("d9")), to: model.stages[0])
        #expect(model.deal("d9")?.case.stageId == "s2" && model.notice != nil)
    }

    @Test func aDealsWorkComesFromItsLinks() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cases/d1/issue-links", json: #"[{"link":{"id":"l1","role":"work"},"issue":{"id":"t1","identifier":"GRE-1","title":"Write it","status":"in_progress","priority":"high"}}]"#)
        transport.on("GET /api/cases/d1/project-links", json: #"[{"link":{"id":"l2"},"project":{"id":"pr1","companyId":"c1","name":"Launch","status":"planned","color":null},"goals":[]}]"#)
        let work = try await TaskThreadsTests.session(transport).client.wsDealWork(id: "d1")
        #expect(work.tasks.map(\.identifier) == ["GRE-1"] && work.projects.map(\.name) == ["Launch"])
    }

    @Test func aSampleDealHasItsWork() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let work = try await client.wsDealWork(id: "d1")
        #expect(work.projects.map(\.id) == ["launch"] && !work.tasks.isEmpty)
    }

    @Test func aClientsNotesAreSentOnlyWhenChanged() throws {
        let org = try GSAMClient.decoder.decode(WSOrganisation.self, from: Data(#"{"id":"o1","name":"Acme","notes":"Rings on Mondays","crmFields":[{"key":"a","label":"Labels","value":["Hot","Film"]},{"key":"b","label":"Size","value":12}]}"#.utf8))
        var draft = ClientDraft(org)
        #expect(draft.changes(from: org).isEmpty)
        draft.notes = ""
        #expect(draft.changes(from: org) == ["notes": .null])
        #expect(org.crmFields?.compactMap { WSDealDetailView.text($0.value) } == ["Hot, Film", "12"])
    }
}
