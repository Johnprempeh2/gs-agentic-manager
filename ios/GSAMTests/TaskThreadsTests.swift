import Foundation
import Testing
@testable import GSAM

/// The Tasks list shows main tasks; the sub-tasks agents make fold into them.
@MainActor
@Suite struct TaskThreadsTests {
    let transport = FakeTransport()
    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static func task(_ id: String, _ title: String, parent: String? = nil, run: String? = nil, user: String? = nil, at minute: Int) -> String {
        let quote: (String?) -> String = { $0.map { "\"\($0)\"" } ?? "null" }
        return """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title)","description":null,"status":"in_progress",
         "priority":"medium","assigneeAgentId":\(user == nil ? "\"ag2\"" : "null"),"assigneeUserId":\(quote(user)),
         "executionRunId":\(quote(run)),"updatedAt":"2026-12-15T10:\(String(format: "%02d", minute)):00.000Z","lastActivityAt":null,
         "isUnreadForMe":false,"parentId":\(quote(parent))}
        """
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
