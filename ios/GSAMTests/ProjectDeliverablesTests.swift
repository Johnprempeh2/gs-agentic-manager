import Foundation
import Testing
@testable import GSAM

/// Every project shows what it has made, and nothing is left unlinked
/// (John, 20 Dec 2026): a project's deliverables from the server by project
/// (finished work too), Desk's Deliverables by facet chips and pages, and
/// Not in a project with Add to project.
@MainActor
@Suite struct ProjectDeliverablesTests {
    let transport = FakeTransport()
    let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")

    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [company]
        )
    }

    var link: WSLink<WSProject> {
        let project = try! GSAMClient.decoder.decode(WSProject.self, from: Data(
            #"{"id":"pr1","urlKey":null,"name":"Innovation Day","description":null,"status":"in_progress","leadAgentId":"ag1","targetDate":null,"color":null,"taskCount":3,"doneTaskCount":2,"archivedAt":null,"updatedAt":null}"#.utf8))
        return WSLink(company: company, item: project)
    }

    static func item(_ id: String, task: String, project: String? = "pr1", age: TimeInterval = 0) -> String {
        let at = Date(timeIntervalSince1970: 1_800_000_000 - age).formatted(.iso8601)
        let ref = project.map { #"{"id":"\#($0)","name":"Project \#($0)"}"# } ?? "null"
        return #"{"id":"\#(id)","title":"Item \#(id)","kind":"report","issue":{"id":"\#(task)","identifier":"GRE-\#(task)","title":"Task \#(task)"},"project":\#(ref),"updatedAt":"\#(at)"}"#
    }

    static func page(_ items: [String], total: Int? = nil, next: Int? = nil, facets: [String] = ["pr1", "pr2"]) -> String {
        let projects = facets.map { #"{"id":"\#($0)","name":"Project \#($0)"}"# }.joined(separator: ",")
        return #"{"deliverables":[\#(items.joined(separator: ","))],"total":\#(total ?? items.count),"nextOffset":\#(next.map(String.init) ?? "null"),"facets":{"brands":[],"agents":[],"projects":[\#(projects)]}}"#
    }

    /// A page from a server with `projectId=none` and facet counts.
    static func countedPage(_ items: [String], total: Int? = nil, counts: [String: Int] = ["pr1": 4, "pr2": 3], unfiled: Int = 2) -> String {
        let projects = counts.keys.sorted().map { #"{"id":"\#($0)","name":"Project \#($0)","count":\#(counts[$0]!)}"# }.joined(separator: ",")
        return #"{"deliverables":[\#(items.joined(separator: ","))],"total":\#(total ?? items.count),"nextOffset":null,"facets":{"brands":[],"agents":[],"projects":[\#(projects)],"unfiledCount":\#(unfiled)}}"#
    }

    func query(_ request: URLRequest) -> [String: String] {
        Dictionary((URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") },
                   uniquingKeysWith: { a, _ in a })
    }

    var listRequests: [URLRequest] { transport.sent.filter { $0.url?.path() == "/api/companies/c1/deliverables" } }

    // MARK: A project's list

    @Test func aProjectAsksTheServerForItsOwnDeliverablesNewestFirst() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([Self.item("d1", task: "t1")]))
        let feed = DeliverablesFeed(session: session, companies: [company], projectId: "pr1")
        feed.search = "deck"
        await feed.load()
        let sent = try #require(listRequests.first)
        #expect(query(sent)["projectId"] == "pr1")
        #expect(query(sent)["sort"] == "newest")
        #expect(query(sent)["q"] == "deck")
        #expect(query(sent)["offset"] == nil)
        #expect(feed.all.map(\.id) == ["d1"])
        #expect(feed.facetProjects.map(\.id) == ["pr1", "pr2"])
    }

    @Test func loadMoreAsksFromNextOffsetAndAddsTheRows() async throws {
        transport.on("GET /api/companies/c1/deliverables",
                     FakeTransport.Reply(body: Self.page([Self.item("d1", task: "t1"), Self.item("d2", task: "t2", age: 10)], total: 3, next: 2)),
                     FakeTransport.Reply(body: Self.page([Self.item("d3", task: "t3", age: 20)], total: 3)))
        let feed = DeliverablesFeed(session: session, companies: [company], projectId: "pr1", pageSize: 2)
        await feed.load()
        #expect(feed.total == 3)
        #expect(feed.hasMore)
        #expect(feed.remaining == 1)
        await feed.loadMore()
        #expect(query(listRequests[1])["offset"] == "2")
        #expect(query(listRequests[1])["limit"] == "2")
        #expect(feed.all.map(\.id) == ["d1", "d2", "d3"])
        #expect(!feed.hasMore)
        // Nothing more to ask for.
        await feed.loadMore()
        #expect(listRequests.count == 2)
    }

    @Test func aFailedLoadMoreKeepsTheRowsAndSaysWhy() async {
        transport.on("GET /api/companies/c1/deliverables",
                     FakeTransport.Reply(body: Self.page([Self.item("d1", task: "t1")], total: 2, next: 1)),
                     FakeTransport.Reply(status: 500, body: #"{"error":"down"}"#))
        let feed = DeliverablesFeed(session: session, companies: [company], projectId: "pr1", pageSize: 1)
        await feed.load()
        await feed.loadMore()
        #expect(feed.all.map(\.id) == ["d1"])
        #expect(feed.moreProblem != nil)
        #expect(feed.hasMore)
    }

    /// The bug: the page asked only open tasks, so finished work never showed.
    @Test func theProjectPageShowsDeliverablesFromFinishedTasks() async {
        transport.on("GET /api/companies/c1/agents", json: FocusTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + [
            FocusTests.task("s1", by: "u1", status: "done"), FocusTests.task("sub", parent: "s1", status: "done"),
            FocusTests.task("bg", status: "done"),
        ].joined(separator: ",") + "]")
        transport.on("decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        transport.on("/comments", json: "[]")
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([
            Self.item("d1", task: "s1"), Self.item("d2", task: "sub", age: 5), Self.item("d3", task: "bg", age: 9),
        ], total: 3))
        let model = ProjectModel(link: link, session: session, onSessionEnded: {})
        await model.load()
        #expect(model.deliverables.all.map(\.id) == ["d1", "d2", "d3"])
        #expect(model.deliverables.total == 3)
        #expect(query(listRequests[0])["projectId"] == "pr1")
        // No per-task calls: one list for the whole project.
        #expect(!transport.sent.contains { $0.url?.path().hasSuffix("/work-products") == true })
        // The session counts its own and its sub-task's.
        #expect(model.sessions.first?.deliverables == 2)
    }

    // MARK: Desk chips

    @Test func deskChipsComeFromTheFacetsPinnedFirstThenNotInAProject() {
        let facets = [DeskProject(id: "pr3", name: "Website"), DeskProject(id: "pr1", name: "Apps"), DeskProject(id: "pr2", name: "Brand")]
        let known = ["pr2": DeskProject(id: "pr2", name: "Brand", color: "#6366F1")]
        let chips = DeskFilter.deliverableChips(facets: facets, starred: ["pr3"], projects: known, totals: ["": 40, "pr1": 7], unlinked: 2)
        #expect(chips.map(\.id) == ["", "pr3", "pr1", "pr2", "none"])
        #expect(chips.map(\.label) == ["All", "Website", "Apps", "Brand", "Not in a project"])
        #expect(chips.map(\.count) == [40, nil, 7, nil, 2])
        #expect(chips[1].pinned)
        #expect(chips[3].color == "#6366F1")
        // Nothing unlinked: no chip for it.
        #expect(!DeskFilter.deliverableChips(facets: facets, starred: [], projects: [:], totals: [:], unlinked: 0).contains { $0.id == DeskFilter.none })
        #expect(DeskFilter.showsDeliverableChips(facets: facets, unlinked: 0))
        #expect(!DeskFilter.showsDeliverableChips(facets: [facets[0]], unlinked: 0))
        #expect(DeskFilter.showsDeliverableChips(facets: [facets[0]], unlinked: 1))
    }

    @Test func aProjectChipAsksTheServerForThatProject() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([Self.item("d1", task: "t1")], total: 27))
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.showDeliverables(DeskFilter.all)
        #expect(query(listRequests[0])["projectId"] == nil)
        await desk.showDeliverables("pr1")
        #expect(query(listRequests[1])["projectId"] == "pr1")
        #expect(desk.totals["pr1"] == 27)
        // The same chip again asks nothing; Not in a project uses the unlinked list.
        await desk.showDeliverables("pr1")
        await desk.showDeliverables(DeskFilter.none)
        #expect(listRequests.count == 2)
    }

    // MARK: Not in a project

    @Test func notInAProjectPagesThroughEverythingAndKeepsOnlyTheUnlinked() async {
        transport.on("GET /api/companies/c1/deliverables",
                     FakeTransport.Reply(body: Self.page([Self.item("a", task: "t1"), Self.item("b", task: "t2", project: nil, age: 50)], total: 3, next: 2)),
                     FakeTransport.Reply(body: Self.page([Self.item("c", task: "t3", project: nil, age: 10)], total: 3)))
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.loadUnlinked()
        #expect(desk.unlinked.map(\.id) == ["c", "b"])
        #expect(query(listRequests[0])["limit"] == "200")
        #expect(query(listRequests[1])["offset"] == "2")
        #expect(desk.totals[DeskFilter.none] == 2)
        // Once, unless refreshed.
        await desk.loadUnlinked()
        #expect(listRequests.count == 2)
    }

    @Test func addToProjectPatchesTheTaskAndMovesTheRow() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([
            Self.item("a", task: "t1", project: nil), Self.item("b", task: "t1", project: nil, age: 5), Self.item("c", task: "t2", project: nil, age: 9),
        ]))
        transport.on("PATCH /api/issues/t1", json: "{}")
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.showDeliverables(DeskFilter.all)
        await desk.loadUnlinked()
        let target = try #require(desk.unlinked.first { $0.id == "a" })
        let added = await desk.addToProject(target, project: DeskProject(id: "pr2", name: "Website"))
        #expect(added)
        let patch = try #require(transport.sent.first { $0.httpMethod == "PATCH" })
        #expect(patch.url?.path() == "/api/issues/t1")
        let body = try #require(try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: String])
        #expect(body == ["projectId": "pr2"])
        // Both of t1's deliverables leave Not in a project and show the project.
        #expect(desk.unlinked.map(\.id) == ["c"])
        #expect(desk.deliverables.all.filter { $0.item.project?.id == "pr2" }.map(\.id) == ["a", "b"])
        #expect(desk.linkError == nil)
    }

    @Test func aRefusedAddToProjectKeepsTheRowAndSaysWhy() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([Self.item("a", task: "t1", project: nil)]))
        transport.on("PATCH /api/issues/t1", json: #"{"error":"Forbidden"}"#, status: 403)
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.loadUnlinked()
        let added = await desk.addToProject(try #require(desk.unlinked.first), project: DeskProject(id: "pr2", name: "Website"))
        #expect(!added)
        #expect(desk.unlinked.map(\.id) == ["a"])
        #expect(desk.linkError?.contains("Website") == true)
    }
    // MARK: A server with projectId=none and counts

    @Test func theServersCountsLabelEveryChipBeforeItIsOpened() async {
        transport.on("GET /api/companies/c1/deliverables", json: Self.countedPage([Self.item("d1", task: "t1")], total: 9))
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.showDeliverables(DeskFilter.all)
        #expect(desk.serverCountsUnfiled == true)
        #expect(desk.unlinkedCount == 2)
        #expect(desk.chipTotals == ["": 9, "pr1": 4, "pr2": 3, "none": 2])
        let chips = DeskFilter.deliverableChips(facets: desk.deliverables.facetProjects, starred: [], projects: [:],
                                                totals: desk.chipTotals, unlinked: desk.unlinkedCount)
        #expect(chips.map(\.id) == ["", "pr1", "pr2", "none"])
        #expect(chips.map(\.count) == [9, 4, 3, 2])
    }

    @Test func notInAProjectAsksTheServerAndSkipsTheScan() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: Self.countedPage([Self.item("a", task: "t1", project: nil)], total: 2))
        let desk = DeskModel(session: session, defaults: .fresh)
        // Chosen first: All's page finds out what the server can do, then the filter.
        await desk.showDeliverables(DeskFilter.none)
        #expect(listRequests.count == 2)
        #expect(query(listRequests[0])["projectId"] == nil)
        #expect(query(listRequests[1])["projectId"] == "none")
        #expect(desk.totals[DeskFilter.none] == 2)
        // No paging through everything.
        await desk.loadUnlinked()
        #expect(listRequests.count == 2)
        #expect(desk.unlinked.isEmpty)
    }

    @Test func anOlderServerKeepsTheScanAndNeverSendsNone() async {
        transport.on("GET /api/companies/c1/deliverables", json: Self.page([Self.item("a", task: "t1"), Self.item("b", task: "t2", project: nil, age: 5)], total: 2))
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.showDeliverables(DeskFilter.none)
        #expect(desk.serverCountsUnfiled == false)
        #expect(desk.deliverables.facetCounts == nil)
        #expect(desk.deliverables.unfiledCount == nil)
        await desk.loadUnlinked()
        #expect(!listRequests.contains { query($0)["projectId"] == "none" })
        #expect(desk.unlinked.map(\.id) == ["b"])
        #expect(desk.unlinkedCount == 1)
        // Counts only for what was opened, as before.
        #expect(desk.chipTotals == ["": 2, "none": 1])
    }

    @Test func addToProjectReloadsTheServersListAndCounts() async throws {
        transport.on("GET /api/companies/c1/deliverables",
                     FakeTransport.Reply(body: Self.countedPage([Self.item("a", task: "t1", project: nil)], total: 1)),
                     FakeTransport.Reply(body: Self.countedPage([Self.item("a", task: "t1", project: nil)], total: 1)),
                     FakeTransport.Reply(body: Self.countedPage([], total: 0, counts: ["pr1": 4, "pr2": 4], unfiled: 1)))
        transport.on("PATCH /api/issues/t1", json: "{}")
        let desk = DeskModel(session: session, defaults: .fresh)
        await desk.showDeliverables(DeskFilter.none)
        let target = try #require(desk.deliverables.all.first)
        #expect(await desk.addToProject(target, project: DeskProject(id: "pr2", name: "Project pr2")))
        #expect(query(listRequests.last!)["projectId"] == "none")
        #expect(desk.deliverables.all.isEmpty)
        #expect(desk.chipTotals["pr2"] == 4)
        #expect(desk.unlinkedCount == 1)
    }
}
