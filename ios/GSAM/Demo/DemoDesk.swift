#if DEBUG
import Foundation

/// `-GSAMDemo desk` and `deskdeliverables`: Desk over decisions and
/// deliverables in three projects, with Innovation Day pinned and one
/// company-level card in no project. `deskunlinked` opens Deliverables on
/// Not in a project with Add to project open on the monthly spend report.
/// Add `-GSAMDeskEmpty YES` for Deliverables with none yet (its empty state).
enum DemoDesk {
    static func covers(_ screen: DemoMode.Screen) -> Bool { [.desk, .deskdeliverables, .deskunlinked].contains(screen) }

    /// `deskunlinked`: Desk opens Add to project on the first unlinked deliverable.
    nonisolated(unsafe) static var opensAddToProject = false

    /// The demo server's answers; nil means "not mine".
    static func response(path: String, query: String, method: String) -> Data? {
        guard method == "GET" else { return nil }
        switch path {
        case "/api/companies/c1/decisions-feed": return Data(feed.utf8)
        case "/api/companies/c1/projects": return Data(projects.utf8)
        case "/api/companies/c1/resource-memberships/me": return Data(#"{"starredProjectIds":["pr1"],"projectMemberships":{}}"#.utf8)
        case "/api/companies/c1/deliverables":
            // `-GSAMDeskEmpty YES`: none yet, for Deliverables' empty state.
            if UserDefaults.standard.bool(forKey: "GSAMDeskEmpty") {
                return Data(#"{"deliverables":[],"total":0,"nextOffset":null,"facets":{"brands":[],"agents":[],"projects":[],"unfiledCount":0}}"#.utf8)
            }
            return Data(deliverables(query: query).utf8)
        default: return nil
        }
    }

    private static let projects = """
    [{"id":"pr1","name":"Innovation Day","status":"in_progress","color":"#10B981","taskCount":17,"doneTaskCount":7},
     {"id":"pr2","name":"GSAM iPhone app","status":"in_progress","color":"#6366F1","taskCount":40,"doneTaskCount":22},
     {"id":"pr3","name":"Harbour telesales","status":"in_progress","color":"#F59E0B","taskCount":12,"doneTaskCount":4},
     {"id":"pr4","name":"Website refresh","status":"planned","color":"#8B5CF6","taskCount":8,"doneTaskCount":0}]
    """

    private static let ref: [String: String] = [
        "pr1": ##"{"id":"pr1","name":"Innovation Day","urlKey":"innovation-day","color":"#10B981","icon":null}"##,
        "pr2": ##"{"id":"pr2","name":"GSAM iPhone app","urlKey":"gsam-iphone-app","color":"#6366F1","icon":null}"##,
        "pr3": ##"{"id":"pr3","name":"Harbour telesales","urlKey":"harbour-telesales","color":"#F59E0B","icon":null}"##,
    ]

    private static func action(_ id: String, _ label: String, recommended: Bool = false, path: String) -> String {
        #"{"id":"\#(id)","label":"\#(label)","description":"\#(label).","recommended":\#(recommended),"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"\#(path)","body":{}}],"href":null,"input":null}"#
    }

    private static func card(_ id: String, kind: String, project: String?, title: String, decision: String, agent: (String, String),
                             severity: String, waited: TimeInterval, recommendation: String?) -> String {
        let ago = DemoExtra.ago
        let item = #"{"sourceKind":"approval","subject":{"id":"ap-\#(id)","metadata":null},"relatedIssue":null,"project":\#(project.flatMap { ref[$0] } ?? "null")}"#
        let rec = recommendation.map { #"{"by":{"id":"\#(agent.0)","name":"\#(agent.1)"},"text":"\#($0)","actionId":"approve"}"# } ?? "null"
        let task = #"{"kind":"issue","id":"\#(id)","title":"\#(title)","identifier":"\#(String(format: "GRE-42%02d", Int(id.dropFirst()) ?? 0))","status":"in_review","href":"/GRE/issues/\#(id)"}"#
        return """
        {"id":"task:\(id)","kind":"\(kind)","task":\(project == nil ? "null" : task),"title":"\(title)","decision":"\(decision)",
         "why":{"text":"\(agent.1) is waiting on you.","waitingSince":"\(ago(waited))"},"recommendation":\(rec),"questions":[],
         "reason":"Waiting for you.","waiting":{"id":"\(agent.0)","name":"\(agent.1)"},"nextStep":"\(agent.1) carries on once you decide.",
         "severity":"\(severity)","activityAt":"\(ago(waited / 2))","items":[\(item)],
         "actions":[\(action("approve", "Approve", recommended: true, path: "/approvals/ap-\(id)/approve")),\(action("not_now", "Not now", path: "/issues/\(id)/snooze"))],"atDesk":null}
        """
    }

    private static var feed: String {
        let cards = [
            card("i9", kind: "approval", project: "pr2", title: "Release v2026.12.2 to live", decision: "Approve the December release so Everest can ship it tonight.",
                 agent: ("ag1", "Everest"), severity: "high", waited: 5_400, recommendation: "Approve. All 412 checks passed on staging."),
            card("i11", kind: "approval", project: "pr1", title: "Approve the Innovation Day agenda", decision: "Sign off the agenda so Mica can send it to Harbour.",
                 agent: ("ag2", "Mica"), severity: "medium", waited: 3_600, recommendation: "Approve. Harbour asked for it by Friday."),
            card("i12", kind: "review", project: "pr1", title: "Review the opening deck", decision: "Approve the opening deck or ask Mica for changes.",
                 agent: ("ag2", "Mica"), severity: "medium", waited: 14_400, recommendation: nil),
            card("i13", kind: "approval", project: "pr3", title: "Book 40 more telesales calls", decision: "Approve the next call list for the Harbour telesales run.",
                 agent: ("ag3", "Ridge"), severity: "low", waited: 28_800, recommendation: "Approve. Last week converted at 12%."),
            card("i14", kind: "budget", project: nil, title: "Agent spend is at 85% of December", decision: "Raise the December budget or let agents pause at 100%.",
                 agent: ("ag1", "Everest"), severity: "medium", waited: 7_200, recommendation: nil),
        ]
        return #"{"count":\#(cards.count),"assignableAgents":[{"id":"ag1","name":"Everest"},{"id":"ag2","name":"Mica"},{"id":"ag3","name":"Ridge"}],"cards":[\#(cards.joined(separator: ","))]}"#
    }

    private static func deliverables(query: String) -> String {
        let ago = DemoExtra.ago
        func item(_ id: String, _ title: String, _ kind: String, _ stage: String, project: (String, String)?, task: (String, String), by: String,
                  _ seconds: TimeInterval, file: String = "") -> String {
            let projectJSON = project.map { #"{"id":"\#($0.0)","name":"\#($0.1)"}"# } ?? "null"
            return """
            {"id":"\(id)","title":"\(title)","kind":"\(kind)","stage":"\(stage)",\(file)"issue":{"id":"t-\(id)","identifier":"\(task.0)","title":"\(task.1)"},
             "project":\(projectJSON),"createdByAgent":{"id":"ag","name":"\(by)"},"updatedAt":"\(ago(seconds))"}
            """
        }
        let items = [
            item("w1", "Innovation Day opening deck", "deck", "in_review", project: ("pr1", "Innovation Day"), task: ("GRE-4120", "Draft the opening deck"), by: "Mica", 2_400,
                 file: #""openPath":"/api/demo/files/w1","contentType":"application/vnd.openxmlformats-officedocument.presentationml.presentation","#),
            item("w2", "December release notes", "report", "approved", project: ("pr2", "GSAM iPhone app"), task: ("GRE-4210", "Release v2026.12.2 to live"), by: "Everest", 9_000,
                 file: #""openPath":"/api/demo/files/w2","contentType":"application/pdf","#),
            item("w3", "Innovation Day agenda", "plan", "draft", project: ("pr1", "Innovation Day"), task: ("GRE-4118", "Plan the day"), by: "Mica", 20_000),
            item("w4", "Telesales call script v3", "brief", "delivered", project: ("pr3", "Harbour telesales"), task: ("GRE-4302", "Rewrite the call script"), by: "Ridge", 90_000),
            item("w5", "App Store screenshots", "mockup", "in_review", project: ("pr2", "GSAM iPhone app"), task: ("GRE-4230", "Make the store screenshots"), by: "Mica", 180_000,
                 file: #""openPath":"/api/demo/files/mockup.png","contentType":"image/png","#),
            item("w6", "Monthly agent spend report", "report", "delivered", project: nil, task: ("GRE-4011", "Report December spend"), by: "Everest", 260_000),
            item("w7", "Website refresh site map", "plan", "approved", project: ("pr4", "Website refresh"), task: ("GRE-4410", "Map the new site"), by: "Mica", 340_000),
        ]
        let projects = ["w1": "pr1", "w2": "pr2", "w3": "pr1", "w4": "pr3", "w5": "pr2", "w7": "pr4"]
        let facets = [("pr1", "Innovation Day"), ("pr2", "GSAM iPhone app"), ("pr3", "Harbour telesales"), ("pr4", "Website refresh")]
        return page(items.enumerated().map { ($0.element, projects["w\($0.offset + 1)"]) }, query: query, facets: facets)
    }

    /// One page of `items` as the server answers it: `projectId` (a project
    /// or `none`), `q`, `limit` and `offset` honoured, with the total,
    /// `nextOffset` and the project facets (every project, whatever the
    /// filter), each counted under `q`, and the count in no project.
    static func page(_ items: [(json: String, project: String?)], query: String, facets: [(String, String)]) -> String {
        var params: [String: String] = [:]
        for pair in query.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1).map { String($0).removingPercentEncoding ?? String($0) }
            if parts.count == 2 { params[parts[0]] = parts[1].replacingOccurrences(of: "+", with: " ") }
        }
        var searched = items
        if let words = params["q"], !words.isEmpty { searched = searched.filter { $0.json.localizedCaseInsensitiveContains(words) } }
        var kept = searched
        if let project = params["projectId"] { kept = kept.filter { $0.project == (project == "none" ? nil : project) } }
        let limit = Int(params["limit"] ?? "") ?? 60
        let offset = Int(params["offset"] ?? "") ?? 0
        let shown = Array(kept.dropFirst(offset).prefix(limit))
        let next = offset + shown.count < kept.count ? "\(offset + shown.count)" : "null"
        let facetJSON = facets.map { facet in
            #"{"id":"\#(facet.0)","name":"\#(facet.1)","count":\#(searched.filter { $0.project == facet.0 }.count)}"#
        }.joined(separator: ",")
        let unfiled = searched.filter { $0.project == nil }.count
        return #"{"deliverables":[\#(shown.map(\.json).joined(separator: ","))],"total":\#(kept.count),"nextOffset":\#(next),"facets":{"brands":[],"agents":[],"projects":[\#(facetJSON)],"unfiledCount":\#(unfiled)}}"#
    }
}
#endif
