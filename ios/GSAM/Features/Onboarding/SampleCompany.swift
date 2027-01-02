import Foundation

/// The whole app on a made-up company, for someone with no GSAM yet (and for
/// a person reviewing the app). Nothing leaves the phone: `SampleServer`
/// answers every request from `SampleCompany.json`, in memory, and forgets it
/// all on the way out. No token is saved, and while it is open the widgets,
/// iPhone search, the Live Activity and alerts stay as they were.
enum SampleCompany {
    /// `.invalid` can never be a real address, so nothing could reach a server even by mistake.
    static let address = URL(string: "https://sample.gsam.invalid")!

    /// Its one company, as in `SampleCompany.json`.
    static let id = "harbour"
    /// What the visitor called it, for their enquiry. Nil while it has its own name.
    @MainActor static var ownName: String? { Faces.shared.name(id).flatMap { $0 == "Harbour Studio" ? nil : $0 } }

    /// Set by `SessionStore`, for the code that acts outside the app's own screens.
    nonisolated(unsafe) static var isOpen = false

    /// The visitor's own logo, chosen in the first look: the sample opens with it, and it is forgotten on the way out.
    nonisolated(unsafe) static var logo: Data?

    /// The settings that mean something with no server behind them (the tour asks for alerts, so not that one).
    static let settings: Set<String> = ["appearance", "whatsnew", "company", "lead", "updateLog", "about", "support"]
}

extension Session {
    var isSample: Bool { client.baseURL == SampleCompany.address }
}

/// The pretend server. It answers in the real server's shapes, so every screen
/// is the real screen; what someone changes (a decision, a message, a task)
/// stays changed until they leave.
actor SampleServer: HTTPTransport {
    private typealias Row = [String: Any]

    private struct Note {
        let id: String
        let by: String
        let body: String
        /// Later than now: still being written, so the chat shows the agent typing.
        let at: Date
    }

    private struct Call {
        let method: String
        let parts: [String]
        let query: [String: String]
        let body: Row
        func id(_ index: Int) -> String { parts.indices.contains(index) ? parts[index] : "" }
    }

    private let now: @Sendable () -> Date
    /// Tells the guide on Today what was tried.
    private let did: @Sendable (SampleGuide.Step) -> Void
    private var data: Row
    private var tasks: [Row] = []
    /// One that leaves was dealt with, whichever way.
    private var cards: [Row] { didSet { if cards.count < oldValue.count { did(.decide) } } }
    private var notes: [String: [Note]] = [:]
    private var read: [String: Date] = [:]
    private var archived: Set<String> = []
    private var layout: Row = [:]
    /// When the person last read what the agents did: half a day ago when the sample opens.
    private var visited: Date
    private var made = 100
    /// Photos chosen for agents, and the company's logo.
    private var photos: [String: Data] = [:]

    private static let me = "sam"
    private static let missing = "This part is not in the sample company. It works in your own GSAM."

    init(now: @escaping @Sendable () -> Date = { Date() }, did: @escaping @Sendable (SampleGuide.Step) -> Void = { _ in }, logo: Data? = SampleCompany.logo) {
        self.now = now
        self.did = did
        let start = now()
        visited = start.addingTimeInterval(-43_200)
        let file = Bundle.main.url(forResource: "SampleCompany", withExtension: "json").flatMap { try? Data(contentsOf: $0) } ?? Data("{}".utf8)
        data = Self.dated((try? JSONSerialization.jsonObject(with: file)) ?? [:], from: start) as? Row ?? [:]
        cards = data["cards"] as? [Row] ?? []
        if let logo, var companies = data["companies"] as? [Row], !companies.isEmpty {
            photos["logo"] = logo
            companies[0]["logoUrl"] = "/api/assets/logo/content"
            data["companies"] = companies
        }
        for (index, row) in (data["finished"] as? [[Any]] ?? []).enumerated() {
            let at = Self.stamp(start.addingTimeInterval(-60 * ((row[3] as? NSNumber)?.doubleValue ?? 0)))
            tasks.append(Self.task(["n": 61 + index, "title": row[0], "status": "done", "agent": row[1], "project": row[2], "at": at, "completedAt": at, "priority": "medium"]))
        }
        tasks += (data["tasks"] as? [Row] ?? []).map(Self.task)
        for (thread, lines) in data["comments"] as? [String: [[Any]]] ?? [:] {
            notes[thread] = lines.enumerated().map { index, line in
                Note(id: "\(thread)-\(index)", by: line[0] as? String ?? "", body: line[2] as? String ?? "",
                     at: start.addingTimeInterval(-60 * ((line[1] as? NSNumber)?.doubleValue ?? 0)))
            }
            // Ada's morning note is new; the rest was read last night.
            read[thread] = start.addingTimeInterval(thread == "chat-ada" ? -3_600 : 0)
        }
    }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let url = request.url ?? SampleCompany.address
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let sent = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? Row } ?? [:]
        let call = Call(method: request.httpMethod ?? "GET", parts: url.path().split(separator: "/").dropFirst().map(String.init),
                        query: Dictionary(query.map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { $1 }), body: sent)
        if call.id(0) == "sample-files", let file = rows("deliverables").first(where: { $0["id"] as? String == call.id(1) }) {
            return Self.reply(200, Data((file["body"] as? String ?? "").utf8), url, type: "text/markdown")
        }
        if call.id(0) == "assets", let photo = photos[call.id(1)] { return Self.reply(200, photo, url, type: "image/jpeg") }
        // The one file in the form: a JPEG or a PNG, from its first bytes to the line before the closing boundary.
        if call.method == "POST", call.parts.suffix(2) == ["assets", "images"] || call.parts.last == "logo", let body = request.httpBody,
           let start = [Data([0xFF, 0xD8, 0xFF]), Data([0x89, 0x50, 0x4E, 0x47])].compactMap({ body.range(of: $0)?.lowerBound }).min(),
           let end = body.range(of: Data("\r\n--".utf8), options: .backwards, in: start..<body.endIndex) {
            made += 1
            photos["photo-\(made)"] = body[start..<end.lowerBound]
            return Self.reply(201, Self.json(["assetId": "photo-\(made)"]), url)
        }
        guard let answer = answer(call) else { return Self.reply(404, Self.json(["error": Self.missing]), url) }
        return Self.reply(200, Self.json(answer), url)
    }

    // MARK: Routes

    /// The answer to a request; nil is a part the sample does not have.
    private func answer(_ call: Call) -> Any? {
        // Ids sit at every other place in the server's paths: "issues/*/comments".
        let shape = call.method + " " + call.parts.enumerated().map { $0 % 2 == 1 ? "*" : $1 }.joined(separator: "/")
        switch call.method + " " + call.parts.joined(separator: "/") {
        case "GET cli-auth/me": return data["account"]
        case "POST cli-auth/revoke-current": return [:] as Row
        case "GET companies": return data["companies"]
        case "GET instance/settings/experimental": return ["enablePipelines": true]
        case "GET sidebar-preferences/me/layout": return ["layout": layout]
        case "PUT sidebar-preferences/me/layout": layout = call.body["layout"] as? Row ?? [:]; return ["layout": layout]
        default: break
        }
        switch shape {
        case "GET companies/*": return row("companies", call.id(1))
        case "PATCH companies/*":
            var fields = call.body
            if let logo = fields["logoAssetId"] { fields["logoUrl"] = (logo as? String).map { "/api/assets/\($0)/content" as Any } ?? NSNull() }
            if fields["logoAssetId"] is String || fields["name"] is String { did(.brand) }
            set("companies", call.id(1), fields)
            return row("companies", call.id(1))
        case "GET companies/*/agents": return rows("agents")
        case "GET companies/*/default-chat-agent": return [:] as Row
        case "GET companies/*/user-directory":
            return ["users": rows("people").map { ["principalId": $0["id"] ?? "", "status": "active", "user": $0] as Row }]
        case "GET companies/*/labels", "GET companies/*/approvals": return call.id(2) == "labels" ? [] : approvals
        case "GET companies/*/resource-memberships/*": return ["starredProjectIds": data["starred"] ?? [], "starredAgentIds": data["starredAgents"] ?? []]
        case "PUT companies/*/resource-memberships/*/projects/*": star("starred", call); return [:] as Row
        case "PUT companies/*/resource-memberships/*/agents/*": star("starredAgents", call); return [:] as Row
        case "GET companies/*/weekly-report": return ["pipeline": ["added": 1, "moved": 3, "won": 0, "lost": 0]]
        case "GET companies/*/year-report": return yearReport(call.query["year"].flatMap(Int.init) ?? 0)
        case "GET companies/*/voice-calls/*": return ["enabled": false, "detail": Self.missing]
        case "GET companies/*/calendar": return calendar(mine: call.query["scope"] == "mine")
        case "GET companies/*/morning-summary": return summary
        case "GET companies/*/agent-work-digest": return digest
        case "POST companies/*/agent-work-digest/*":
            visited = now()
            return ["companyId": "harbour", "lastVisitedAt": Self.stamp(visited)] as Row
        case "GET companies/*/blocked-work": return blocked
        case "GET companies/*/activity/*": return updates
        case "GET companies/*/search": return search(call.query["q"] ?? "")
        case "GET companies/*/heartbeat-runs": return runs(call.query["agentId"] ?? "")
        case "GET agents/*/instructions-bundle": return ["entryFile": "AGENTS.md"]
        case "GET agents/*/instructions-bundle/*": return ["content": (data["instructions"] as? Row)?[call.id(1)] ?? ""]
        case "PATCH agents/*":
            if let look = call.body["appearance"] as? Row {
                let part = { (key: String) in look[key] as? String ?? "face" }
                let photo = (look["photo"] as? String).map { "/api/assets/\($0)/content" }
                set("agents", call.id(1), ["appearance": look, "avatarUrl": photo ?? "/api/agent-avatars/gem-v2/\(part("paletteId"))/\(part("gemStyle")).\(part("gemCut")).\(part("mark"))\((look["wears"] as? String).map { ".\($0)" } ?? "").rest.png"])
            }
            return row("agents", call.id(1))
        case "POST agents/*/pause", "POST agents/*/resume":
            set("agents", call.id(1), ["status": call.id(2) == "pause" ? "paused" : "idle"]); return row("agents", call.id(1))

        // Tasks
        case "GET companies/*/issues": return list(call.query)
        case "POST companies/*/issues": return create(call.body)
        case "GET issues/*": return full(call.id(1))
        case "PATCH issues/*": change(call.id(1), call.body); return full(call.id(1))
        case "GET issues/*/tree": return tree(under: call.id(1))
        case "GET projects/*/tree": return tree(of: call.id(1))
        case "GET issues/*/comments": return thread(call.id(1), call.query)
        case "POST issues/*/comments": return say(call)
        case "POST issues/*/read": read[call.id(1)] = now(); touch(call.id(1), ["isUnreadForMe": false]); return [:] as Row
        case "DELETE issues/*/read": touch(call.id(1), ["isUnreadForMe": true]); return [:] as Row
        case "POST issues/*/inbox-archive": archived.insert(call.id(1)); return [:] as Row
        case "DELETE issues/*/inbox-archive": archived.remove(call.id(1)); return [:] as Row
        case "GET issues/*/typing": return ["typing": writing(call.id(1)).map { ["actorType": "agent", "name": name($0)] }]
        case "POST issues/*/typing": return [:] as Row
        case "GET issues/*/read-receipts": return ["receipts": []]
        case "GET issues/*/live-runs", "GET issues/*/attachments", "GET issues/*/work-products": return []
        case "GET issues/*/documents":
            return rows("deliverables").filter { $0["task"] as? String == call.id(1) }.map(document)
        case "GET issues/*/documents/*": return row("deliverables", call.id(3)).map(document)

        // Decisions
        case "GET companies/*/decisions-feed": return feed
        case "GET approvals/*": return ["id": call.id(1), "status": cards.contains { "approval-\($0["task"] ?? "")" == call.id(1) } ? "pending" : "approved"]
        case "GET approvals/*/issues": return tasks.filter { "approval-\($0["id"] ?? "")" == call.id(1) }
        case "POST approvals/*/approve": return decide(String(call.id(1).dropFirst(9)), yes: true)
        case "POST approvals/*/request-revision": return decide(String(call.id(1).dropFirst(9)), yes: false, note: call.body["decisionNote"] as? String)
        case "GET issues/*/interactions": return cards.filter { $0["task"] as? String == call.id(1) && $0["kind"] as? String == "question" }.map { _ in questionSet(call.id(1)) }
        case "POST issues/*/interactions/*/respond": return decide(call.id(1), yes: true)
        case "POST issues/*/interactions/*/reject": return decide(call.id(1), yes: false)
        case "GET companies/*/tabled-issues": return tasks.filter(isPaused)
        case "POST issues/*/table": pause(call.id(1), until: call.body["returnAt"] as? String); return full(call.id(1))
        case "POST issues/*/bring-back":
            change(call.id(1), ["status": full(call.id(1))?["tabledFromStatus"] ?? "todo"]); return full(call.id(1))

        // Chats
        case "GET companies/*/chats": return chats
        case "POST companies/*/chats/*": return ["id": "chat-\(call.id(3))"]
        case "GET companies/*/team-chats": return [group]
        case "GET team-chats/*": return group
        case "PUT team-chats/*/mute": return changeGroup { $0["muted"] = call.body["muted"] }
        case "PUT team-chats/*/agents/*/listening":
            return changeMembers { $0.map { $0["id"] as? String == call.id(3) ? $0.merging(["listening": call.body["listening"] ?? false]) { $1 } : $0 } }
        case "POST team-chats/*/members":
            return changeMembers { members in
                members + [("user", "people", "userIds"), ("agent", "agents", "agentIds")].flatMap { type, list, ids in
                    (call.body[ids] as? [String] ?? []).compactMap { id in row(list, id).map { ["type": type, "id": id, "name": $0["name"] ?? ""] } }
                }
            }
        // Its last part is an id too, so it has no star.
        case let shape where shape.hasPrefix("DELETE team-chats/*/members/"): return changeMembers { $0.filter { $0["id"] as? String != call.id(4) } }

        // Workspace
        case "GET companies/*/projects": return live(rows("projects"), call.query).map(counted)
        case "POST companies/*/projects": return add("projects", call.body, ["createdAt": Self.stamp(now())])
        case "PATCH projects/*": set("projects", call.id(1), call.body); return row("projects", call.id(1)).map(counted)
        case "GET companies/*/goals":
            return rows("goals").map { goal in
                goal.merging(["latestCheckIn": rows("checkIns").last { $0["goal"] as? String == goal["id"] as? String } ?? NSNull() as Any]) { $1 }
            }
        case "GET goals/*":
            return row("goals", call.id(1)).map { goal in
                goal.merging(["milestones": (goal["steps"] as? [String] ?? []).compactMap(full)]) { $1 }
            }
        case "PATCH goals/*": set("goals", call.id(1), call.body.merging(["updatedAt": Self.stamp(now())]) { $1 }); return row("goals", call.id(1))
        case "GET goals/*/check-ins": return rows("checkIns").filter { $0["goal"] as? String == call.id(1) }.reversed() as [Row]
        case "POST goals/*/check-ins":
            return add("checkIns", call.body, ["goal": call.id(1), "authorUserId": "sam", "createdAt": Self.stamp(now())])
        case "POST companies/*/goals": return add("goals", call.body, ["level": "task", "status": "planned"])
        case "GET companies/*/deliverables":
            let project = call.query["projectId"], words = call.query["q"]?.lowercased() ?? ""
            let found = rows("deliverables").map(deliverable).filter {
                (project == nil || ($0["project"] as? Row)?["id"] as? String == project) && (words.isEmpty || ($0["title"] as? String ?? "").lowercased().contains(words))
            }
            return ["deliverables": found, "total": found.count]
        case "GET companies/*/deliverables/*": return row("deliverables", call.id(3)).map(deliverable)
        case "POST companies/*/deliverables/*/opened": return [:] as Row
        case "GET companies/*/organisations/*":
            if call.id(3) == "counts" { return counts(call.query) }
            // As on the server: the list's own extras are not here, and archived contacts are.
            return row("clients", call.id(3)).map { row in
                client(row).filter { !["pipelines", "keyContacts", "contactCount", "timeline"].contains($0.key) }.merging(["contacts": row["contacts"] ?? []]) { $1 }
            }
        case "GET companies/*/organisations/*/history":
            let client = row("clients", call.id(3))
            return ["organisationId": call.id(3), "lastContactAt": client?["at"] ?? NSNull(), "timeline": client?["timeline"] ?? [], "files": [],
                    "cases": rows("deals").filter { $0["client"] as? String == call.id(3) }.map {
                ["id": $0["id"] ?? "", "title": $0["title"] ?? "", "pipelineId": "work", "pipelineName": "New work", "stageName": stage($0["stage"] as? String ?? "lead"),
                 "terminalKind": $0["terminal"] ?? NSNull(), "projects": dealProjects($0), "tasks": dealTasks($0)]
            }] as Row
        case "POST companies/*/organisations/*/timeline": return write(call)
        case "DELETE companies/*/organisations/*/timeline/*":
            let left = (row("clients", call.id(3))?["timeline"] as? [Row] ?? []).filter { $0["id"] as? String != call.id(5) }
            set("clients", call.id(3), ["timeline": left])
            return ["deleted": true] as Row
        case "GET companies/*/organisations": return clients(call.query)
        case "GET companies/*/search/*":
            let days = Double(call.query["days"] ?? "") ?? 30
            switch call.id(3) {
            case "closing-deals": return closing(days: days)
            case "quiet-clients": return quiet(days: days)
            case "recent-client-activity": return contact(days: days)
            case "pipeline-summary": return openSales
            case "won-lost": return closedSales(days: days)
            default: return nil
            }
        case "POST companies/*/organisations": return add("clients", call.body, ["at": Self.stamp(now()), "contacts": []]).map(client)
        case "POST companies/*/organisations/*/archive":
            set("clients", call.id(3), ["archivedAt": Self.stamp(now())])
            return row("clients", call.id(3)).map(client)
        case "POST companies/*/organisations/*/contacts/*/archive": return setContact(call, ["archivedAt": Self.stamp(now())])
        case "PATCH companies/*/organisations/*": set("clients", call.id(3), restored(call.body)); return row("clients", call.id(3)).map(client)
        case "PATCH companies/*/organisations/*/contacts/*":
            return setContact(call, restored(call.body))
        case "POST companies/*/organisations/*/contacts":
            made += 1
            let contact = call.body.merging(["id": "new\(made)"]) { $1 }
            set("clients", call.id(3), ["contacts": (row("clients", call.id(3))?["contacts"] as? [Row] ?? []) + [contact]])
            return contact
        case "GET companies/*/pipelines": return [pipeline]
        case "GET pipelines/*": return pipeline
        case "GET pipelines/*/cases": return openDeals.map(deal)
        case "GET cases/*": return row("deals", call.id(1)).map(deal)
        case "GET cases/*/issue-links": return dealTasks(row("deals", call.id(1)) ?? [:]).map { ["issue": $0] }
        case "POST cases/*/issue-links":
            guard let deal = row("deals", call.id(1)), let task = call.body["issueId"] as? String else { return nil }
            set("deals", call.id(1), ["linked": (deal["linked"] as? [String] ?? []) + [task]])
            return ["id": "link-\(task)", "issueId": task, "role": call.body["role"] ?? "work"] as Row
        case "GET cases/*/project-links": return dealProjects(row("deals", call.id(1)) ?? [:]).map { ["project": $0] }
        case "GET cases/*/crm-history":
            let all = rows("clients").flatMap { $0["timeline"] as? [Row] ?? [] }
            return ["caseId": call.id(1), "timeline": all.filter { $0["caseId"] as? String == call.id(1) }, "files": [], "truncated": false] as Row
        case "POST pipelines/*/cases/*":
            guard let item = (call.body["items"] as? [Row])?.first else { return nil }
            let new = add("deals", ["title": item["title"] ?? "", "summary": item["summary"] ?? NSNull(), "client": item["organisationId"] ?? "", "stage": item["stageKey"] ?? "lead", "days": 0, "fields": item["fields"] ?? [:] as Row, "events": [event("ingested")]], [:])
            return [["ok": true, "case": new.map { deal($0)["case"] ?? [:] } ?? [:]] as Row]
        case "PATCH cases/*":
            let old = row("deals", call.id(1))
            var changes: Row = ["version": (old?["version"] as? Int ?? 1) + 1]
            for key in ["title", "summary"] { changes[key] = call.body[key] }
            changes["client"] = call.body["organisationId"]
            if let fields = call.body["fields"] as? Row { changes.merge(["fields": fields, "value": NSNull()]) { $1 } }
            changes["events"] = events(call.id(1), adding: "updated")
            set("deals", call.id(1), changes)
            return row("deals", call.id(1)).map { deal($0)["case"] ?? [:] }
        case "GET cases/*/contacts": return row("deals", call.id(1))?["contacts"] as? [Row] ?? []
        case "POST cases/*/contacts":
            made += 1
            let contact = call.body.merging(["id": "new\(made)"]) { $1 }
            setDealPeople(call, "added", (row("deals", call.id(1))?["contacts"] as? [Row] ?? []) + [contact])
            return contact
        case "PATCH cases/*/contacts/*":
            let people = (row("deals", call.id(1))?["contacts"] as? [Row] ?? []).map { $0["id"] as? String == call.id(3) ? $0.merging(call.body) { $1 } : $0 }
            setDealPeople(call, "updated", people)
            return people.first { $0["id"] as? String == call.id(3) }
        case "DELETE cases/*/contacts/*":
            setDealPeople(call, "removed", (row("deals", call.id(1))?["contacts"] as? [Row] ?? []).filter { $0["id"] as? String != call.id(3) })
            return ["deleted": true]
        case "GET cases/*/events": return ["items": events(call.id(1)), "pagination": ["nextOffset": NSNull()] as Row] as Row
        case "POST cases/*/transition":
            set("deals", call.id(1), ["stage": call.body["toStageKey"] ?? "lead", "terminal": call.body["toStageKey"] as? String == "agreed" ? "done" : NSNull() as Any, "days": 0, "version": (row("deals", call.id(1))?["version"] as? Int ?? 1) + 1,
                                         "events": events(call.id(1), adding: "transitioned", to: call.body["toStageKey"] as? String)])
            return ["case": row("deals", call.id(1)).map { deal($0)["case"] ?? [:] } ?? [:]]

        // Intelligence
        case "GET companies/*/intelligence/*": return (data["intelligence"] as? Row)?[call.id(3)]
        case "GET companies/*/intelligence/*/" + call.id(4):
            let today = (data["intelligence"] as? Row)?["today"] as? Row
            return today?["reportDate"] as? String == call.id(4) ? today : nil
        case "PATCH intelligence/*/" + call.id(2):
            let ideas = ((data["intelligence"] as? Row)?["recommendations"] as? Row)?["recommendations"] as? [Row]
            return ideas?.first { $0["id"] as? String == call.id(2) }?.merging(call.body) { $1 }
        default: return nil
        }
    }

    // MARK: Tasks

    private static func task(_ row: Row) -> Row {
        let number = row["n"] as? Int ?? 0, at = row["at"] as? String ?? ""
        let mine = row["mine"] as? Bool == true
        return ["id": "t\(number)", "companyId": "harbour", "identifier": "HAR-\(number)", "title": row["title"] ?? "", "description": row["about"] ?? NSNull(),
                "status": row["status"] ?? "todo", "priority": row["priority"] ?? "medium", "assigneeAgentId": row["agent"] ?? NSNull(), "assigneeUserId": row["person"] ?? NSNull(),
                "executionRunId": row["running"] as? Bool == true ? "run-\(number)" : NSNull(), "projectId": row["project"] ?? NSNull(), "parentId": row["parent"] ?? NSNull(),
                "dueDate": row["due"] ?? NSNull(), "updatedAt": at, "lastActivityAt": at, "completedAt": row["completedAt"] ?? NSNull(), "isUnreadForMe": row["unread"] ?? false,
                "createdByUserId": mine ? me : NSNull(), "originKind": mine ? "manual" : "agent", "blockedByIds": row["blockedBy"] ?? [], "unblock": row["unblock"] ?? NSNull()]
    }

    private func list(_ query: [String: String]) -> [Row] {
        let statuses = query["status"].map { Set($0.split(separator: ",").map(String.init)) }
        let under = query["descendantOf"].map { Set(family($0).map { $0["id"] as? String ?? "" }) }
        let words = query["q"]?.lowercased()
        func has(_ row: Row, _ key: String, _ value: String?) -> Bool { value == nil || row[key] as? String == value }
        let found = tasks.filter { row in
            let id = row["id"] as? String ?? ""
            return statuses?.contains(row["status"] as? String ?? "") != false && under?.contains(id) != false
                && has(row, "assigneeAgentId", query["assigneeAgentId"]) && has(row, "projectId", query["projectId"]) && has(row, "originKind", query["originKind"])
                && has(row, "assigneeUserId", query["assigneeUserId"].map { _ in Self.me })
                && query["dueBefore"].map { limit in (row["dueDate"] as? String).map { $0 <= limit } == true } != false
                && query["updatedSince"].map { (row["updatedAt"] as? String ?? "") >= $0 } != false
                && (query["unreadForUserId"] == nil || row["isUnreadForMe"] as? Bool == true)
                && (query["inboxArchivedByUserId"] == nil || !archived.contains(id))
                && words.map { (row["title"] as? String ?? "").lowercased().contains($0) } != false
        }
        return Array(found.sorted { ($0["updatedAt"] as? String ?? "") > ($1["updatedAt"] as? String ?? "") }.prefix(Int(query["limit"] ?? "") ?? 100))
    }

    /// By its id or its number, "HAR-42", as links have it.
    private func full(_ id: String) -> Row? {
        guard var task = tasks.first(where: { $0["id"] as? String == id || $0["identifier"] as? String == id }) else { return nil }
        task["blockedBy"] = (task["blockedByIds"] as? [String] ?? []).compactMap { id in tasks.first { $0["id"] as? String == id } }
        task["ancestors"] = tasks.filter { $0["id"] as? String == task["parentId"] as? String }
        return task
    }

    private func touch(_ id: String, _ fields: Row) {
        guard let index = tasks.firstIndex(where: { $0["id"] as? String == id }) else { return }
        tasks[index].merge(fields) { $1 }
    }

    private func change(_ id: String, _ sent: Row) {
        var fields = sent
        if let status = sent["status"] as? String {
            if status == "backlog" { pause(id) } else { fields["tabledAt"] = NSNull(); fields["tabledUntil"] = NSNull(); fields["tabledByUserId"] = NSNull() }
        }
        if let ids = fields.removeValue(forKey: "blockedByIssueIds") { fields["blockedByIds"] = ids }
        fields["updatedAt"] = Self.stamp(now())
        fields["lastActivityAt"] = fields["updatedAt"]
        if let status = fields["status"] as? String {
            fields["completedAt"] = status == "done" ? Self.stamp(now()) : NSNull()
            if status != "in_progress" { fields["executionRunId"] = NSNull() }
            if ["done", "cancelled"].contains(status) { cards.removeAll { $0["task"] as? String == id } }
        }
        touch(id, fields)
        if let agent = sent["assigneeAgentId"] as? String { accept(id, agent) }
    }

    private func accept(_ task: String, _ agent: String) {
        did(.give)
        answer(task, by: agent, "I have it. In your own GSAM I would start now, and come back here with the work.")
    }

    private func create(_ sent: Row) -> Row? {
        made += 1
        let agent = sent["assigneeAgentId"] as? String
        var task = Self.task(["n": made, "title": sent["title"] ?? "", "at": Self.stamp(now()), "agent": agent ?? NSNull(), "mine": true])
        task.merge(sent) { $1 }
        tasks.append(task)
        let id = "t\(made)"
        if let agent { accept(id, agent) }
        return full(id)
    }

    /// A task's own and every task under it.
    private func family(_ id: String) -> [Row] {
        let children = tasks.filter { $0["parentId"] as? String == id }
        return children + children.flatMap { family($0["id"] as? String ?? "") }
    }

    private func tree(of project: String) -> Row? {
        guard row("projects", project) != nil else { return nil }
        let mine = tasks.filter { $0["projectId"] as? String == project }
        return ["keyTaskIds": mine.filter { $0["parentId"] is NSNull && $0["status"] as? String != "done" }.compactMap { $0["id"] }, "nodes": mine.map(node), "externalBlockers": []]
    }

    private func tree(under id: String) -> Row? {
        guard let task = tasks.first(where: { $0["id"] as? String == id }) else { return nil }
        return ["rootId": id, "nodes": ([task] + family(id)).map(node), "externalBlockers": []]
    }

    private func node(_ task: Row) -> Row {
        let holder = (task["blockedByIds"] as? [String])?.first
        return task.merging(["terminalBlockerId": holder ?? NSNull(), "rootBlockerId": holder ?? NSNull(), "unblockAction": task["unblock"] ?? NSNull(),
                             "unblockOwner": holder == nil ? NSNull() : ["userId": Self.me], "isKeyTask": task["parentId"] is NSNull]) { $1 }
    }

    private func counted(_ project: Row) -> Row {
        let mine = tasks.filter { $0["projectId"] as? String == project["id"] as? String }
        return project.merging(["taskCount": mine.count, "doneTaskCount": mine.filter { $0["status"] as? String == "done" }.count]) { $1 }
    }

    // MARK: Decisions

    private func isPaused(_ task: Row) -> Bool { task["tabledAt"] is String }

    /// Not now, or a move to Backlog: nobody works on it until it comes back.
    private func pause(_ id: String, until day: String? = nil) {
        guard let task = tasks.first(where: { $0["id"] as? String == id }) else { return }
        touch(id, ["tabledAt": Self.stamp(now()), "tabledUntil": day ?? NSNull(), "tabledByUserId": Self.me, "executionRunId": NSNull(),
                   "tabledFromStatus": isPaused(task) ? task["tabledFromStatus"] ?? "todo" : task["status"] ?? "todo", "status": "backlog"])
    }

    /// The cards that wait: those of a paused task do not.
    private var waiting: [Row] {
        let paused = Set(tasks.filter(isPaused).compactMap { $0["id"] as? String })
        return cards.filter { !paused.contains($0["task"] as? String ?? "") }
    }

    private var feed: Row {
        let agents = rows("agents").map { ["id": $0["id"] ?? "", "name": $0["name"] ?? ""] }
        return ["count": waiting.count, "assignableAgents": agents, "cards": waiting.map(card)]
    }

    private func card(_ row: Row) -> Row {
        let id = row["task"] as? String ?? "", agent = ["id": row["agent"] as? String ?? "", "name": name(row["agent"] as? String ?? "")]
        let task = tasks.first { $0["id"] as? String == id } ?? [:], isQuestion = row["kind"] as? String == "question"
        func request(_ path: String) -> [Row] { [["method": "POST", "path": path, "body": [:] as Row]] }
        let approve: Row = ["id": "approve", "label": "Approve", "description": row["next"] ?? "", "recommended": true, "type": "request", "requests": request("/approvals/approval-\(id)/approve")]
        let revise: Row = ["id": "request_changes", "label": "Request changes", "description": "It comes back to you with the changes.", "type": "request", "requests": request("/approvals/approval-\(id)/request-revision"),
                           "input": ["field": "decisionNote", "type": "text", "label": "What should change?", "required": true] as Row]
        let notNow: Row = ["id": "not_now", "label": "Not now", "description": "Pauses the task until it comes back.", "type": "request",
                           "requests": [["method": "POST", "path": "/issues/\(id)/table", "body": ["returnAt": NSNull()] as Row] as Row]]
        let subject: Row = isQuestion ? ["id": "ask-\(id)", "metadata": ["kind": "ask_user_questions", "issueId": id]] : ["id": "approval-\(id)", "metadata": NSNull()]
        let project = self.row("projects", task["projectId"] as? String ?? "")
        let questions: [Row] = isQuestion ? asked(id).map { question in
            let options = (question["options"] as? [Row] ?? []).map { $0.merging(["recommended": false]) { mine, _ in mine } }
            return ["prompt": question["prompt"] ?? "", "options": options]
        } : []
        return ["id": "task:\(id)", "kind": row["kind"] ?? "review", "title": task["title"] ?? "", "decision": row["decision"] ?? "", "questions": questions, "reason": "Waiting for you.",
                "task": ["kind": "issue", "id": id, "title": task["title"] ?? "", "identifier": task["identifier"] ?? "", "status": task["status"] ?? "", "href": "/HAR/issues/\(id)"],
                "why": ["text": row["why"] ?? "", "waitingSince": task["updatedAt"] ?? NSNull()] as Row,
                "recommendation": (row["recommendation"] as? String).map { ["by": ["id": "ada", "name": name("ada")], "text": $0, "actionId": "approve"] as Row } ?? NSNull(),
                "waiting": agent, "nextStep": row["next"] ?? "", "severity": "medium", "activityAt": task["updatedAt"] ?? Self.stamp(now()), "atDesk": NSNull(),
                "actions": (isQuestion ? [] : [approve, revise]) + [notNow],
                "items": [["sourceKind": isQuestion ? "issue_thread_interaction" : "review", "subject": subject, "relatedIssue": ["id": id],
                           "project": project.map { ["id": $0["id"] ?? "", "name": $0["name"] ?? "", "color": $0["color"] ?? NSNull()] as Row } ?? NSNull()] as Row]]
    }

    private func asked(_ task: String) -> [Row] { (data["questions"] as? Row)?[task] as? [Row] ?? [] }

    private func questionSet(_ task: String) -> Row {
        ["id": "ask-\(task)", "kind": "ask_user_questions", "status": "pending", "payload": ["questions": asked(task)]]
    }

    private func decide(_ task: String, yes: Bool, note: String? = nil) -> Row {
        guard let card = cards.first(where: { $0["task"] as? String == task }) else { return [:] }
        cards.removeAll { $0["task"] as? String == task }
        change(task, ["status": yes ? "done" : "in_progress"])
        if let note { made += 1; notes[task, default: []].append(Note(id: "note-\(made)", by: Self.me, body: note, at: now())) }
        let words = ((data["answers"] as? Row)?[task] as? Row)?[yes ? "yes" : "no"] as? String
        answer(task, by: card["agent"] as? String ?? "ada", words ?? "Thank you.")
        return [:]
    }

    private var approvals: [Row] {
        [1_700.0, 3_300, 5_100, 6_900].map { ["createdAt": Self.stamp(now().addingTimeInterval(-60 * ($0 + 25))), "decidedAt": Self.stamp(now().addingTimeInterval(-60 * $0)), "decidedByUserId": Self.me] }
    }

    // MARK: Messages

    private func shown(_ thread: String) -> [Note] { (notes[thread] ?? []).filter { $0.at <= now() } }
    private func writing(_ thread: String) -> [String] { (notes[thread] ?? []).filter { $0.at > now() }.map(\.by) }

    private func thread(_ id: String, _ query: [String: String]) -> [Row] {
        let all = shown(id), limit = Int(query["limit"] ?? "") ?? 50
        guard let after = query["after"] else { return all.suffix(limit).reversed().map { comment($0, in: id) } }
        let place = all.firstIndex { $0.id == after }
        if query["order"] == "desc" { return all.prefix(place ?? 0).suffix(limit).reversed().map { comment($0, in: id) } }
        return all.suffix(from: place.map { $0 + 1 } ?? all.endIndex).prefix(limit).map { comment($0, in: id) }
    }

    private func comment(_ note: Note, in thread: String) -> Row {
        let isAgent = row("agents", note.by) != nil
        return ["id": note.id, "issueId": thread, "authorType": isAgent ? "agent" : "user", "authorAgentId": isAgent ? note.by : NSNull(), "authorUserId": isAgent ? NSNull() : note.by,
                "body": note.body, "createdAt": Self.stamp(note.at), "deletedAt": NSNull()]
    }

    private func answer(_ thread: String, by agent: String, _ words: String) {
        made += 1
        notes[thread, default: []].append(Note(id: "note-\(made)", by: agent, body: words, at: now().addingTimeInterval(2.5)))
    }

    private func say(_ call: Call) -> Row {
        let id = call.id(1), words = call.body["body"] as? String ?? ""
        // The app may send a message twice; it is posted once.
        let key = call.body["clientRequestId"] as? String ?? UUID().uuidString
        if let same = notes[id]?.first(where: { $0.id == key }) { return comment(same, in: id) }
        let note = Note(id: key, by: Self.me, body: words, at: now())
        notes[id, default: []].append(note)
        if id.hasPrefix("chat-") { did(.ask) }
        read[id] = note.at
        let holder = tasks.first { $0["id"] as? String == id }?["assigneeAgentId"] as? String
        if let agent = id.hasPrefix("chat-") ? String(id.dropFirst(5)) : id == "group" ? "noah" : holder {
            answer(id, by: agent, Self.words(for: words, isTask: holder != nil))
        }
        touch(id, ["updatedAt": Self.stamp(now()), "lastActivityAt": Self.stamp(now())])
        return comment(note, in: id)
    }

    /// The three questions the look around answers, and the truth for anything else.
    static func words(for asked: String, isTask: Bool) -> String {
        let asked = asked.lowercased()
        if let known = LookAround.questions.first(where: { asked.contains($0.ask.lowercased().trimmingCharacters(in: .punctuationCharacters)) }) { return known.answer }
        if isTask { return "Got it. In your own GSAM I would carry on with this now, and tell you here when it is done." }
        return "This is a sample company, so I only know a few answers here. Try \"\(LookAround.questions[0].ask)\" In your own GSAM I would turn this into a task, give it to the right agent and tell you when it is done."
    }

    private var chats: [Row] {
        notes.keys.filter { $0.hasPrefix("chat-") }.sorted().compactMap { id in
            guard let last = shown(id).last else { return nil }
            return ["agentId": String(id.dropFirst(5)), "issueId": id].merging(latest(id, last)) { $1 }
        }
    }

    private func changeGroup(_ change: (inout Row) -> Void) -> Row {
        var saved = data["group"] as? Row ?? [:]
        change(&saved)
        data["group"] = saved
        return group
    }

    private func changeMembers(_ change: ([Row]) -> [Row]) -> Row {
        changeGroup { $0["members"] = change($0["members"] as? [Row] ?? []) }
    }

    private var group: Row {
        (data["group"] as? Row ?? [:]).merging(shown("group").last.map { latest("group", $0) } ?? [:]) { $1 }
    }

    private func latest(_ id: String, _ last: Note) -> Row {
        let seen = read[id] ?? .distantPast
        return ["lastMessageAt": Self.stamp(last.at), "lastMessagePreview": last.body.replacingOccurrences(of: "**", with: ""), "lastMessageFromMe": last.by == Self.me,
                "unreadCount": shown(id).filter { $0.at > seen && $0.by != Self.me }.count]
    }

    // MARK: Workspace

    private func document(_ file: Row) -> Row {
        ["id": file["id"] ?? "", "key": file["id"] ?? "", "title": file["title"] ?? "", "format": "markdown", "body": file["body"] ?? "", "latestRevisionNumber": 1,
         "createdByAgentId": file["agent"] ?? NSNull(), "updatedAt": file["at"] ?? NSNull()]
    }

    private func deliverable(_ file: Row) -> Row {
        let task = tasks.first { $0["id"] as? String == file["task"] as? String }, title = file["title"] as? String ?? ""
        let project = row("projects", task?["projectId"] as? String ?? "")
        return ["id": file["id"] ?? "", "title": title, "kind": file["kind"] ?? "", "stage": file["stage"] ?? "", "summary": file["summary"] ?? NSNull(), "openPath": "/api/sample-files/\(file["id"] ?? "")", "contentType": "text/markdown",
                "originalFilename": "\(title).md", "updatedAt": file["at"] ?? NSNull(), "createdByAgent": ["id": file["agent"] ?? "", "name": name(file["agent"] as? String ?? "")],
                "issue": task.map { ["id": $0["id"] ?? "", "identifier": $0["identifier"] ?? "", "title": $0["title"] ?? ""] } ?? NSNull(),
                "project": project.map { ["id": $0["id"] ?? "", "name": $0["name"] ?? ""] } ?? NSNull()]
    }

    private func client(_ row: Row) -> Row {
        let deals = rows("deals").filter { $0["client"] as? String == row["id"] as? String }
        let people = live(row["contacts"] as? [Row] ?? [])
        return row.merging(["updatedAt": row["at"] ?? NSNull(), "keyContacts": people, "contactCount": people.count,
                            "pipelines": deals.map { ["caseId": $0["id"] ?? "", "pipelineId": "work", "pipelineName": "New work", "stageId": $0["stage"] ?? "", "stageName": stage($0["stage"] as? String ?? "")] }]) { $1 }
    }

    /// As on the server: a page when a size is asked for, else the plain list (a pipeline's clients).
    private func clients(_ query: [String: String]) -> Any {
        let found = named(query).filter { query["status"] == nil || $0["status"] as? String == query["status"] }.map(client)
        return query["limit"] == nil ? found : ["items": found, "nextCursor": NSNull()] as Row
    }

    private func named(_ query: [String: String]) -> [Row] {
        let words = query["q"]?.lowercased() ?? ""
        return live(rows("clients"), query).filter { words.isEmpty || ($0["name"] as? String ?? "").lowercased().contains(words) }
    }

    private func counts(_ query: [String: String]) -> Row {
        let all = named(query)
        return Dictionary(grouping: all) { $0["status"] as? String ?? "" }.mapValues(\.count).merging(["all": all.count]) { $1 }
    }

    private var stages: [[String]] { data["stages"] as? [[String]] ?? [] }
    private func stage(_ key: String) -> String { stages.first { $0.first == key }?.last ?? "" }

    /// A board has no finished ones.
    private var openDeals: [Row] { rows("deals").filter { $0["terminal"] as? String == nil } }

    /// A deal as the server's two watch lists name it.
    private func watched(_ row: Row, _ more: Row) -> Row {
        ["caseId": row["id"] ?? "", "title": row["title"] ?? "", "pipelineName": "New work", "stageName": stage(row["stage"] as? String ?? "lead"),
         "organisationName": self.row("clients", row["client"] as? String ?? "")?["name"] ?? NSNull(), "href": "/HAR/pipelines/work/items/\(row["id"] ?? "")"].merging(more) { $1 }
    }

    /// Open deals due within `days`, or past their date, soonest first.
    private func closing(days: Double) -> Row {
        let today = Self.day(now()), until = Self.day(now().addingTimeInterval(86_400 * days))
        func due(_ deal: Row) -> String { (deal["fields"] as? Row)?["expectedCloseDate"] as? String ?? "" }
        let found = openDeals.filter { !due($0).isEmpty && due($0) <= until }.sorted { due($0) < due($1) }
        return ["days": days, "total": found.count, "overdueCount": found.count { due($0) < today },
                "deals": found.map { deal -> Row in
                    watched(deal, ["expectedCloseDate": due(deal), "overdue": due(deal) < today, "value": worth(deal) ?? NSNull() as Any, "currency": "GBP"])
                }]
    }

    /// What was said and done with every client in the last `days`, newest first.
    private func contact(days: Double) -> Row {
        let all = rows("clients").flatMap { client in
            (client["timeline"] as? [Row] ?? []).compactMap { entry -> (at: Date, row: Row)? in
                guard entry["kind"] as? String != "stage_change", let text = entry["occurredAt"] as? String, let at = ISO8601.parse(text),
                      at <= now(), now().timeIntervalSince(at) <= days * 86_400 else { return nil }
                let deal = row("deals", entry["caseId"] as? String ?? ""), kind = ((entry["activityType"] as? String ?? entry["kind"] as? String) ?? "note").capitalized
                let words = (entry["subject"] as? String).flatMap(CreateCheck.optional) ?? (entry["body"] as? String).flatMap(CreateCheck.optional) ?? kind
                return (at, ["id": entry["id"] ?? "", "kindLabel": kind, "title": words.count > 80 ? words.prefix(79) + "\u{2026}" : words,
                                           "clientName": deal?["title"] ?? client["name"] ?? NSNull(), "ownerName": entry["ownerName"] ?? NSNull(), "occurredAt": text,
                                           "href": deal.map { "/HAR/pipelines/work/items/\($0["id"] ?? "")" } ?? "/HAR/organisations/\(client["id"] ?? "")"])
            }
        }.sorted { $0.at > $1.at }
        return ["days": Int(days), "activity": all.map(\.row), "total": all.count,
                // A client and their deal count as two, as on the server.
                "clientCount": Set(all.compactMap { $0.row["href"] as? String }).count]
    }

    /// Open deals whose client nobody has been in touch with for `days`.
    private func quiet(days: Double) -> Row {
        let found = openDeals.compactMap { deal -> Row? in
            guard let client = row("clients", deal["client"] as? String ?? ""), let text = client["at"] as? String, let at = ISO8601.parse(text) else { return nil }
            let gone = now().timeIntervalSince(at) / 86_400
            guard gone > days else { return nil }
            let last = (client["timeline"] as? [Row] ?? []).first { $0["kind"] as? String != "stage_change" }
            let kind = (last?["activityType"] ?? last?["kind"]) as? String
            return watched(deal, ["lastTouchAt": text, "quietDays": Int(gone),
                                  "lastTouchLabel": kind.map { [$0.capitalized, last?["subject"] as? String].compactMap { $0 }.joined(separator: ": ") } ?? NSNull() as Any])
        }
        return ["days": days, "clients": found, "total": found.count]
    }

    /// A deal's value as it stands: the one it began with, or what an edit wrote.
    private func worth(_ deal: Row) -> Double? {
        let fields = (self.deal(deal)["case"] as? Row)?["fields"] as? Row
        return WSCase.valueKeys.lazy.compactMap { (fields?[$0] as? NSNumber)?.doubleValue }.first
    }

    private func worth(_ deals: [Row]) -> [Row] {
        let sum = deals.compactMap(worth).reduce(0, +)
        return sum > 0 ? [["currency": "GBP", "value": sum, "count": deals.count]] : []
    }

    private var openSales: Row {
        let stages = (data["stages"] as? [[String]] ?? []).compactMap { stage -> Row? in
            let deals = openDeals.filter { $0["stage"] as? String == stage[0] }
            return deals.isEmpty ? nil : ["pipelineId": "work", "pipelineName": "New work", "stageName": stage[1], "count": deals.count, "valueByCurrency": worth(deals)]
        }
        let gaps = openDeals.compactMap { deal -> Row? in
            let missing = [(deal["fields"] as? Row)?["expectedCloseDate"] is String ? nil : "closeDate", worth(deal) == nil ? "value" : nil].compactMap { $0 }
            return missing.isEmpty ? nil : watched(deal, ["missing": missing])
        }
        func count(_ field: String) -> Int { gaps.count { ($0["missing"] as? [String] ?? []).contains(field) } }
        return ["total": openDeals.count, "valueByCurrency": worth(openDeals), "stages": stages, "topDeals": [], "owners": [],
                "missing": ["closeDate": count("closeDate"), "value": count("value"), "owner": 0, "organisation": 0, "deals": gaps] as Row]
    }

    /// The studio's first months with its agents.
    private func yearReport(_ year: Int) -> Row {
        let closed = closedSales(days: 365)
        let (won, lost) = (closed["won"] as? Row ?? [:], closed["lost"] as? Row ?? [:])
        let work = [("iris", 41), ("noah", 27), ("theo", 19), ("maya", 13), ("ada", 11)]
        return ["year": year, "finished": 111, "finishedByMonth": [0, 0, 0, 0, 0, 0, 0, 0, 9, 21, 34, 47],
                "busiestDay": ["date": "\(year)-12-09", "finished": 6] as Row,
                "agents": work.map { id, count in ["agentId": id, "name": row("agents", id)?["name"] ?? id, "finished": count] as Row },
                "decisions": ["count": 23, "medianSeconds": 1_500, "fastestSeconds": 20] as Row,
                "deals": ["won": won["count"] ?? 0, "lost": lost["count"] ?? 0, "wonValueByCurrency": won["valueByCurrency"] ?? []] as Row,
                "spentCents": 0]
    }

    private func closedSales(days: Double) -> Row {
        func group(_ kind: String) -> Row {
            let deals = rows("deals").filter { $0["terminal"] as? String == kind && Double($0["days"] as? Int ?? 0) <= days }.sorted { ($0["days"] as? Int ?? 0) < ($1["days"] as? Int ?? 0) }
            return ["count": deals.count, "valueByCurrency": worth(deals), "deals": deals.map { deal -> Row in
                watched(deal, ["closedOn": Self.day(now().addingTimeInterval(-86_400 * Double(deal["days"] as? Int ?? 0))), "value": worth(deal) ?? NSNull() as Any, "currency": "GBP",
                               "lostReason": deal["lostReason"] ?? NSNull()])
            }, "reasons": deals.compactMap { $0["lostReason"] as? String }.map { ["reason": $0, "count": 1] as Row }]
        }
        return ["days": days, "won": group("done"), "lost": group("cancelled")]
    }

    private func dealProjects(_ deal: Row) -> [Row] {
        (deal["project"] as? String).flatMap { row("projects", $0) }.map { [["id": $0["id"] ?? "", "name": $0["name"] ?? "", "status": $0["status"] ?? NSNull()]] } ?? []
    }

    private func dealTasks(_ deal: Row) -> [Row] {
        let linked = deal["linked"] as? [String] ?? []
        return tasks.filter { task in
            linked.contains(task["id"] as? String ?? "") || (deal["project"] as? String).map { $0 == task["projectId"] as? String } == true
        }.map { task in task.filter { ["id", "identifier", "title", "status", "updatedAt"].contains($0.key) } }
    }

    private var pipeline: Row {
        let deals = openDeals
        return ["id": "work", "key": "new-work", "name": "New work", "description": "From the first call to signed work.", "stageCount": stages.count, "openCaseCount": deals.count, "attentionCount": 0,
                "lastActivityAt": Self.stamp(now().addingTimeInterval(-2_520)), "fieldDefinitions": rows("dealFields"),
                "stages": stages.enumerated().map { index, stage in ["id": stage[0], "key": stage[0], "name": stage[1], "kind": stage[0] == "agreed" ? "done" : "open", "position": index, "openCaseCount": deals.filter { $0["stage"] as? String == stage[0] }.count] as Row }]
    }

    /// What happened to a deal, oldest first as on the server. The ones it starts with were made by Noah.
    private func events(_ id: String, adding type: String? = nil, to stage: String? = nil) -> [Row] {
        let deal = row("deals", id), start = deal?["stage"] as? String ?? "lead"
        let known = deal?["events"] as? [Row]
            ?? [event("ingested", days: max(20, (deal?["days"] as? Int ?? 0) + 1), by: "Noah")] + (start == "lead" ? [] : [event("transitioned", to: start, days: deal?["days"] as? Int ?? 0, by: "Noah")])
        return known + (type.map { [event($0, to: stage)] } ?? [])
    }

    private func setDealPeople(_ call: Call, _ change: String, _ people: [Row]) {
        let changed = event("updated").merging(["payload": ["action": "contact_\(change)"]]) { $1 }
        set("deals", call.id(1), ["contacts": people, "events": events(call.id(1)) + [changed]])
    }

    private func event(_ type: String, to stage: String? = nil, days: Int = 0, by agent: String? = nil) -> Row {
        ["id": UUID().uuidString, "type": type, "createdAt": Self.stamp(now().addingTimeInterval(-86_400 * Double(days))),
         "toStage": stage.map { ["name": self.stage($0)] as Row } ?? NSNull(), "actorAgent": agent.map { ["name": $0] as Row } ?? NSNull()]
    }

    private func deal(_ row: Row) -> Row {
        let stage = row["stage"] as? String ?? "lead", entered = Self.stamp(now().addingTimeInterval(-86_400 * Double(row["days"] as? Int ?? 0)))
        let value: Row = ((row["value"] as? NSNumber).map { ["value": $0] } ?? [:]).merging(["currency": "GBP"].merging(row["fields"] as? Row ?? [:]) { $1 }) { $1 }
        return ["case": ["id": row["id"] ?? "", "title": row["title"] ?? "", "summary": row["summary"] ?? NSNull(), "stageId": stage, "organisationId": row["client"] ?? NSNull(),
                         "version": row["version"] ?? 1, "updatedAt": entered, "fields": value, "terminalKind": row["terminal"] ?? NSNull()] as Row,
                "stage": ["id": stage, "key": stage, "name": self.stage(stage)], "stageEnteredAt": entered]
    }

    // MARK: The day

    private var open: [Row] { tasks.filter { !["done", "cancelled"].contains($0["status"] as? String ?? "") } }

    private var summary: Row {
        let today = Self.day(now()), start = Self.stamp(Calendar.current.startOfDay(for: now()).addingTimeInterval(-43_200))
        func part(_ rows: [Row]) -> Row { ["count": rows.count, "items": rows.prefix(3).map { ["id": $0["id"] ?? "", "identifier": $0["identifier"] ?? "", "title": $0["title"] ?? "", "dueDate": $0["dueDate"] ?? NSNull()] }] }
        return ["companyId": "harbour", "generatedAt": Self.stamp(now()), "since": start, "needsYou": ["count": waiting.count, "items": []] as Row,
                "dueToday": part(open.filter { ($0["dueDate"] as? String).map { $0 <= today } == true }), "finished": part(tasks.filter { ($0["completedAt"] as? String ?? "") >= start }),
                "stuck": part(open.filter { $0["status"] as? String == "blocked" }), "deals": ["won": 0, "lost": 0, "items": []] as Row, "dealNextSteps": ["count": 0, "items": []] as Row]
    }

    /// What each agent finished, started and asked since `visited`, busiest first.
    private var digest: Row {
        let since = Self.stamp(visited)
        func item(_ kind: String, _ opening: String, _ task: Row) -> Row {
            ["kind": kind, "label": "\(opening)\(task["identifier"] ?? ""): \(task["title"] ?? "")", "at": task[kind == "task_finished" ? "completedAt" : "updatedAt"] ?? "",
             "issueId": task["id"] ?? "", "issueIdentifier": task["identifier"] ?? ""]
        }
        let work: [(agent: Row, items: [Row])] = rows("agents").compactMap { agent -> (agent: Row, items: [Row])? in
            let mine = tasks.filter { $0["assigneeAgentId"] as? String == agent["id"] as? String }
            var items = mine.filter { ($0["completedAt"] as? String ?? "") >= since }.map { item("task_finished", "Finished ", $0) }
            items += mine.filter { $0["status"] as? String == "in_progress" && ($0["updatedAt"] as? String ?? "") >= since }.map { item("task_started", "Started ", $0) }
            for card in waiting where card["agent"] as? String == agent["id"] as? String {
                guard let task = tasks.first(where: { $0["id"] as? String == card["task"] as? String }), (task["updatedAt"] as? String ?? "") >= since else { continue }
                items.append(item("decision_raised", card["kind"] as? String == "question" ? "Asked you a question on " : "Asked you to decide: ", task))
            }
            return items.isEmpty ? nil : (agent, items.sorted { ($0["at"] as? String ?? "") > ($1["at"] as? String ?? "") })
        }.sorted { $0.items.count > $1.items.count }
        return ["companyId": "harbour", "since": since, "sinceSource": "last_visit", "generatedAt": Self.stamp(now()),
                "agents": work.map { ["agentId": $0.agent["id"] ?? "", "agentName": $0.agent["name"] ?? "", "items": $0.items] as Row }]
    }

    private var blocked: Row {
        let stuck = open.filter { $0["status"] as? String == "blocked" }
        let holders = Set(stuck.flatMap { $0["blockedByIds"] as? [String] ?? [] })
        func owner(_ task: Row) -> Row { ["type": task["assigneeUserId"] is String ? "user" : "agent", "agentId": task["assigneeAgentId"] ?? NSNull(), "userId": task["assigneeUserId"] ?? NSNull()] }
        let causes: [Row] = open.filter { holders.contains($0["id"] as? String ?? "") }.map { cause in
            let held = stuck.filter { ($0["blockedByIds"] as? [String] ?? []).contains(cause["id"] as? String ?? "") }
            return ["issue": cause, "owner": owner(cause), "action": held.first?["unblock"] ?? NSNull(), "heldIssueIds": held.compactMap { $0["id"] }, "oldestWaitingSince": held.first?["updatedAt"] ?? NSNull()]
        }
        return ["totalBlocked": stuck.count, "oldestWaitingSince": stuck.first?["updatedAt"] ?? NSNull(), "truncated": false, "rootCauses": causes,
                "items": stuck.map { task in
                    let holds = open.first { ($0["id"] as? String).map { (task["blockedByIds"] as? [String] ?? []).contains($0) } == true }
                    return ["issue": task, "waitingSince": task["updatedAt"] ?? NSNull(), "owner": owner(holds ?? task), "tidyReason": holds == nil ? "waiting_on_finished_work" : NSNull()] as Row
                }]
    }

    private func calendar(mine: Bool) -> Row {
        let due = open.filter { $0["dueDate"] is String && (!mine || $0["assigneeUserId"] is String) }
        return ["from": Self.day(now()), "to": Self.day(now().addingTimeInterval(60 * 86_400)), "items": due.map {
            ["kind": "task", "id": $0["id"] ?? "", "date": $0["dueDate"] ?? "", "title": $0["title"] ?? "", "identifier": $0["identifier"] ?? "", "status": $0["status"] ?? "", "closed": false,
             "agentName": ($0["assigneeAgentId"] as? String).map(name) ?? NSNull(), "assigneeUserId": $0["assigneeUserId"] ?? NSNull(), "assigneeAgentId": $0["assigneeAgentId"] ?? NSNull(), "times": [], "runCount": 0] as Row
        }]
    }

    private var updates: [Row] {
        (data["updates"] as? [[Any]] ?? []).enumerated().map { index, line in
            let agent = line[1] as? String ?? ""
            var update: Row = ["id": "update\(index)", "issueId": line[0], "action": line[3] is String ? "issue.comment_added" : "issue.updated", "actorType": "agent", "actorId": agent, "actorName": name(agent),
                               "createdAt": Self.stamp(now().addingTimeInterval(-60 * ((line[2] as? NSNumber)?.doubleValue ?? 0)))]
            if let words = line[3] as? String { update["words"] = words }
            if let status = line[4] as? String { update["status"] = status; update["previousStatus"] = "in_progress" }
            return update
        }
    }

    private func runs(_ agent: String) -> [Row] {
        tasks.filter { $0["assigneeAgentId"] as? String == agent && ($0["completedAt"] is String || $0["executionRunId"] is String) }.reversed().map { task in
            let isRunning = task["executionRunId"] is String, at = task["updatedAt"] ?? ""
            return ["id": "run-\(task["id"] ?? "")", "companyId": "harbour", "agentId": agent, "status": isRunning ? "running" : "succeeded", "startedAt": at, "finishedAt": isRunning ? NSNull() : at,
                    "createdAt": at, "error": NSNull(), "contextSnapshot": ["issueId": task["id"] ?? "", "wakeReason": "assignment"]]
        }
    }

    private func search(_ words: String) -> Row {
        let words = words.lowercased().trimmingCharacters(in: .whitespaces)
        func hits(_ rows: [Row], _ type: String, _ title: String, _ path: String) -> [Row] {
            rows.filter { ($0[title] as? String ?? "").lowercased().contains(words) }.map { row in
                var hit: Row = ["id": row["id"] ?? "", "type": type, "title": row[title] ?? "", "href": "/HAR/\(path)/\(row["id"] ?? "")", "snippet": row["description"] ?? NSNull(), "sourceLabel": NSNull()]
                if type == "issue" { hit["issue"] = ["identifier": row["identifier"] ?? NSNull(), "status": row["status"] ?? NSNull()] }
                if type == "record" { hit["record"] = ["kind": "organisation", "subtitle": row["industry"] ?? NSNull()] }
                return hit
            }
        }
        guard !words.isEmpty else { return ["results": []] }
        return ["results": hits(tasks, "issue", "title", "issues") + hits(rows("agents"), "agent", "name", "agents") + hits(rows("projects"), "project", "name", "projects") + hits(rows("clients"), "record", "name", "clients")]
    }

    // MARK: Rows

    private func rows(_ name: String) -> [Row] { data[name] as? [Row] ?? [] }
    private func row(_ name: String, _ id: String) -> Row? { rows(name).first { $0["id"] as? String == id } }
    private func name(_ agent: String) -> String { row("agents", agent)?["name"] as? String ?? "" }

    private func set(_ name: String, _ id: String, _ fields: Row) {
        data[name] = rows(name).map { $0["id"] as? String == id ? $0.merging(fields) { $1 } : $0 }
    }

    /// Without what is archived, unless the question asks for it.
    private func live(_ rows: [Row], _ query: [String: String] = [:]) -> [Row] {
        query["includeArchived"] == "true" ? rows : rows.filter { !($0["archivedAt"] is String) }
    }

    /// `archived: false` in a change brings the row back.
    private func restored(_ fields: Row) -> Row {
        fields["archived"] as? Bool == false ? fields.merging(["archivedAt": NSNull()]) { $1 } : fields
    }

    private func setContact(_ call: Call, _ fields: Row) -> Row? {
        let people = (row("clients", call.id(3))?["contacts"] as? [Row] ?? []).map { $0["id"] as? String == call.id(5) ? $0.merging(fields) { $1 } : $0 }
        set("clients", call.id(3), ["contacts": people])
        return people.first { $0["id"] as? String == call.id(5) }
    }

    /// A call, meeting or note, as the server keeps it: newest first, by whoever is signed in.
    private func write(_ call: Call) -> Row? {
        guard let client = row("clients", call.id(3)), let kind = call.body["kind"] as? String else { return nil }
        made += 1
        let person = (client["contacts"] as? [Row] ?? []).first { $0["id"] as? String == call.body["contactId"] as? String }
        let entry: Row = ["id": "new\(made)", "source": "gsam", "kind": kind == "note" ? "note" : "activity", "activityType": kind == "note" ? NSNull() as Any : kind,
                          "subject": call.body["subject"] ?? NSNull(), "body": call.body["body"] ?? NSNull(), "occurredAt": call.body["occurredAt"] ?? Self.stamp(now()), "durationMinutes": call.body["durationMinutes"] ?? NSNull(),
                          "done": kind == "note" ? NSNull() as Any : true, "ownerName": "Sam", "contactName": person?["name"] ?? NSNull(), "caseId": call.body["caseId"] ?? NSNull()]
        let all = (client["timeline"] as? [Row] ?? []) + [entry]
        set("clients", call.id(3), ["timeline": all.sorted { ($0["occurredAt"] as? String ?? "") > ($1["occurredAt"] as? String ?? "") }, "at": Self.stamp(now())])
        return entry
    }

    private func add(_ name: String, _ fields: Row, _ extra: Row) -> Row? {
        made += 1
        let new = extra.merging(fields) { $1 }.merging(["id": "new\(made)"]) { $1 }
        data[name] = rows(name) + [new]
        return new
    }

    private func star(_ list: String, _ call: Call) {
        var ids = (data[list] as? [String] ?? []).filter { $0 != call.id(5) }
        if call.body["starred"] as? Bool == true { ids.insert(call.id(5), at: 0) }
        data[list] = ids
    }

    // MARK: Dates and answers

    /// "@-42m" is 42 minutes before `start`; "@d+2" is the day after tomorrow.
    private static func dated(_ value: Any, from start: Date) -> Any {
        if let list = value as? [Any] { return list.map { dated($0, from: start) } }
        if let row = value as? Row { return row.mapValues { dated($0, from: start) } }
        guard let text = value as? String, text.hasPrefix("@") else { return value }
        if text.hasPrefix("@d") { return day(start.addingTimeInterval(86_400 * (Double(text.dropFirst(2)) ?? 0))) }
        return stamp(start.addingTimeInterval(60 * (Double(text.dropFirst().dropLast()) ?? 0)))
    }

    private static func stamp(_ date: Date) -> String { date.formatted(.iso8601) }

    private static func day(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    private static func json(_ value: Any) -> Data { (try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed)) ?? Data("{}".utf8) }

    private static func reply(_ status: Int, _ data: Data, _ url: URL, type: String = "application/json") -> (Data, URLResponse) {
        (data, HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type": type])!)
    }
}
