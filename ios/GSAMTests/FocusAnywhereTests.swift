import Foundation
import SwiftUI
import Testing
@testable import GSAM

/// Focus sessions from outside their project: links and pushes, Today's
/// Pick up card, New focus session, and Search.
@MainActor
@Suite(.serialized) struct FocusAnywhereTests {
    let transport = FakeTransport()
    let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")

    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [company]
        )
    }

    static func task(_ id: String, project: String? = "pr1", parent: String? = nil, by user: String? = "u1", status: String = "todo",
                     age: TimeInterval = 0, running: Bool = false, title: String? = nil) -> String {
        func q(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        let at = Date(timeIntervalSince1970: 1_800_000_000 - age).formatted(.iso8601)
        return """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title ?? "Task \(id)")","description":null,"status":"\(status)",
         "assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":\(running ? "\"r1\"" : "null"),"updatedAt":"\(at)","lastActivityAt":"\(at)",
         "isUnreadForMe":false,"projectId":\(q(project)),"parentId":\(q(parent)),"createdByUserId":\(q(user)),"originKind":"manual"}
        """
    }

    static func project(_ id: String, _ name: String, status: String = "in_progress", archived: Bool = false) -> String {
        ##"{"id":"\##(id)","urlKey":null,"name":"\##(name)","description":null,"status":"\##(status)","leadAgentId":"ag1","targetDate":null,"color":"#10B981","taskCount":1,"doneTaskCount":0,"archivedAt":\##(archived ? "\"2026-12-01T00:00:00Z\"" : "null"),"updatedAt":null}"##
    }

    static let agents = """
    [{"id":"ag3","name":"Ridge","title":"Ops","role":"engineer","status":"idle","reportsTo":"ag1"},
     {"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null}]
    """

    static let comment = #"{"id":"m1","issueId":"s9","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"body":"Draft **v2** attached","createdAt":"2027-01-15T08:00:00Z","deletedAt":null}"#

    func body(_ request: URLRequest?) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: request?.httpBody ?? Data()) as? [String: Any]) ?? [:]
    }

    func query(_ request: URLRequest?) -> [String: String] {
        let items = request?.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
        return Dictionary(items.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { a, _ in a })
    }

    // MARK: Routing

    /// A push or link to a session fetches the task once and hands it to
    /// Projects, which opens its project and then the session.
    @Test func aLinkToASessionOpensItInsideProjectsOnItsProject() async throws {
        transport.on("GET /api/issues/GRE-s9", json: Self.task("s9"))
        transport.on("GET /api/companies/c1/projects", json: "[\(Self.project("pr1", "Innovation Day"))]")
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        let router = NotificationRouter.shared
        defer { router.openSession = nil }

        let screen = try await AppLinkView.taskScreen(id: "GRE-s9", session: session, router: router)
        #expect(screen == nil)
        #expect(router.openSession?.task.id == "s9")
        #expect(transport.sent.count == 1) // the task only: no agents for a task screen

        let list = ProjectsListModel(session: session)
        list.publishWidget = { _ in }
        #expect(await list.takeLinkedSession(router: router) == nil) // still loading
        await list.load()
        let (project, link) = try #require(await list.takeLinkedSession(router: router))
        #expect(project.item.id == "pr1")
        #expect(link.task.id == "s9")
        #expect(router.openSession == nil)

        // The project page opens it as the session's chat.
        let page = ProjectModel(link: project, session: session, onSessionEnded: {})
        let route = page.route(for: link.task)
        #expect(route.conversation.id == "focus:s9")
    }

    @Test func aSessionInAProjectMadeAMomentAgoOpens() async throws {
        transport.on("GET /api/companies/c1/projects", .init(body: "[]"), .init(body: "[\(Self.project("pr1", "Onboarding"))]"))
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        let router = NotificationRouter.shared
        defer { router.openSession = nil }
        let list = ProjectsListModel(session: session)
        list.publishWidget = { _ in }
        await list.load()
        #expect(list.cards.isEmpty)
        router.openSession = SessionLink(task: try GSAMClient.decoder.decode(TaskItem.self, from: Data(Self.task("s9").utf8)))
        #expect(await list.takeLinkedSession(router: router)?.project.item.id == "pr1")
    }

    @Test func aLinkToAnyOtherTaskOpensTheTaskScreen() async throws {
        transport.on("GET /api/issues/GRE-a1", json: Self.task("a1", by: nil))
        transport.on("GET /api/issues/GRE-n1", json: Self.task("n1", project: nil))
        transport.on("GET /api/issues/GRE-c1", json: Self.task("c1", parent: "s9"))
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        let router = NotificationRouter.shared
        defer { router.openSession = nil }
        for id in ["GRE-a1", "GRE-n1", "GRE-c1"] {
            let screen = try await AppLinkView.taskScreen(id: id, session: session, router: router)
            guard case let .task(row)? = screen else { Issue.record("\(id) did not open the task screen"); continue }
            #expect(row.task.identifier == id)
            #expect(row.agent?.name == "Everest")
        }
        #expect(router.openSession == nil)
    }

    // MARK: Pick up where you left off

    @Test func pickUpShowsTheThreeNewestOpenSessionsWithTheirProjects() async throws {
        transport.on("GET /api/issues/s1/comments", json: "[\(Self.comment)]")
        transport.on("GET /api/companies/c1/issues", json: "[" + [
            Self.task("s1", age: 10, running: true),
            Self.task("s2", age: 500),
            Self.task("s3", age: 100),
            Self.task("s4", age: 9_000),
            Self.task("done", status: "done", age: 1),
            Self.task("sub", parent: "s1", age: 2),
            Self.task("agents", by: nil, age: 3),
            Self.task("loose", project: nil, age: 4),
            Self.task("shelved", project: "pr9", age: 5),
        ].joined(separator: ",") + "]")
        transport.on("GET /api/companies/c1/projects", json: "[\(Self.project("pr1", "Innovation Day")),\(Self.project("pr9", "Old", archived: true))]")
        transport.on("/comments", json: "[]")
        let model = PickUpModel(session: session)
        await model.load()

        #expect(model.shown.map(\.id) == ["s1", "s3", "s2"])
        #expect(model.all.map(\.id) == ["s1", "s3", "s2", "s4"])
        #expect(model.shown[0].project.item.name == "Innovation Day")
        #expect(model.shown[0].session.isWorking)
        #expect(model.shown[0].session.preview == "Draft v2 attached")
        // How far its tasks have come; the others have none.
        #expect(model.shown.map(\.session.progress?.count) == ["0 of 1 done", nil, nil])
        let list = try #require(transport.sent.first { $0.url?.path() == "/api/companies/c1/issues" })
        let asked = query(list)
        #expect(asked["touchedByUserId"] == "me")
        #expect(asked["originKind"] == "manual")
        #expect(asked["status"] == TaskItem.openStatuses.joined(separator: ","))
        // Previews for the card's three only.
        #expect(transport.sent.filter { $0.url?.path().hasSuffix("/comments") == true }.count == 3)
    }

    /// A new customer finds the conversation that made their plan on Today.
    @Test func pickUpHasANewCompanysFirstConversation() async {
        let first = Self.task("f1").replacingOccurrences(of: #""originKind":"manual""#, with: #""originKind":"onboarding_first_task""#)
        transport.on("GET /api/companies/c1/issues", .init(body: "[]"), .init(body: "[\(first)]"))
        transport.on("GET /api/companies/c1/projects", json: "[\(Self.project("pr1", "Onboarding"))]")
        transport.on("/comments", json: "[]")
        let model = PickUpModel(session: session)
        await model.load()
        #expect(model.shown.map(\.id) == ["f1"])
    }

    @Test func pickUpIsEmptyWithoutSessionsAndAsksNoMore() async {
        transport.on("GET /api/companies/c1/issues", json: "[\(Self.task("agents", by: nil))]")
        let model = PickUpModel(session: session)
        await model.load()
        #expect(model.loaded)
        #expect(model.shown.isEmpty)
        // Its own sessions, then the first conversation of a new company.
        #expect(transport.sent.map { query($0)["originKind"] } == ["manual", "onboarding_first_task"])
        // A session marked done since drops off the card.
        let done = try! GSAMClient.decoder.decode(TaskItem.self, from: Data(Self.task("x", status: "done").utf8))
        let row = PickUpModel.Row(session: FocusSession(task: done), project: WSLink(company: company, item: try! GSAMClient.decoder.decode(WSProject.self, from: Data(Self.project("pr1", "P").utf8))))
        #expect(PickUpModel.pickUp([row]).isEmpty)
    }

    // MARK: New focus session

    @Test func newSessionOffersPinnedProjectsFirstThenActiveOnesOnTheLatestSessionsProject() async {
        transport.on("GET /api/companies/c1/projects", json: "[" + [
            Self.project("pr1", "Innovation Day"),
            Self.project("pr2", "Brand guidelines", status: "completed"),
            Self.project("pr3", "Telesales"),
            Self.project("pr4", "Archived", archived: true),
            Self.project("pr5", "Apps"),
        ].joined(separator: ",") + "]")
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredProjectIds":["pr3"]}"#)
        let model = NewSessionModel(session: session, preferredProjectId: "pr1")
        await model.load()
        #expect(model.choices.map(\.id) == ["pr3", "pr5", "pr1"])
        #expect(model.projectId == "pr1")
        #expect(model.problem != nil) // nothing typed yet

        let fresh = NewSessionModel(session: session, preferredProjectId: nil)
        await fresh.load()
        #expect(fresh.projectId == "pr3")
    }

    @Test func startingFromTodayMakesTheTaskForTheLeadThenSendsTheWords() async throws {
        transport.on("GET /api/companies/c1/projects", json: "[\(Self.project("pr1", "Innovation Day"))]")
        transport.on("GET /api/companies/c1/resource-memberships/me", json: "{}")
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("POST /api/companies/c1/issues", json: #"{"id":"s9","identifier":"GRE-9","title":"Line up three sponsors"}"#)
        transport.on("POST /api/issues/s9/comments", json: Self.comment)
        let model = NewSessionModel(session: session, preferredProjectId: nil)
        await model.load()
        model.text = "Line up three sponsors\nfor next year"
        #expect(model.problem == nil)

        let link = try #require(await model.start())
        let create = try #require(transport.sent.first { $0.httpMethod == "POST" && $0.url?.path() == "/api/companies/c1/issues" })
        #expect(body(create)["projectId"] as? String == "pr1")
        #expect(body(create)["assigneeAgentId"] as? String == "ag1")
        #expect(body(create)["title"] as? String == "Line up three sponsors")
        let sent = try #require(transport.sent.first { $0.httpMethod == "POST" && $0.url?.path() == "/api/issues/s9/comments" })
        #expect(body(sent)["body"] as? String == "Line up three sponsors\nfor next year")
        #expect(link.task.id == "s9")
        #expect(link.draft.isEmpty)
        // It opens like any session link: inside Projects, on its project.
        #expect(ProjectFocus.opensAsSession(link.task, me: "u1"))
    }

    // MARK: Search

    @Test func searchGroupsSessionsByTitleAndOpensThemInProjects() throws {
        let project = try GSAMClient.decoder.decode(WSProject.self, from: Data(Self.project("pr1", "Innovation Day").utf8))
        let tasks = try GSAMClient.decoder.decode([TaskItem].self, from: Data("[\(Self.task("s1", title: "Get the opening deck ready")),\(Self.task("s2"))]".utf8))
        let deck = tasks[0]
        let rows = tasks.map { PickUpModel.Row(session: FocusSession(task: $0), project: WSLink(company: company, item: project)) }

        let local = SearchHit.local("deck", agents: [], decisions: [], chats: [], sessions: rows)
        #expect(local.map(\.id) == ["task:s1"])
        #expect(local[0].kind == .session)
        #expect(local[0].project?.name == "Innovation Day")
        #expect(local[0].target == .session(SessionLink(task: deck)))
        // The server finds the same task: it shows once, as the session.
        let server = SearchHit(id: "task:s1", kind: .task, title: "Get the opening deck ready", subtitle: nil, company: company,
                               target: .screen(.task(prefix: "GRE", id: "GRE-s1")))
        let other = SearchHit(id: "task:t7", kind: .task, title: "Deck printing", subtitle: nil, company: company,
                              target: .screen(.task(prefix: "GRE", id: "GRE-t7")))
        let groups = SearchHit.grouped(SearchHit.merge(local: local, server: [server, other]))
        #expect(groups.map(\.kind) == [.session, .task])
        #expect(groups[0].kind.title == "Sessions")
        #expect(groups[1].hits.map(\.id) == ["task:t7"])
    }

    // MARK: Hygiene

    @Test func buildingTheNewScreensWritesNothingAndCallsNoOne() async throws {
        let session = session
        let project = try GSAMClient.decoder.decode(WSProject.self, from: Data(Self.project("pr1", "Innovation Day").utf8))
        let link = WSLink(company: company, item: project)
        let task = try GSAMClient.decoder.decode(TaskItem.self, from: Data(Self.task("s1").utf8))
        let pickUp = PickUpModel(session: session)
        let agents = AgentsModel(session: session)
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: UserDefaults.standard, queue: nil) { _ in
            if Thread.isMainThread { writes += 1 }
        }
        for _ in 0 ..< 5 {
            _ = PickUpModel(session: session)
            _ = NewSessionModel(session: session, preferredProjectId: "pr1")
            _ = NewSessionSheet(session: session, preferredProjectId: "pr1", text: "Goal") { _ in }
            _ = PickUpCard(model: pickUp, leadName: { _ in "Everest" }, open: { _ in }, newSession: {})
            _ = ProjectView(link: link, session: session, onSessionEnded: {}, opening: SessionLink(task: task))
            _ = SearchView(agents: agents, decisions: DecisionsModel(session: session), messages: ConversationsModel(session: session),
                           tasks: TasksModel(session: session), session: session, onSessionEnded: {}, sessions: [])
        }
        NotificationCenter.default.removeObserver(watch)
        // Deliberate fixed pause: checks that nothing is sent, so there is no condition to wait for.
        try? await Task.sleep(for: .milliseconds(300))
        #expect(writes == 0)
        #expect(transport.sent.isEmpty)
    }
}
