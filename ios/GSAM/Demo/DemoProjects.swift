#if DEBUG
import SwiftUI

/// `-GSAMDemo projectslist`, `project` and `taskmap`: the Projects screens on
/// sample data. Innovation Day is a 17-task project three levels deep, with
/// a blocker chain (Live demos ← Demo environment ← the Apple Developer
/// account, waiting on John) and every status, like the web's task tree.
/// A standalone host, so it needs no tab bar.
enum DemoProjects {
    /// The map opens on what holds the project up.
    nonisolated(unsafe) static var focusesHoldUp = false

    static let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")

    /// The project page opens its background tasks; New session starts with this typed.
    nonisolated(unsafe) static var opensBackground = false
    nonisolated(unsafe) static var newSessionDraft: String?
    /// `projectdeliverables` scrolls to Deliverables; `projectdeliverablesall` opens See all.
    nonisolated(unsafe) static var scrollsToDeliverables = false
    nonisolated(unsafe) static var opensDeliverables = false

    /// `-GSAMDemo taskmapwide`: the map of a project with 25 top tasks, one with 30 sub-tasks.
    nonisolated(unsafe) static var wide = false

    static func isMine(_ screen: DemoMode.Screen) -> Bool { [.projectslist, .project, .projectdeliverables, .projectdeliverablesall, .taskmap, .taskmapwide, .focusproject, .focussession].contains(screen) }

    /// The demo server's answers; nil means "not mine".
    static func response(path: String, query: String, method: String) -> Data? {
        guard method == "GET" else { return method == "PATCH" ? Data("{}".utf8) : nil }
        if let data = DemoFocus.response(path: path, query: query) { return data }
        switch path {
        case "/api/companies/c1/projects": return Data(projects.utf8)
        case "/api/companies/c1/resource-memberships/me": return Data(#"{"starredProjectIds":["pr1","pr3"],"projectMemberships":{}}"#.utf8)
        case "/api/companies/c1/issues":
            guard query.contains("projectId=pr1") else { return Data(openTasks.utf8) }
            let all: [String] = tasks.map(\.json) + DemoFocus.sessions + [String(DemoFocus.work(query: "descendantOf=s1").dropFirst())]
            return Data("[\(all.joined(separator: ","))".utf8)
        case "/api/projects/pr1/tree": return Data((wide ? wideTree : tree).utf8)
        case "/api/companies/c1/deliverables/wpd1": return Data(deck.utf8)
        case "/api/companies/c1/deliverables": return Data(deliverables(query: query).utf8)
        case "/api/demo/files/opening-deck.md": return Data("# Harbour opening deck\n\n1. Why now\n2. **Pricing**\n3. Case studies".utf8)
        default: break
        }
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count == 4, parts[1] == "issues", let task = tasks.first(where: { $0.id == parts[2] }) else { return nil }
        switch parts[3] {
        case "work-products": return Data(workProducts(task.key).utf8)
        case "documents": return Data(documents(task.key).utf8)
        case "attachments": return Data(attachments(task.key).utf8)
        case "tree": return nil
        default: return nil
        }
    }

    // MARK: Data

    private static func day(_ offset: Int) -> String {
        let date = Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date()
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static var projects: String {
        func project(_ id: String, _ name: String, _ description: String, status: String, started: Int, due: Int?, done: Int, of total: Int,
                     lead: String, color: String) -> String {
            let target = due.map { #""targetDate":"\#(day($0))","# } ?? ""
            return """
            {"id":"\(id)","name":"\(name)","description":"\(description)","status":"\(status)",\(target)"createdAt":"\(DemoExtra.ago(TimeInterval(started) * 86_400))",
             "taskCount":\(total),"doneTaskCount":\(done),"leadAgentId":"\(lead)","color":"\(color)"}
            """
        }
        return "[" + [
            project("pr1", "Innovation Day", "Harbour Innovation Day: the agenda, the pitch decks and live demos of the agents at work.",
                    status: "in_progress", started: 30, due: 12, done: 7, of: 17, lead: "ag1", color: "#10B981"),
            project("pr2", "GSAM iPhone app", "The native companion to GSAM.", status: "in_progress", started: 64, due: 58, done: 22, of: 40, lead: "ag2", color: "#6366F1"),
            project("pr3", "Harbour telesales automation", "Calls logged and followed up without a person.", status: "in_progress", started: 50, due: 6, done: 4, of: 12, lead: "ag3", color: "#F59E0B"),
            project("pr4", "Meridian agent rollout", "Agents for Meridian's operations team.", status: "in_progress", started: 70, due: -4, done: 11, of: 14, lead: "ag1", color: "#0EA5E9"),
            project("pr5", "Website refresh", "The new Greatstone site.", status: "planned", started: 9, due: 84, done: 2, of: 18, lead: "ag2", color: "#8B5CF6"),
            project("pr6", "Brand guidelines v2", "Type, colour and voice, written down.", status: "completed", started: 55, due: -9, done: 12, of: 12, lead: "ag2", color: "#84CC16"),
        ].joined(separator: ",") + "]"
    }

    struct DemoTask {
        let id: String
        let key: String
        let title: String
        let status: String
        let agent: String?
        let parent: String?
        var blockedBy: [String] = []
        var due: Int?
        var user: String?
        var action: String?
        var keyTask = false
        var running = false

        /// Older the further down the list, so the order holds still.
        private var age: TimeInterval { (Double(key.suffix(2)) ?? 1) * 1_700 }

        var json: String {
            let dueText = due.map { #""dueDate":"\#(DemoProjects.day($0))","# } ?? ""
            return """
            {"id":"\(id)","companyId":"c1","identifier":"\(key)","title":"\(title)","status":"\(status)","priority":"medium",
             "assigneeAgentId":\(agent.map { "\"\($0)\"" } ?? "null"),"assigneeUserId":\(user.map { "\"\($0)\"" } ?? "null"),
             "executionRunId":\(running ? "\"run-\(id)\"" : "null"),\(dueText)"projectId":"pr1","parentId":\(parent.map { "\"\($0)\"" } ?? "null"),
             "updatedAt":"\(DemoExtra.ago(age))","lastActivityAt":"\(DemoExtra.ago(age))"}
            """
        }

        var node: String {
            let owner = action == nil ? "null" : #""board""#
            return """
            {"id":"\(id)","identifier":"\(key)","title":"\(title)","status":"\(status)","priority":"medium",
             "assigneeAgentId":\(agent.map { "\"\($0)\"" } ?? "null"),"assigneeUserId":\(user.map { "\"\($0)\"" } ?? "null"),
             "parentId":\(parent.map { "\"\($0)\"" } ?? "null"),"depth":0,"blockedByIds":[\(blockedBy.map { "\"\($0)\"" }.joined(separator: ","))],
             "childCount":0,"doneChildCount":0,"terminalBlockerId":null,"rootBlockerId":null,
             "unblockAction":\(action.map { "\"\($0)\"" } ?? "null"),"unblockOwner":\(owner),"isKeyTask":\(keyTask),"updatedAt":"\(DemoExtra.ago(3_600))"}
            """
        }
    }

    /// 17 tasks: 7 done, 4 in progress, 1 in review, 3 blocked, 2 not started.
    static let tasks: [DemoTask] = [
        DemoTask(id: "k1", key: "GRE-301", title: "Agenda and run of show", status: "in_progress", agent: "ag1", parent: nil, due: 5, keyTask: true, running: true),
        DemoTask(id: "k1a", key: "GRE-302", title: "Confirm the six speakers", status: "done", agent: "ag3", parent: "k1"),
        DemoTask(id: "k1b", key: "GRE-303", title: "Book the room and AV", status: "todo", agent: "ag3", parent: "k1", due: 8),
        DemoTask(id: "k1c", key: "GRE-304", title: "Venue contract signed", status: "done", agent: "ag1", parent: "k1"),
        DemoTask(id: "k2", key: "GRE-305", title: "Pitch decks", status: "in_progress", agent: "ag2", parent: nil, keyTask: true),
        DemoTask(id: "k2a", key: "GRE-306", title: "Harbour opening deck", status: "in_review", agent: "ag2", parent: "k2", due: 3),
        DemoTask(id: "k2a1", key: "GRE-307", title: "Pricing slide", status: "done", agent: "ag2", parent: "k2a"),
        DemoTask(id: "k2a2", key: "GRE-308", title: "Case study slides", status: "in_progress", agent: "ag2", parent: "k2a", due: 2, running: true),
        DemoTask(id: "k2b", key: "GRE-309", title: "Partner deck", status: "done", agent: "ag2", parent: "k2"),
        DemoTask(id: "k3", key: "GRE-310", title: "Live demos of the agents", status: "blocked", agent: "ag1", parent: nil, blockedBy: ["k3a"], keyTask: true),
        DemoTask(id: "k3a", key: "GRE-312", title: "Demo environment on the iPad", status: "blocked", agent: "ag3", parent: "k3", blockedBy: ["k3b"]),
        DemoTask(id: "k3b", key: "GRE-313", title: "Buy the Apple Developer account", status: "blocked", agent: "ag3", parent: "k3",
                 action: "Approve the £79 purchase"),
        DemoTask(id: "k3c", key: "GRE-314", title: "Record a backup video", status: "in_progress", agent: "ag2", parent: "k3", due: 9),
        DemoTask(id: "k3d", key: "GRE-311", title: "Demo script", status: "done", agent: "ag1", parent: "k3"),
        DemoTask(id: "k4", key: "GRE-315", title: "Follow-up pack", status: "todo", agent: "ag1", parent: nil, keyTask: true),
        DemoTask(id: "k4a", key: "GRE-316", title: "Thank-you email", status: "done", agent: "ag1", parent: "k4"),
        DemoTask(id: "k4b", key: "GRE-317", title: "Feedback survey", status: "done", agent: "ag3", parent: "k4"),
    ]

    private static var tree: String {
        """
        {"project":{"id":"pr1","name":"Innovation Day","status":"in_progress","lead":{"agentId":"ag1","covering":false}},
         "keyTaskIds":["k1","k2","k3","k4"],"unsortedIds":[],"nodes":[\(tasks.map(\.node).joined(separator: ","))],
         "externalBlockers":[],"hiddenDoneByParent":{},"keyTaskProgress":{},"counts":{"done":7,"active":5,"blocked":3,"waiting":0},
         "openTidyTaskId":null,"truncated":false,"limits":{"maxNodes":500,"maxDepth":8}}
        """
    }

    /// 25 top tasks: the first with 30 sub-tasks, the second with 12 that have their own.
    private static var wideTree: String {
        let statuses = ["done", "in_progress", "todo", "in_review", "blocked", "backlog"]
        var nodes: [DemoTask] = []
        for i in 1 ... 25 {
            nodes.append(DemoTask(id: "w\(i)", key: "GRE-\(800 + i)", title: "Workstream \(i): launch checklist", status: statuses[i % statuses.count],
                                  agent: ["ag1", "ag2", "ag3"][i % 3], parent: nil, keyTask: i <= 3))
        }
        for j in 1 ... 30 {
            nodes.append(DemoTask(id: "w1-\(j)", key: "GRE-\(900 + j)", title: "Venue check \(j)", status: statuses[j % statuses.count], agent: "ag2", parent: "w1"))
        }
        for j in 1 ... 12 {
            nodes.append(DemoTask(id: "w2-\(j)", key: "GRE-\(940 + j)", title: "Speaker \(j) brief", status: statuses[(j + 1) % statuses.count], agent: "ag3", parent: "w2"))
            nodes.append(DemoTask(id: "w2-\(j)a", key: "GRE-\(960 + j)", title: "Slides for speaker \(j)", status: "todo", agent: "ag3", parent: "w2-\(j)"))
        }
        return """
        {"project":{"id":"pr1","name":"Innovation Day","status":"in_progress","lead":{"agentId":"ag1","covering":false}},
         "keyTaskIds":["w1","w2","w3"],"unsortedIds":[],"nodes":[\(nodes.map(\.node).joined(separator: ","))],
         "externalBlockers":[],"hiddenDoneByParent":{},"keyTaskProgress":{},"counts":{"done":0,"active":0,"blocked":0,"waiting":0},
         "openTidyTaskId":null,"truncated":false,"limits":{"maxNodes":500,"maxDepth":8}}
        """
    }

    /// Open tasks across projects, for the list's avatars, blocked counts and next due.
    private static var openTasks: String {
        let open = tasks.filter { !["done", "cancelled"].contains($0.status) }.map(\.json) + DemoFocus.sessions.prefix(2).map { $0 }
        let others = [
            #"{"id":"o1","companyId":"c1","identifier":"GRE-401","title":"Settings screen","status":"in_progress","assigneeAgentId":"ag2","projectId":"pr2","dueDate":"\#(day(10))","executionRunId":"r1","updatedAt":"\#(DemoExtra.ago(900))"}"#,
            #"{"id":"o2","companyId":"c1","identifier":"GRE-402","title":"Widgets","status":"in_progress","assigneeAgentId":"ag3","projectId":"pr2","updatedAt":"\#(DemoExtra.ago(1900))"}"#,
            #"{"id":"o3","companyId":"c1","identifier":"GRE-501","title":"Call list import","status":"blocked","assigneeAgentId":"ag3","projectId":"pr3","dueDate":"\#(day(4))","updatedAt":"\#(DemoExtra.ago(4000))"}"#,
            #"{"id":"o4","companyId":"c1","identifier":"GRE-601","title":"Ops handbook","status":"in_progress","assigneeAgentId":"ag1","projectId":"pr4","updatedAt":"\#(DemoExtra.ago(8000))"}"#,
            #"{"id":"o5","companyId":"c1","identifier":"GRE-701","title":"Home page draft","status":"todo","assigneeAgentId":"ag2","projectId":"pr5","dueDate":"\#(day(20))","updatedAt":"\#(DemoExtra.ago(9000))"}"#,
        ]
        return "[" + (open + others).joined(separator: ",") + "]"
    }

    private static func workProducts(_ key: String) -> String {
        switch key {
        case "GRE-306":
            """
            [{"id":"wpd1","type":"deliverable","provider":"paperclip","title":"Harbour opening deck","url":null,"status":"ready_for_review",
              "summary":"The opening deck, pricing second.","metadata":{"kind":"deck"},"createdAt":"\(DemoExtra.ago(9_000))","updatedAt":"\(DemoExtra.ago(2_000))"}]
            """
        case "GRE-314":
            """
            [{"id":"wpv1","type":"preview_url","provider":"paperclip","title":"Backup demo video (draft)","url":"https://example.com/demo-video","status":"active",
              "summary":null,"metadata":null,"createdAt":"\(DemoExtra.ago(20_000))","updatedAt":"\(DemoExtra.ago(12_000))"}]
            """
        default: "[]"
        }
    }

    private static func documents(_ key: String) -> String {
        guard key == "GRE-308" else { return "[]" }
        return """
        [{"id":"dcs1","key":"case-studies","title":"Case study notes","format":"markdown","latestRevisionNumber":2,
          "body":"# Case studies\\n\\n- **Meridian**: 40 hours a week back\\n- **Harbour**: every call logged",
          "createdByAgentId":"ag2","updatedByAgentId":"ag2","updatedAt":"\(DemoExtra.ago(5_000))"}]
        """
    }

    private static func attachments(_ key: String) -> String {
        guard key == "GRE-301" else { return "[]" }
        return """
        [{"id":"pdf1","contentType":"application/pdf","byteSize":48210,"originalFilename":"run-of-show.pdf","contentPath":"/api/attachments/pdf1/content",
          "createdByAgentId":"ag1","createdAt":"\(DemoExtra.ago(7_000))"}]
        """
    }

    /// Innovation Day's deliverables, most from finished tasks (the sessions'
    /// and the agents'), and two in other projects for the facets.
    private static func deliverables(query: String) -> String {
        func item(_ id: String, _ title: String, _ kind: String, _ stage: String, task: (String, String, String), by: String,
                  _ seconds: TimeInterval, project: (String, String) = ("pr1", "Innovation Day")) -> (json: String, project: String?) {
            let json = """
            {"id":"\(id)","title":"\(title)","kind":"\(kind)","stage":"\(stage)","issue":{"id":"\(task.0)","identifier":"\(task.1)","title":"\(task.2)"},
             "project":{"id":"\(project.0)","name":"\(project.1)"},"createdByAgent":{"id":"ag","name":"\(by)"},"updatedAt":"\(DemoExtra.ago(seconds))"}
            """
            return (json, project.0)
        }
        let deckTask = ("s1", "GRE-320", "Get the opening deck ready for Thursday")
        let items = [
            item("pd1", "Opening deck v3", "deck", "in_review", task: deckTask, by: "Everest", 240),
            item("pd2", "Talk track", "brief", "draft", task: deckTask, by: "Everest", 5_400),
            item("pd3", "Run of show", "plan", "approved", task: ("k1", "GRE-301", "Agenda and run of show"), by: "Everest", 7_000),
            item("pd4", "Speaker gift receipts", "report", "delivered", task: ("s3", "GRE-322", "Pick thank-you gifts for the six speakers"), by: "Everest", 172_800),
            item("pd5", "Partner deck", "deck", "delivered", task: ("k2b", "GRE-309", "Partner deck"), by: "Mica", 200_000),
            item("pd6", "Pricing slide", "deck", "approved", task: ("k2a1", "GRE-307", "Pricing slide"), by: "Mica", 230_000),
            item("pd7", "Demo script", "plan", "delivered", task: ("k3d", "GRE-311", "Demo script"), by: "Everest", 260_000),
            item("pd8", "Feedback survey", "other", "delivered", task: ("k4b", "GRE-317", "Feedback survey"), by: "Ridge", 300_000),
            item("pd9", "Thank-you email", "brief", "delivered", task: ("k4a", "GRE-316", "Thank-you email"), by: "Everest", 320_000),
            item("pd10", "Venue contract summary", "report", "delivered", task: ("k1c", "GRE-304", "Venue contract signed"), by: "Everest", 400_000),
            item("pd11", "Speaker line-up", "brief", "delivered", task: ("k1a", "GRE-302", "Confirm the six speakers"), by: "Ridge", 500_000),
            item("pd12", "Settings screen mock-up", "mockup", "in_review", task: ("o1", "GRE-401", "Settings screen"), by: "Mica", 900,
                 project: ("pr2", "GSAM iPhone app")),
        ]
        let facets = [("pr1", "Innovation Day"), ("pr2", "GSAM iPhone app")]
        // Pages of 8 in the demo, so See all shows Load more.
        let paged = query.replacingOccurrences(of: "limit=50", with: "limit=8")
        return DemoDesk.page(items, query: paged, facets: facets)
    }

    private static var deck: String {
        """
        {"id":"wpd1","title":"Harbour opening deck","kind":"deck","stage":"in_review","version":2,"versionCount":2,
         "summary":"The opening deck, pricing second.","openPath":"/api/demo/files/opening-deck.md","contentType":"text/markdown",
         "originalFilename":"opening-deck.md","issue":{"id":"k2a","identifier":"GRE-306","title":"Harbour opening deck"},
         "createdByAgent":{"id":"ag2","name":"Mica"},"updatedAt":"\(DemoExtra.ago(2_000))"}
        """
    }

    // MARK: Host

    struct Host: View {
        let store: SessionStore
        let screen: DemoMode.Screen
        @State private var path: [ProjectRoute] = []

        var body: some View {
            Group {
                if case let .signedIn(session) = store.state {
                    NavigationStack(path: $path) {
                        ProjectsListView(session: session)
                            .navigationTitle("Projects")
                            .navigationBarTitleDisplayMode(.large)
                    }
                    .task {
                        guard path.isEmpty, screen != .projectslist,
                              let list = try? await session.client.wsProjects(companyId: "c1"),
                              let project = list.first(where: { $0.id == "pr1" }) else { return }
                        let link = WSLink(company: DemoProjects.company, item: project)
                        switch screen {
                        case .taskmap, .taskmapwide: path = [.project(link), .map(.project(link))]
                        case .focussession:
                            let all = (try? await session.client.wsProjectTasks(companyId: "c1", projectId: "pr1")) ?? []
                            guard let deck = all.first(where: { $0.id == "s1" }) else { return }
                            let names = ["ag1": "Everest", "ag2": "Mica", "ag3": "Ridge", "u1": "John"]
                            path = [.project(link), .session(FocusRoute(project: link, session: deck, leadId: "ag1", leadAvatar: nil, names: names, tasks: all))]
                        default: path = [.project(link)]
                        }
                    }
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(GS.background)
                }
            }
            .task {
                DemoProjects.focusesHoldUp = screen == .taskmap
                DemoProjects.wide = screen == .taskmapwide
                DemoProjects.opensBackground = UserDefaults.standard.bool(forKey: "GSAMFocusBackground")
                DemoProjects.newSessionDraft = UserDefaults.standard.string(forKey: "GSAMFocusNew")
                DemoProjects.scrollsToDeliverables = screen == .projectdeliverables
                DemoProjects.opensDeliverables = screen == .projectdeliverablesall
                UserDefaults.standard.set(["k2a2"], forKey: TaskPins.key("c1"))
                await store.restore()
            }
        }
    }
}
#endif
