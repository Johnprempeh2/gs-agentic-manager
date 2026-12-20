import Foundation
import Testing
@testable import GSAM

/// Desk: the Decisions tab renamed, with each card's project, project chips
/// (pinned first) and the newest deliverables (John, 19 Dec 2026).
@MainActor
@Suite struct DeskTests {
    let transport = FakeTransport()

    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")]
        )
    }

    static let innovation = DeskProject(id: "pr1", name: "Innovation Day", color: "#10B981")
    static let app = DeskProject(id: "pr2", name: "GSAM iPhone app", color: "#6366F1")
    static let web = DeskProject(id: "pr4", name: "Website refresh", color: "#8B5CF6")
    static let projects = [innovation.id: innovation, app.id: app, web.id: web]

    /// A card; `project` goes on its attention row, `task` is its task id.
    static func card(_ id: String, task: String? = nil, project: String? = nil) throws -> DecisionCard {
        let taskJSON = task.map { #"{"kind":"issue","id":"\#($0)","title":"T","identifier":null,"status":"todo","href":null}"# } ?? "null"
        let items = project.map { #"[{"sourceKind":"approval","subject":{"id":"s","metadata":null},"relatedIssue":null,"project":\#($0)}]"# } ?? "[]"
        let json = """
        {"id":"\(id)","kind":"approval","task":\(taskJSON),"title":"T \(id)","decision":"D","why":{"text":"W","waitingSince":null},
         "recommendation":null,"questions":[],"reason":"r","waiting":null,"nextStep":"n","severity":"medium",
         "activityAt":"2026-12-19T09:00:00.000Z","actions":[],"atDesk":null,"items":\(items)}
        """
        return try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    // MARK: The tab

    @Test func theTabIsCalledDesk() {
        #expect(HomeView.Tab.needsYou.title == "Desk")
        #expect(HomeView.route(.decisions, from: .today).tab == .needsYou)
        #expect(HomeView.route(.decision("task:i1"), from: .messages).tab == .needsYou)
    }

    // MARK: Project per card

    @Test func aCardsProjectComesFromItsRowsThenItsTask() throws {
        // The row names it, with its colour.
        let named = try Self.card("a", project: ##"{"id":"pr2","name":"GSAM iPhone app","urlKey":"x","color":"#6366F1","icon":null}"##)
        #expect(DeskFilter.project(for: named, taskProjects: [:], projects: [:]) == Self.app)
        // A row with no colour takes the projects list's.
        let plain = try Self.card("b", project: #"{"id":"pr1","name":"Innovation Day","urlKey":"x","color":null,"icon":null}"#)
        #expect(DeskFilter.project(for: plain, taskProjects: [:], projects: Self.projects)?.color == "#10B981")
        // No row project: the task's, from tasks already loaded.
        let viaTask = try Self.card("c", task: "i7")
        #expect(DeskFilter.project(for: viaTask, taskProjects: ["i7": "pr4"], projects: Self.projects) == Self.web)
        // Neither: no project.
        #expect(DeskFilter.project(for: try Self.card("d", task: "i8"), taskProjects: ["i7": "pr4"], projects: Self.projects) == nil)
        #expect(DeskFilter.project(for: try Self.card("e"), taskProjects: [:], projects: Self.projects) == nil)
    }

    // MARK: Chips

    @Test func chipsPutPinnedFirstThenBusiestThenNoProject() {
        let items: [DeskProject?] = [Self.app, Self.app, Self.innovation, nil, Self.app, nil]
        // Website refresh is pinned with nothing in it: it still shows.
        let chips = DeskFilter.chips(items, starred: ["pr4", "pr1"], projects: Self.projects)
        #expect(chips.map(\.id) == ["", "pr1", "pr4", "pr2", "none"])
        #expect(chips.map(\.count) == [6, 1, 0, 3, 2])
        #expect(chips.map(\.label) == ["All", "Innovation Day", "Website refresh", "GSAM iPhone app", "No project"])
        #expect(chips.filter(\.pinned).map(\.id) == ["pr1", "pr4"])
        // Nothing without a project: no No project chip.
        #expect(!DeskFilter.chips([Self.app, Self.innovation], starred: [], projects: Self.projects).contains { $0.id == DeskFilter.none })
    }

    @Test func chipsShowOnlyWithTwoProjectsThatHaveItems() {
        #expect(!DeskFilter.showsChips([Self.app, Self.app, nil]))
        #expect(!DeskFilter.showsChips([]))
        #expect(DeskFilter.showsChips([Self.app, Self.innovation]))
    }

    // MARK: Filtering

    @Test func aChipKeepsItsProjectOnly() {
        #expect(DeskFilter.keeps(Self.app, selection: DeskFilter.all))
        #expect(DeskFilter.keeps(nil, selection: DeskFilter.all))
        #expect(DeskFilter.keeps(Self.app, selection: "pr2"))
        #expect(!DeskFilter.keeps(Self.innovation, selection: "pr2"))
        #expect(!DeskFilter.keeps(nil, selection: "pr2"))
        #expect(DeskFilter.keeps(nil, selection: DeskFilter.none))
        #expect(!DeskFilter.keeps(Self.app, selection: DeskFilter.none))
        // A saved chip the list no longer offers falls back to All.
        let chips = DeskFilter.chips([Self.app, Self.innovation], starred: [], projects: Self.projects)
        #expect(DeskFilter.effective("pr2", chips: chips) == "pr2")
        #expect(DeskFilter.effective("gone", chips: chips) == DeskFilter.all)
        #expect(DeskFilter.effective("pr2", chips: []) == DeskFilter.all)
    }

    // MARK: Selection

    @Test func theChoiceIsSavedOnlyWhenTheReaderChangesIt() async {
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredProjectIds":["pr1"]}"#)
        transport.on("GET /api/companies/c1/projects", json: ##"[{"id":"pr1","name":"Innovation Day","color":"#10B981"},{"id":"pr2","name":"GSAM iPhone app"}]"##)
        let defaults = UserDefaults.fresh
        let key = DeskModel.selectionKey("c1")
        let model = DeskModel(session: session, defaults: defaults)
        // Building and loading write nothing.
        await model.loadProjects()
        #expect(defaults.object(forKey: key) == nil)
        #expect(model.starred == ["pr1"])
        #expect(model.projects["pr1"]?.color == "#10B981")
        // The same chip again writes nothing; a new one is kept.
        model.select(DeskFilter.all)
        #expect(defaults.object(forKey: key) == nil)
        model.select("pr1")
        #expect(defaults.string(forKey: key) == "pr1")
        // Next launch opens on it.
        let again = DeskModel(session: session, defaults: defaults)
        #expect(again.selection == DeskFilter.all)
        await again.loadProjects()
        #expect(again.selection == "pr1")
    }

    @Test func projectsLoadOnceUnlessRefreshed() async {
        transport.on("GET /api/companies/c1/resource-memberships/me", json: "{}")
        transport.on("GET /api/companies/c1/projects", json: "[]")
        let model = DeskModel(session: session, defaults: .fresh)
        await model.loadProjects()
        await model.loadProjects()
        #expect(transport.sent.count == 2)
        await model.loadProjects(force: true)
        #expect(transport.sent.count == 4)
    }

    // MARK: Deliverables

    @Test func deliverablesAreNewestFirstAndFollowTheChip() async {
        transport.on("GET /api/companies/c1/deliverables", json: """
        {"deliverables":[
          {"id":"old","title":"Old deck","kind":"deck","project":{"id":"pr1","name":"Innovation Day"},"updatedAt":"2026-12-17T09:00:00.000Z"},
          {"id":"new","title":"New plan","kind":"plan","project":{"id":"pr2","name":"GSAM iPhone app"},"updatedAt":"2026-12-19T09:00:00.000Z"},
          {"id":"loose","title":"Spend report","kind":"report","project":null,"updatedAt":"2026-12-18T09:00:00.000Z"}
        ],"total":3}
        """)
        let model = DeskModel(session: session, defaults: .fresh)
        await model.deliverables.load()
        let ordered = DeskFilter.newestFirst(model.deliverables.all)
        #expect(ordered.map(\.id) == ["new", "loose", "old"])
        func shown(_ selection: String) -> [String] {
            ordered.filter { DeskFilter.keeps($0.item.deskProject(Self.projects), selection: selection) }.map(\.id)
        }
        #expect(shown("pr1") == ["old"])
        #expect(shown(DeskFilter.none) == ["loose"])
        #expect(shown(DeskFilter.all) == ["new", "loose", "old"])
        // The projects list lends its colour; a project it does not know keeps its name.
        #expect(ordered[0].item.deskProject(Self.projects) == Self.app)
        #expect(ordered[2].item.deskProject([:]) == DeskProject(id: "pr1", name: "Innovation Day"))
    }
}
