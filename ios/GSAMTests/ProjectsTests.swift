import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ProjectsTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    private func node(_ id: String, _ status: String = "todo", parent: String? = nil, blockedBy: [String] = [], key: Bool = false) -> TaskTreeNodeDTO {
        TaskTreeNodeDTO(id: id, identifier: "GRE-\(id)", title: id, status: status, parentId: parent, blockedByIds: blockedBy, isKeyTask: key)
    }

    /// Innovation Day in small: four branches, a blocker chain under b3.
    private var sample: TaskTreePayload {
        TaskTreePayload(keyTaskIds: ["b3", "b1"], nodes: [
            node("b1", "in_progress"), node("b1a", "done", parent: "b1"), node("b1b", parent: "b1"),
            node("b2", "in_progress"), node("b2a", "in_review", parent: "b2"), node("b2a1", "in_progress", parent: "b2a"), node("b2a2", "in_progress", parent: "b2a"),
            node("b3", "blocked", blockedBy: ["b3a"]), node("b3a", "blocked", parent: "b3", blockedBy: ["b3b"]), node("b3b", "blocked", parent: "b3"),
            node("b3c", "done", parent: "b3"),
            node("b4", "cancelled"),
        ])
    }

    // MARK: Tree

    @Test func buildsTreeFromParentsWithKeyTasksFirst() {
        let map = TaskMap.build(sample, project: ("pr1", "Innovation Day"))
        #expect(map.isProjectRoot)
        #expect(map.rootId == "project:pr1")
        #expect(map.nodes[map.rootId]?.title == "Innovation Day")
        #expect(map.children[map.rootId] == ["b3", "b1", "b2", "b4"])
        #expect(map.children["b2a"] == ["b2a1", "b2a2"])
        #expect(map.children["b3"] == ["b3a", "b3b", "b3c"])
        #expect(map.depth(of: "b2a1") == 3)
        #expect(Set(map.preorder).count == map.nodes.count)
    }

    @Test func taskTreeRootsAtItsTaskAndAdoptsOrphans() {
        let payload = TaskTreePayload(rootId: "r", nodes: [node("r", parent: "outside"), node("c", parent: "r"), node("x", parent: "gone")])
        let map = TaskMap.build(payload)
        #expect(!map.isProjectRoot)
        #expect(map.rootId == "r")
        #expect(map.children["r"] == ["x", "c"] || map.children["r"] == ["c", "x"])
        #expect(map.preorder.count == 3)
    }

    @Test func loopsInParentsAndBlockersNeverHang() {
        let payload = TaskTreePayload(nodes: [
            node("a", "blocked", parent: "b", blockedBy: ["b"]),
            node("b", "blocked", parent: "a", blockedBy: ["a"]),
            node("c", parent: "c"),
            node("a", "done"),
        ])
        let map = TaskMap.build(payload, project: ("p", "P"))
        let order = map.preorder
        #expect(order.count == 4)
        #expect(Set(order).count == 4)
        let path = map.criticalPath
        #expect(Set(path).count == path.count)
        #expect(path.count <= 3)
        let layout = TaskMapLayout.make(root: map.rootId, children: map.children)
        #expect(layout.frames.count == 4)
    }

    // MARK: Critical path

    @Test func criticalPathFollowsTheBlockerChain() {
        let map = TaskMap.build(sample, project: ("pr1", "Innovation Day"))
        #expect(map.criticalPath == ["project:pr1", "b3", "b3a", "b3b"])
        let hold = map.holdUp
        #expect(hold == TaskMap.HoldUp(blockedId: "b3", holderId: "b3b", isOutside: false))
    }

    @Test func criticalPathTakesTheDeepestOpenBranchWhenNothingIsBlocked() {
        var payload = sample
        payload.nodes.removeAll { $0.id.hasPrefix("b3") }
        let map = TaskMap.build(payload, project: ("pr1", "P"))
        #expect(map.criticalPath == ["project:pr1", "b2", "b2a", "b2a1"])
        #expect(map.holdUp == nil)
    }

    @Test func holdUpNamesAnOutsideBlockerAndWhoMustAct() {
        var end = node("b", "blocked", blockedBy: ["ext"])
        end.unblockOwner = .string("board")
        end.unblockAction = "Approve it"
        var payload = TaskTreePayload(rootId: "a", nodes: [node("a", "blocked", blockedBy: ["b"]), end])
        payload.externalBlockers = [TaskTreeNodeDTO(id: "ext", identifier: "GRE-9", title: "Elsewhere", status: "in_progress", assigneeAgentId: "ag1")]
        let map = TaskMap.build(payload)
        #expect(map.criticalPath == ["a", "b"])
        #expect(map.holdUp == TaskMap.HoldUp(blockedId: "a", holderId: "ext", isOutside: true))
        #expect(map.waitingOn("ext", agentNames: ["ag1": "Everest"], me: "u1") == "Everest")
        #expect(map.waitingOn("b", agentNames: [:], me: "u1") == "you")
    }

    // MARK: Progress and finished work

    @Test func progressCountsTasksNotTheProjectAndSkipsCancelled() {
        let progress = TaskMap.build(sample, project: ("pr1", "P")).progress
        #expect(progress == TaskMap.Progress(done: 2, active: 5, blocked: 3, notStarted: 1))
        #expect(progress.total == 11)
    }

    @Test func hidingFinishedWorkKeepsFinishedCardsThatHoldOpenWork() {
        var payload = sample
        payload.nodes.append(node("b4a", "todo", parent: "b4"))
        let map = TaskMap.build(payload, project: ("pr1", "P"))
        let visible = map.visibleChildren(showFinished: false)
        #expect(visible.children["b1"] == ["b1b"])
        #expect(visible.hidden["b1"] == 1)
        #expect(visible.children["b3"] == ["b3a", "b3b"])
        #expect(visible.children[map.rootId]?.contains("b4") == true)
        #expect(map.visibleChildren(showFinished: true).children == map.children)
    }

    // MARK: Health

    @Test func healthFromDatesProgressAndBlockedWork() throws {
        let now = try #require(WSDay.date("2027-01-10"))
        func project(_ status: String, due: String?, done: Int, of total: Int, created: String = "2026-12-01") -> WSProject {
            let target = due.map { #""targetDate":"\#($0)","# } ?? ""
            return try! GSAMClient.decoder.decode(WSProject.self, from: Data(
                #"{"id":"p","name":"P","status":"\#(status)",\#(target)"taskCount":\#(total),"doneTaskCount":\#(done),"createdAt":"\#(created)T00:00:00.000Z"}"#.utf8))
        }
        #expect(ProjectHealth.of(project("in_progress", due: "2027-01-05", done: 5, of: 10), blocked: 0, now: now) == .late(days: 5))
        #expect(ProjectHealth.of(project("in_progress", due: "2027-03-01", done: 5, of: 10), blocked: 0, now: now) == .onTrack)
        #expect(ProjectHealth.of(project("in_progress", due: "2027-03-01", done: 5, of: 10), blocked: 2, now: now) == .atRisk)
        #expect(ProjectHealth.of(project("in_progress", due: "2027-01-12", done: 1, of: 10), blocked: 0, now: now) == .atRisk)
        #expect(ProjectHealth.of(project("completed", due: "2027-01-05", done: 10, of: 10), blocked: 0, now: now) == .done)
        #expect(ProjectHealth.of(project("cancelled", due: nil, done: 0, of: 0), blocked: 0, now: now) == nil)
    }

    // MARK: Deliverables

    @Test func upcomingDeliverablesSoonestDueFirstThenNewest() {
        func task(_ id: String, due: String?, status: String = "in_progress") -> TaskItem {
            var task = TaskItem.stub(id: id, companyId: "c1", identifier: nil, title: id, status: status)
            task.dueDate = due
            return task
        }
        func file(_ id: String, ago: TimeInterval) -> TaskDeliverable {
            TaskDeliverable(TaskAttachment(id: id, contentType: "application/pdf", byteSize: 1, originalFilename: "\(id).pdf",
                                           contentPath: "/api/attachments/\(id)/content", createdByAgentId: nil, createdByUserId: nil,
                                           createdAt: Date(timeIntervalSince1970: 1_000_000 - ago)))
        }
        let late = task("late", due: "2027-02-01")
        let soon = task("soon", due: "2027-01-05")
        let none = task("none", due: nil)
        let entries = [
            UpcomingDeliverable(task: none, item: file("n1", ago: 1)),
            UpcomingDeliverable(task: late, item: file("l1", ago: 5)),
            UpcomingDeliverable(task: soon, item: file("s-old", ago: 50)),
            UpcomingDeliverable(task: soon, item: file("s-new", ago: 10)),
        ]
        #expect(ProjectDeliverables.order(entries).map(\.item.title) == ["s-new.pdf", "s-old.pdf", "l1.pdf", "n1.pdf"])

        let sources = ProjectDeliverables.sources([none, task("done", due: "2027-01-01", status: "done"), late, task("review", due: nil, status: "in_review"), soon], limit: 3)
        #expect(sources.map(\.id) == ["soon", "late", "review"])
    }

    // MARK: Pins

    @Test func taskPinsPersistPerCompany() {
        let defaults = UserDefaults.fresh
        let pins = TaskPins(defaults: defaults)
        pins.toggle("t1", in: "c1")
        pins.toggle("t2", in: "c1")
        pins.toggle("t9", in: "c2")
        #expect(pins.pinned(in: "c1") == ["t2", "t1"])
        let reopened = TaskPins(defaults: defaults)
        #expect(reopened.pinned(in: "c1") == ["t2", "t1"])
        #expect(reopened.isPinned("t9", in: "c2"))
        #expect(!reopened.isPinned("t9", in: "c1"))
        reopened.toggle("t2", in: "c1")
        #expect(TaskPins(defaults: defaults).pinned(in: "c1") == ["t1"])
    }

    @Test func listPinsFromStarsAndUnpinRevertsOnRefusal() async throws {
        transport.on("GET /api/companies/c1/projects", json: """
        [{"id":"pa","name":"Alpha","status":"in_progress","taskCount":3,"doneTaskCount":1},
         {"id":"pb","name":"Beta","status":"completed"},{"id":"pc","name":"Gone","status":"planned","archivedAt":"2026-01-01T00:00:00.000Z"}]
        """)
        transport.on("GET /api/companies/c1/issues", json: """
        [{"id":"t1","companyId":"c1","title":"One","status":"blocked","projectId":"pa","assigneeUserId":"u1","updatedAt":"2026-12-01T00:00:00.000Z"},
         {"id":"t2","companyId":"c1","title":"Two","status":"in_progress","projectId":"pa","assigneeAgentId":"ag1","dueDate":"2027-01-03","updatedAt":"2026-12-01T00:00:00.000Z"}]
        """)
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest"}]"#)
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredProjectIds":["pb"]}"#)
        transport.on("PUT /api/companies/c1/resource-memberships/me/projects/pa", Reply(status: 500, body: #"{"error":"nope"}"#))
        let model = ProjectsListModel(session: session)
        await model.load()

        #expect(model.cards.map(\.id) == ["pa", "pb"])
        let alpha = try #require(model.cards.first)
        #expect(alpha.blocked == 1)
        #expect(alpha.working.map(\.name) == ["Everest"])
        #expect(alpha.next?.title == "Two")
        #expect(alpha.isMine)
        #expect(model.pinned.isEmpty) // Beta is done: Active hides it.
        model.filter = .all
        #expect(model.pinned.map(\.id) == ["pb"])
        model.filter = .mine
        #expect(model.visible.map(\.id) == ["pa", "pb"])

        await model.toggleStar(alpha)
        #expect(model.cards.first?.isStarred == false)
        #expect(model.actionError != nil)
        #expect(transport.sent.contains { $0.httpMethod == "PUT" && String(decoding: $0.httpBody ?? Data(), as: UTF8.self).contains("true") })
    }

    // MARK: Layout

    @Test func layoutNeverOverlapsAndHoldsStill() {
        let map = TaskMap.build(sample, project: ("pr1", "P"))
        let layout = TaskMapLayout.make(root: map.rootId, children: map.children)
        #expect(layout.frames.count == map.nodes.count)
        let frames = Array(layout.frames.values)
        for i in frames.indices {
            for j in frames.indices where j > i {
                #expect(!frames[i].intersects(frames[j]))
            }
        }
        for frame in frames { #expect(CGRect(origin: .zero, size: layout.size).contains(frame)) }
        #expect(TaskMapLayout.make(root: map.rootId, children: map.children) == layout)
        // Leaves stack under b3; branches sit side by side under the root.
        #expect(layout.edges.contains(TaskMapLayout.Edge(from: "b3", to: "b3a", stacked: true)))
        #expect(layout.edges.contains(TaskMapLayout.Edge(from: map.rootId, to: "b3", stacked: false)))
        #expect(layout.frames[map.rootId]!.minY < layout.frames["b1"]!.minY)
    }

    /// Build 85: a project with many top tasks squeezed its cards into one
    /// unreadable row. Cards keep their size and gaps; the map wraps instead.
    @Test func aWideProjectWrapsAndNeverOverlaps() {
        var nodes = (1 ... 25).map { node("r\($0)") }
        nodes += (1 ... 30).map { node("s\($0)", parent: "r1") }            // 30 leaves: wrapped rows, not one tall column
        nodes += (1 ... 30).map { node("t\($0)", parent: "r2") }            // 30 branches: wrapped rows
        nodes += (1 ... 5).map { node("u\($0)", parent: "r3") }             // 5 leaves: a column
        nodes += (1 ... 30).map { node("t\($0)a", parent: "t\($0)") }
        let map = TaskMap.build(TaskTreePayload(nodes: nodes), project: ("pr1", "Wide"))
        let layout = TaskMapLayout.make(root: map.rootId, children: map.children)

        #expect(layout.frames.count == map.nodes.count)
        let frames = Array(layout.frames.values)
        for frame in frames {
            #expect(frame.size == TaskMapLayout.card)
            #expect(CGRect(origin: .zero, size: layout.size).contains(frame))
        }
        for i in frames.indices {
            for j in frames.indices where j > i {
                let a = frames[i], b = frames[j]
                let dx = max(b.minX - a.maxX, a.minX - b.maxX)
                let dy = max(b.minY - a.maxY, a.minY - b.maxY)
                #expect(dx >= TaskMapLayout.gapX - 0.001 || dy >= TaskMapLayout.stackGap - 0.001, "\(a) is too close to \(b)")
            }
        }
        // Grows down, not into a sliver: rows hold to the limit, plus a trunk per wrapped level.
        #expect(layout.size.width <= TaskMapLayout.maxRowWidth + TaskMapLayout.stackInset * 3)
        #expect(layout.size.height > layout.size.width)
        // A wrapped child's line bends round the rows above it; the first row's does not.
        let r1 = layout.edges.first { $0.from == map.rootId && $0.to == "r1" }
        let r25 = layout.edges.first { $0.from == map.rootId && $0.to == "r25" }
        #expect(r1?.via.isEmpty == true)
        #expect(r25?.via.count == 4)
        #expect(layout.edges.contains(TaskMapLayout.Edge(from: "r3", to: "u1", stacked: true)))
        #expect(!layout.edges.contains { $0.from == "r1" && $0.stacked })
        #expect(TaskMapLayout.make(root: map.rootId, children: map.children) == layout)
    }
}

private typealias Reply = FakeTransport.Reply
