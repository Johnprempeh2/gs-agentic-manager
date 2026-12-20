import Foundation
import Testing
@testable import GSAM

/// The Tasks list shows main tasks; the sub-tasks agents make fold into them.
@MainActor
@Suite struct TaskThreadsTests {
    let transport = FakeTransport()
    var session: Session { Self.session(transport) }

    static func session(_ transport: FakeTransport) -> Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static func task(_ id: String, _ title: String, parent: String? = nil, run: String? = nil, user: String? = nil, unread: Bool = false, at minute: Int) -> String {
        let quote: (String?) -> String = { $0.map { "\"\($0)\"" } ?? "null" }
        return """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title)","description":null,"status":"in_progress",
         "priority":"medium","assigneeAgentId":\(user == nil ? "\"ag2\"" : "null"),"assigneeUserId":\(quote(user)),
         "executionRunId":\(quote(run)),"updatedAt":"2026-12-15T10:\(String(format: "%02d", minute)):00.000Z","lastActivityAt":null,
         "isUnreadForMe":\(unread),"parentId":\(quote(parent))}
        """
    }

    static func date(minute: Int) -> Date {
        ISO8601DateFormatter().date(from: "2026-12-15T10:\(String(format: "%02d", minute)):00Z")!
    }

    /// Main "Launch" with a child, a grandchild (working) and a working child;
    /// "Orphan" whose parent is not loaded; "Solo" with none.
    static let tree = "[" + [
        task("1", "Launch", at: 10),
        task("2", "Draft copy", parent: "1", run: "r2", at: 9),
        task("3", "Proof copy", parent: "2", run: "r3", at: 8),
        task("4", "Book room", parent: "1", at: 7),
        task("5", "Orphan", parent: "gone", at: 6),
        task("6", "Solo", at: 5),
        task("7", "My review", parent: "1", user: "u1", at: 4),
    ].joined(separator: ",") + "]"

    private func loaded(_ filter: TasksModel.Filter = .active, defaults: UserDefaults = .fresh) async -> TasksModel {
        transport.on("/agents", json: TasksTests.agents)
        transport.on("/issues", json: Self.tree)
        let model = TasksModel(session: session, defaults: defaults)
        model.filter = filter
        await model.load()
        return model
    }

    @Test func showsMainTasksAndOrphansAndRollsSubtasksIntoTheirNearestShownAncestor() async {
        let model = await loaded()

        #expect(model.visible.map(\.task.title) == ["Launch", "Orphan", "Solo"])
        // Child, grandchild, child and your own sub-task: all under Launch.
        #expect(model.subtasks["1"] == TasksModel.Subtasks(count: 4, working: 2))
        #expect(model.subtasks["5"] == nil && model.subtasks["6"] == nil)
        #expect(TaskRowView.summary(model.subtasks["1"]!) == "4 sub-tasks · 2 working")
        #expect(TaskRowView.summary(.init(count: 1, working: 0)) == "1 sub-task")
    }

    @Test func showSubtasksListsEveryRowWithNoSummaryAndIsRemembered() async {
        let defaults = UserDefaults.fresh
        let model = await loaded(defaults: defaults)

        model.showsSubtasks = true

        #expect(model.visible.count == 7)
        #expect(model.subtasks.isEmpty)
        #expect(TasksModel(session: session, defaults: defaults).showsSubtasks)
    }

    @Test func searchFindsSubtasks() async {
        let model = await loaded()

        model.search = "proof"

        #expect(model.visible.map(\.task.title) == ["Proof copy"])
    }

    @Test func mineKeepsYourOwnSubtasks() async {
        let model = await loaded(.mine)

        #expect(model.visible.map(\.task.title) == ["Launch", "Orphan", "Solo", "My review"])
        #expect(model.subtasks["1"] == TasksModel.Subtasks(count: 3, working: 2))
    }

    @Test func theBoardKeepsEveryRow() async {
        let model = await loaded()

        model.layout = .board

        #expect(model.visible.count == 7)
    }

    @Test func makingTheModelWritesNoSettings() {
        let defaults = UserDefaults.fresh
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { _ = TasksModel(session: session, defaults: defaults) }
        #expect(writes == 0)
        defaults.set(true, forKey: TasksModel.showsSubtasksKey)
        writes = 0
        for _ in 0 ..< 3 { #expect(TasksModel(session: session, defaults: defaults).showsSubtasks) }
        #expect(writes == 0)
    }
}

/// Updates threads the same way: a sub-task's news shows on its main task.
@MainActor
@Suite struct UpdateThreadsTests {
    let transport = FakeTransport()
    var session: Session { TaskThreadsTests.session(transport) }

    /// "Launch" (read) with an unread child and a read grandchild, both newer;
    /// "Orphan" whose parent is not loaded; "Solo" with none.
    static let tree = "[" + [
        TaskThreadsTests.task("1", "Launch", at: 10),
        TaskThreadsTests.task("2", "Draft copy", parent: "1", unread: true, at: 30),
        TaskThreadsTests.task("3", "Proof copy", parent: "2", at: 20),
        TaskThreadsTests.task("5", "Orphan", parent: "gone", at: 15),
        TaskThreadsTests.task("6", "Solo", at: 25),
    ].joined(separator: ",") + "]"

    private func loaded(_ filter: InboxModel.Filter = .mine, defaults: UserDefaults = .fresh) async -> InboxModel {
        transport.on("/read", json: "{}")
        transport.on("/inbox-archive", json: "{}")
        transport.on("/agents", json: "[]")
        transport.on("GET /api/companies/c1/issues", json: Self.tree)
        let model = InboxModel(session: session, defaults: defaults)
        model.filter = filter
        await model.load()
        return model
    }

    @Test func subtaskNewsShowsOnTheMainTaskWhichSortsByTheNewestAndReadsUnread() async throws {
        let model = await loaded()

        #expect(model.threads.rows.map(\.task.title) == ["Launch", "Solo", "Orphan"])
        #expect(model.threads.folded["1"]?.map(\.id) == ["2", "3"])
        let launch = try #require(model.threads.rows.first)
        #expect(launch.task.isUnreadForMe == true)
        #expect(launch.task.activityAt == TaskThreadsTests.date(minute: 30))
        #expect(model.unreadCount == 1)
        #expect(InboxModel.summary(2) == "Updates in 2 sub-tasks")
        #expect(InboxModel.summary(1) == "Updates in 1 sub-task")
    }

    @Test func unreadShowsTheMainTaskWhenOnlyASubtaskIsUnread() async {
        let model = await loaded(.unread)

        #expect(model.threads.rows.map(\.task.title) == ["Launch"])
        // The unread list, and the rest for the main tasks.
        let queries = transport.sent.filter { $0.url?.path() == "/api/companies/c1/issues" }.compactMap { $0.url?.query() }
        #expect(queries.count == 2)
        #expect(queries.filter { $0.contains("unreadForUserId=me") }.count == 1)
    }

    @Test func readingTheMainRowReadsItsSubtasksAndUnreadThenDropsIt() async throws {
        let model = await loaded(.unread)

        let launch = try #require(model.threads.rows.first)
        await model.setRead(true, launch)

        #expect(model.threads.rows.isEmpty)
        let read = transport.sent.filter { $0.httpMethod == "POST" && $0.url?.path().hasSuffix("/read") == true }.compactMap { $0.url?.path() }
        #expect(read == ["/api/issues/1/read", "/api/issues/2/read"])
    }

    @Test func archivingTheMainRowArchivesItsThreadAndUndoBringsItAllBack() async throws {
        let model = await loaded()

        let launch = try #require(model.threads.rows.first)
        await model.archive(launch)

        func paths(_ method: String) -> [String] {
            transport.sent.filter { $0.httpMethod == method && $0.url?.path().hasSuffix("/inbox-archive") == true }.compactMap { $0.url?.path() }
        }
        #expect(paths("POST") == ["/api/issues/1/inbox-archive", "/api/issues/2/inbox-archive", "/api/issues/3/inbox-archive"])
        // No stray sub-task rows.
        #expect(model.threads.rows.map(\.task.title) == ["Solo", "Orphan"])
        #expect(model.lastArchived?.id == "1")

        await model.undoArchive()

        #expect(model.threads.rows.map(\.task.title) == ["Launch", "Solo", "Orphan"])
        #expect(model.threads.folded["1"]?.map(\.id) == ["2", "3"])
        #expect(paths("DELETE") == ["/api/issues/1/inbox-archive", "/api/issues/2/inbox-archive", "/api/issues/3/inbox-archive"])
        #expect(model.lastArchived == nil)
    }

    @Test func showSubtasksListsEveryRow() async {
        let defaults = UserDefaults.fresh
        defaults.set(true, forKey: TasksModel.showsSubtasksKey)
        let model = await loaded(defaults: defaults)

        #expect(model.showsSubtasks)
        #expect(model.threads.rows.map(\.task.title) == ["Draft copy", "Solo", "Proof copy", "Orphan", "Launch"])
        #expect(model.threads.folded.isEmpty)
        model.showsSubtasks = false
        #expect(model.threads.rows.count == 3)
    }

    @Test func showSubtasksWithUnreadListsOnlyUnreadRows() async {
        let defaults = UserDefaults.fresh
        defaults.set(true, forKey: TasksModel.showsSubtasksKey)
        let model = await loaded(.unread, defaults: defaults)

        #expect(model.threads.rows.map(\.task.title) == ["Draft copy"])
    }

    @Test func makingTheModelWritesNoSettings() {
        let defaults = UserDefaults.fresh
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { _ = InboxModel(session: session, defaults: defaults) }
        defaults.set(true, forKey: TasksModel.showsSubtasksKey)
        writes = 0
        for _ in 0 ..< 3 {
            let model = InboxModel(session: session, defaults: defaults)
            #expect(model.showsSubtasks)
            model.showsSubtasks = false
        }
        #expect(writes == 0)
        #expect(defaults.bool(forKey: TasksModel.showsSubtasksKey))
    }
}
