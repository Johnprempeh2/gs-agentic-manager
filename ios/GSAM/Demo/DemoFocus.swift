#if DEBUG
import Foundation

/// `focusproject` and `focussession`: Innovation Day's three focus sessions
/// (John's own tasks for Everest), the opening-deck thread, its two
/// deliverables, and one decision in the project (the £79 purchase).
enum DemoFocus {
    private static func ago(_ seconds: TimeInterval) -> String { DemoExtra.ago(seconds) }

    private static func session(_ id: String, _ key: String, _ title: String, status: String, age: TimeInterval,
                                unread: Bool, running: Bool = false) -> String {
        """
        {"id":"\(id)","companyId":"c1","identifier":"\(key)","title":"\(title)","status":"\(status)","priority":"medium",
         "assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":\(running ? "\"run-\(id)\"" : "null"),"projectId":"pr1","parentId":null,
         "createdByUserId":"u1","originKind":"manual","isUnreadForMe":\(unread),
         "updatedAt":"\(ago(age))","lastActivityAt":"\(ago(age))"}
        """
    }

    /// The tasks the opening-deck session set off; the other sessions have none.
    static func work(query: String) -> String {
        guard query.contains("descendantOf=s1&") || query.hasSuffix("descendantOf=s1") else { return "[]" }
        let finished = UserDefaults.standard.bool(forKey: "GSAMWorkDone")
        func task(_ id: String, _ key: String, _ title: String, _ agent: String, status: String, running: Bool = false) -> String {
            session(id, key, title, status: status, age: 600, unread: false, running: running)
                .replacingOccurrences(of: #""parentId":null"#, with: #""parentId":"s1""#)
                .replacingOccurrences(of: #""assigneeAgentId":"ag1""#, with: "\"assigneeAgentId\":\"\(agent)\"")
                .replacingOccurrences(of: #""createdByUserId":"u1""#, with: #""createdByUserId":null"#)
        }
        return "[" + [
            task("s1a", "GRE-323", "Pull the two case studies", "ag1", status: "done"),
            task("s1b", "GRE-324", "Polish the case study slides", "ag2", status: finished ? "done" : "in_progress", running: !finished),
            task("s1c", "GRE-325", "Export the final deck", "ag1", status: finished ? "done" : "todo"),
        ].joined(separator: ",") + "]"
    }

    /// One of a session's tasks by its path, so a tap on it opens.
    static func workItem(path: String) -> Data? {
        // A link names a session by its number.
        if let session = sessions.first(where: { json in path.hasPrefix("/api/issues/GRE-") && json.contains("\"\(path.dropFirst("/api/issues/".count))\"") }) { return Data(session.utf8) }
        let lists = [work(query: "descendantOf=s1"), DemoFirstRun.work]
        let all = lists.flatMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [[String: Any]] ?? [] }
        guard let task = all.first(where: { path.hasPrefix("/api/issues/\($0["id"] ?? "")") }), let id = task["id"] as? String else { return nil }
        return path == "/api/issues/\(id)" ? try? JSONSerialization.data(withJSONObject: task) : Data("[]".utf8)
    }

    /// Open ones first, as the projects list's open-task load sees them.
    static var sessions: [String] {
        [
            session("s1", "GRE-320", "Get the opening deck ready for Thursday", status: "in_progress", age: 240, unread: true, running: true),
            session("s2", "GRE-321", "Plan the live demo so nothing can go wrong", status: "todo", age: 10_800, unread: false),
            session("s3", "GRE-322", "Pick thank-you gifts for the six speakers", status: "done", age: 172_800, unread: false),
        ]
    }

    private static func comment(_ id: String, _ issue: String, fromJohn: Bool, _ body: String, _ age: TimeInterval) -> String {
        let author = fromJohn ? #""authorType":"user","authorAgentId":null,"authorUserId":"u1""# : #""authorType":"agent","authorAgentId":"ag1","authorUserId":null"#
        return #"{"id":"\#(id)","issueId":"\#(issue)",\#(author),"body":"\#(body)","createdAt":"\#(ago(age))","deletedAt":null}"#
    }

    /// Newest first, as the server answers without `after`.
    private static func thread(_ issue: String) -> [String] {
        switch issue {
        case "s1":
            [
                comment("s1c5", "s1", fromJohn: false, "Done: **v3** of the deck is attached. Meridian leads, pricing is slide 2, and it is 12 slides. Mica is polishing the case study slides now; I will post the final by Wednesday noon.", 240),
                comment("s1c4", "s1", fromJohn: true, "Good. Make the Meridian story the lead case study.", 3_000),
                comment("s1c3", "s1", fromJohn: false, "Here is the talk track so you can rehearse while the slides come together.", 5_400),
                comment("s1c2", "s1", fromJohn: false, "On it. Mica drafts from last year's deck, and I pull the case studies from Meridian and Harbour.", 7_000),
                comment("s1c1", "s1", fromJohn: true, "Get the opening deck ready for Thursday. Pricing second, and keep it to 12 slides.", 7_200),
            ]
        case "s2":
            [comment("s2c1", "s2", fromJohn: true, "Plan the live demo so nothing can go wrong. A backup video and a second iPad at least.", 10_800)]
        case "s3":
            [
                comment("s3c2", "s3", fromJohn: false, "All six gifts are ordered and arrive Wednesday. Receipts are on the task.", 172_800),
                comment("s3c1", "s3", fromJohn: true, "Pick thank-you gifts for the six speakers, about £40 each.", 260_000),
            ]
        default: []
        }
    }

    private static let decisions = """
    {"count":1,"assignableAgents":[{"id":"ag1","name":"Everest"},{"id":"ag3","name":"Ridge"}],"cards":[
      {"id":"task:k3b","kind":"approval","task":{"kind":"issue","id":"k3b","title":"Buy the Apple Developer account","identifier":"GRE-313","status":"blocked","href":"/GRE/issues/GRE-313"},
       "title":"Buy the Apple Developer account","decision":"Approve the £79 purchase so Ridge can set up the demo iPad.",
       "why":{"text":"The live demos wait on it.","waitingSince":"\(DemoExtra.ago(14_400))"},
       "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. The demos cannot run without it.","actionId":"approve"},
       "questions":[],"reason":"Waiting for board approval.","waiting":{"id":"ag3","name":"Ridge"},
       "nextStep":"Ridge buys it and installs the demo build.","severity":"high","activityAt":"\(DemoExtra.ago(3_600))",
       "actions":[
         {"id":"approve","label":"Approve","description":"Ridge buys the account.","recommended":true,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/approvals/ap13/approve","body":{}}],"href":null,"input":null},
         {"id":"not_now","label":"Not now","description":"Hide it for a day.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/k3b/snooze","body":{}}],"href":null,"input":null}
       ],"atDesk":null}
    ]}
    """

    /// `focustoday`, `focusnew` and `search`: Today's Pick up card (the two
    /// open sessions) and New focus session's projects, over the usual Today.
    static func coversToday(_ screen: DemoMode.Screen) -> Bool { [.focustoday, .focusnew, .search].contains(screen) }

    static func todayResponse(path: String, query: String) -> Data? {
        switch path {
        case "/api/companies/c1/issues" where query.contains("touchedByUserId"):
            return Data(("[" + sessions.prefix(2).joined(separator: ",") + "]").utf8)
        case "/api/companies/c1/projects": return Data(DemoProjects.projects.utf8)
        case "/api/companies/c1/resource-memberships/me": return Data(#"{"starredProjectIds":["pr1","pr3"],"projectMemberships":{}}"#.utf8)
        default: return path.hasPrefix("/api/issues/") ? response(path: path, query: query) : nil
        }
    }

    static func response(path: String, query: String) -> Data? {
        if path == "/api/companies/c1/decisions-feed" { return Data(decisions.utf8) }
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count == 4, parts[1] == "issues", ["s1", "s2", "s3"].contains(parts[2]) else { return nil }
        let issue = parts[2]
        switch parts[3] {
        case "comments":
            if query.contains("after=") { return Data("[]".utf8) }
            let limit = query.split(separator: "&").first { $0.hasPrefix("limit=") }.flatMap { Int($0.dropFirst(6)) } ?? 50
            return Data(("[" + thread(issue).prefix(limit).joined(separator: ",") + "]").utf8)
        case "documents":
            guard issue == "s1" else { return Data("[]".utf8) }
            return Data("""
            [{"id":"dtt1","key":"talk-track","title":"Talk track","format":"markdown","latestRevisionNumber":1,
              "body":"# Talk track\\n\\n1. Open with the Meridian story\\n2. Pricing, plainly\\n3. Live demo",
              "createdByAgentId":"ag1","updatedByAgentId":"ag1","updatedAt":"\(ago(5_400))"}]
            """.utf8)
        case "attachments":
            guard issue == "s1" else { return Data("[]".utf8) }
            return Data("""
            [{"id":"pdfs1","contentType":"application/pdf","byteSize":182210,"originalFilename":"opening-deck-v3.pdf","contentPath":"/api/attachments/pdfs1/content",
              "createdByAgentId":"ag1","createdAt":"\(ago(240))"}]
            """.utf8)
        case "work-products": return Data("[]".utf8)
        default: return nil
        }
    }
}
#endif
