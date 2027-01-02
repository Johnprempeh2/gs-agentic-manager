import Foundation
import Observation

// MARK: The server's company search (GET /api/companies/:id/search)

/// One answer from the company search: tasks (and the chats and comments in
/// them), deliverables, files, client records, agents and projects. Mirrors
/// `CompanySearchResult` in packages/shared/src/types/search.ts.
struct CompanySearchResult: Decodable, Equatable, Sendable {
    struct Issue: Decodable, Equatable, Sendable {
        let identifier: String?
        let status: String?
    }

    struct Record: Decodable, Equatable, Sendable {
        let kind: String
        let subtitle: String?
    }

    let id: String
    /// issue, artifact, file, record, agent or project; anything newer is kept as "other".
    let type: String
    let title: String
    let href: String
    let snippet: String?
    let sourceLabel: String?
    var issue: Issue? = nil
    var record: Record? = nil
}

struct CompanySearchResponse: Decodable, Equatable, Sendable {
    let results: [CompanySearchResult]
}

extension GSAMClient {
    /// The website's search (Cmd-K) in one company, best match first.
    func search(companyId: String, query: String, limit: Int = 10) async throws -> CompanySearchResponse {
        try await send("GET", "/api/companies/\(companyId)/search", query: ["q": query, "limit": String(limit)])
    }
}

// MARK: Results

/// One row in Search, from the server or from what the app already loaded.
struct SearchHit: Identifiable, Equatable {
    enum Kind: Int, CaseIterable, Comparable {
        case page, decision, session, chat, agent, task, project, deliverable, file, client, intelligence, other

        var title: String {
            switch self {
            case .page: "Go to"
            case .decision: "Decisions"
            case .session: "Sessions"
            case .chat: "Messages"
            case .agent: "Agents"
            case .task: "Tasks"
            case .project: "Projects"
            case .deliverable: "Deliverables"
            case .file: "Files"
            case .client: "Clients"
            case .intelligence: "Intelligence"
            case .other: "More"
            }
        }

        var symbol: String {
            switch self {
            case .page: "arrow.forward.circle"
            case .decision: "checklist"
            case .session: "bubble.left.and.text.bubble.right"
            case .chat: "bubble.left.and.bubble.right"
            case .agent: "sparkles"
            case .task: "circle"
            case .project: "folder"
            case .deliverable: "doc.richtext"
            case .file: "paperclip"
            case .client: "building.2"
            case .intelligence: "newspaper"
            case .other: "magnifyingglass"
            }
        }

        static func < (lhs: Kind, rhs: Kind) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    /// Where a tap goes, always inside the app.
    enum Target: Equatable {
        /// A screen for a GSAM path (a task, project, agent, client).
        case screen(AppLink)
        /// A chat, opened in place.
        case chat(Conversation)
        /// A tab or card through the app's own `gsam://` link.
        case deepLink(DeepLink)
        /// A focus session, inside Projects on its project.
        case session(SessionLink)
        /// A ranking, a story or a day of Intelligence, opened in place.
        case intelligence(IntelFind)
        /// A new one, on a sheet over Search.
        case create(Create)
        case teamView
    }

    enum Create: String, Identifiable {
        case project, goal, client, session
        var id: String { rawValue }
    }

    /// The same thing found twice (by the phone and the server) shares this.
    let id: String
    let kind: Kind
    let title: String
    let subtitle: String?
    let company: Company?
    let target: Target
    /// A task's status, for its glyph.
    var status: String? = nil
    /// An agent's gem.
    var avatarPath: String? = nil
    var isWorking = false
    /// A session's project, for its chip.
    var project: WSProject? = nil
    /// A page's own symbol.
    var symbol: String? = nil
}

enum SearchText {
    /// Lower case with accents removed, so "cafe" finds "Café".
    static func fold(_ text: String) -> String {
        text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }

    static func words(_ query: String) -> [String] {
        query.split(whereSeparator: \.isWhitespace).map(String.init)
    }

    /// Every word of `query` is somewhere in `fields`.
    static func matches(_ query: String, _ fields: [String?]) -> Bool {
        let words = words(query).map(fold)
        guard !words.isEmpty else { return false }
        let haystack = fold(fields.compactMap { $0 }.joined(separator: " "))
        return words.allSatisfy(haystack.contains)
    }

    /// Every word of `query` begins a word in `fields`: "art" does not find "start".
    static func begins(_ query: String, _ fields: [String]) -> Bool {
        let parts = { (text: String) in fold(text).split { !$0.isLetter && !$0.isNumber } }
        let words = parts(query), all = parts(fields.joined(separator: " "))
        return !words.isEmpty && words.allSatisfy { word in all.contains { $0.hasPrefix(word) } }
    }

    /// Where the query's words appear in `text`, for highlighting.
    static func ranges(of query: String, in text: String) -> [Range<String.Index>] {
        var found: [Range<String.Index>] = []
        for word in words(query) {
            var start = text.startIndex
            while start < text.endIndex,
                  let range = text.range(of: word, options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], range: start ..< text.endIndex) {
                found.append(range)
                start = range.upperBound
            }
        }
        return found.sorted { $0.lowerBound < $1.lowerBound }
    }
}

extension SearchHit {
    /// A server result as a row. Its link is read as an app screen.
    init(_ result: CompanySearchResult, company: Company, server: URL?) {
        let kind: Kind
        let key: String
        switch result.type {
        case "issue": kind = .task; key = "task:\(result.id)"
        case "project": kind = .project; key = "project:\(result.id)"
        case "agent": kind = .agent; key = "agent:\(result.id)"
        case "artifact": kind = .deliverable; key = "deliverable:\(result.id)"
        case "file": kind = .file; key = "file:\(result.id)"
        case "record": kind = .client; key = "record:\(result.id)"
        default: kind = .other; key = "\(result.type):\(result.id)"
        }
        let subtitle = [result.snippet, result.record?.subtitle, result.sourceLabel]
            .compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty }
        self.init(
            id: key, kind: kind, title: result.title, subtitle: subtitle, company: company,
            target: .screen(AppLink(href: result.href, server: server)), status: result.issue?.status
        )
    }

    /// Matches in what the phone already has: open decisions, John's focus
    /// sessions (by title), chats and agents. A session is its task, so the
    /// server's task row for it merges into this one.
    static func local(_ query: String, agents: [AgentRow], decisions: [CompanyDecision], chats: [Conversation],
                      sessions: [PickUpModel.Row] = []) -> [SearchHit] {
        guard !SearchText.words(query).isEmpty else { return [] }
        let sessionHits = sessions
            .filter { SearchText.matches(query, [$0.session.task.title]) }
            .map { row in
                SearchHit(
                    id: "task:\(row.id)", kind: .session, title: row.session.task.title, subtitle: row.session.preview,
                    company: row.project.company, target: .session(SessionLink(task: row.session.task)), project: row.project.item
                )
            }
        let decisionHits = decisions
            .filter { SearchText.matches(query, [$0.card.title, $0.card.decision, $0.card.waiting?.name, $0.card.task?.identifier]) }
            .map { decision in
                SearchHit(
                    id: decision.card.task.map { "task:\($0.id)" } ?? "decision:\(decision.card.id)",
                    kind: .decision, title: decision.card.title, subtitle: decision.card.decision, company: decision.company,
                    target: .deepLink(.decision(decision.card.id))
                )
            }
        let chatHits = chats
            .filter { SearchText.matches(query, [$0.name, $0.lastMessagePreview]) }
            .map { chat in
                SearchHit(
                    id: chat.issueId.map { "task:\($0)" } ?? "chat:\(chat.id)",
                    kind: .chat, title: chat.name, subtitle: chat.subtitle, company: chat.company,
                    target: .chat(chat), avatarPath: chat.avatarPath, isWorking: chat.isWorking
                )
            }
        let agentHits = agents
            .filter { SearchText.matches(query, [$0.agent.name, $0.agent.title, $0.agent.role]) }
            .map { row in
                SearchHit(
                    id: "agent:\(row.agent.id)", kind: .agent, title: row.agent.name,
                    subtitle: row.agent.title ?? row.agent.role?.capitalized, company: row.company,
                    target: .screen(.agent(prefix: row.company.issuePrefix, id: row.agent.id)),
                    avatarPath: row.agent.avatarPath, isWorking: row.agent.isWorking
                )
            }
        return decisionHits + sessionHits + chatHits + agentHits
    }

    /// The app's own pages and settings by name: the few whose title matches first, then those known by another word.
    static func pages(_ query: String, settings: [SettingsItem]) -> [SearchHit] {
        guard query.count > 1 else { return [] }
        let all = AppPage.allCases.map { page in
            (SearchHit(id: "page:\(page.rawValue)", kind: .page, title: page.title, subtitle: page.detail, company: nil,
                       target: .screen(.page(page)), symbol: page.symbol), page.keywords + [page.detail])
        } + tabs.map { tab in
            (SearchHit(id: "tab:\(tab.title)", kind: .page, title: tab.title, subtitle: tab.detail, company: nil,
                       target: tab.target, symbol: tab.symbol), tab.keywords + [tab.detail])
        } + settings.compactMap { item in
            guard case .page = item.destination else { return nil }
            return (SearchHit(id: "setting:\(item.id)", kind: .page, title: item.title, subtitle: ["Settings", item.subtitle].compactMap { $0 }.joined(separator: " \u{00B7} "),
                              company: nil, target: .screen(.settings(item.id)), symbol: item.symbol), item.keywords)
        }
        let named = all.filter { SearchText.begins(query, [$0.0.title]) }
        let known = all.filter { !SearchText.begins(query, [$0.0.title]) && SearchText.begins(query, [$0.0.title] + $0.1) }
        // "new" alone names seven; two letters match too much to show them all.
        return (named + known).prefix(query.count > 2 ? 7 : 4).map(\.0)
    }

    private static let tabs: [(title: String, symbol: String, detail: String, keywords: [String], target: Target)] = [
        ("Desk", "tray.full", "What waits on you", ["decisions", "approvals"], .deepLink(.decisions)),
        ("Messages", "bubble.left.and.bubble.right", "Your chats", ["chats", "agents"], .deepLink(.messages)),
        ("Calendar", "calendar", "Your days", ["meetings", "schedule", "events"], .deepLink(.calendar)),
        ("Projects", "folder", "Work and its progress", ["sessions"], .deepLink(.projects)),
        ("Tasks", "checkmark.circle", "Everything being worked on", ["issues", "to do"], .deepLink(.tasks)),
        ("Updates", "bolt", "What changed on your tasks", ["inbox"], .deepLink(.inbox)),
        ("Intelligence", "newspaper", "News, rankings and tools for your work", ["stories", "ideas", "opportunities", "ai"], .deepLink(.intelligence)),
        ("Team view", "circle.hexagongrid", "Who is working, on one map", ["agents", "live", "watch"], .teamView),
        ("New task", "plus.circle", "Hand work to an agent", ["create", "add"], .deepLink(.newTask)),
        ("New message", "square.and.pencil", "Write to an agent", ["create", "chat"], .deepLink(.newMessage)),
        ("New project", "folder.badge.plus", "Work for your team, with its own tasks", ["create", "add"], .create(.project)),
        ("New session", "bubble.left.and.text.bubble.right", "A goal, worked on with your lead", ["create", "focus"], .create(.session)),
        ("New client", "building.2", "A company you work with, or want to", ["create", "add", "customer", "prospect", "crm"], .create(.client)),
        ("New goal", "target", "What your agents aim for", ["create", "add", "objective"], .create(.goal)),
        ("Your briefing", "waveform", "Listen to your day", ["podcast", "audio", "summary"], .deepLink(.briefing)),
        ("Your week", "calendar.badge.clock", "The week in a minute", ["recap", "report", "summary"], .deepLink(.week)),
    ]

    /// Local matches first (they show at once), then the server's new ones;
    /// the same thing found twice is listed once.
    static func merge(local: [SearchHit], server: [SearchHit]) -> [SearchHit] {
        var seen = Set<String>()
        return (local + server).filter { seen.insert($0.id).inserted }
    }

    /// Rows grouped by kind, in a fixed order, each group in arrival order.
    static func grouped(_ hits: [SearchHit]) -> [(kind: Kind, hits: [SearchHit])] {
        Dictionary(grouping: hits, by: \.kind)
            .sorted { $0.key < $1.key }
            .map { ($0.key, $0.value) }
    }
}

// MARK: Recent searches

/// The last searches, newest first, kept on the phone only. Cleared on sign-out.
struct RecentSearches {
    static let key = "gsam.search.recent"
    static let limit = 8
    var defaults: UserDefaults = .standard

    var items: [String] { defaults.stringArray(forKey: Self.key) ?? [] }

    func add(_ query: String) {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return }
        let rest = items.filter { $0.caseInsensitiveCompare(query) != .orderedSame }
        defaults.set(Array(([query] + rest).prefix(Self.limit)), forKey: Self.key)
    }

    func clear() { defaults.removeObject(forKey: Self.key) }
}

// MARK: Server search

/// Searches every company John belongs to on the server. The view debounces
/// and keeps the local matches; this holds only the server's side.
@MainActor
@Observable
final class SearchModel {
    enum Status: Equatable {
        case idle, searching, done
        /// No company answered because the server cannot be reached.
        case offline
        case failed(String)
    }

    private(set) var server: [SearchHit] = []
    private(set) var status: Status = .idle
    /// The query the server results are for.
    private(set) var searched = ""

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    func search(_ query: String) async {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { server = []; status = .idle; searched = ""; return }
        status = .searching
        let client = session.client
        let companies = session.companies
        // Each company on its own: one failing still shows the others.
        let answers = await withTaskGroup(of: (Int, Result<[CompanySearchResult], Error>).self) { group in
            for (index, company) in companies.enumerated() {
                group.addTask {
                    do { return (index, .success(try await client.search(companyId: company.id, query: query).results)) }
                    catch { return (index, .failure(error)) }
                }
            }
            var all: [(Int, Result<[CompanySearchResult], Error>)] = []
            for await answer in group { all.append(answer) }
            return all.sorted { $0.0 < $1.0 }
        }
        guard !Task.isCancelled else { return }
        var hits: [SearchHit] = []
        var errors: [Error] = []
        for (index, answer) in answers {
            switch answer {
            case let .success(results): hits += results.map { SearchHit($0, company: companies[index], server: client.baseURL) }
            case let .failure(error): errors.append(error)
            }
        }
        if errors.contains(where: { ($0 as? GSAMError) == .signedOut }) { onSessionEnded(); return }
        server = hits
        searched = query
        if errors.isEmpty || !hits.isEmpty {
            status = .done
        } else if errors.allSatisfy({ ($0 as? GSAMError)?.isNoAnswer == true }) {
            status = .offline
        } else {
            status = .failed(errors[0].localizedDescription)
        }
    }
}
