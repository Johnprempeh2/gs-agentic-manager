#if DEBUG
import Foundation

/// Sample answers for the Workspace screens. Nil means "not mine".
enum DemoWorkspace {
    static func body(path: String, query: String = "", method: String, empty: Bool) -> String? {
        let ago = DemoExtra.ago
        if method == "POST" {
            if path.hasPrefix("/api/cases/"), path.hasSuffix("/transition") { return "{}" }
            if path.contains("/deliverables/"), path.hasSuffix("/opened") { return "{}" }
            if path.hasSuffix("/agent-work-digest/visit") { return "{}" }
            if path.contains("/organisations/"), path.hasSuffix("/timeline") {
                return #"{"id":"e9","source":"gsam","kind":"activity","activityType":"call","body":"They said yes.","done":true,"ownerName":"John","occurredAt":"\#(ago(60))"}"#
            }
            return nil
        }
        if path.hasPrefix("/api/cases/"), path.hasSuffix("/contacts") { return "[]" }
        switch path {
        case "/api/companies/c1/organisations":
            return organisationPage(empty ? "[]" : organisations(ago), query)
        case "/api/companies/c1/organisations/counts":
            return organisationCounts(empty ? "[]" : organisations(ago))
        case let p where p.hasPrefix("/api/companies/c1/organisations/"):
            if p.hasSuffix("/history") {
                return clientHistory(ago)
            }
            let id = String(p.split(separator: "/").last ?? "")
            return organisationDetail(id: id, ago)
        case "/api/companies/c1/pipelines":
            return empty ? "[]" : "[\(pipeline(withStages: true, ago))]"
        case let p where p.hasPrefix("/api/companies/") && p.hasSuffix("/pipelines"):
            return empty ? "[]" : "[\(pipeline(withStages: true, ago))]".replacing(#""id":"p1""#, with: #""id":"c2-p1""#)
        case "/api/pipelines/p1", "/api/pipelines/c2-p1":
            return pipeline(withStages: true, ago)
        case let p where p.hasPrefix("/api/cases/") && p.hasSuffix("/crm-history"): return clientHistory(ago)
        case let p where p.hasPrefix("/api/cases/") && p.hasSuffix("-links"): return "[]"
        case let p where p.hasSuffix("/year-report"):
            return empty ? #"{"year":2026,"finished":0,"finishedByMonth":[0,0,0,0,0,0,0,0,0,0,0,0],"busiestDay":null,"agents":[],"decisions":{"count":0,"medianSeconds":null,"fastestSeconds":null},"deals":null,"spentCents":0}"# : yearReport
        case let p where p.hasSuffix("/agent-work-digest"):
            return empty ? #"{"since":"\#(ago(60_000))","sinceSource":"last_visit","agents":[]}"# : digest(ago)
        case let p where p.hasSuffix("/search/closing-deals"):
            return empty ? #"{"days":30,"deals":[],"total":0,"overdueCount":0}"# : ownDeals(closingDeals, p)
        case let p where p.hasSuffix("/search/pipeline-summary"):
            return empty ? #"{"total":0,"valueByCurrency":[],"stages":[],"topDeals":[],"owners":[],"missing":{"closeDate":0,"value":0,"owner":0,"organisation":0,"deals":[]}}"# : ownDeals(openSales, p)
        case let p where p.hasSuffix("/search/won-lost"):
            return empty ? #"{"days":30,"won":{"count":0,"valueByCurrency":[],"deals":[]},"lost":{"count":0,"valueByCurrency":[],"deals":[],"reasons":[]}}"# : ownDeals(closedSales, p).replacing(#""days":30"#, with: #""days":\#(query.firstMatch(of: /days=(\d+)/)?.1 ?? "30")"#)
        case let p where p.hasSuffix("/search/recent-client-activity"):
            return empty ? #"{"days":7,"activity":[],"total":0,"clientCount":0,"byKind":[]}"# : recentContact(ago, days: query.firstMatch(of: /days=(\d+)/).flatMap { Double($0.1) } ?? 7)
        case let p where p.hasSuffix("/search/quiet-clients"):
            return empty ? #"{"days":30,"clients":[],"total":0}"# : ownDeals(quietDeals(ago), p)
        case "/api/pipelines/p1/cases", "/api/pipelines/c2-p1/cases":
            return empty ? "[]" : deals(ago)
        case "/api/companies/c1/projects":
            return empty ? "[]" : DemoMode.timelineDemo ? timelineProjects : projects
        case "/api/companies/c1/goals":
            return empty ? "[]" : "[\(goals.joined(separator: ","))]"
        case let p where p.hasPrefix("/api/companies/") && p.hasSuffix("/goals"):
            return "[]"
        case let p where p.hasPrefix("/api/goals/") && p.hasSuffix("/check-ins"):
            return #"[{"id":"k1","authorUserId":"u1","body":"Three signed. Two more calls this week.","progressPercent":60,"blockers":[],"createdAt":"\#(ago(90_000))"}]"#
        case let p where p.hasPrefix("/api/goals/"):
            return goalDetail
        case "/api/companies/c1/deliverables":
            return empty ? #"{"deliverables":[],"total":0}"# : deliverables(ago)
        default:
            return nil
        }
    }

    /// As an import from another CRM leaves it: files with and without a copy, and a planned call.
    private static func clientHistory(_ ago: (TimeInterval) -> String) -> String {
        """
        {"lastContactAt":"\(ago(90_000))",
         "cases":[{"id":"d4","title":"Harbour Innovation Day 2027","pipelineId":"p1","pipelineName":"New business","stageName":"Negotiation","terminalKind":null,
                   "projects":[{"id":"pr1","name":"Innovation Day","status":"in_progress"}],
                   "tasks":[{"id":"t1","identifier":"GRE-4210","title":"Launch the client portal","status":"in_progress"},{"id":"t2","identifier":"GRE-4198","title":"Send the running order","status":"done"}]}],
         "timeline":[{"id":"e1","kind":"activity","activityType":"call","subject":"Agree the running order","body":null,"occurredAt":"\(ago(-86_400))","durationMinutes":30,"done":false,"ownerName":"John","contactName":"Sarah Okafor"},
                     {"id":"e2","kind":"note","subject":null,"body":"Sarah wants two student speakers.","occurredAt":"\(ago(90_000))"},
                     {"id":"e3","kind":"field_change","subject":"Value changed","occurredAt":"\(ago(95_000))"}],
         "files":[{"id":"pdf1","name":"Running order 2026.pdf","contentType":"application/pdf","byteSize":48210,"addedAt":"\(ago(900_000))","contentPath":"/api/attachments/pdf1/content","remoteUrl":null},
                  {"id":"f2","name":"Venue plan","contentType":null,"byteSize":null,"addedAt":"\(ago(1_900_000))","contentPath":null,"remoteUrl":"https://harbour.example/plan"},
                  {"id":"f3","name":"Old contract.docx","contentType":null,"byteSize":null,"addedAt":null,"contentPath":null,"remoteUrl":null}]}
        """
    }

    private static func organisations(_ ago: (TimeInterval) -> String) -> String {
        """
        [{"id":"o1","name":"Harbour Business School","status":"client","website":"https://harbour.example","industry":"Education","country":"United Kingdom",
          "domain":"harbour.example","phone":"+44 20 7946 0123","email":"partners@harbour.example","tags":["Innovation Day","Telesales"],"updatedAt":"\(ago(3600))",
          "notes":"Sarah signs, James runs the day. Term starts on 11 January.","crmFields":[{"key":"a1","label":"Lead source","value":"Referral"},{"key":"a2","label":"Interests","value":["Events","Telesales"]},{"key":"a3","label":"Students","value":2400}],
          "keyContacts":[{"id":"k1","name":"Sarah Okafor","role":"Head of Partnerships","email":"sarah@harbour.example","phone":"+44 7700 900123"}],"contactCount":3,
          "pipelines":[{"caseId":"d4","pipelineId":"p1","pipelineName":"New business","stageId":"s4","stageName":"Negotiation"}]},
         {"id":"o2","name":"Meridian","status":"client","website":"meridian.example","industry":"Professional services","country":"United Kingdom",
          "updatedAt":"\(ago(86_400))","keyContacts":[{"id":"k2","name":"Daniel Mensah","role":"Managing Director"}],"contactCount":1},
         {"id":"o3","name":"Lumen Events","status":"prospect","industry":"Events","country":"Ghana","domain":"lumen.example","updatedAt":"\(ago(7200))",
          "pipelines":[{"caseId":"d2","pipelineId":"p1","pipelineName":"New business","stageId":"s3","stageName":"Proposal"}]},
         {"id":"o4","name":"Northwind Logistics","status":"target","industry":"Logistics","country":"Netherlands"},
         {"id":"o5","name":"Ashford Capital","status":"former","industry":"Finance","country":"United Kingdom"}]
        """
    }

    private static func list(_ json: String) -> [[String: Any]] {
        (try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [[String: Any]]) ?? []
    }

    private static func text(_ value: Any) -> String {
        (try? JSONSerialization.data(withJSONObject: value)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    /// The server's page: filtered by status and search. Without `limit`, the bare list.
    private static func organisationPage(_ json: String, _ query: String) -> String {
        let items = URLComponents(string: "?\(query)")?.queryItems ?? []
        func asked(_ name: String) -> String? { items.first { $0.name == name }?.value }
        let rows = list(json).filter { row in
            (asked("status").map { row["status"] as? String == $0 } ?? true)
                && (asked("q").map { ((row["name"] as? String) ?? "").localizedCaseInsensitiveContains($0) } ?? true)
        }
        return asked("limit") == nil ? text(rows) : text(["items": rows, "nextCursor": NSNull()])
    }

    private static func organisationCounts(_ json: String) -> String {
        let rows = list(json)
        var counts = ["all": rows.count]
        for row in rows { counts[row["status"] as? String ?? "client", default: 0] += 1 }
        return text(counts)
    }

    private static func organisationDetail(id: String, _ ago: (TimeInterval) -> String) -> String {
        let all = (try? JSONSerialization.jsonObject(with: Data(organisations(ago).utf8)) as? [[String: Any]]) ?? []
        var org = all.first { $0["id"] as? String == id } ?? all.first ?? [:]
        org["contacts"] = [
            ["id": "k1", "name": "Sarah Okafor", "role": "Head of Partnerships", "email": "sarah@example.com", "phone": "+44 7700 900123"],
            ["id": "k3", "name": "James Whitfield", "role": "Programme Director", "email": "james@example.com"],
            ["id": "k4", "name": "Amara Boateng", "role": "Events Lead", "phone": "+44 7700 900456"],
        ]
        return (try? JSONSerialization.data(withJSONObject: org)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    private static func pipeline(withStages: Bool, _ ago: (TimeInterval) -> String) -> String {
        """
        {"id":"p1","key":"new-business","name":"New business","description":"From first conversation to signed work.",
         "stageCount":5,"openCaseCount":6,"attentionCount":2,"lastActivityAt":"\(ago(1800))","archivedAt":null,
         "stages":[{"id":"s1","key":"lead","name":"Lead","position":0,"openCaseCount":2},
                   {"id":"s2","key":"qualified","name":"Qualified","position":1,"openCaseCount":1},
                   {"id":"s3","key":"proposal","name":"Proposal","position":2,"openCaseCount":2},
                   {"id":"s4","key":"negotiation","name":"Negotiation","position":3,"openCaseCount":1},
                   {"id":"s5","key":"won","name":"Won","kind":"terminal","position":4,"openCaseCount":0}]}
        """
    }

    private static func deals(_ ago: (TimeInterval) -> String) -> String {
        let stageNames = ["s1": "Lead", "s2": "Qualified", "s3": "Proposal", "s4": "Negotiation"]
        func deal(_ id: String, _ key: String, _ title: String, _ summary: String, _ stage: String, _ seconds: TimeInterval,
                  org: String, extra: String = "") -> String {
            """
            {"case":{"id":"\(id)","title":"\(title)","summary":"\(summary)","stageId":"\(stage)","caseKey":"\(key)","version":1,
              "organisationId":"\(org)","updatedAt":"\(ago(seconds))"\(extra)},
             "stage":{"id":"\(stage)","name":"\(stageNames[stage] ?? "")"},"stageEnteredAt":"\(ago(seconds))"}
            """
        }
        return "[" + [
            deal("d1", "NB-14", "Northwind AI readiness review", "Intro call booked with their COO.", "s1", 18 * 86_400, org: "o4"),
            deal("d6", "NB-17", "Ashford Capital re-engagement", "Former client; new CFO keen to talk.", "s1", 5 * 3600, org: "o5"),
            deal("d5", "NB-12", "Meridian agent rollout, phase 2", "Scope agreed in principle.", "s2", 4 * 86_400, org: "o2",
                 extra: #","pendingSuggestion":{"toStageKey":"proposal"}"#),
            deal("d2", "NB-09", "Lumen Events event operations", "Proposal sent; waiting on budget sign-off.", "s3", 6 * 86_400, org: "o3",
                 extra: #","pendingSuggestion":{"toStageKey":"negotiation"},"fields":{"amount":"12500","currency":"GBP"}"#),
            deal("d3", "NB-11", "Harbour telesales automation", "Second draft of the Q1 proposal.", "s3", 86_400, org: "o1"),
            deal("d4", "NB-05", "Harbour Innovation Day 2027", "Terms agreed; legal reviewing.", "s4", 3 * 86_400, org: "o1",
                 extra: #","fields":{"value":48000,"currency":"GBP"}"#),
        ].joined(separator: ",") + "]"
    }

    /// Everest finished six tasks (more than a card opens with), Mica met one error three times and asked one question.
    private static func digest(_ ago: (TimeInterval) -> String) -> String {
        func item(_ kind: String, _ label: String, _ hours: Double, _ task: String?) -> String {
            let id = task.map { "\"\($0)\"" } ?? "null"
            return #"{"kind":"\#(kind)","label":"\#(label)","at":"\#(ago(hours * 3_600))","issueId":\#(id),"issueIdentifier":\#(id),"runId":null}"#
        }
        let everest = [("GRE-4211", "Run the release checks on staging"), ("GRE-4212", "Write the release notes"), ("GRE-4213", "Check the rollback steps"),
                       ("GRE-4117", "Send the November invoices"), ("GRE-4122", "Check the Pipedrive export"), ("GRE-4150", "Move the backups to the new disk")]
            .enumerated().map { item("task_finished", "Finished \($1.0): \($1.1)", Double($0) * 2 + 1, $1.0) }
            + [item("task_started", "Started GRE-4211: Run the release checks on staging", 3, "GRE-4211"), item("task_started", "Started GRE-4222: Book the venue for Innovation Day", 4, "GRE-4222")]
        let mica = [item("decision_raised", "Asked you a question on GRE-4101: Pick the new board header and build it in the design system", 2, "GRE-4101")]
            + [5.0, 6, 7].map { item("run_failed", "Run failed on GRE-4131: Choose the photo for the January newsletter", $0, "GRE-4131") }
        return #"""
        {"since":"\#(ago(60_000))","sinceSource":"last_visit","agents":[
          {"agentId":"ag1","agentName":"Everest","items":[\#(everest.joined(separator: ","))]},
          {"agentId":"ag2","agentName":"Mica","items":[\#(mica.joined(separator: ","))]}]}
        """#
    }

    private static let yearReport = """
    {"year":2026,"finished":3184,"finishedByMonth":[62,88,121,164,190,233,248,276,341,498,452,511],"busiestDay":{"date":"2026-10-14","finished":47},
     "agents":[{"agentId":"ag1","name":"Everest","finished":1130},{"agentId":"ag2","name":"Mica","finished":874},{"agentId":"ag3","name":"Ridge","finished":602},
       {"agentId":"ag4","name":"Summit","finished":341},{"agentId":"ag5","name":"Quill","finished":237}],
     "decisions":{"count":418,"medianSeconds":2460,"fastestSeconds":8},
     "deals":{"won":14,"lost":9,"wonValueByCurrency":[{"currency":"GBP","value":186400},{"currency":"EUR","value":22000}]},"spentCents":684250}
    """

    /// With several companies (`-GSAMTwoCompanies YES`) each has the same deals under its own ids.
    private static func ownDeals(_ body: String, _ path: String) -> String {
        path.contains("/c1/") ? body : body.replacingOccurrences(of: #""caseId":""#, with: #""caseId":"\#(path.split(separator: "/")[2])-"#)
    }

    /// The board's six deals; four of them without what the numbers need.
    private static let openSales = """
    {"ownerFilter":null,"total":6,"valueByCurrency":[{"currency":"GBP","value":60500,"count":2},{"currency":null,"value":0,"count":4}],"stages":[
      {"pipelineId":"p1","pipelineName":"New business","stageName":"Lead","count":2,"valueByCurrency":[]},
      {"pipelineId":"p1","pipelineName":"New business","stageName":"Qualified","count":1,"valueByCurrency":[]},
      {"pipelineId":"p1","pipelineName":"New business","stageName":"Proposal","count":2,"valueByCurrency":[{"currency":"GBP","value":12500}]},
      {"pipelineId":"p1","pipelineName":"New business","stageName":"Negotiation","count":1,"valueByCurrency":[{"currency":"GBP","value":48000}]}],
     "topDeals":[],"owners":[{"owner":null,"count":6,"valueByCurrency":[]}],"missing":{"closeDate":4,"value":4,"owner":6,"organisation":0,"deals":[
      {"caseId":"d1","title":"Northwind AI readiness review","pipelineName":"New business","stageName":"Lead","missing":["closeDate","value","owner"],"href":"/GRE/pipelines/p1/items/d1"},
      {"caseId":"d6","title":"Ashford Capital re-engagement","pipelineName":"New business","stageName":"Lead","missing":["closeDate","value","owner"],"href":"/GRE/pipelines/p1/items/d6"},
      {"caseId":"d5","title":"Meridian agent rollout, phase 2","pipelineName":"New business","stageName":"Qualified","missing":["closeDate","value","owner"],"href":"/GRE/pipelines/p1/items/d5"},
      {"caseId":"d3","title":"Harbour telesales automation","pipelineName":"New business","stageName":"Proposal","missing":["closeDate","value","owner"],"href":"/GRE/pipelines/p1/items/d3"},
      {"caseId":"d2","title":"Lumen Events event operations","pipelineName":"New business","stageName":"Proposal","missing":["owner"],"href":"/GRE/pipelines/p1/items/d2"}]}}
    """

    private static var closedSales: String {
        func day(_ ago: Double) -> String { YourDayModel.isoDay(Date().addingTimeInterval(-ago * 86_400)) }
        return """
        {"days":30,"won":{"count":2,"valueByCurrency":[{"currency":"GBP","value":31000},{"currency":"EUR","value":4200}],"deals":[
          {"caseId":"w1","title":"Meridian support contract","pipelineName":"New business","organisationName":"Meridian","closedOn":"\(day(3))","value":31000,"currency":"GBP","lostReason":null,"href":"/GRE/pipelines/p1/items/w1"},
          {"caseId":"w2","title":"Lumen Events pilot","pipelineName":"New business","organisationName":"Lumen Events","closedOn":"\(day(17))","value":4200,"currency":"EUR","lostReason":null,"href":"/GRE/pipelines/p1/items/w2"}]},
         "lost":{"count":3,"valueByCurrency":[{"currency":"GBP","value":9000}],"deals":[
          {"caseId":"l1","title":"Harbour alumni portal","pipelineName":"New business","organisationName":"Harbour Business School","closedOn":"\(day(9))","value":9000,"currency":"GBP","lostReason":"No budget this year","href":"/GRE/pipelines/p1/items/l1"}],
          "reasons":[{"reason":"No budget this year","count":2},{"reason":"Chose another supplier","count":1}]}}
        """
    }

    /// One past its date, one due soon that also went quiet.
    private static var closingDeals: String {
        func day(_ offset: Double) -> String { YourDayModel.isoDay(Date().addingTimeInterval(offset * 86_400)) }
        return """
        {"days":30,"total":2,"overdueCount":1,"valueByCurrency":[{"currency":"GBP","value":60500,"count":2}],"deals":[
          {"caseId":"d2","title":"Lumen Events event operations","pipelineName":"New business","stageName":"Proposal","organisationName":"Lumen Events",
           "expectedCloseDate":"\(day(-12))","overdue":true,"value":12500,"currency":"GBP","href":"/GRE/pipelines/p1/items/d2"},
          {"caseId":"d4","title":"Harbour Innovation Day 2027","pipelineName":"New business","stageName":"Negotiation","organisationName":"Harbour Business School",
           "expectedCloseDate":"\(day(9))","overdue":false,"value":48000,"currency":"GBP","href":"/GRE/pipelines/p1/items/d4"}]}
        """
    }

    private static func recentContact(_ ago: (TimeInterval) -> String, days: Double) -> String {
        let all: [(hours: Double, kind: String, title: String, client: String, owner: String, path: String)] = [
            (3, "Call", "Pricing for the second site", "Northwind AI readiness review", "Ben", "pipelines/p1/items/d1"),
            (5, "Email", "Dates for the workshop", "Harbour Business School", "Ada", "organisations/o1"),
            (27, "Meeting", "Quarterly review", "Harbour Business School", "John", "organisations/o1"),
            (76, "Note", "Prefers a call to an email", "Harbour Business School", "John", "organisations/o1"),
            (460, "Call", "First call", "Lumen Events event operations", "Ben", "pipelines/p1/items/d2"),
        ]
        let listed = all.filter { $0.hours <= days * 24 }
        return #"{"days":\#(Int(days)),"total":\#(listed.count),"clientCount":\#(Set(listed.map(\.client)).count),"byKind":[],"activity":["# + listed.enumerated().map { index, one in
            #"{"id":"rc\#(index)","kindLabel":"\#(one.kind)","title":"\#(one.title)","clientName":"\#(one.client)","ownerName":"\#(one.owner)","occurredAt":"\#(ago(one.hours * 3_600))","href":"/GRE/\#(one.path)"}"#
        }.joined(separator: ",") + "]}"
    }

    private static func quietDeals(_ ago: (TimeInterval) -> String) -> String {
        func deal(_ id: String, _ title: String, _ stage: String, _ client: String, days: Int, last: String?) -> String {
            """
            {"caseId":"\(id)","title":"\(title)","pipelineId":"p1","pipelineName":"New business","stageName":"\(stage)","organisationName":"\(client)",
             "lastTouchAt":\(last == nil ? "null" : "\"\(ago(Double(days) * 86_400))\""),"lastTouchLabel":\(last.map { "\"\($0)\"" } ?? "null"),"quietDays":\(days),"href":"/GRE/pipelines/p1/items/\(id)"}
            """
        }
        return #"{"days":30,"total":3,"clients":["# + [
            deal("d6", "Ashford Capital re-engagement", "Lead", "Ashford Capital", days: 63, last: "Email: Hello from the new CFO"),
            deal("d2", "Lumen Events event operations", "Proposal", "Lumen Events", days: 45, last: "Call: Budget sign-off"),
            deal("d1", "Northwind AI readiness review", "Lead", "Northwind Logistics", days: 41, last: nil),
        ].joined(separator: ",") + "]}"
    }

    private static let projects = """
    [{"id":"pr1","urlKey":"innovation-day","name":"Innovation Day","description":"Harbour Innovation Day: agenda, decks and live demos.",
      "status":"in_progress","targetDate":"2027-01-22","taskCount":24,"doneTaskCount":17},
     {"id":"pr2","urlKey":"gsam-iphone","name":"GSAM iPhone app","description":"The native companion to GSAM.",
      "status":"in_progress","targetDate":"2027-02-14","taskCount":40,"doneTaskCount":22},
     {"id":"pr3","name":"Website refresh","status":"planned","taskCount":8,"doneTaskCount":0},
     {"id":"pr4","name":"Meridian onboarding","status":"completed","taskCount":12,"doneTaskCount":12}]
    """

    /// Dates around today, so the statuses hold whenever the demo runs:
    /// on track, at risk, late, done and ongoing.
    private static func day(_ offset: Int) -> String {
        let date = Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date()
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private static var timelineProjects: String {
        let ago = DemoExtra.ago
        func project(_ id: String, _ name: String, status: String, started: Int, due: Int?, done: Int, of total: Int, lead: String, color: String) -> String {
            let target = due.map { #""targetDate":"\#(day($0))","# } ?? ""
            return """
            {"id":"\(id)","name":"\(name)","status":"\(status)",\(target)"createdAt":"\(ago(TimeInterval(started) * 86_400))",
             "taskCount":\(total),"doneTaskCount":\(done),"leadAgentId":"\(lead)","color":"\(color)"}
            """
        }
        return "[" + [
            project("pr1", "Innovation Day", status: "in_progress", started: 42, due: 29, done: 15, of: 25, lead: "ag1", color: "#10B981"),
            project("pr2", "GSAM iPhone app", status: "in_progress", started: 64, due: 58, done: 22, of: 40, lead: "ag2", color: "#6366F1"),
            project("pr3", "Harbour telesales automation", status: "in_progress", started: 50, due: 6, done: 4, of: 12, lead: "ag3", color: "#F59E0B"),
            project("pr4", "Meridian agent rollout", status: "in_progress", started: 70, due: -4, done: 11, of: 14, lead: "ag1", color: "#0EA5E9"),
            project("pr5", "Lumen Events event operations", status: "in_progress", started: 24, due: 3, done: 3, of: 10, lead: "ag2", color: "#F43F5E"),
            project("pr6", "Website refresh", status: "planned", started: 9, due: 84, done: 2, of: 18, lead: "ag2", color: "#8B5CF6"),
            project("pr7", "Brand guidelines v2", status: "completed", started: 55, due: -9, done: 12, of: 12, lead: "ag2", color: "#84CC16"),
            project("pr8", "Weekly ops reporting", status: "in_progress", started: 30, due: nil, done: 6, of: 9, lead: "ag3", color: "#14B8A6"),
            project("pr9", "Agent knowledge base", status: "in_progress", started: 12, due: nil, done: 2, of: 10, lead: "ag1", color: "#A855F7"),
        ].joined(separator: ",") + "]"
    }

    /// One late, one behind plan (which turns the goal above it red), one due soon and one nobody has touched.
    private static var goals: [String] {
        let ago = DemoExtra.ago
        return [
            #"{"id":"g1","title":"Win 5 new clients this quarter","level":"company","status":"active","targetDate":"\#(day(90))","targetValue":"5","currentValue":"3","unit":"clients","updatedAt":"\#(ago(90_000))","ragRollup":{"status":"red","red":1,"amber":0,"green":0},"progress":{"percent":60,"done":6,"open":4,"blocked":0,"total":10}}"#,
            #"{"id":"g2","title":"Ship the GSAM iPhone app","level":"team","status":"active","targetDate":"\#(day(45))","updatedAt":"\#(ago(41 * 86_400))","progress":{"percent":55,"done":22,"open":16,"blocked":2,"total":40}}"#,
            #"{"id":"g3","title":"Deliver Innovation Day","level":"team","status":"active","targetDate":"\#(day(6))","progress":{"percent":71,"done":17,"open":7,"blocked":1,"total":24}}"#,
            #"{"id":"g4","title":"Book 20 discovery calls","parentId":"g1","status":"active","kind":"kpi","targetValue":20,"currentValue":11,"unit":"calls","targetDate":"\#(day(30))","kpiStatus":{"status":"red","reason":"behind_plan","gapPercent":24.5,"plannedValue":14,"latestDate":"\#(day(-3))"},"progress":{"percent":55,"done":7,"open":3,"blocked":0,"total":10}}"#,
            #"{"id":"g5","title":"Publish the Greatstone method","status":"achieved","progress":{"percent":100,"done":5,"open":0,"blocked":0,"total":5}}"#,
            #"{"id":"g6","title":"Renew the Meridian agreement","level":"team","status":"active","targetDate":"\#(day(-5))","progress":{"percent":100,"done":4,"open":0,"blocked":0,"total":4}}"#,
        ]
    }

    private static var goalDetail: String {
        let detail = goals[0].dropLast()
        return detail + #","subGoals":[\#(goals[3])],"milestones":[{"id":"m1","identifier":"GRE-210","title":"Harbour renewal signed","status":"done"},{"id":"m2","identifier":"GRE-233","title":"Lumen Events proposal accepted","status":"in_progress"},{"id":"m3","identifier":"GRE-240","title":"Northwind discovery call","status":"todo"}]}"#
    }

    private static func deliverables(_ ago: (TimeInterval) -> String) -> String {
        func item(_ id: String, _ title: String, _ kind: String, _ stage: String, _ project: String, _ seconds: TimeInterval, file: String = "") -> String {
            """
            {"id":"\(id)","title":"\(title)","kind":"\(kind)","stage":"\(stage)",\(file)"issue":{"id":"t2","identifier":"GRE-4101","title":"Pick the new board header"},
             "project":{"id":"pr1","name":"\(project)"},"createdByAgent":{"id":"ag2","name":"Mica"},"updatedAt":"\(ago(seconds))"}
            """
        }
        let items = [
            item("w1", "Innovation Day deck", "deck", "in_review", "Innovation Day", 3600,
                 file: #""openPath":"/api/demo/files/w1","contentType":"application/vnd.openxmlformats-officedocument.presentationml.presentation","#),
            item("w2", "Q1 proposal for Harbour", "proposal", "approved", "Innovation Day", 5 * 3600,
                 file: #""openPath":"/api/demo/files/w2","contentType":"application/pdf","#),
            item("w3", "Lumen Events event operations brief", "brief", "draft", "New business", 86_400),
            item("w4", "iPhone app onboarding mockup", "mockup", "delivered", "GSAM iPhone app", 2 * 86_400,
                 file: #""openPath":"/api/demo/files/mockup.png","contentType":"image/png","#),
            item("w5", "Monthly agent spend report", "report", "delivered", "Operations", 3 * 86_400,
                 file: #""openPath":"/api/demo/files/w5","originalFilename":"agent-spend.xlsx","#),
            item("w7", "Event microsite", "prototype", "in_review", "Innovation Day", 4 * 86_400,
                 file: #""url":"https://example.com","#),
            item("w6", "Follow-up email to Meridian", "email", "draft", "Meridian onboarding", 4 * 86_400),
        ]
        return #"{"deliverables":[\#(items.joined(separator: ","))],"total":\#(items.count)}"#
    }
}
#endif
