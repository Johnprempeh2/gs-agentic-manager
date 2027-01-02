#if DEBUG
import Foundation

/// Sample answers for the newer screens, kept apart from DemoMode so each
/// feature owns its own sample data. Nil means "not mine".
enum DemoExtra {
    /// The agent profile: Everest leads a team, works two tasks, and had a busy week.
    private static func profile(path: String, query: String) -> String? {
        func task(_ id: String, _ key: String, _ title: String, _ status: String, _ agent: String, completed: Date? = nil, ago seconds: TimeInterval = 600) -> String {
            let run = status == "in_progress" ? "\"run-\(id)\"" : "null"
            let when = completed.map { $0.formatted(.iso8601) } ?? Self.ago(seconds)
            let done = completed.map { "\"\($0.formatted(.iso8601))\"" } ?? "null"
            return #"{"id":"\#(id)","companyId":"c1","identifier":"GRE-\#(key)","title":"\#(title)","description":null,"status":"\#(status)","priority":"medium","assigneeAgentId":"\#(agent)","assigneeUserId":null,"executionRunId":\#(run),"updatedAt":"\#(when)","lastActivityAt":"\#(when)","isUnreadForMe":false,"completedAt":\#(done)}"#
        }
        if path.hasSuffix("/agents") {
            return #"""
            [{"id":"ag1","avatarUrl":"/api/agent-avatars/gem-v1/gs-emerald/refined.brilliant.rest.png","name":"Everest","title":"Lead agent · Chief of staff","role":"ceo","status":"running","reportsTo":null,"budgetMonthlyCents":50000,"spentMonthlyCents":41850},
             {"id":"ag2","avatarUrl":"/api/agent-avatars/gem-v1/gs-orchid/refined.cushion.rest.png","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1","budgetMonthlyCents":20000,"spentMonthlyCents":6400},
             {"id":"ag3","avatarUrl":"/api/agent-avatars/gem-v1/gs-tide/refined.hexagon.rest.png","name":"Ridge","title":"Operations","role":"engineer","status":"idle","reportsTo":"ag1"},
             {"id":"ag4","name":"Summit","title":"Finance","role":"cfo","status":"running","reportsTo":"ag1"},
             {"id":"ag5","name":"Quill","title":"Writer","role":"general","status":"idle","reportsTo":"ag2"},
             {"id":"ag6","name":"Flint","title":"Engineer","role":"engineer","status":"idle","reportsTo":"ag3"}]
            """#
        }
        if path.hasSuffix("/issues"), query.contains("status=done") {
            // Finished across the week: 2, 3, 1, 4, 2, 0 and 3 today.
            let calendar = Calendar.current
            let today = calendar.startOfDay(for: .now)
            let titles = [
                "Send the November board pack", "Book the Innovation Day venue", "Reconcile the Stripe payouts",
                "Draft the hiring plan", "Answer the Northwind RFP", "Tidy the client folders",
                "Review the pricing page copy", "Close the Meridian phase 1 deal", "Brief Mica on the header",
                "Move the backups to the new disk", "Set up the weekly cost report", "Plan the December release",
                "Chase the overdue invoices", "Summarise the team's week", "Check the Pipedrive export",
            ]
            var rows: [String] = []
            for (back, count) in [6: 2, 5: 3, 4: 1, 3: 4, 2: 2, 1: 0, 0: 3].sorted(by: { $0.key > $1.key }) {
                for slot in 0 ..< count {
                    var when = calendar.date(byAdding: .day, value: -back, to: today)!.addingTimeInterval(TimeInterval(9 + slot * 2) * 3_600)
                    if when > .now { when = Date.now.addingTimeInterval(-TimeInterval(slot + 1) * 1_500) }
                    let index = rows.count
                    rows.append(task("pd\(index)", "\(4180 + index)", titles[index % titles.count], "done", "ag1", completed: when))
                }
            }
            return "[" + rows.joined(separator: ",") + "]"
        }
        if path.hasSuffix("/issues") {
            return "[" + [
                task("pr1", "4240", "Plan the Q1 hiring for the agent team", "in_progress", "ag1", ago: 90),
                task("pr2", "4241", "Review the new board header with Mica", "in_progress", "ag1", ago: 420),
                task("pr3", "4210", "Release v2026.12.2 to live", "in_review", "ag1", ago: 3_600),
                task("pr4", "4101", "Build the emerald header in the design system", "in_progress", "ag2", ago: 300),
                task("pr5", "4232", "Reconcile December spend", "in_progress", "ag4", ago: 200),
            ].joined(separator: ",") + "]"
        }
        if path.hasSuffix("/heartbeat-runs") {
            func run(_ id: String, _ status: String, _ seconds: TimeInterval, _ issue: String?) -> String {
                let finished = status == "running" ? "null" : "\"\(Self.ago(seconds))\""
                let context = issue.map { #"{"issueId":"\#($0)","wakeReason":"assignment"}"# } ?? #"{"wakeReason":"timer"}"#
                return #"{"id":"\#(id)","companyId":"c1","agentId":"ag1","status":"\#(status)","startedAt":"\#(Self.ago(seconds + 240))","finishedAt":\#(finished),"createdAt":"\#(Self.ago(seconds + 260))","error":null,"contextSnapshot":\#(context)}"#
            }
            let since = DemoMode.stuck ? [] : [
                run("r10", "running", 60, "pr1"),
                run("r9", "succeeded", 1_500, "pd14"),
                run("r8", "succeeded", 4_000, "pr2"),
            ]
            return "[" + (since + [
                run("r7", "failed", 9_000, DemoMode.stuck ? "t1" : "pr3"),
                run("r6", "succeeded", 14_000, nil),
                run("r5", "succeeded", 30_000, "pd13"),
                run("r4", "timed_out", 60_000, "pd10"),
                run("r3", "succeeded", 90_000, "pd9"),
                run("r2", "cancelled", 120_000, nil),
                run("r1", "succeeded", 170_000, "pd8"),
            ]).joined(separator: ",") + "]"
        }
        if path.hasSuffix("/instructions-bundle") {
            return #"{"agentId":"ag1","companyId":"c1","mode":"managed","entryFile":"AGENTS.md","editable":true,"warnings":[],"files":[]}"#
        }
        if path.hasSuffix("/instructions-bundle/file") {
            let content = """
            # Everest, chief of staff

            You run the Greatstone agent team for John.
            - Start each day with the morning summary and the decisions waiting on John.
            - Hand design work to Mica, operations to Ridge and money to Summit.
            - Ask John before anything that spends money, emails a client or ships to live.
            - Keep tasks small: one owner, one outcome, a due date.
            - Write plainly. Short sentences, no jargon.

            ## Every evening
            Post what finished, what is stuck and what starts tomorrow.
            """
            let body = try? JSONSerialization.data(withJSONObject: ["path": "AGENTS.md", "content": content])
            return body.map { String(decoding: $0, as: UTF8.self) }
        }
        return nil
    }

    static func body(path: String, query: String, method: String, empty: Bool, requestBody: Data? = nil) -> String? {
        if DemoMode.profileDemo, let watch = DemoWatch.body(path: path, query: query, method: method) { return watch }
        if method == "POST", let made = created(path: path, body: requestBody) { return made }
        if method == "GET", path.hasSuffix("/search") { return DemoSearch.body(query: query) }
        if DemoMode.profileDemo, method == "GET", let profile = profile(path: path, query: query) { return profile }
        if DemoMode.weekDemo, method == "GET", let week = DemoWeek.body(path: path, query: query) { return week }
        if DemoMode.teamDemo, method == "GET", let team = DemoTeam.body(path: path) { return team }
        // The org chart: a bigger team, one agent whose manager was removed.
        if DemoMode.opensOrgChart, path.hasSuffix("/agents") {
            return #"""
            [{"id":"ag1","name":"Everest","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null},
             {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1"},
             {"id":"ag3","name":"Ridge","title":"Operations","role":"engineer","status":"idle","reportsTo":"ag1"},
             {"id":"ag4","name":"Summit","title":"Finance","role":"cfo","status":"running","reportsTo":"ag1"},
             {"id":"ag5","name":"Quill","title":"Writer","role":"general","status":"idle","reportsTo":"ag2"},
             {"id":"ag6","name":"Flint","title":"Engineer","role":"engineer","status":"running","reportsTo":"ag3"},
             {"id":"ag7","name":"Harbor","title":"Support","role":"general","status":"paused","reportsTo":"ag3"},
             {"id":"ag8","name":"Sable","title":"Researcher","role":"researcher","status":"idle","reportsTo":"ag9"},
             {"id":"ag9","name":"Atlas","title":"Old lead","role":"general","status":"terminated","reportsTo":null}]
            """#
        }
        // Chat presence (server PR 1522): Everest has read John's question and is writing.
        if path.hasSuffix("/typing") || path.hasSuffix("/read-receipts") {
            guard DemoMode.showsChatPresence, path.hasPrefix("/api/issues/chat1/") else {
                return path.hasSuffix("/typing") ? #"{"typing":[]}"# : #"{"receipts":[]}"#
            }
            return path.hasSuffix("/typing")
                ? #"{"typing":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","expiresAt":null}]}"#
                : #"{"receipts":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","lastReadAt":"\#(ago(60))","lastReadCommentId":"m5"}]}"#
        }
        if DemoMode.showsChatPresence, path == "/api/issues/chat1/comments", method == "GET" {
            guard !query.contains("after=") else { return "[]" }
            // One rich reply (the range the chat renders) and short plain ones.
            func comment(_ id: String, agent: Bool, _ seconds: TimeInterval, _ body: String) -> [String: Any] {
                ["id": id, "issueId": "chat1", "authorType": agent ? "agent" : "user", "authorAgentId": agent ? "ag1" as Any : NSNull(),
                 "authorUserId": agent ? NSNull() : "u1" as Any, "createdAt": ago(seconds), "body": body]
            }
            let rows = [
                // APP-21: a screenshot, a PDF and an HTML page, one per message.
                comment("f3", agent: true, 30, "And the landing page for it."),
                comment("f2", agent: true, 50, "The numbers check is attached."),
                comment("f1", agent: true, 80, "Here is the dashboard after the change."),
                comment("m5", agent: false, 120, "Great. Can you add the Q4 numbers after the pricing slide?"),
                comment("m4b", agent: true, 540, Self.richReply),
                comment("m4", agent: true, 600, "The deck is ready. I put the **pricing** slide second."),
                comment("m2", agent: false, 3_600, "Can you make the Innovation Day deck shorter? Ten slides at most."),
                comment("m1", agent: true, 90_000, "Good morning John. Three tasks finished overnight."),
            ]
            return (try? JSONSerialization.data(withJSONObject: rows)).map { String(decoding: $0, as: UTF8.self) }
        }
        // Picking the lead (server PR 1524).
        if path.hasSuffix("/default-chat-agent") {
            return #"{"agent":{"id":"ag1","name":"Everest","urlKey":"everest"},"source":"lead","defaultChatAgentId":null}"#
        }
        if method == "PATCH", path.hasPrefix("/api/companies/") {
            return #"{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"}"#
        }
        if path.hasSuffix("/notification-preferences") {
            return #"{"decisions":true,"assignedTasks":true,"teamChat":false,"finishedWork":true,"dealsClosed":true,"agentStuck":true,"morningSummary":true,"morningSummaryHour":8,"eveningSummary":false,"eveningSummaryHour":18,"weeklyReport":true,"quietHoursStart":22,"quietHoursEnd":7,"quietWeekends":false,"pausedUntil":null}"#
        }
        if path.hasPrefix("/api/cases/"), path.hasSuffix("/events") {
            return #"{"items":[{"id":"e1","type":"ingested","createdAt":"\#(ago(20 * 86_400))","toStage":null,"actorAgent":null},{"id":"e2","type":"transitioned","createdAt":"\#(ago(3 * 86_400))","toStage":{"name":"Proposal"},"actorAgent":{"name":"Everest"}}],"pagination":{"nextOffset":null}}"#
        }
        if path.hasSuffix("/morning-summary") {
            return #"""
            {"companyId":"c1","generatedAt":"\#(ago(0))","since":"\#(ago(86_400))",
             "needsYou":{"count":2,"items":[]},
             "dueToday":{"count":4,"items":[{"id":"i22","identifier":"GRE-4222","title":"Book the venue for Innovation Day","dueDate":"\#(YourDayModel.isoDay(Date().addingTimeInterval(-3 * 86_400)))"},{"id":"i30","identifier":"GRE-4230","title":"Send the December invoice to Northwind","dueDate":null}]},
             "finished":{"count":5,"items":[{"id":"i09","identifier":"GRE-4209","title":"Draft the Innovation Day deck","dueDate":null},{"id":"i07","identifier":"GRE-4207","title":"Reconcile November spend","dueDate":null}]},
             "stuck":{"count":1,"items":[]},
             "deals":{"won":1,"lost":0,"items":[{"id":"c12","pipelineId":"p1","title":"Meridian agent rollout, phase 1","outcome":"won"}]},
             "dealNextSteps":{"count":1,"items":[{"id":"c14","identifier":null,"title":"Northwind AI readiness review: follow up with the COO","dueDate":null,"href":"/GRE/pipelines/p1/cases/c14"}]},
             "handoff":{"focus":{"text":"Finish the APNs release and test alerts on the phone","by":"Claude Code"},"threadCount":2,"threads":[],"waiting":null,"lastTool":null,"changesSince":1}}
            """#
        }
        if path.hasSuffix("/push/test") { return #"{"targets":1,"delivered":1}"# }
        // Voice: Everest's newest message is a voice note, and calls are on.
        if path.hasSuffix("/voice-calls/status") {
            return #"{"enabled":true,"detail":null,"speech":"local","model":"haiku","maxMinutes":30}"#
        }
        if path == "/api/issues/chat1/attachments" {
            return #"""
            [{"id":"vn1","issueCommentId":"m4","contentType":"audio/wav","byteSize":160044,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/vn1/content"},
             {"id":"img1","issueCommentId":"m2","contentType":"image/png","byteSize":48210,"originalFilename":"deck-draft.png","contentPath":"/api/attachments/img1/content"},
             {"id":"doc1","issueCommentId":"m2","contentType":"application/pdf","byteSize":284311,"originalFilename":"Innovation Day brief.pdf","contentPath":"/api/attachments/doc1/content"},
             {"id":"img-shot1","issueCommentId":"f1","contentType":"image/png","byteSize":61204,"originalFilename":"overnight-dashboard.png","contentPath":"/api/attachments/img-shot1/content"},
             {"id":"pdf1","issueCommentId":"f2","contentType":"application/pdf","byteSize":18342,"originalFilename":"November numbers check.pdf","contentPath":"/api/attachments/pdf1/content"},
             {"id":"html1","issueCommentId":"f3","contentType":"text/html","byteSize":2318,"originalFilename":"innovation-day.html","contentPath":"/api/attachments/html1/content"}]
            """#
        }
        if path.hasSuffix("/attachments"), method == "POST" {
            // Echo the uploaded file's name and type, so a photo shows as a photo.
            let form = String(decoding: requestBody ?? Data(), as: UTF8.self)
            let name = form.firstMatch(of: /filename="([^"]+)"/).map { String($0.1) } ?? "file"
            let type = form.firstMatch(of: /name="file"[^\r]*\r\nContent-Type: ([^\r]+)/).map { String($0.1) } ?? "application/octet-stream"
            let id = type.hasPrefix("image/") ? "img-sent-\(UUID().uuidString)" : "file-sent-\(UUID().uuidString)"
            return #"{"id":"\#(id)","issueCommentId":null,"contentType":"\#(type)","byteSize":\#(requestBody?.count ?? 0),"originalFilename":"\#(name)","contentPath":"/api/attachments/\#(id)/content"}"#
        }
        return DemoInbox.body(path: path, query: query, method: method, empty: empty)
            ?? DemoWorkspace.body(path: path, query: query, method: method, empty: empty)
            ?? (empty ? nil : DemoIntelligence.body(path: path, query: query, method: method))
    }

    /// An agent reply with a heading, lists, a table and code, for the chat demo.
    static let richReply = """
    ## Innovation Day deck, version 3

    The slides are ready, with your notes from Tuesday folded in: https://greatstone.example/decks/innovation-day-2026/v3

    **What changed**
    - Cut from 16 slides to **ten**
    - Pricing moved up to slide 2
      - The case studies went to the appendix
    - A new closing slide with *the ask*

    Next steps:
    1. You review it by Thursday
    2. Mica redraws the header (GRE-4241)
    3. We rehearse on Friday

    | Slide | Before | After |
    |---|---|---|
    | Pricing | 7 | 2 |
    | Case studies | 4 | Appendix |
    | Total | 16 | 10 |

    > Keep it under twenty minutes. Your note, Tuesday.

    To export a PDF yourself:
    ```bash
    gsam deck export innovation-day --format pdf --out ~/Desktop
    ```
    """

    /// Five seconds of a voice-like hum for the demo voice note.
    static let voiceNoteAudio: Data = {
        let rate = 16_000.0
        let samples = (0 ..< Int(rate * 5)).map { index -> Float in
            let time = Double(index) / rate
            let syllables = max(0, sin(time * .pi * 3.1)) * (0.6 + 0.4 * sin(time * 1.7))
            return Float(0.25 * syllables * sin(2 * .pi * 180 * time))
        }
        return WAV.encode(samples, inputRate: rate)
    }()

    /// The read-aloud for the briefing: a voice-like hum as long as the text
    /// would take to say, so the caption keeps pace. Nil when there is no text.
    static func speech(_ body: Data?) -> Data? {
        guard let sent = body.flatMap({ try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }),
              let text = sent["text"] as? String, !text.isEmpty else { return nil }
        let rate = 8_000.0
        let seconds = Double(text.count) / BriefingPlayer.charactersPerSecond
        let samples = (0 ..< Int(rate * seconds)).map { index -> Float in
            let time = Double(index) / rate
            let syllables = max(0, sin(time * .pi * 3.1)) * (0.6 + 0.4 * sin(time * 1.7))
            return Float(0.12 * syllables * sin(2 * .pi * 160 * time))
        }
        return WAV.encode(samples, inputRate: rate, targetRate: 8_000)
    }

    /// New tasks, projects, goals, clients and deals: what was sent, with an id.
    private static func created(path: String, body: Data?) -> String? {
        let sent = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        func echo(_ fields: [String: Any]) -> String {
            let row = sent.merging(fields) { _, new in new }
            return (try? JSONSerialization.data(withJSONObject: row)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        }
        switch path {
        // The demo keeps no state: a new task opens as the first sample task.
        case "/api/companies/c1/issues": return echo(["id": "t1", "identifier": "GRE-4210"])
        case "/api/companies/c1/projects": return echo(["id": "pr-new", "taskCount": 0])
        case "/api/companies/c1/goals": return echo(["id": "g-new", "status": "planned"])
        case "/api/companies/c1/organisations": return echo(["id": "o-new"])
        case let contacts where contacts.hasPrefix("/api/companies/c1/organisations/") && contacts.hasSuffix("/contacts"): return echo(["id": "ct-new"])
        case "/api/pipelines/p1/cases/batch":
            let item = (sent["items"] as? [[String: Any]])?.first ?? [:]
            var deal = item.merging(["id": "d-new", "version": 1, "caseKey": "DEAL-NEW"]) { _, new in new }
            deal["stageId"] = "s1"
            let rows: [[String: Any]] = [["ok": true, "created": true, "case": deal]]
            return (try? JSONSerialization.data(withJSONObject: rows)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
        default: return nil
        }
    }

    static func ago(_ seconds: TimeInterval) -> String {
        Date().addingTimeInterval(-seconds).formatted(.iso8601)
    }
}

#endif
