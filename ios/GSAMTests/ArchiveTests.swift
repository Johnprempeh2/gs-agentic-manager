import Foundation
import Testing
@testable import GSAM

/// Archiving a client, a contact or a project, finding it again and bringing it back.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct ArchiveTests {
    private let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))

    private func company() async throws -> Company { try #require(try await sample.companies().first) }

    @Test func aClientLeavesTheListsAndComesBack() async throws {
        let company = try await company()
        let client = try await sample.wsOrganisation(companyId: company.id, id: "lumen").organisation
        let link = WSLink(company: company, item: client)
        let before = try await sample.wsOrganisationCounts(companyId: company.id, search: "")["all"]

        #expect(try await sample.archive(link, true).archivedAt != nil)
        #expect(try await sample.wsOrganisationPage(companyId: company.id, status: "", search: "", limit: 50).items.contains { $0.id == "lumen" } == false)
        #expect(try await sample.wsOrganisationCounts(companyId: company.id, search: "")["all"] == before.map { $0 - 1 })
        // A search still finds it, marked as archived.
        let found = try await sample.wsOrganisationPage(companyId: company.id, status: "", search: "lumen", limit: 50).items
        #expect(found.first?.archivedAt != nil)
        #expect(try await sample.wsOrganisationCounts(companyId: company.id, search: "lumen")["all"] == 1)

        #expect(try await sample.archive(link, false).archivedAt == nil)
        #expect(try await sample.wsOrganisationCounts(companyId: company.id, search: "")["all"] == before)
    }

    @Test func aContactLeavesItsClientAndComesBack() async throws {
        let company = try await company()
        let detail = try await sample.wsOrganisation(companyId: company.id, id: "lumen")
        let link = WSLink(company: company, item: detail.organisation), person = try #require(detail.contacts.first)
        _ = try await sample.archiveContact(person.id, at: link, true)
        #expect(try await sample.wsOrganisation(companyId: company.id, id: "lumen").contacts.contains { $0.id == person.id } == false)
        _ = try await sample.archiveContact(person.id, at: link, false)
        #expect(try await sample.wsOrganisation(companyId: company.id, id: "lumen").contacts == detail.contacts)
    }

    /// The website's own fields: a time to archive, null to bring back; clients have their own route.
    @Test func eachGoesToTheRightPlace() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/organisations/o1/archive", json: #"{"id":"o1","name":"Acme"}"#)
        transport.on("PATCH /api/companies/c1/organisations/o1", json: #"{"id":"o1","name":"Acme"}"#)
        transport.on("PATCH /api/projects/p1", json: #"{"id":"p1","name":"Launch"}"#)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport)
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        let link = WSLink(company: company, item: try GSAMClient.decoder.decode(WSOrganisation.self, from: Data(#"{"id":"o1","name":"Acme"}"#.utf8)))
        _ = try await client.archive(link, true)
        _ = try await client.archive(link, false)
        _ = try await client.archiveProject("p1", true)
        _ = try await client.archiveProject("p1", false)
        let bodies = try transport.sent.map { try JSONDecoder().decode([String: JSONValue].self, from: $0.httpBody ?? Data("{}".utf8)) }
        #expect(bodies[1] == ["archived": .bool(false)] && bodies[3] == ["archivedAt": .null])
        guard case let .string(time)? = bodies[2]["archivedAt"] else { Issue.record("no time"); return }
        #expect(ISO8601.parse(time) != nil)
    }

    private static let projects = """
    [{"id":"p1","name":"Spring launch","status":"in_progress"},{"id":"p2","name":"Old site","status":"completed"},
     {"id":"p3","name":"Launch party","status":"in_progress","archivedAt":"2026-12-01T09:00:00.000Z"}]
    """

    /// Only a search shows archived projects, and a search looks past the chosen filter.
    @Test func onlyASearchFindsArchivedProjects() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/projects", json: Self.projects)
        for path in ["issues", "agents"] { transport.on("GET /api/companies/c1/\(path)", json: "[]") }
        transport.on("GET", json: "{}")
        let session = TaskThreadsTests.session(transport)
        let model = ProjectsListModel(session: session)
        await model.load()
        #expect(model.visible.map(\.id) == ["p1"] && model.cards.map(\.id).sorted() == ["p1", "p2"])
        model.search = "launch"
        #expect(model.visible.map(\.id) == ["p1", "p3"])
        model.search = "old"
        #expect(model.filter == .all && model.visible.map(\.id) == ["p2"])
        model.search = ""
        #expect(model.filter == .active && model.visible.map(\.id) == ["p1"])
    }

    @Test func aClientSearchLooksThroughEveryStatus() {
        let model = ClientsModel(session: TaskThreadsTests.session(FakeTransport()))
        model.search = "L"
        model.search = "Lumen"
        #expect(model.status == "")
        model.search = ""
        #expect(model.status == "client")
    }

    /// "Choose a client" and the Clients list both say so under the search box, not "No clients yet".
    @Test func aSearchWithNoResultIsNoMatch() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/organisations/counts", json: #"{"all":0}"#)
        transport.on("GET /api/companies/c1/organisations", json: #"{"items":[],"nextCursor":null}"#)
        let model = ClientsModel(session: TaskThreadsTests.session(transport))
        #expect(!model.noMatch)
        model.search = "zzz"
        await model.load()
        #expect(model.noMatch)
        model.search = ""
        model.status = ""
        #expect(!model.noMatch)
    }

    /// A deal cannot have an archived client, so only the Clients list asks for them.
    @Test func choosingAClientLeavesArchivedOnesOut() async {
        for finds in [true, false] {
            let transport = FakeTransport()
            transport.on("GET /api/companies/c1/organisations/counts", json: #"{"all":0}"#)
            transport.on("GET /api/companies/c1/organisations", json: #"{"items":[],"nextCursor":null}"#)
            let model = ClientsModel(session: TaskThreadsTests.session(transport), findsArchived: finds)
            model.search = "lumen"
            await model.load()
            #expect(transport.sent.count == 2)
            #expect(transport.sent.allSatisfy { ($0.url?.query() ?? "").contains("includeArchived") == finds })
        }
    }
}
