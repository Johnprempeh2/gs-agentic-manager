import Foundation

/// Sends one HTTP request. `URLSession` is the real one; tests pass a fake.
protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, URLResponse)
    /// The answer's lines as they arrive (a voice call's answer stream).
    func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, URLResponse)
    /// The first answer, also when it sends the caller on to another address. Never cached.
    func sendOnce(_ request: URLRequest) async throws -> (Data, URLResponse)
}

extension HTTPTransport {
    func sendOnce(_ request: URLRequest) async throws -> (Data, URLResponse) { try await send(request) }

    /// Fakes and the demo answer all at once: their lines arrive together.
    func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, URLResponse) {
        let (data, response) = try await send(request)
        let lines = String(decoding: data, as: UTF8.self).split(separator: "\n").map(String.init)
        return (AsyncThrowingStream { continuation in
            lines.forEach { continuation.yield($0) }
            continuation.finish()
        }, response)
    }
}

extension URLSession: HTTPTransport {
    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await data(for: request)
    }

    func sendOnce(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await data(for: request, delegate: StaysPut())
    }

    private final class StaysPut: NSObject, URLSessionDataDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
        /// The address can hold a one-time code, so none of it goes to the disk cache.
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, willCacheResponse proposedResponse: CachedURLResponse) async -> CachedURLResponse? { nil }
    }

    func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, URLResponse) {
        let (bytes, response) = try await bytes(for: request)
        let stream = AsyncThrowingStream<String, Error> { continuation in
            let task = Task {
                do {
                    for try await line in bytes.lines { continuation.yield(line) }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            // Cancelling the reader cancels the request, so the server stops the answer.
            continuation.onTermination = { _ in task.cancel() }
        }
        return (stream, response)
    }
}

enum GSAMError: Error, Equatable, LocalizedError {
    /// No answer from the server: wrong address, no network or Tailscale is off.
    case cannotReach
    /// The token is missing, expired or revoked.
    case signedOut
    /// Signed in, but this login may not see that company or item, or may not change it.
    case forbidden
    case server(status: Int, message: String?)
    case unreadableResponse

    var errorDescription: String? {
        switch self {
        case .cannotReach:
            "Cannot reach GSAM. Check you're connected (and Tailscale is on, if your company uses it), then try again."
        case .signedOut:
            "Your GSAM sign-in has ended. Sign in again."
        case .forbidden:
            "Your role does not allow this. Ask an owner or admin."
        case let .server(status, message):
            message.map { "GSAM said: \($0)" }
                ?? (Self.away.contains(status) ? "GSAM is not answering. It may be starting again after an update. Try again in a minute."
                    : "GSAM answered with an error (\(status)). Try again.")
        case .unreadableResponse:
            "GSAM sent an answer the app cannot read. Update the app or the server."
        }
    }

    /// What stands in front of a server that is down or starting answers for it.
    static let away: Set<Int> = [502, 503, 504]

    /// GSAM itself did not answer: no connection, or the server is away. Worth trying again as it is.
    var isNoAnswer: Bool {
        if case let .server(status, _) = self { return Self.away.contains(status) }
        return self == .cannotReach
    }
}

/// GETs on their way, by URL. A second identical GET sent while the first is
/// out waits for the same answer instead of asking again (Today, Messages
/// and Inbox all ask for a company's agents at once). Never other methods.
final class InFlightGETs: @unchecked Sendable {
    private typealias Answer = Task<(Data, URLResponse), Error>
    private let lock = NSLock()
    private var answers: [String: (task: Answer, waiters: Int)] = [:]

    /// An answer landed and was saved after the caller looked for it.
    struct AlreadySaved: Error {}

    /// `landed` runs once, before the answer stops being shared: what it saves
    /// is there for the next caller, with no moment in between to ask again.
    /// `isSaved` is asked just before a new request starts, for a caller that
    /// looked before the answer landed and got here after.
    func send(_ request: URLRequest, via transport: HTTPTransport, isSaved: (@Sendable () -> Bool)? = nil, landed: (@Sendable (Data, URLResponse) -> Void)? = nil) async throws -> (Data, URLResponse) {
        guard request.httpMethod == "GET", let key = request.url?.absoluteString else {
            return try await transport.send(request)
        }
        let task: Answer = try lock.withLock {
            if let shared = answers[key] {
                answers[key]?.waiters += 1
                return shared.task
            }
            if isSaved?() == true { throw AlreadySaved() }
            let task = Task {
                let answer = try await transport.send(request)
                landed?(answer.0, answer.1)
                return answer
            }
            answers[key] = (task, 1)
            return task
        }
        defer { lock.withLock { if answers[key]?.task == task { answers[key] = nil } } }
        // The request stops only when everyone waiting for it has gone.
        return try await withTaskCancellationHandler {
            try await task.value
        } onCancel: {
            lock.withLock {
                guard answers[key]?.task == task else { return }
                answers[key]?.waiters -= 1
                if answers[key]?.waiters == 0 { answers[key] = nil; task.cancel() }
            }
        }
    }

    /// How many callers wait for this URL's answer (tests).
    func waiters(_ url: URL) -> Int {
        lock.withLock { answers[url.absoluteString]?.waiters ?? 0 }
    }
}

/// Each company's agents, kept for `Freshness.window`. Today, Agents,
/// Messages, Inbox and Tasks all list them; once a window is enough. Any
/// write through the client drops them all, and so does pull to refresh.
final class AgentsStore: @unchecked Sendable {
    private let lock = NSLock()
    private var saved: [String: (agents: [Agent], at: Date)] = [:]
    private let now: @Sendable () -> Date

    init(now: @escaping @Sendable () -> Date = { .now }) {
        self.now = now
    }

    func fresh(_ companyId: String) -> [Agent]? {
        lock.withLock {
            guard let entry = saved[companyId], now().timeIntervalSince(entry.at) < Freshness.window else { return nil }
            return entry.agents
        }
    }

    func keep(_ agents: [Agent], for companyId: String) {
        let at = now()
        lock.withLock { saved[companyId] = (agents, at) }
    }

    func clear() {
        lock.withLock { saved.removeAll() }
    }
}

/// Talks to the GSAM API. Holds no state except the address, the token,
/// the GETs on their way and the session's agents.
/// The leads chosen since sign-in, by company. The session's list of companies was read before that.
final class ChosenLeads: @unchecked Sendable {
    private let lock = NSLock()
    private var ids: [String: String] = [:]

    func choose(_ agentId: String, companyId: String) { lock.withLock { ids[companyId] = agentId } }

    func applied(to company: Company) -> Company {
        guard let id = lock.withLock({ ids[company.id] }) else { return company }
        var company = company
        company.defaultChatAgentId = id
        return company
    }
}

struct GSAMClient: Sendable {
    let baseURL: URL
    let token: String?
    let transport: HTTPTransport
    /// Saved list answers for when the server cannot be reached; nil saves nothing.
    let cache: ResponseCache?
    let inFlight = InFlightGETs()
    let agentsStore: AgentsStore
    let leads = ChosenLeads()
    /// Task titles for chats and link cards that name a task.
    let taskTitles: TaskTitles
    /// The clock screens judge freshness by (`Freshness`); tests stop it.
    let now: @Sendable () -> Date

    init(baseURL: URL, token: String? = nil, transport: HTTPTransport = URLSession.shared, cache: ResponseCache? = nil, agentsStore: AgentsStore = AgentsStore(), taskTitles: TaskTitles = TaskTitles(), now: @escaping @Sendable () -> Date = { .now }) {
        self.baseURL = baseURL
        self.token = token
        self.transport = transport
        self.cache = cache
        self.agentsStore = agentsStore
        self.taskTitles = taskTitles
        self.now = now
    }

    func withToken(_ token: String) -> GSAMClient {
        GSAMClient(baseURL: baseURL, token: token, transport: transport, cache: cache, now: now)
    }

    // MARK: Sign-in (the same challenge flow the gsam CLI uses)

    func createSignInChallenge() async throws -> CLIAuthChallenge {
        try await send("POST", "/api/cli-auth/challenges", body: [
            "command": "GSAM iPhone app",
            "clientName": "GSAM iPhone",
        ])
    }

    func signInChallengeStatus(_ challenge: CLIAuthChallenge) async throws -> CLIAuthChallengeStatus {
        try await send("GET", "/api/cli-auth/challenges/\(challenge.id)", query: ["token": challenge.token])
    }

    func cancelSignInChallenge(_ challenge: CLIAuthChallenge) async throws {
        let _: Ignored = try await send("POST", "/api/cli-auth/challenges/\(challenge.id)/cancel", body: [
            "token": challenge.token,
        ])
    }

    /// The approval page, on the server the app talks to.
    func approvalURL(for challenge: CLIAuthChallenge) -> URL? {
        URL(string: challenge.approvalPath, relativeTo: baseURL)?.absoluteURL
    }

    func account() async throws -> Account {
        try await send("GET", "/api/cli-auth/me")
    }

    func revokeCurrentToken() async throws {
        let _: Ignored = try await send("POST", "/api/cli-auth/revoke-current")
    }

    // MARK: Reads

    func companies() async throws -> [Company] {
        let companies: [Company] = try await send("GET", "/api/companies", query: ["scope": "accessible"])
        taskTitles.know(companies)
        await Faces.shared.keep(companies.map { ($0.id, $0.name, CompanyLogo.picture($0.logoUrl)) })
        return companies
    }

    func attention(companyId: String) async throws -> AttentionFeed {
        try await send("GET", "/api/companies/\(companyId)/attention", query: ["sort": "decide"])
    }

    func blockedWork(companyId: String) async throws -> BlockedWorkOverview {
        try await send("GET", "/api/companies/\(companyId)/blocked-work")
    }

    // MARK: Messages

    func agents(companyId: String) async throws -> [Agent] {
        if let fresh = agentsStore.fresh(companyId) { return fresh }
        // A saved list is not fresh, so it stays out of the store.
        if SavedAnswers.only { return try await send("GET", "/api/companies/\(companyId)/agents") }
        let agents: [Agent]
        do {
            agents = try await send("GET", "/api/companies/\(companyId)/agents", isSaved: { [agentsStore] in agentsStore.fresh(companyId) != nil },
                                    landed: { [agentsStore] in agentsStore.keep($0, for: companyId) })
        } catch is InFlightGETs.AlreadySaved {
            return try await self.agents(companyId: companyId)
        }
        // Again for an answer saved from before, when the server is out of reach.
        agentsStore.keep(agents, for: companyId)
        await Faces.shared.keep(agents.map { ($0.id, $0.name, $0.avatarPath) })
        return agents
    }

    /// The reader's agent chats, with the newest message and unread count.
    func agentChats(companyId: String) async throws -> [AgentChatSummary] {
        try await send("GET", "/api/companies/\(companyId)/chats")
    }

    func teamChats(companyId: String) async throws -> [TeamChatSummary] {
        try await send("GET", "/api/companies/\(companyId)/team-chats")
    }

    /// The chat with one agent, made on first use. Answers with the chat's task.
    func openAgentChat(companyId: String, agentId: String) async throws -> ChatIssue {
        try await send("POST", "/api/companies/\(companyId)/chats/\(agentId)")
    }

    /// Messages in a chat. With `after`, only newer ones, oldest first;
    /// without, the newest `limit`, newest first.
    /// The newest `limit` comments, newest first; with `after`, the ones after
    /// it, oldest first; with `before`, the `limit` before it, newest first.
    func comments(issueId: String, after: String? = nil, before: String? = nil, limit: Int = 50) async throws -> [ChatComment] {
        var query = ["limit": String(limit)]
        if let after {
            query["after"] = after
            query["order"] = "asc"
        } else if let before {
            // The server's cursor reads "after" in its own (newest first) order.
            query["after"] = before
            query["order"] = "desc"
        }
        return try await send("GET", "/api/issues/\(issueId)/comments", query: query)
    }

    /// Sends a message. `clientRequestId` makes a repeated press post once.
    func postComment(issueId: String, body: String, clientRequestId: String) async throws -> ChatComment {
        try await send("POST", "/api/issues/\(issueId)/comments", body: [
            "body": body,
            "clientRequestId": clientRequestId,
        ])
    }

    func markRead(issueId: String) async throws {
        let _: Ignored = try await send("POST", "/api/issues/\(issueId)/read")
    }

    /// Image bytes from a GSAM path, such as an agent's gem.
    func imageData(path: String, timeout: TimeInterval = 20) async throws -> Data {
        guard let url = SameServer.url(path, server: baseURL) else { throw GSAMError.cannotReach }
        var request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: timeout)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (data, response) = try await inFlight.send(request, via: transport)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw GSAMError.unreadableResponse }
        return data
    }

    // MARK: Decisions

    /// Every card that needs the board, one per task (the website's Decisions).
    func decisionsFeed(companyId: String) async throws -> DecisionsFeed {
        try await send("GET", "/api/companies/\(companyId)/decisions-feed")
    }

    /// An approval's state (`pending`, `approved`, …), for a link to one no longer on the feed.
    func approval(id: String) async throws -> ApprovalState {
        try await send("GET", "/api/approvals/\(id)")
    }

    /// The tasks an approval is linked to.
    func approvalTasks(id: String) async throws -> [ApprovalState.LinkedTask] {
        try await send("GET", "/api/approvals/\(id)/issues")
    }

    /// Sends one request a card action names, with the body the server gave.
    func perform(_ request: DecisionCardRequest, body: [String: JSONValue]) async throws {
        let path = request.path.hasPrefix("/api/") ? request.path : "/api" + request.path
        let data = try JSONEncoder().encode(body)
        let _: Ignored = try await send(request.method, path, rawBody: data)
    }

    /// Tasks put off with Not now, the soonest back first.
    func putOffTasks(companyId: String) async throws -> [TaskItem] {
        try await send("GET", "/api/companies/\(companyId)/tabled-issues")
    }

    // MARK: Writes

    /// Pauses a task: no agent works on it until the day given, or until a person brings it back.
    func putOff(taskId: String, until day: Date?) async throws -> TaskItem {
        try await send("POST", "/api/issues/\(taskId)/table", body: day.map { ["returnAt": $0.formatted(.iso8601)] } ?? [:])
    }

    /// Puts a paused task back where it was, and wakes its agent.
    func bringBack(taskId: String) async throws -> TaskItem {
        do {
            return try await send("POST", "/api/issues/\(taskId)/bring-back")
        } catch GSAMError.server(status: 409, _) {
            // Back already: its day came, or someone else was quicker.
            return try await task(id: taskId)
        }
    }

    /// Creates a task in one company, as the signed-in user. The server
    /// answers with the existing task (`deduplicated`) when an open task with
    /// the same title was made a moment ago.
    func createIssue(companyId: String, title: String) async throws -> CreatedIssue {
        try await send("POST", "/api/companies/\(companyId)/issues", body: ["title": title])
    }

    // MARK: Agents

    /// Stops an agent: its running work is cancelled and it takes no new work.
    func pauseAgent(id: String) async throws -> Agent {
        try await send("POST", "/api/agents/\(id)/pause")
    }

    func resumeAgent(id: String) async throws -> Agent {
        try await send("POST", "/api/agents/\(id)/resume")
    }

    /// Makes an agent the company's lead (its default chat agent), on every screen from here on.
    func makeLead(_ agentId: String, companyId: String) async throws {
        do {
            // Servers before the setting (PR 1524) have no such route.
            let _: Ignored = try await send("GET", "/api/companies/\(companyId)/default-chat-agent")
            let _: Ignored = try await send("PATCH", "/api/companies/\(companyId)", body: ["defaultChatAgentId": agentId])
        } catch GSAMError.server(status: 404, _) {
            throw LeadChangeError.serverTooOld
        }
        leads.choose(agentId, companyId: companyId)
    }

    // MARK: Tasks

    /// One page of a company's tasks, most recently updated first (the
    /// website's Tasks list, compact rows).
    func tasks(companyId: String, statuses: [String], mine: Bool = false, due: Bool = false, limit: Int = 100) async throws -> [TaskItem] {
        var query = [
            "view": "compact",
            "status": statuses.joined(separator: ","),
            "sortField": "updated",
            "sortDir": "desc",
            "limit": String(limit),
        ]
        if mine { query["assigneeUserId"] = "me" }
        // Any date at all: the list has no order by date, so the phone sorts them.
        // As many as it gives: what is long late is also long untouched, and would be cut off first.
        if due { (query["dueBefore"], query["limit"]) = ("9999-12-31", "1000") }
        var tasks: [TaskItem] = try await send("GET", "/api/companies/\(companyId)/issues", query: query)
        // A server that does not know the filter sends every task.
        if due { tasks.removeAll { $0.dueDate == nil } }
        taskTitles.keep(tasks)
        return tasks
    }

    /// The reader's unread tasks. The server only says so on a list asked for as unread, so other lists are
    /// marked from this one. A mark only decorates a row: a failure leaves it off.
    func unreadTaskIds(companyId: String) async -> Set<String> {
        let query = ["view": "compact", "unreadForUserId": "me", "sortField": "updated", "sortDir": "desc", "limit": "200"]
        let unread: [TaskItem]? = try? await send("GET", "/api/companies/\(companyId)/issues", query: query)
        return Set((unread ?? []).filter { $0.isUnreadForMe == true }.map(\.id))
    }

    func task(id: String) async throws -> TaskItem {
        let task: TaskItem = try await send("GET", "/api/issues/\(id)")
        taskTitles.keep([task])
        return task
    }

    func setTaskStatus(id: String, status: String) async throws {
        let _: Ignored = try await send("PATCH", "/api/issues/\(id)", body: ["status": status])
    }

    /// Changes other fields of a task (priority, assignee); nulls clear a field.
    func updateTask(id: String, fields: [String: JSONValue]) async throws {
        let _: Ignored = try await send("PATCH", "/api/issues/\(id)", rawBody: try JSONEncoder().encode(fields))
    }

    /// A new task, optionally handed straight to an agent and filed in a project.
    /// With `idempotencyKey`, a repeat answers with the task the first one made.
    func createTask(
        companyId: String, title: String, description: String?, assigneeAgentId: String?,
        priority: String? = nil, projectId: String? = nil, idempotencyKey: String? = nil
    ) async throws -> CreatedIssue {
        var body = ["title": title]
        if let description, !description.isEmpty { body["description"] = description }
        if let assigneeAgentId { body["assigneeAgentId"] = assigneeAgentId }
        body["priority"] = priority
        body["projectId"] = projectId
        body["idempotencyKey"] = idempotencyKey
        return try await send("POST", "/api/companies/\(companyId)/issues", body: body)
    }

    /// A link to open a GSAM page (an `href` from the API) in the browser.
    func webURL(for href: String?) -> URL? {
        guard let href, let url = URL(string: href, relativeTo: baseURL)?.absoluteURL,
              // The sample company has no website, so nothing in it can be shared or opened there.
              url.host() != SampleCompany.address.host() else { return nil }
        return url
    }

    // MARK: Transport

    struct Ignored: Decodable {}

    private struct ErrorBody: Decodable {
        let error: String?
        var code: String? = nil
    }

    func send<Response: Decodable>(
        _ method: String,
        _ path: String,
        query: [String: String] = [:],
        body: [String: String]? = nil,
        rawBody: Data? = nil,
        contentType: String = "application/json",
        timeout: TimeInterval = 20,
        isSaved: (@Sendable () -> Bool)? = nil,
        landed: (@Sendable (Response) -> Void)? = nil
    ) async throws -> Response {
        var request = try makeRequest(method, path, query: query, body: body, rawBody: rawBody, contentType: contentType)
        request.timeoutInterval = timeout
        let cache = ResponseCache.caches(method: method, path: path, query: query) ? cache : nil
        if SavedAnswers.only {
            guard let url = request.url, let saved = cache?.answer(for: url),
                  let value = try? Self.decode(Response.self, from: saved.data) else { throw CancellationError() }
            return value
        }
        // A write may change an agent (pause, rename, a new lead): ask afresh.
        if method != "GET" { agentsStore.clear() }
        defer { if method != "GET" { agentsStore.clear() } }
        // The last good answer, if saved, for when the server gives none.
        func lastGood(serverIsAway: Bool) async -> Response? {
            guard let url = request.url, let saved = cache?.answer(for: url),
                  let value = try? Self.decode(Response.self, from: saved.data) else { return nil }
            await OfflineStatus.shared.servedSaved(from: saved.savedAt, serverIsAway: serverIsAway)
            return value
        }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await inFlight.send(request, via: transport, isSaved: isSaved, landed: landed.map { landed in
                { data, response in
                    guard let http = response as? HTTPURLResponse, (try? Self.check(http, data: data)) != nil,
                          let value = try? Self.decode(Response.self, from: data) else { return }
                    landed(value)
                }
            })
        } catch is CancellationError {
            throw CancellationError()
        } catch let saved as InFlightGETs.AlreadySaved {
            throw saved
        } catch {
            // No answer at all (not a 401/403/404).
            await watchForReturn()
            if let value = await lastGood(serverIsAway: false) { return value }
            throw GSAMError.cannotReach
        }
        guard let http = response as? HTTPURLResponse else { throw GSAMError.unreadableResponse }
        if GSAMError.away.contains(http.statusCode) {
            await watchForReturn()
            if let value = await lastGood(serverIsAway: true) { return value }
        } else if self.cache != nil {
            await OfflineStatus.shared.reachedServer()
        }
        if [403, 404].contains(http.statusCode), let url = request.url { cache?.forget(url) }
        try Self.check(http, data: data)
        let value = try Self.decode(Response.self, from: data)
        if let url = request.url { cache?.store(data, for: url) }
        return value
    }

    /// Has `OfflineStatus` ask until GSAM answers again, without the sign-in. Only for the app itself, which has saved answers.
    private func watchForReturn() async {
        guard cache != nil else { return }
        let request = URLRequest(url: baseURL.appending(path: "api/health"), timeoutInterval: 10)
        await OfflineStatus.shared.noAnswer { [transport] in
            guard let (_, response) = try? await transport.send(request), let http = response as? HTTPURLResponse else { return false }
            return !GSAMError.away.contains(http.statusCode)
        }
    }

    private static func decode<Response: Decodable>(_ type: Response.Type, from data: Data) throws -> Response {
        do {
            return try decoder.decode(Response.self, from: data.isEmpty ? Data("{}".utf8) : data)
        } catch {
            throw GSAMError.unreadableResponse
        }
    }

    /// 403 codes whose message is worth showing as it is.
    private static let explainedRefusals: Set<String> = [
        "reauth_required", "budget_above_operator_ceiling", "budget_cap_operator_managed", "budget_approver_required",
        "settings_operator_managed", "operator_approval_required", "not_entitled",
        // Two-step for everyone: set up your own first.
        "TWO_STEP_SELF_REQUIRED",
        // Whole-company changes this server or this role does not allow.
        "company_deletion_disabled", "cloud_managed", "owner_required",
    ]

    /// Throws the app's error for a status other than 2xx.
    static func check(_ http: HTTPURLResponse, data: Data) throws {
        switch http.statusCode {
        case 200 ..< 300:
            return
        case 401:
            throw GSAMError.signedOut
        case 403:
            // A live release asks for the password in a browser: say so, not "your role".
            // The same for the money and operator rules, whose reason says what to do.
            if let body = try? JSONDecoder().decode(ErrorBody.self, from: data), let code = body.code, explainedRefusals.contains(code) {
                throw GSAMError.server(status: 403, message: body.error)
            }
            throw GSAMError.forbidden
        default:
            let message = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error
            throw GSAMError.server(status: http.statusCode, message: message)
        }
    }

    func makeRequest(
        _ method: String,
        _ path: String,
        query: [String: String] = [:],
        body: [String: String]? = nil,
        rawBody: Data? = nil,
        contentType: String = "application/json"
    ) throws -> URLRequest {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw GSAMError.cannotReach
        }
        components.path = components.path.trimmingSuffix("/") + path
        if !query.isEmpty {
            components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
            // Foundation leaves "+" alone, and the server reads it as a space.
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        }
        guard let url = components.url else { throw GSAMError.cannotReach }

        // Connecting an app waits while the server talks to the provider.
        var request = URLRequest(url: url, timeoutInterval: path.hasSuffix("/tools/apps/connect") ? 90 : 20)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let rawBody {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = rawBody
        } else if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        } else if method == "POST" {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data("{}".utf8)
        }
        return request
    }

    static let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let text = try container.decode(String.self)
            if let date = ISO8601.parse(text) { return date }
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Not an ISO 8601 date: \(text)")
        }
        return decoder
    }()
}

/// GSAM sends dates as ISO 8601, usually with milliseconds.
/// One formatter of each kind for the app: making one per date was most of
/// the time spent decoding a long task list. ISO8601DateFormatter is thread-safe.
enum ISO8601 {
    private nonisolated(unsafe) static let withMilliseconds: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private nonisolated(unsafe) static let plain = ISO8601DateFormatter()

    static func parse(_ text: String) -> Date? {
        withMilliseconds.date(from: text) ?? plain.date(from: text) ?? postgres(text)
    }

    /// A date the server passed on as Postgres wrote it, such as
    /// "2026-10-18 11:46:05.365083+01": one of those blanked all of Pipelines (APP-56).
    private static func postgres(_ text: String) -> Date? {
        guard let match = text.wholeMatch(of: /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?([+-]\d{2})(?::?(\d{2}))?/) else { return nil }
        let fraction = String((match.3.map(String.init) ?? "").padding(toLength: 3, withPad: "0", startingAt: 0))
        return withMilliseconds.date(from: "\(match.1)T\(match.2).\(fraction)\(match.4):\(match.5 ?? "00")")
    }
}

extension String {
    func trimmingSuffix(_ suffix: String) -> String {
        hasSuffix(suffix) ? String(dropLast(suffix.count)) : self
    }
}
