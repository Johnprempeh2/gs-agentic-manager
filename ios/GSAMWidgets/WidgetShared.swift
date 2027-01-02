import CryptoKit
import Foundation
import Security

// Compiled into the widget extension, the share extension and the app (see
// the GSAMWidgets folder's membership exceptions in the project), so the app opens exactly
// the links the widgets make and the tests can check the widgets' rules.
// Data and logic only: no WidgetKit. The one network call (a widget button's
// action) takes its sender, so the tests can fake it.

/// The links widgets open: `gsam://decisions`, `gsam://agent/<id>`…
/// `gsam://agent/lead` means the lead agent, whoever it is.
enum DeepLink: Equatable, Sendable {
    /// `inbox` opens Tasks on Updates (the Inbox tab became that segment).
    case decisions, inbox, messages, tasks, today, calendar, projects
    /// Projects, opened on one project (`gsam://projects/<id>`).
    case project(String)
    /// Today, playing "Your briefing".
    case briefing
    /// Today, with Intelligence open.
    case intelligence
    /// Tasks, with New task open.
    case newTask
    /// Messages, with New message open.
    case newMessage
    /// Search, over the page that is open.
    case search
    /// Today, playing the "Your week" recap.
    case week
    /// Decisions, opened on one card.
    case decision(String)
    case agent(String)
    /// A group or direct chat, by its task id.
    case chat(String)
    /// Any GSAM web path (`/GRE/issues/GRE-12`), opened as an app screen.
    case open(String)

    static let lead = "lead"

    init(url: URL) {
        switch url.host() {
        case "decisions": self = .decisions
        case "inbox": self = .inbox
        case "messages": self = .messages
        case "tasks": self = .tasks
        case "calendar": self = .calendar
        case "projects":
            let id = url.pathComponents.first { $0 != "/" }
            self = id.map { .project($0) } ?? .projects
        case "briefing": self = .briefing
        case "intelligence": self = .intelligence
        case "new-task": self = .newTask
        case "new-message": self = .newMessage
        case "search": self = .search
        case "week": self = .week
        case "decision":
            let id = url.pathComponents.first { $0 != "/" }
            self = id.map { .decision($0) } ?? .decisions
        case "open":
            let href = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "href" }?.value
            self = href.map { .open($0) } ?? .today
        case "agent":
            let id = url.pathComponents.first { $0 != "/" }
            self = id.map { .agent($0) } ?? .messages
        case "chat":
            let id = url.pathComponents.first { $0 != "/" }
            self = id.map { .chat($0) } ?? .messages
        // `gsam://settings/<section>` and `gsam://page/<name>`: AppLink opens the screen.
        case "settings", "page": self = .open(url.absoluteString)
        default: self = .today
        }
    }

    var url: URL {
        switch self {
        case .decisions: URL(string: "gsam://decisions")!
        case .inbox: URL(string: "gsam://inbox")!
        case .messages: URL(string: "gsam://messages")!
        case .tasks: URL(string: "gsam://tasks")!
        case .calendar: URL(string: "gsam://calendar")!
        case .projects: URL(string: "gsam://projects")!
        case .today: URL(string: "gsam://today")!
        case .briefing: URL(string: "gsam://briefing")!
        case .intelligence: URL(string: "gsam://intelligence")!
        case .newTask: URL(string: "gsam://new-task")!
        case .newMessage: URL(string: "gsam://new-message")!
        case .search: URL(string: "gsam://search")!
        case .week: URL(string: "gsam://week")!
        case let .project(id):
            URL(string: "gsam://projects/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")")!
        case let .decision(id):
            URL(string: "gsam://decision/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")")!
        case let .agent(id):
            URL(string: "gsam://agent/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? DeepLink.lead)")!
        case let .chat(id):
            URL(string: "gsam://chat/\(id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")")!
        case let .open(href):
            {
                var parts = URLComponents(string: "gsam://open")!
                parts.queryItems = [URLQueryItem(name: "href", value: href)]
                return parts.url!
            }()
        }
    }
}

/// The words on the Lock Screen widgets. Pure, so the tests can check them.
enum LockText {
    /// "3 decisions · 2 working", "1 decision", "All clear · 2 working".
    static func inline(decisions: Int, working: Int? = nil) -> String {
        let head = decisions == 0 ? "All clear" : decisions == 1 ? "1 decision" : "\(decisions) decisions"
        guard let working, working > 0 else { return head }
        return "\(head) · \(working) working"
    }

    /// The top decision's title and "N waiting", or "Nothing needs you".
    static func rectangular(count: Int, top: String?) -> (title: String, detail: String?) {
        guard count > 0 else { return ("Nothing needs you", nil) }
        let short = oneLine(top ?? "")
        return (short.isEmpty ? "Decisions" : short, "\(count) waiting")
    }

    /// Whitespace collapsed to single spaces, cut to `limit` characters with "…".
    static func oneLine(_ text: String, limit: Int = 80) -> String {
        let line = text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return line.count > limit ? line.prefix(limit - 1).trimmingCharacters(in: .whitespaces) + "…" : line
    }
}

/// The one rule for a deliverable review card, shared by the app
/// (DecisionCard.opensReview), the widgets and the notification extension:
/// it opens the review screen, never a one-tap Approve.
enum ReviewCard {
    /// The notification category for a review card: Review opens the app, no Approve.
    static let notificationCategory = "GSAM_DECISION_REVIEW"

    /// A review (by kind or by its review row) of a task, with a verdict the
    /// server offers this person (`verdictIds`: enabled request actions).
    static func opensReview(kind: String?, hasReviewItem: Bool, hasTask: Bool, verdictIds: [String]) -> Bool {
        (kind == "review" || hasReviewItem) && hasTask && verdictIds.contains { $0 == "approve" || $0 == "request_changes" }
    }
}

/// Just enough of the Decisions feed for a widget.
struct WCard: Decodable, Sendable {
    struct Action: Decodable, Sendable {
        struct Request: Decodable, Sendable {
            let method: String
            let path: String
            let body: [String: AnyJSON]?
            let clientRequestId: Bool?
        }
        let id: String
        let label: String
        let type: String
        let recommended: Bool?
        let disabledReason: String?
        let requests: [Request]
        let input: AnyJSON?
    }
    struct Recommendation: Decodable, Sendable { let text: String; let actionId: String? }
    struct Ref: Decodable, Sendable { let name: String }
    /// An attention row behind the card: a question card carries the agent's question here.
    struct Item: Decodable, Sendable {
        struct Subject: Decodable, Sendable {
            struct Metadata: Decodable, Sendable { let kind: String?; let issueId: String? }
            let metadata: Metadata?
        }
        struct Related: Decodable, Sendable { let id: String }
        let sourceKind: String
        let subject: Subject
        let relatedIssue: Related?
    }

    let id: String
    var kind: String? = nil
    var title: String
    /// What is asked. Widgets show this beside a button that decides in one tap.
    var decision: String? = nil
    let severity: String
    let recommendation: Recommendation?
    let waiting: Ref?
    let actions: [Action]
    let atDesk: AnyJSON?
    var items: [Item]? = nil
    var task: AnyJSON? = nil

    /// The widget gallery's decision, so it shows the buttons it promises.
    static let sample = try? JSONDecoder().decode(WCard.self, from: Data("""
        {"id":"sample","kind":"approval","title":"Send the spring newsletter","decision":"May Mica send it to all clients today?","severity":"low",
         "recommendation":{"text":"Copy and links are checked.","actionId":"approve"},
         "actions":[{"id":"approve","label":"Approve","type":"request","requests":[{"method":"POST","path":"/"}]},
                    {"id":"not_now","label":"Not now","type":"request","requests":[{"method":"POST","path":"/"}]}]}
        """.utf8))

    /// What is asked, where the card's title does not say it already (DecisionCard.ask).
    var ask: String? {
        guard let decision, !decision.isEmpty, decision != title else { return nil }
        let plain = try? AttributedString(markdown: decision, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return LockText.oneLine(plain.map { String($0.characters) } ?? decision, limit: 200)
    }

    /// A review card: Review opens the app, as DecisionCard.opensReview.
    var opensReview: Bool {
        ReviewCard.opensReview(
            kind: kind, hasReviewItem: (items ?? []).contains { $0.sourceKind == "review" },
            hasTask: task != nil && task != .null,
            verdictIds: actions.filter { $0.type == "request" && $0.disabledReason == nil }.map(\.id)
        )
    }

    /// The agent asked questions: answered in the app (DecisionCard.questionRef).
    var isQuestion: Bool {
        (items ?? []).contains {
            $0.sourceKind == "issue_thread_interaction" && $0.subject.metadata?.kind == "ask_user_questions"
                && ($0.subject.metadata?.issueId ?? $0.relatedIssue?.id) != nil
        }
    }

    /// The app asks before a high or critical yes (DecisionCard.needsConfirmation).
    var needsConfirmation: Bool { severity == "high" || severity == "critical" }

    /// The card's filled button, picked as the app's `primaryAction` picks it:
    /// never one that stops or tables the task.
    var primary: Action? {
        let usable = actions.filter { $0.disabledReason == nil && !["cancel_task", "not_now"].contains($0.id) }
        return usable.first { $0.id == recommendation?.actionId }
            ?? usable.first { $0.recommended == true }
            ?? usable.first { $0.id == "approve" }
            ?? usable.first { $0.type == "request" && $0.id != "dismiss" && $0.id != "open" }
    }

    /// The yes a widget may send in one tap: a plain request with nothing to
    /// type that the app would not confirm first. Questions and reviews open the app.
    var widgetOneTap: Action? {
        // A question too long for the widget's four lines opens the app: no yes to half a sentence.
        guard !isQuestion, !opensReview, !needsConfirmation, (ask?.count ?? 0) <= 120, let pick = primary, pick.isPlainRequest else { return nil }
        return pick
    }

    /// Not now, in one tap from a widget.
    var widgetNotNow: Action? {
        actions.first { $0.id == "not_now" && $0.disabledReason == nil && $0.isPlainRequest }
    }

    /// An action a widget button may run: only these two, never anything else.
    func widgetAction(_ id: String) -> Action? {
        [widgetOneTap, widgetNotNow].compactMap { $0 }.first { $0.id == id }
    }

    var isApproval: Bool { kind == "approval" }
    var isAtPhone: Bool { atDesk == nil || atDesk == .null }

    static let severityRank = ["critical": 0, "high": 1, "medium": 2, "low": 3]

    /// Cards for the phone (not desk-only), most urgent first.
    static func ordered(_ cards: [WCard]) -> [WCard] {
        cards.filter(\.isAtPhone).sorted { (severityRank[$0.severity] ?? 4) < (severityRank[$1.severity] ?? 4) }
    }
}

extension WCard.Action {
    var isPlainRequest: Bool { type == "request" && (input == nil || input == .null) && id != "cancel_task" }
}

struct WFeed: Decodable, Sendable {
    private enum CodingKeys: String, CodingKey { case cards }
    let cards: [WCard]

    init(from decoder: Decoder) throws {
        cards = try decoder.container(keyedBy: CodingKeys.self).decode([WCard].self, forKey: .cards).map { card in
            guard case let .object(task) = card.task, case let .string(number) = task["identifier"], case let .string(name) = task["title"] else { return card }
            var card = card
            card.title = card.title.namingTask(number: number, title: name).withoutReference(like: number)
            card.decision = card.decision?.namingTask(number: number, title: name)
            return card
        }
    }
}

extension String {
    /// The server writes a task as "GRE-12 Fix the header". People know it by
    /// name (APP-71): the number goes where that task's title follows it, so a
    /// number someone wrote in their own sentence stays.
    func namingTask(number: String?, title: String?) -> String {
        guard let number, let start = title?.prefix(12), !start.isEmpty else { return self }
        return replacingOccurrences(of: "\(number) \(start)", with: String(start))
    }

    /// A title in a list without the short note of other tasks' numbers agents put at its end:
    /// "Fix the header (from GRE-9)". The task's own page shows the title as it was written.
    func withoutReference(like number: String?) -> String {
        guard contains("("), let number, let dash = number.lastIndex(of: "-") else { return self }
        let task = NSRegularExpression.escapedPattern(for: String(number[...dash])) + #"\d+\b"#
        let short = replacingOccurrences(of: #"\s*\([^()]{0,30}\b"# + task + #"[^()]{0,30}(?:\)|…)\s*$"#, with: "", options: .regularExpression)
        return short.isEmpty ? self : short
    }
}

/// Runs a widget button's action, as the app's DecisionsModel.run does: it reads
/// the card again (it may have been decided elsewhere) and sends its requests in order.
enum WidgetActionRunner {
    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    static func run(actionId: String, cardId: String, companyId: String, server: URL, token: String, send: Send) async -> Bool {
        func request(_ method: String, _ path: String, body: [String: AnyJSON]? = nil) -> URLRequest {
            let path = path.hasPrefix("/api/") ? path : "/api" + path
            var request = URLRequest(url: server.appending(path: path), timeoutInterval: 15)
            request.httpMethod = method
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            if let body {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try? JSONEncoder().encode(body)
            }
            return request
        }
        func ok(_ response: URLResponse) -> Bool { (200 ..< 300).contains((response as? HTTPURLResponse)?.statusCode ?? 0) }

        guard let action = await card(cardId: cardId, companyId: companyId, server: server, token: token, send: send)?.widgetAction(actionId)
        else { return false }
        let requestId = UUID().uuidString.lowercased()
        for step in action.requests {
            var body = step.body ?? [:]
            if step.clientRequestId == true { body["clientRequestId"] = .string(requestId) }
            guard let (_, response) = try? await send(request(step.method, step.path, body: body)), ok(response) else { return false }
        }
        return true
    }
}

extension WidgetActionRunner {
    /// One card from its company's feed, read fresh; nil when it is gone or unreachable.
    static func card(cardId: String, companyId: String, server: URL, token: String, send: Send) async -> WCard? {
        var request = URLRequest(url: server.appending(path: "/api/companies/\(companyId)/decisions-feed"), timeoutInterval: 15)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await send(request), (200 ..< 300).contains((response as? HTTPURLResponse)?.statusCode ?? 0),
              let feed = try? JSONDecoder().decode(WFeed.self, from: data)
        else { return nil }
        return feed.cards.first { $0.id == cardId }
    }
}

extension Error {
    /// GSAM no longer knows this login: a widget then asks for a sign-in, and does not say it "can't reach" GSAM.
    var isSignedOut: Bool { (self as? URLError)?.code == .userAuthenticationRequired }
}

/// The last answers, kept on this device so a Home Screen widget still has its numbers while
/// GSAM cannot be reached. Gone when nobody is signed in, or when somebody else is.
enum WidgetKept {
    static let hours = 12.0
    static let folder = URL.cachesDirectory.appending(path: "widget-answers")

    /// What one widget's load used. Once GSAM could not be reached, the rest of it does not wait again.
    actor Load {
        private(set) var oldest: Date?
        private(set) var isOffline = false
        func use(_ date: Date) { oldest = min(oldest ?? date, date) }
        func goOffline() { isOffline = true }
    }

    @TaskLocal static var load: Load?

    /// Runs a widget's load. The date says how old its oldest kept answer is; nil when all of it is fresh.
    static func loading<Value: Sendable>(token: String?, in folder: URL = folder, _ work: @Sendable () async -> Value) async -> (Value, Date?) {
        let mine = token.map(name)
        for other in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        where other.lastPathComponent != mine {
            try? FileManager.default.removeItem(at: other)
        }
        let load = Load()
        let value = await $load.withValue(load) { await work() }
        return (value, await load.oldest)
    }

    /// The answer to a widget's request, or the kept one when GSAM does not answer.
    static func answer(_ path: String, query: [String: String] = [:], _ credential: WidgetCredential, in folder: URL = folder,
                       now: Date = Date(), send: WidgetActionRunner.Send = { try await URLSession.shared.data(for: $0) }) async throws -> Data {
        var url = credential.server.appending(path: path)
        if !query.isEmpty { url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        return try await answer(url, credential, in: folder, now: now, send: send)
    }

    static func answer(_ url: URL, _ credential: WidgetCredential, in folder: URL = folder,
                       now: Date = Date(), send: WidgetActionRunner.Send = { try await URLSession.shared.data(for: $0) }) async throws -> Data {
        let mine = folder.appending(path: name(credential.token))
        let file = mine.appending(path: name(url.absoluteString))
        var failure = URLError(.notConnectedToInternet)
        if await load?.isOffline != true {
            do {
                var request = URLRequest(url: url, timeoutInterval: 15)
                request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
                let (data, response) = try await send(request)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                // An older server, or a login that may not see it. Kept too, as nothing: without a
                // connection the company that does not offer it is passed over just the same.
                let refused = [403, 404].contains(status)
                if status == 200 || refused, load != nil {
                    try? FileManager.default.createDirectory(at: mine, withIntermediateDirectories: true)
                    try? (refused ? Data() : data).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                }
                if status == 200 { return data }
                if refused { throw URLError(.resourceUnavailable) }
                if status == 401 {
                    try? FileManager.default.removeItem(at: mine)
                    throw URLError(.userAuthenticationRequired)
                }
                failure = URLError(.badServerResponse)
            } catch let error as URLError {
                if [.userAuthenticationRequired, .resourceUnavailable].contains(error.code) { throw error }
                failure = error
                await load?.goOffline()
            }
        }
        guard let load, let kept = try? Data(contentsOf: file),
              let date = (try? file.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate,
              now.timeIntervalSince(date) < hours * 3600
        else { throw failure }
        if kept.isEmpty { throw URLError(.resourceUnavailable) }
        await load.use(date)
        return kept
    }

    private static func name(_ text: String) -> String {
        SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// How the last press of a widget button went, so the next timeline can say so for a moment.
enum WidgetPress {
    private static let key = "widgetPress"

    /// A failure stays longer: there is more to read.
    static func shows(_ worked: Bool) -> TimeInterval { worked ? 4 : 10 }

    static func mark(worked: Bool, at date: Date = Date(), in store: UserDefaults = .standard) {
        store.set(["worked": worked, "at": date], forKey: key)
    }

    /// Nil unless a button was pressed just now. Ask before loading: a slow answer must not use up the moment.
    static func recent(now: Date = Date(), in store: UserDefaults = .standard) -> Bool? {
        guard let press = store.dictionary(forKey: key), let at = press["at"] as? Date,
              (0 ..< 10).contains(now.timeIntervalSince(at)) else { return nil }
        return press["worked"] as? Bool
    }
}

/// Any JSON, passed back to the server untouched.
indirect enum AnyJSON: Codable, Equatable, Sendable {
    case string(String), number(Double), bool(Bool), object([String: AnyJSON]), array([AnyJSON]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([AnyJSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: AnyJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case let .string(v): try c.encode(v)
        case let .number(v): try c.encode(v)
        case let .bool(v): try c.encode(v)
        case let .object(v): try c.encode(v)
        case let .array(v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
}

/// Where a path from the server's data (an avatar, a file) may be fetched with
/// the token: only on the GSAM server itself. An absolute or `//host` URL that
/// names another host, scheme or port gives nil, so the token never leaves.
enum SameServer {
    static func url(_ path: String, server: URL) -> URL? {
        guard let url = URL(string: path, relativeTo: server)?.absoluteURL,
              url.scheme?.lowercased() == server.scheme?.lowercased(),
              url.host()?.lowercased() == server.host()?.lowercased(),
              url.port == server.port
        else { return nil }
        return url
    }
}

/// Just enough of an agent for a widget.
struct WAgent: Decodable, Sendable {
    let id: String
    let name: String
    let title: String?
    let status: String?
    var role: String? = nil
    let reportsTo: String?
    let avatarUrl: String?

    var isWorking: Bool { status == "running" }
    var isPaused: Bool { status == "paused" }

    /// The gem at widget size, as the app asks for it.
    var avatarPath: String? {
        guard let avatarUrl, var parts = URLComponents(string: avatarUrl) else { return nil }
        // As in the app: a paused agent's gem sleeps, a stuck one looks worried, a busy one concentrates. The server draws these.
        let poses = ["paused": "sleepy", "error": "confused", "running": "working"]
        if let pose = poses[status ?? ""] { parts.path = parts.path.replacing(".rest.png", with: ".\(pose).png") }
        parts.queryItems = [URLQueryItem(name: "size", value: "96"), URLQueryItem(name: "scale", value: "2")]
        return parts.string
    }

    static func lead(of agents: [WAgent], preferring id: String? = nil) -> WAgent? { agents.lead(preferring: id) }
}

/// What picking the lead needs to know about an agent.
protocol OrgMember {
    var id: String { get }
    var role: String? { get }
    var status: String? { get }
    var reportsTo: String? { get }
}

extension WAgent: OrgMember {}

extension Array where Element: OrgMember {
    /// The lead, as the server picks it (`resolveExecutives`): the `ceo` agent, else the top
    /// of the chart with the most direct reports, else the first agent with no manager.
    var lead: Element? {
        let live = filter { $0.status != "terminated" }
        if let ceo = live.first(where: { $0.role == "ceo" }) { return ceo }
        let reports = Dictionary(grouping: live.compactMap(\.reportsTo), by: { $0 }).mapValues(\.count)
        // Swift's sort is stable, so ties keep the server's order.
        return live.filter { $0.reportsTo == nil }.sorted { (reports[$0.id] ?? 0) > (reports[$1.id] ?? 0) }.first
    }

    /// The lead the company picked (`defaultChatAgentId`) when it can chat,
    /// else `lead`. Mirrors the server's `resolveDefaultChatAgent`.
    func lead(preferring id: String?) -> Element? {
        if let id, let chosen = first(where: { $0.id == id }),
           !["terminated", "paused", "pending_approval"].contains(chosen.status ?? "") {
            return chosen
        }
        return lead
    }
}

/// Just enough of a task for a widget.
struct WTask: Decodable, Sendable {
    let id: String
    let title: String
    let status: String
    let assigneeAgentId: String?
    let executionRunId: String?

    /// What an agent is on now: its task in progress, else one with a live run.
    static func current(for agentId: String, in tasks: [WTask]) -> WTask? {
        let mine = tasks.filter { $0.assigneeAgentId == agentId }
        return mine.first { $0.status == "in_progress" } ?? mine.first { $0.executionRunId != nil }
    }
}

extension WAgent {
    /// "Working on …", "Working", "Paused", "Needs help" or "Idle".
    func statusLine(task: WTask?) -> String {
        if isPaused { return "Paused" }
        if status == "error" { return "Needs help" }
        if isWorking { return task.map { "Working on \($0.title)" } ?? "Working" }
        return "Idle"
    }
}

/// The sign-in the app shares with its widgets and share extension through the shared Keychain
/// group: server address and token. They only read it.
struct WidgetCredential: Codable, Sendable {
    let server: URL
    let token: String

    static let service = "com.greatstone.gsam.widget"

    static func read() -> WidgetCredential? {
        SharedKeychain.read(service).flatMap { try? JSONDecoder().decode(WidgetCredential.self, from: $0) }
    }
}

/// The Keychain group the app shares with its extensions. Before the first
/// unlock after a restart it reads nothing, so every widget shows signed out.
enum SharedKeychain {
    static func read(_ service: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }
}

/// Small pictures for the Lock Screen activity, which cannot load any: by agent
/// id, the lead's under "lead". The app keeps them beside the sign-in and
/// removes them on sign out.
enum WorkerFaces {
    static let service = "com.greatstone.gsam.faces"
    static let lead = "lead"

    static func read() -> [String: Data] {
        SharedKeychain.read(service).flatMap { try? JSONDecoder().decode([String: Data].self, from: $0) } ?? [:]
    }
}

// MARK: Projects widget

/// What the Projects widget shows: up to four projects the app picked when
/// Projects last loaded (pins first, then the busiest). Names, counts and one
/// blocker line only: no server address, no token. The app keeps it in the
/// shared Keychain group beside the sign-in (WidgetBridge), readable after
/// first unlock, and removes it on sign out. The widget never goes online for it.
struct ProjectsSnapshot: Codable, Equatable, Sendable {
    struct Project: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let name: String
        /// "#RRGGBB", as the server keeps it.
        var color: String? = nil
        let done: Int
        let total: Int
        /// on_track, at_risk, late or done; nil for a cancelled project.
        var health: String? = nil
        /// The soonest open task's due date, else the project's target date.
        var due: Date? = nil
        var blocker: Blocker? = nil

        var fraction: Double { total > 0 ? min(1, Double(done) / Double(total)) : 0 }
        var doneText: String { total == 0 ? "No tasks yet" : "\(done) of \(total) done" }
    }

    /// What holds a project up: the task to open and who must act.
    struct Blocker: Codable, Equatable, Sendable {
        /// The task's title on one line.
        let text: String
        let taskId: String
        /// "you", or the agent's name ("a person", "an agent" when unknown).
        var waitingOn: String? = nil

        var isYou: Bool { waitingOn == "you" }

        /// "Waiting on you: Approve the copy", or the title alone when nobody is named.
        var line: String { waitingOn.map { "Waiting on \($0): \(text)" } ?? text }

        /// The task screen, through the app's own task link.
        var url: URL { DeepLink.open("/issues/\(taskId)").url }
    }

    var projects: [Project]

    static let service = "com.greatstone.gsam.widget.projects"
    static let limit = 4

    static func read() -> ProjectsSnapshot? {
        SharedKeychain.read(service).flatMap { try? JSONDecoder().decode(ProjectsSnapshot.self, from: $0) }
    }
}

/// What the Projects widget shows, from the sign-in and the snapshot.
enum ProjectsWidgetState: Equatable, Sendable {
    case signedOut, empty
    case projects([ProjectsSnapshot.Project])

    static func make(signedIn: Bool, snapshot: ProjectsSnapshot?) -> ProjectsWidgetState {
        guard signedIn else { return .signedOut }
        guard let projects = snapshot?.projects, !projects.isEmpty else { return .empty }
        return .projects(Array(projects.prefix(ProjectsSnapshot.limit)))
    }

    /// Read on the device: the timeline provider's one source.
    static func load() -> ProjectsWidgetState {
        make(signedIn: WidgetCredential.read() != nil, snapshot: ProjectsSnapshot.read())
    }
}

/// One day's Intelligence report in the list: the app's and the News widget's.
struct IntelReportSummary: Decodable, Equatable, Sendable {
    let reportDate: String
    let kind: String
    var status: String?
    var headline: String?

    /// The newest day's headline, the pulse's first; nil when that day is before `day`.
    static func headline(_ reports: [IntelReportSummary], since day: String = "") -> String? {
        let live = reports.filter { $0.status != "draft" }
        guard let latest = live.map(\.reportDate).max(), latest >= day else { return nil }
        let today = live.filter { $0.reportDate == latest && $0.headline != nil }
        return (today.first { $0.kind == "daily_pulse" } ?? today.first)?.headline
    }

    /// Yesterday as the reports write it (2026-12-24), by this phone's calendar.
    static func yesterday(_ now: Date = .now) -> String {
        let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: now.addingTimeInterval(-86400))
        return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
    }
}
