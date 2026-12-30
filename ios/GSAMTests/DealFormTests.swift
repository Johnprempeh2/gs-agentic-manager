import Foundation
import Testing
@testable import GSAM

/// The form for a new deal and for a change to one.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct DealFormTests {
    private static let fields: [WSPipelineField] = [
        .init(id: "f1", key: "budget", label: "Budget", type: "number", required: true),
        .init(id: "f2", key: "extras", label: "Extras", type: "multi_select", options: ["Photos", "Film"]),
        .init(id: "f3", key: "booked", label: "Booked", type: "boolean"),
    ]

    private static func deal(_ fields: String, version: Int = 1, title: String = "Launch") throws -> WSCase {
        try GSAMClient.decoder.decode(WSCase.self, from: Data(#"{"id":"d1","title":"\#(title)","stageId":"s1","organisationId":"o1","version":\#(version),"fields":\#(fields)}"#.utf8))
    }

    @Test func onlyWhatChangedIsSentOverTheNewestFields() throws {
        let deal = try Self.deal(#"{"value":"£1,200","currency":"GBP","budget":500,"extras":["Photos"],"syncedFrom":{"id":7}}"#)
        let opened = DealDraft(deal, fields: Self.fields)
        #expect(opened.value == "1200" && opened.changes(from: opened, onto: deal, fields: Self.fields, currency: "GBP").isEmpty)

        var draft = opened
        draft.fields["extras"] = "Photos\nFilm"
        draft.summary = "Two days"
        // Somebody changed the budget meanwhile: theirs stays, and so does everything this form does not show.
        let latest = try Self.deal(#"{"value":"£1,200","currency":"GBP","budget":900,"extras":["Photos"],"syncedFrom":{"id":7}}"#, version: 2)
        #expect(draft.changes(from: opened, onto: latest, fields: Self.fields, currency: "GBP") == [
            "summary": .string("Two days"),
            "fields": .object(["value": .string("£1,200"), "currency": .string("GBP"), "budget": .number(900),
                               "extras": .array([.string("Photos"), .string("Film")]), "syncedFrom": .object(["id": .number(7)])]),
        ])
        draft = opened
        draft.value = ""
        guard case let .object(kept) = draft.changes(from: opened, onto: deal, fields: Self.fields, currency: "GBP")["fields"] else { throw GSAMError.unreadableResponse }
        #expect(kept["value"] == nil && kept["budget"] == .number(500))
    }

    @Test func aNewDealAnswersWhatThePipelineAsks() {
        let empty = DealDraft(nil, fields: Self.fields)
        var draft = empty
        #expect(draft.problem == "Add a title.")
        (draft.title, draft.clientId, draft.value) = ("Launch", "o1", "a lot")
        #expect(draft.problem == "Write the value in figures.")
        draft.value = ""
        #expect(draft.problem == nil)
        #expect(draft.problem(from: empty, isNew: true, fields: Self.fields) == "\u{201C}Budget\u{201D} is needed.")
        // An older deal without one can still be changed.
        #expect(draft.problem(from: empty, isNew: false, fields: Self.fields) == nil)
        draft.fields["budget"] = "lots"
        #expect(draft.problem(from: empty, isNew: true, fields: Self.fields) == "Write \u{201C}Budget\u{201D} in figures.")
        (draft.fields["budget"], draft.value) = ("500", "1200")
        #expect(draft.problem(from: empty, isNew: true, fields: Self.fields) == nil)
        #expect(draft.changes(from: empty, onto: nil, fields: Self.fields, currency: "EUR") == [
            "title": .string("Launch"), "organisationId": .string("o1"),
            "fields": .object(["dealValue": .number(1200), "dealCurrency": .string("EUR"), "budget": .number(500), "booked": .bool(false)]),
        ])
    }

    @Test func aChangeMadeMeanwhileIsKept() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/pipelines/p1/cases", .init(body: Self.rows("Launch", 1)), .init(body: Self.rows("Launch in May", 2)))
        transport.on("GET /api/pipelines/p1", json: WorkspaceTests.pipeline)
        transport.on("GET", json: "[]")
        transport.on("PATCH /api/cases/d1", .init(status: 409, body: #"{"error":"Pipeline case version conflict"}"#),
                     .init(body: #"{"id":"d1","title":"Launch in May","summary":"Two days","stageId":"s1","version":3}"#))
        let pipeline = try GSAMClient.decoder.decode(WSPipeline.self, from: Data(WorkspaceTests.pipeline.utf8))
        let model = PipelineBoardModel(pipeline: pipeline, session: TaskThreadsTests.session(transport))
        await model.load()
        let change: (WSCase) -> [String: JSONValue] = { _ in ["summary": .string("Two days")] }

        let refused = await #expect(throws: GSAMError.self) { try await model.edit("d1", client: nil, change) }
        #expect(refused?.localizedDescription.contains("Save again") == true)
        #expect(model.deal("d1")?.case.title == "Launch in May")
        _ = try await model.edit("d1", client: nil, change)
        #expect(model.deal("d1")?.case.summary == "Two days")
        let versions = transport.sent.filter { $0.httpMethod == "PATCH" }.compactMap { $0.httpBody.flatMap { try? JSONDecoder().decode([String: JSONValue].self, from: $0) }?["expectedVersion"] }
        #expect(versions == [.number(1), .number(2)])
    }

    private static func rows(_ title: String, _ version: Int) -> String {
        #"[{"case":{"id":"d1","title":"\#(title)","stageId":"s1","version":\#(version)}}]"#
    }

    @Test func theSampleKeepsAChange() async throws {
        let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = try #require(try await sample.companies().first)
        let fields = try #require(try await sample.wsPipeline(id: "work").fieldDefinitions)
        let deal = try #require(try await sample.wsDeals(pipelineId: "work").first { $0.id == "d1" })
        // The board names each deal's client from this list.
        #expect(try await sample.wsOrganisations(companyId: company.id, pipelineId: "work").contains { $0.id == "lumen" })
        let opened = DealDraft(deal.case, fields: fields)
        #expect(opened.fields["extras"] == "Photos\nFilm" && deal.amount?.value == 8400)
        var draft = opened
        (draft.value, draft.clientId, draft.fields["venue"]) = ("9000", "fern", "true")
        _ = try await sample.updateDeal("d1", draft.changes(from: opened, onto: deal.case, fields: fields, currency: "GBP"))
        #expect(try await sample.wsDealEvents(id: "d1").map(\.label) == ["Details changed", "Moved to Proposal", "Added"])
        let saved = try #require(try await sample.wsDeals(pipelineId: "work").first { $0.id == "d1" })
        #expect(saved.amount?.value == 9000 && saved.amount?.currency == "GBP" && saved.case.organisationId == "fern")
        #expect(WSDealDetailView.fieldRows(saved.case.fields, fields).map(\.0) == ["Event day", "Guests", "Extras", "How they found us", "Venue booked"])
        #expect(WSDealDetailView.fieldRows(saved.case.fields, fields)[2].1 == "Photos, Film")
    }

    /// As the server answers: a page at a time, from the oldest.
    @Test func theHistoryIsReadToItsNewest() async throws {
        let transport = FakeTransport()
        func page(_ id: String, _ type: String, next: String) -> FakeTransport.Reply {
            .init(body: #"{"items":[{"id":"\#(id)","type":"\#(type)","createdAt":"2026-12-01T09:00:00.000Z","payload":{},"fromStage":null,"toStage":{"id":"s2","key":"won","name":"Agreed","kind":"done"},"actorAgent":{"id":"a1","name":"Ada"}}],"pagination":{"limit":100,"offset":0,"nextOffset":\#(next),"hasMore":false,"order":"asc"}}"#)
        }
        transport.on("GET /api/cases/d1/events", page("e1", "ingested", next: "100"), page("e2", "transitioned", next: "null"))
        let events = try await TaskThreadsTests.session(transport).client.wsDealEvents(id: "d1")
        #expect(events.map(\.label) == ["Moved to Agreed", "Added"])
        #expect(events.first?.actorAgent?.name == "Ada")
    }

    /// Somebody at the client goes on the deal, is changed there, and comes off it. The client keeps them as they were.
    @Test func peopleOnADealAreItsOwn() async throws {
        let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = try #require(try await sample.companies().first), home = ContactHome.deal(id: "d1", title: "")
        #expect(try await sample.dealContacts("d1").isEmpty)
        let dana = try #require(try await sample.wsOrganisation(companyId: company.id, id: "lumen").contacts.first)
        let added = try await sample.createContact(dana.draft, at: home)
        _ = try await sample.updateContact(added.id, at: home, ["role": .string("Host")])
        #expect(try await sample.dealContacts("d1").map(\.role) == ["Host"])
        #expect(try await sample.wsOrganisation(companyId: company.id, id: "lumen").contacts.first?.role == dana.role)
        try await sample.removeContact(added.id, fromDeal: "d1")
        #expect(try await sample.dealContacts("d1").isEmpty)
        #expect(try await sample.wsDealEvents(id: "d1").map(\.label).prefix(3) == ["Person removed", "Person\u{2019}s details changed", "Person added"])
    }

    @Test func peopleOnADealUseItsOwnRoutes() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/cases/d1/contacts", json: #"{"id":"p1","companyId":"c1","caseId":"d1","name":"Ada","role":null,"phone":null,"email":null,"position":0}"#, status: 201)
        transport.on("PATCH /api/cases/d1/contacts/p1", json: #"{"id":"p1","name":"Ada","role":"Host","phone":null,"email":null}"#)
        transport.on("DELETE /api/cases/d1/contacts/p1", json: #"{"deleted":true}"#)
        let client = TaskThreadsTests.session(transport).client, home = ContactHome.deal(id: "d1", title: "")
        var card = BusinessCard()
        card.name = "Ada"
        #expect(try await client.createContact(card, at: home).name == "Ada")
        #expect(try await client.updateContact("p1", at: home, ["role": .string("Host")]).role == "Host")
        try await client.removeContact("p1", fromDeal: "d1")
        #expect(transport.sent.map(\.httpMethod) == ["POST", "PATCH", "DELETE"])
    }

    /// The server's client page: no deals, and the archived contacts too. The deals come from its history.
    @Test func aClientsPageLeavesOutArchivedContactsAndFindsItsDeals() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/organisations/o1/history", json: #"{"organisationId":"o1","lastContactAt":null,"cases":[{"id":"d1","caseKey":"NB-1","title":"Spring launch","pipelineId":"p1","pipelineName":"New work","stageName":"Proposal","stageKind":"open","terminalKind":null,"stageChanges":[],"projects":[],"tasks":[]}]}"#)
        transport.on("GET /api/companies/c1/organisations/o1", json: #"{"id":"o1","name":"Lumen","contacts":[{"id":"a","name":"Ada","archivedAt":"2026-12-01T09:00:00.000Z"},{"id":"b","name":"Ben","archivedAt":null}]}"#)
        let client = TaskThreadsTests.session(transport).client
        #expect(try await client.wsOrganisation(companyId: "c1", id: "o1").contacts.map(\.name) == ["Ben"])
        #expect(try await client.wsClientHistory(companyId: "c1", id: "o1").cases?.map(\.title) == ["Spring launch"])
    }

    /// Only a list asked for as unread says so.
    @Test func unreadMarksComeFromTheUnreadList() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/issues", json: #"[{"id":"t1","title":"A","status":"todo","priority":"medium","companyId":"c1","updatedAt":"2026-12-01T09:00:00.000Z","isUnreadForMe":true},{"id":"t2","title":"B","status":"todo","priority":"medium","companyId":"c1","updatedAt":"2026-12-01T09:00:00.000Z"}]"#)
        let client = TaskThreadsTests.session(transport).client
        let unread = await client.unreadTaskIds(companyId: "c1")
        #expect(unread == ["t1"] && transport.sent.last?.url?.query()?.contains("unreadForUserId=me") == true)
        var plain = try await client.tasks(companyId: "c1", statuses: ["todo"])
        plain[0].isUnreadForMe = nil
        #expect(plain.marked(unread: unread).map(\.isUnreadForMe) == [true, nil])
    }
}
