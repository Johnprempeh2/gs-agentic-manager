import Foundation
import SwiftUI
import Testing
import WidgetKit
@testable import GSAM

/// The Projects widget: the snapshot the app writes, its words, its links,
/// what the widget shows without one, and a render of every size.
@MainActor
@Suite struct ProjectsWidgetTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    private func card(_ id: String, status: String = "in_progress", starred: Bool = false, working: Int = 0,
                      updated: String = "2026-12-01") -> ProjectCard {
        let company = try! GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        let project = try! GSAMClient.decoder.decode(WSProject.self, from: Data(
            #"{"id":"\#(id)","name":"P \#(id)","status":"\#(status)","taskCount":4,"doneTaskCount":1,"updatedAt":"\#(updated)T00:00:00.000Z"}"#.utf8))
        let agents = (0 ..< working).map { try! GSAMClient.decoder.decode(Agent.self, from: Data(#"{"id":"a\#($0)","name":"A\#($0)"}"#.utf8)) }
        return ProjectCard(company: company, project: project, working: agents, isStarred: starred)
    }

    // MARK: Snapshot

    @Test func picksPinsFirstThenTheBusiestLiveProjectsFourAtMost() {
        let cards = [
            card("quiet", updated: "2026-12-10"),
            card("pin1", starred: true),
            card("busy", working: 2),
            card("done", status: "completed", working: 3),
            card("pin2", status: "completed", starred: true),
            card("recent", updated: "2026-12-15"),
            card("old", updated: "2026-11-01"),
        ]
        #expect(ProjectsSnapshot.picks(cards).map(\.id) == ["pin1", "pin2", "busy", "recent"])
        // Nothing pinned: the busiest live ones.
        let unpinned = cards.filter { !$0.isStarred }
        #expect(ProjectsSnapshot.picks(unpinned).map(\.id) == ["busy", "recent", "quiet", "old"])
        #expect(ProjectsSnapshot.picks([]).isEmpty)
    }

    @Test func listLoadWritesTheSnapshotFromTheTreesWithNoTokenOrServer() async throws {
        transport.on("GET /api/companies/c1/projects", json: """
        [{"id":"pa","name":"Alpha","status":"in_progress","color":"#6366F1","taskCount":3,"doneTaskCount":1},
         {"id":"pb","name":"Beta","status":"planned","taskCount":2,"doneTaskCount":0}]
        """)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest"}]"#)
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredProjectIds":["pb"]}"#)
        transport.on("GET /api/projects/pb/tree", json: """
        {"keyTaskIds":[],"nodes":[
          {"id":"t1","identifier":"GRE-1","title":"Ship  the\\n deck","status":"blocked","blockedByIds":["t2"]},
          {"id":"t2","identifier":"GRE-2","title":"Write the copy","status":"in_progress","assigneeAgentId":"ag1"},
          {"id":"t3","identifier":"GRE-3","title":"Brief","status":"done"}]}
        """)
        // Alpha's tree fails: the list's counts, no blocker.
        transport.on("GET /api/projects/pa/tree", json: "{}", status: 500)
        let model = ProjectsListModel(session: session)
        var written: [ProjectsSnapshot] = []
        model.publishWidget = { written.append($0) }
        await model.load()
        await model.widgetJob?.value

        let snapshot = try #require(written.last)
        #expect(snapshot.projects.map(\.id) == ["pb", "pa"])
        let beta = snapshot.projects[0]
        #expect((beta.done, beta.total) == (1, 3))
        #expect(beta.blocker == .init(text: "Write the copy", taskId: "t2", waitingOn: "Everest"))
        let alpha = snapshot.projects[1]
        #expect((alpha.done, alpha.total, alpha.color) == (1, 3, "#6366F1"))
        #expect(alpha.blocker == nil)

        let json = String(decoding: try JSONEncoder().encode(snapshot), as: UTF8.self)
        #expect(!json.contains("board-token"))
        #expect(!json.contains(Fixtures.baseURL.host()!))
        #expect(!json.contains("http"))
    }

    // MARK: Blocker text

    @Test func blockerSaysWhoItWaitsOnInOneLine() {
        var waits = TaskTreeNodeDTO(id: "t1", identifier: "GRE-1", title: "Approve\n  the   venue contract", status: "blocked")
        waits.unblockOwner = .string("board")
        let map = TaskMap.build(TaskTreePayload(nodes: [waits]), project: ("p1", "Innovation Day"))
        let project = ProjectsSnapshot.Project.make(card("p1"), map: map, agentNames: [:], me: "u1")
        let blocker = try! #require(project.blocker)
        #expect(blocker.text == "Approve the venue contract")
        #expect(blocker.isYou)
        #expect(blocker.line == "Waiting on you: Approve the venue contract")
        #expect(blocker.url == URL(string: "gsam://open?href=/issues/t1"))
        #expect(DeepLink(url: blocker.url) == .open("/issues/t1"))

        #expect(ProjectsSnapshot.Blocker(text: "Fix the build", taskId: "t2", waitingOn: "Everest").line == "Waiting on Everest: Fix the build")
        #expect(ProjectsSnapshot.Blocker(text: "Fix the build", taskId: "t2").line == "Fix the build")
        #expect(LockText.oneLine(String(repeating: "word ", count: 40)).count == 80)
        #expect(LockText.oneLine(String(repeating: "word ", count: 40)).hasSuffix("…"))
        // Nothing blocked: no line.
        let calm = TaskMap.build(TaskTreePayload(nodes: [TaskTreeNodeDTO(id: "t1", identifier: nil, title: "T", status: "todo")]), project: ("p1", "P"))
        #expect(ProjectsSnapshot.Project.make(card("p1"), map: calm, agentNames: [:], me: "u1").blocker == nil)
    }

    // MARK: Links

    @Test func projectLinkParsesAndOpensThatProject() {
        let link = DeepLink(url: URL(string: "gsam://projects/p-1")!)
        #expect(link == .project("p-1"))
        #expect(DeepLink.project("p-1").url.absoluteString == "gsam://projects/p-1")
        #expect(DeepLink(url: DeepLink.project("p 1").url) == .project("p 1"))
        #expect(DeepLink(url: URL(string: "gsam://projects")!) == .projects)
        #expect(HomeView.route(link, from: .today) == .init(tab: .projects, projects: .projects))
        #expect(HomeView.route(.open("/issues/t1"), from: .calendar) == .init(tab: .calendar))
        #expect(AppLink(href: "/issues/t1") == .task(prefix: nil, id: "t1"))
    }

    @Test func projectsListOpensTheLinkedProjectOnceLoaded() async {
        transport.on("GET /api/companies/c1/projects", json: #"[{"id":"pa","name":"Alpha","status":"in_progress"}]"#)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("GET /api/companies/c1/agents", json: "[]")
        let router = NotificationRouter.shared
        router.openProjectId = "pa"
        defer { router.openProjectId = nil }
        let model = ProjectsListModel(session: session)
        model.publishWidget = { _ in }
        #expect(model.takeLinkedProject(router: router) == nil) // still loading
        #expect(router.openProjectId == "pa")
        await model.load()
        #expect(model.takeLinkedProject(router: router)?.item.id == "pa")
        #expect(router.openProjectId == nil)
        router.openProjectId = "gone"
        #expect(model.takeLinkedProject(router: router) == nil)
        #expect(router.openProjectId == nil)
    }

    // MARK: Without a snapshot

    @Test func widgetShowsSignedOutOrEmptyWithoutASnapshot() {
        #expect(ProjectsWidgetState.make(signedIn: false, snapshot: nil) == .signedOut)
        #expect(ProjectsWidgetState.make(signedIn: false, snapshot: .sample) == .signedOut)
        #expect(ProjectsWidgetState.make(signedIn: true, snapshot: nil) == .empty)
        #expect(ProjectsWidgetState.make(signedIn: true, snapshot: ProjectsSnapshot(projects: [])) == .empty)
        var many = ProjectsSnapshot.sample
        many.projects += many.projects
        #expect(ProjectsWidgetState.make(signedIn: true, snapshot: many) == .projects(Array(many.projects.prefix(4))))
    }

    // MARK: Render

    /// Every size, light and dark. Saved as PNGs when GSAM_WIDGET_RENDER_DIR is set
    /// (pass TEST_RUNNER_GSAM_WIDGET_RENDER_DIR to xcodebuild).
    @Test func rendersEverySize() throws {
        let folder = ProcessInfo.processInfo.environment["GSAM_WIDGET_RENDER_DIR"].map { URL(fileURLWithPath: $0) }
        let all = ProjectsWidgetState.projects(ProjectsSnapshot.sample.projects)
        let shots: [(String, WidgetFamily, CGSize, ProjectsWidgetState, Bool)] = [
            ("small", .systemSmall, CGSize(width: 170, height: 170), all, false),
            ("medium", .systemMedium, CGSize(width: 364, height: 170), all, false),
            ("medium-one", .systemMedium, CGSize(width: 364, height: 170), .projects(Array(ProjectsSnapshot.sample.projects.prefix(1))), false),
            ("large", .systemLarge, CGSize(width: 364, height: 382), all, false),
            ("circular", .accessoryCircular, CGSize(width: 76, height: 76), all, false),
            ("rectangular", .accessoryRectangular, CGSize(width: 172, height: 76), all, false),
            ("rectangular-locked", .accessoryRectangular, CGSize(width: 172, height: 76), all, true),
            ("small-empty", .systemSmall, CGSize(width: 170, height: 170), .empty, false),
            ("small-signedout", .systemSmall, CGSize(width: 170, height: 170), .signedOut, false),
        ]
        for scheme in [ColorScheme.light, .dark] {
            for (name, family, size, state, locked) in shots {
                let accessory = family == .accessoryCircular || family == .accessoryRectangular
                let view = ProjectsWidgetView(entry: ProjectsEntry(date: .now, state: state), family: family)
                    .redacted(reason: locked ? .privacy : [])
                    .padding(accessory ? 0 : 16)
                    .frame(width: size.width, height: size.height)
                    .background { if accessory { Color(white: scheme == .dark ? 0.12 : 0.55) } else { WidgetBackground() } }
                    .clipShape(RoundedRectangle(cornerRadius: accessory ? 8 : 22, style: .continuous))
                    .padding(12)
                    .background(Color(white: scheme == .dark ? 0 : 0.97))
                    .environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 3
                let png = try #require(renderer.uiImage?.pngData())
                if let folder {
                    try png.write(to: folder.appending(path: "projwidget-\(name)-\(scheme == .dark ? "dark" : "light").png"))
                }
            }
        }
    }
}
