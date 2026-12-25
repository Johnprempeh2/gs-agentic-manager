import Foundation
import SwiftUI
import Testing
@testable import GSAM

/// Focus sessions: John's own threads with the lead inside a project.
@MainActor
@Suite struct FocusTests {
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
            #"{"id":"pr1","urlKey":null,"name":"Innovation Day","description":null,"status":"in_progress","leadAgentId":"ag2","targetDate":null,"color":null,"taskCount":3,"doneTaskCount":0,"archivedAt":null,"updatedAt":null}"#.utf8))
        return WSLink(company: company, item: project)
    }

    /// Ridge is listed first, but Everest is the lead by role (`ceo`).
    static let agents = """
    [{"id":"ag3","name":"Ridge","title":"Ops","role":"engineer","status":"idle","reportsTo":"ag1"},
     {"id":"ag1","name":"Everest","title":"Lead","role":"ceo","status":"idle","reportsTo":null}]
    """

    static func task(_ id: String, parent: String? = nil, by user: String? = nil, origin: String? = nil, status: String = "todo",
                     age: TimeInterval = 0, unread: Bool = false, running: Bool = false) -> String {
        func q(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        let at = Date(timeIntervalSince1970: 1_800_000_000 - age).formatted(.iso8601)
        return """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"Task \(id)","description":null,"status":"\(status)",
         "assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":\(running ? "\"r1\"" : "null"),"updatedAt":"\(at)","lastActivityAt":"\(at)",
         "isUnreadForMe":\(unread),"projectId":"pr1","parentId":\(q(parent)),"createdByUserId":\(q(user)),"originKind":\(q(origin))}
        """
    }

    static func tasks(_ items: [String]) -> [TaskItem] {
        try! GSAMClient.decoder.decode([TaskItem].self, from: Data(("[" + items.joined(separator: ",") + "]").utf8))
    }

    func body(_ request: URLRequest?) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: request?.httpBody ?? Data()) as? [String: Any]) ?? [:]
    }

    func requests(_ method: String, _ path: String) -> [URLRequest] {
        transport.sent.filter { $0.httpMethod == method && $0.url?.path() == path }
    }

    // MARK: Creating

    @Test func startingASessionMakesTheTaskForTheLeadThenSendsJohnsWords() async throws {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("POST /api/companies/c1/issues", json: #"{"id":"s9","identifier":"GRE-9","title":"Draft the follow-up email"}"#)
        transport.on("POST /api/issues/s9/comments", json: #"{"id":"m1","issueId":"s9","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"x","createdAt":"2026-12-19T10:00:00Z","deletedAt":null}"#)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        let model = ProjectModel(link: link, session: session, onSessionEnded: {})
        await model.load()

        let words = "Draft the follow-up email\nto every attendee, warm and short."
        let route = try #require(await model.startSession(words))

        let create = try #require(requests("POST", "/api/companies/c1/issues").first)
        #expect(body(create)["projectId"] as? String == "pr1")
        #expect(body(create)["assigneeAgentId"] as? String == "ag1")
        #expect(body(create)["title"] as? String == "Draft the follow-up email")
        let comment = try #require(requests("POST", "/api/issues/s9/comments").first)
        #expect(body(comment)["body"] as? String == words)
        let order = transport.sent.map { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")" }
        #expect(order.firstIndex(of: "POST /api/companies/c1/issues")! < order.firstIndex(of: "POST /api/issues/s9/comments")!)
        #expect(route.session.id == "s9")
        #expect(route.leadId == "ag1")
        #expect(route.draft.isEmpty)
        #expect(model.sessions.first?.id == "s9")
    }

    @Test func aFirstMessageThatFailsOpensTheSessionWithTheWordsBack() async throws {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("POST /api/companies/c1/issues", json: #"{"id":"s9","identifier":"GRE-9","title":"Ship it"}"#)
        transport.on("POST /api/issues/s9/comments", json: #"{"error":"nope"}"#, status: 500)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        let model = ProjectModel(link: link, session: session, onSessionEnded: {})
        await model.load()
        let route = try #require(await model.startSession("Ship it"))
        #expect(route.draft == "Ship it")
    }

    @Test func titlesComeFromTheFirstLineAtMost80Characters() {
        #expect(ProjectFocus.title(from: "  Plan the demo  \nmore") == "Plan the demo")
        let long = String(repeating: "word ", count: 30)
        let title = ProjectFocus.title(from: long)
        #expect(title.count <= 80)
        #expect(title.hasSuffix("…"))
    }

    // MARK: Listing

    @Test func sessionsAreJohnsOwnTopLevelTasksOpenFirstNewestFirst() {
        let all = Self.tasks([
            Self.task("old", by: "u1", age: 9_000),
            Self.task("new", by: "u1", age: 10, unread: true, running: true),
            Self.task("done", by: "u1", status: "done", age: 1),
            Self.task("sub", parent: "new", by: "u1"),
            Self.task("agent"),
            Self.task("routine", by: "u1", origin: "routine_execution"),
            Self.task("someoneElse", by: "u2"),
            Self.task("first", by: "u1", origin: "onboarding_first_task", age: 5),
        ])
        let sessions = ProjectFocus.ordered(all.filter { ProjectFocus.isSession($0, me: "u1") }.map { FocusSession(task: $0) })
        #expect(sessions.map(\.id) == ["first", "new", "old", "done"])
        #expect(sessions[1].isUnread)
        #expect(sessions[1].isWorking)
        #expect(!sessions[2].isUnread)
    }

    @Test func aNewerMessageMovesASessionUpAndPreviewsReadPlain() {
        let all = Self.tasks([Self.task("a", by: "u1", age: 100), Self.task("b", by: "u1", age: 50)])
        var a = FocusSession(task: all[0])
        a.lastMessageAt = Date(timeIntervalSince1970: 1_800_000_000)
        a.lastMessage = "Done: **v3** is attached"
        let b = FocusSession(task: all[1])
        #expect(ProjectFocus.ordered([b, a]).map(\.id) == ["a", "b"])
        #expect(a.preview == "Done: v3 is attached")
        a.lastMessageFromMe = true
        #expect(a.preview?.hasPrefix("You: ") == true)
    }

    @Test func theBackgroundIsEverythingButSessionsAndCountsOpenOnly() {
        let all = Self.tasks([
            Self.task("s1", by: "u1"), Self.task("sub", parent: "s1"), Self.task("bg1", status: "in_progress"),
            Self.task("bg2", status: "done"), Self.task("bg3", status: "blocked"),
        ])
        #expect(ProjectFocus.background(all, me: "u1").map(\.id) == ["sub", "bg1", "bg2", "bg3"])
        #expect(ProjectFocus.backgroundCount(all, me: "u1") == 3)
    }

    /// Nothing about the background shows until John opens it: the page's
    /// rows hold only sessions, and the folded section is the only way in.
    @Test func theProjectPageKeepsBackgroundTasksOutOfTheSessions() async {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + [Self.task("s1", by: "u1"), Self.task("bg1"), Self.task("bg2", parent: "s1")].joined(separator: ",") + "]")
        transport.on("decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        transport.on("/comments", json: "[]")
        transport.on("/work-products", json: "[]")
        transport.on("/documents", json: "[]")
        transport.on("/attachments", json: "[]")
        let model = ProjectModel(link: link, session: session, onSessionEnded: {})
        await model.load()
        #expect(model.sessions.map(\.id) == ["s1"])
        #expect(Set(model.backgroundRows.map(\.id)) == ["bg1", "bg2"])
        #expect(model.backgroundCount == 2)
    }

    // MARK: Deliverables

    @Test func aSessionsDeliverablesComeFromItAndEverySubTask() async {
        transport.on("GET /api/issues/s1/attachments", json: #"[{"id":"f1","contentType":"application/pdf","byteSize":1,"originalFilename":"deck.pdf","contentPath":"/api/attachments/f1/content","createdAt":"2026-12-19T10:00:00Z"}]"#)
        transport.on("GET /api/issues/a/attachments", json: #"[{"id":"f2","contentType":"image/png","byteSize":1,"originalFilename":"shot.png","contentPath":"/api/attachments/f2/content","createdAt":"2026-12-19T11:00:00Z"}]"#)
        transport.on("GET /api/issues/b/attachments", json: #"[{"id":"f3","contentType":"text/plain","byteSize":1,"originalFilename":"notes.txt","contentPath":"/api/attachments/f3/content","createdAt":"2026-12-19T09:00:00Z"}]"#)
        transport.on("/work-products", json: "[]")
        transport.on("/documents", json: "[]")
        transport.on("/attachments", json: "[]")
        let all = Self.tasks([Self.task("s1", by: "u1"), Self.task("a", parent: "s1"), Self.task("b", parent: "a"), Self.task("x")])
        let route = FocusRoute(project: link, session: all[0], leadId: "ag1", leadAvatar: nil, names: [:], tasks: all)
        let model = FocusSessionModel(route: route, session: session, onSessionEnded: {})
        await model.loadDeliverables()
        #expect(model.deliverables.map(\.item.title) == ["shot.png", "deck.pdf", "notes.txt"])
        #expect(!transport.sent.contains { $0.url?.path().contains("/issues/x/") == true })
        #expect(route.scope == ["s1", "a", "b"])
    }

    // MARK: The tasks it set off

    @Test func aSessionSaysHowFarItsTasksHaveCome() {
        let names = ["ag1": "Everest"]
        func line(_ tasks: [String]) -> SessionProgress? { SessionProgress(Self.tasks(tasks)) { names[$0] } }
        #expect(line([]) == nil)
        #expect(line([Self.task("a", status: "cancelled")]) == nil)
        let some = line([Self.task("a", status: "done"), Self.task("b", status: "todo"), Self.task("c", status: "cancelled")])
        #expect(some?.count == "1 of 2 done")
        #expect(some?.now.hasPrefix("Next: ") == true)
        #expect(line([Self.task("a", status: "todo"), Self.task("b", status: "blocked")])?.now.hasSuffix("is blocked") == true)
        #expect(line([Self.task("a", status: "done")])?.isAllDone == true)

        // The session counts as being worked on while one of its tasks is.
        let on = line([Self.task("a", status: "in_progress", running: true)])
        #expect(on?.now.hasPrefix("Everest is on ") == true)
        var row = FocusSession(task: Self.tasks([Self.task("s1", by: "u1")])[0])
        #expect(!row.isWorking)
        row.progress = on
        #expect(row.workingTask?.id == "a")
    }

    @Test func tasksMadeWhileASessionIsOpenJoinIt() async {
        transport.on("GET /api/companies/c1/agents", json: Self.agents)
        transport.on("GET /api/companies/c1/issues", .init(body: "[\(Self.task("a", parent: "s1")),\(Self.task("else"))]"),
                     .init(body: "[\(Self.task("a", parent: "s1")),\(Self.task("b", parent: "a"))]"))
        transport.on("GET /api/issues/b/attachments", json: #"[{"id":"f3","contentType":"text/plain","byteSize":1,"originalFilename":"notes.txt","contentPath":"/api/attachments/f3/content","createdAt":"2026-12-19T09:00:00Z"}]"#)
        transport.on("/work-products", json: "[]")
        transport.on("/documents", json: "[]")
        transport.on("/attachments", json: "[]")
        let all = Self.tasks([Self.task("s1", by: "u1"), Self.task("a", parent: "s1")])
        let model = FocusSessionModel(route: FocusRoute(project: link, session: all[0], leadId: "ag1", leadAvatar: nil, names: [:], tasks: all),
                                      session: session, onSessionEnded: {})
        await model.loadDeliverables()
        #expect(model.deliverables.isEmpty)
        #expect(model.scope == ["s1", "a"])

        // Nothing new: nothing loads again.
        await model.refreshWork()
        #expect(requests("GET", "/api/issues/a/attachments").count == 1)

        await model.refreshWork()
        #expect(model.scope == ["s1", "a", "b"])
        #expect(model.deliverables.map(\.item.title) == ["notes.txt"])
        #expect(requests("GET", "/api/issues/a/attachments").count == 1)
        #expect(requests("GET", "/api/companies/c1/issues").first?.url?.query()?.contains("descendantOf=s1") == true)

        // A new message may bring a file on the session itself.
        #expect(requests("GET", "/api/issues/s1/attachments").count == 1)
        await model.refreshWork(heard: true)
        #expect(requests("GET", "/api/issues/s1/attachments").count == 2)
        #expect(model.deliverables.count == 1)
    }

    // MARK: Decisions

    static func card(_ id: String, task: String) -> String {
        """
        {"id":"\(id)","kind":"approval","task":{"kind":"issue","id":"\(task)","title":"T","identifier":null,"status":"blocked","href":null},
         "title":"Card \(id)","decision":"d","why":{"text":"w","waitingSince":null},"recommendation":null,"questions":[],"reason":"r",
         "waiting":{"id":"ag1","name":"Everest"},"nextStep":"n","severity":"high","activityAt":"2026-12-19T10:00:00Z","actions":[],"atDesk":null}
        """
    }

    @Test func needsYouKeepsToTheProjectsTasks() throws {
        let cards = try GSAMClient.decoder.decode([DecisionCard].self, from: Data("[\(Self.card("in", task: "t1")),\(Self.card("out", task: "zz"))]".utf8))
        let decisions = cards.map { CompanyDecision(company: company, card: $0, agents: []) }
        #expect(ProjectFocus.decisions(decisions, company: "c1", taskIds: ["t1", "t2"]).map(\.card.id) == ["in"])
        // A session's chat shows its own cards, not every card its lead waits on.
        var chat = Conversation(id: "focus:t1", kind: .agent, company: company, name: "S", agentId: "ag1", issueId: "t1",
                                lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:])
        chat.scopeTaskIds = ["t1"]
        #expect(ChatActionsModel.belongs(decisions[0], to: chat))
        #expect(!ChatActionsModel.belongs(decisions[1], to: chat))
    }

    // MARK: Bring in

    @Test func bringingInAsASubTaskLinksItThenTellsTheLead() async throws {
        transport.on("PATCH /api/issues/x", json: "{}")
        transport.on("POST /api/issues/s1/comments", json: #"{"id":"m1","issueId":"s1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"x","createdAt":"2026-12-19T10:00:00Z","deletedAt":null}"#)
        let all = Self.tasks([Self.task("s1", by: "u1"), Self.task("x")])
        let model = FocusSessionModel(route: FocusRoute(project: link, session: all[0], leadId: "ag1", leadAvatar: nil, names: [:], tasks: all),
                                      session: session, onSessionEnded: {})
        #expect(model.candidates.map(\.id) == ["x"])
        #expect(await model.bringIn(all[1], as: .subtask))
        #expect(body(requests("PATCH", "/api/issues/x").first)["parentId"] as? String == "s1")
        let note = try #require(requests("POST", "/api/issues/s1/comments").first)
        #expect((body(note)["body"] as? String)?.contains("GRE-x") == true)
        let order = transport.sent.map { $0.httpMethod ?? "" }
        #expect(order == ["PATCH", "POST"])
    }

    @Test func bringingInAsABlockerKeepsWhatTheSessionWaitsOnAlready() async throws {
        transport.on("GET /api/issues/s1", json: #"{"id":"s1","blockedBy":[{"id":"b0","title":"Earlier"}]}"#)
        transport.on("PATCH /api/issues/s1", json: "{}")
        transport.on("POST /api/issues/s1/comments", json: #"{"id":"m1","issueId":"s1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"x","createdAt":"2026-12-19T10:00:00Z","deletedAt":null}"#)
        let all = Self.tasks([Self.task("s1", by: "u1"), Self.task("x")])
        try await session.client.bringIn(all[1], to: "s1", as: .blocker)
        #expect(body(requests("PATCH", "/api/issues/s1").first)["blockedByIssueIds"] as? [String] == ["b0", "x"])
        #expect(requests("POST", "/api/issues/s1/comments").count == 1)
    }

    // MARK: Hygiene

    @Test func buildingTheScreensWritesNothingAndCallsNoOne() async {
        let session = session
        let link = link
        let all = Self.tasks([Self.task("s1", by: "u1")])
        let route = FocusRoute(project: link, session: all[0], leadId: "ag1", leadAvatar: nil, names: [:], tasks: all, draft: "Draft")
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: UserDefaults.standard, queue: nil) { _ in
            if Thread.isMainThread { writes += 1 }
        }
        for _ in 0 ..< 5 {
            _ = ProjectView(link: link, session: session, onSessionEnded: {})
            _ = FocusSessionView(route: route, session: session, onSessionEnded: {})
            _ = FocusSessionModel(route: route, session: session, onSessionEnded: {})
        }
        NotificationCenter.default.removeObserver(watch)
        // Deliberate fixed pause: checks that nothing is sent, so there is no condition to wait for.
        try? await Task.sleep(for: .milliseconds(300))
        #expect(writes == 0)
        #expect(transport.sent.isEmpty)
    }
}
