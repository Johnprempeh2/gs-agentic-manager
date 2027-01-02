import Foundation
import Observation

// Intelligence: what the company's agents found in its field today (news,
// tools, rankings, ideas). The server's `/intelligence/*`; a company that does
// not have it answers 403 or 404, and then the app shows nothing.

/// A daily report. Only the titles are required, so a server that adds or
/// drops a field never breaks the feed.
struct IntelReport: Decodable, Equatable, Sendable {
    struct QuickWin: Decodable, Equatable, Sendable {
        let title: String
        var action: String?
        var timeNeeded: String?
        var outcome: String?
        var url: String?
    }
    struct Trend: Decodable, Equatable, Sendable {
        let headline: String
        var whyItMatters: String?
        var freshness: String?
        var sourceName: String?
        var url: String?
        var domain: String?
    }
    struct News: Decodable, Equatable, Sendable {
        let headline: String
        var tag: String?
        var sourceName: String?
        var url: String?
        var domain: String?
        var verdict: String?
        var points: [String]?
        var action: String?
        var take: String?
        var lens: String?
        var lead: Bool?
        var rumoured: Bool?
    }
    struct Tool: Decodable, Equatable, Sendable {
        let name: String
        var url: String?
        var domain: String?
        var what: String?
        var pricing: String?
        var quickTake: String?
        var clientRating: Int?
    }
    struct Creator: Decodable, Equatable, Sendable {
        let creator: String
        var content: String?
        var platform: String?
        var why: String?
        var url: String?
        var domain: String?
    }
    struct Opportunity: Decodable, Equatable, Sendable {
        let title: String
        var triggeredBy: String?
        var targetClients: String?
        var revenuePotential: String?
        var nextStep: String?
    }
    struct RadarItem: Decodable, Equatable, Sendable {
        let name: String
        var what: String?
        var why: String?
        var note: String?
        var direction: String?
        var url: String?
        var domain: String?
    }
    struct Radar: Decodable, Equatable, Sendable {
        var emerging: [RadarItem]?
        var movers: [RadarItem]?
        var watchlist: [RadarItem]?
    }
    struct Sections: Decodable, Equatable, Sendable {
        var quickWin: QuickWin?
        var trends: [Trend]?
        var tools: [Tool]?
        var creators: [Creator]?
        var opportunities: [Opportunity]?
        var weekInReview: String?
        var news: [News]?
        var radar: Radar?
    }

    let reportDate: String
    var headline: String?
    let sections: Sections
}

struct IntelBoard: Decodable, Equatable, Identifiable, Sendable {
    struct Movement: Decodable, Hashable, Sendable { var rankDelta: Int?; var isNew: Bool? }
    struct Entry: Decodable, Hashable, Identifiable, Sendable {
        let name: String
        let rank: Int
        var score: Double?
        var maker: String?
        var verdict: String?
        var url: String?
        var domain: String?
        var movement: Movement?
        var id: String { name }
    }
    let board: String
    let label: String
    var scoreLabel: String?
    /// The day the movement is measured from.
    var comparedTo: String?
    var entries: [Entry]?
    var id: String { board }
}

struct IntelIdea: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    var why: String?
    var effort: String?
    var status: String
    var sourceUrl: String?
    var issueId: String?
    var issueIdentifier: String?

    var effortText: String? {
        switch effort {
        case "quick": "Quick to do"
        case "medium": "Medium effort"
        case "deep": "Bigger piece of work"
        default: nil
        }
    }
}

/// One story to read: a news item or a trend, told the same way.
struct IntelStory: Identifiable, Hashable, Codable, Sendable {
    let id: String
    var tag: String?
    let title: String
    var summary: String?
    var points: [String] = []
    var action: String?
    var analysis: String?
    var lens: String?
    var source: String?
    var url: URL?
    var domain: String?
    var rumoured = false

    init(_ news: IntelReport.News, index: Int) {
        id = "news-\(index)-\(news.headline)"
        tag = news.tag
        title = news.headline
        summary = news.verdict
        points = news.points ?? []
        action = news.action
        analysis = news.take
        lens = news.lens
        source = news.sourceName
        url = IntelligenceModel.web(news.url)
        domain = news.domain ?? url?.host()
        rumoured = news.rumoured ?? false
    }

    init(_ trend: IntelReport.Trend, index: Int) {
        id = "trend-\(index)-\(trend.headline)"
        tag = switch trend.freshness {
        case "today": "New today"
        case "this_week": "This week"
        case "emerging": "Emerging"
        default: nil
        }
        title = trend.headline
        summary = trend.whyItMatters
        source = trend.sourceName
        url = IntelligenceModel.web(trend.url)
        domain = trend.domain ?? url?.host()
    }

    /// A tool, so it saves and reads like a story.
    init(_ tool: IntelReport.Tool) {
        id = "tool-\(tool.name)"
        tag = "Tool"
        title = tool.name
        summary = tool.what
        lens = tool.quickTake
        source = tool.pricing
        url = IntelligenceModel.web(tool.url)
        domain = tool.domain ?? url?.host()
    }

    /// Told by its id, so tools saved before this read right too.
    var isTool: Bool { id.hasPrefix("tool-") }

    /// The story to read after this one, and its place in the list from 1.
    static func next(after story: IntelStory, in list: [IntelStory]) -> (story: IntelStory, place: Int)? {
        guard let index = list.firstIndex(of: story), index + 1 < list.count else { return nil }
        return (list[index + 1], index + 2)
    }
}

/// Stories kept to read later: on this phone only, gone at sign-out.
struct SavedStory: Codable, Equatable, Sendable {
    static let key = "gsam.intelligence.saved"
    /// The oldest go when there are more.
    static let limit = 100

    let companyId: String
    let story: IntelStory

    /// A story's place in the day changes its `id`; its source does not.
    private func isSame(_ other: IntelStory) -> Bool { story.url == other.url && story.title == other.title }

    static func all(_ data: Data) -> [SavedStory] { (try? JSONDecoder().decode([SavedStory].self, from: data)) ?? [] }

    /// This company's, newest first.
    static func stories(_ data: Data, companyId: String?) -> [IntelStory] { all(data).filter { $0.companyId == companyId }.map(\.story) }

    static func has(_ story: IntelStory, companyId: String?, in data: Data) -> Bool {
        all(data).contains { $0.companyId == companyId && $0.isSame(story) }
    }

    /// The new list, with the story added at the top or taken out.
    static func toggle(_ story: IntelStory, companyId: String, in data: Data) -> Data {
        var list = all(data)
        let count = list.count
        list.removeAll { $0.companyId == companyId && $0.isSame(story) }
        if list.count == count { list.insert(.init(companyId: companyId, story: story), at: 0) }
        return (try? JSONEncoder().encode(Array(list.prefix(limit)))) ?? data
    }
}

extension GSAMClient {
    private func intelligence(_ companyId: String) -> String { "/api/companies/\(companyId)/intelligence" }

    func intelReports(companyId: String, limit: Int) async throws -> [IntelReportSummary] {
        struct Body: Decodable { var reports: [IntelReportSummary]? }
        let body: Body = try await send("GET", intelligence(companyId) + "/reports", query: ["limit": "\(limit)"])
        return body.reports ?? []
    }

    /// Today's or yesterday's headline; nil without Intelligence, or when it is older.
    func latestHeadline(companyId: String, now: Date = .now) async -> String? {
        guard let reports = try? await intelReports(companyId: companyId, limit: 6) else { return nil }
        return IntelReportSummary.headline(reports, since: IntelReportSummary.yesterday(now))
    }

    /// Nil when there is no report of this kind that day.
    func intelReport(companyId: String, date: String, kind: String) async throws -> IntelReport? {
        do { return try await send("GET", intelligence(companyId) + "/reports/\(date)", query: ["kind": kind]) }
        catch GSAMError.server(status: 404, _) { return nil }
    }

    func intelBoards(companyId: String) async throws -> [IntelBoard] {
        struct Body: Decodable { var boards: [IntelBoard]? }
        let body: Body = try await send("GET", intelligence(companyId) + "/boards")
        return body.boards ?? []
    }

    func intelBoardHistory(companyId: String) async throws -> [IntelBoardHistory] {
        struct Body: Decodable { var history: [IntelBoardHistory]? }
        let body: Body = try await send("GET", intelligence(companyId) + "/boards/history", query: ["limit": "90"])
        return body.history ?? []
    }

    func intelIdeas(companyId: String) async throws -> [IntelIdea] {
        struct Body: Decodable { var recommendations: [IntelIdea]? }
        let body: Body = try await send("GET", intelligence(companyId) + "/recommendations")
        return body.recommendations ?? []
    }

    func setIntelIdea(id: String, status: String) async throws -> IntelIdea {
        try await change("PATCH", "/api/intelligence/recommendations/\(id)", ["status": .string(status)])
    }

    /// Makes the idea a task (once: asking again gives the same task).
    func makeIntelTask(id: String) async throws -> IntelIdea {
        try await change("POST", "/api/intelligence/recommendations/\(id)/task")
    }
}

/// Today's row and the Intelligence screen. `load()` is the light half (is it
/// on, and today's headline); `open()` reads the day.
@MainActor
@Observable
final class IntelligenceModel: FreshLoading {
    /// The date of the newest report read, so Today's row can say "New".
    static let readKey = "gsam.intelligence.read"

    @ObservationIgnored var freshness = Freshness()
    /// The company whose Intelligence this is; nil when none has it.
    private(set) var company: Company?
    /// Every company with Intelligence, once `open()` has asked; the person picks when there are two.
    private(set) var choices: [Company] = []
    static let companyKey = "gsam.intelligence.company"
    private(set) var days: [String] = []
    /// Each day's headline, for the days menu and Catch up.
    private(set) var headlines: [String: String] = [:]
    private(set) var headline: String?
    private(set) var state: LoadState<Bool> = .loading
    private(set) var pulse: IntelReport?
    private(set) var briefing: IntelReport?
    private(set) var boards: [IntelBoard] = []
    /// The rankings' scores by day; nil until a name is opened.
    private(set) var history: [IntelBoardHistory]?
    private(set) var ideas: [IntelIdea] = []
    /// What the company follows; nil until read.
    private(set) var topics: IntelTopics?
    private(set) var canManage = false
    /// The day on screen; nil is the latest.
    private(set) var day: String?
    private(set) var busy: Set<String> = []
    var problem: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    var isOn: Bool { company != nil }
    var latest: String? { days.first }
    var stories: [IntelStory] {
        let news = (briefing?.sections.news ?? []).enumerated().map { ($0.element.lead == true, IntelStory($0.element, index: $0.offset)) }
        return news.filter(\.0).map(\.1) + news.filter { !$0.0 }.map(\.1)
    }
    var trends: [IntelStory] { (pulse?.sections.trends ?? []).enumerated().map { IntelStory($0.element, index: $0.offset) } }
    var openIdeas: [IntelIdea] { ideas.filter { $0.status == "new" } }

    /// The days after `read` (the last one opened) that are not the latest, newest first.
    func missed(since read: String) -> [String] {
        read.isEmpty ? [] : days.dropFirst().filter { $0 > read && headlines[$0] != nil }
    }

    /// The company picked last time, else the first that has it.
    func load() async {
        do {
            let picked = UserDefaults.standard.string(forKey: Self.companyKey)
            for company in session.companies.filter({ $0.id == picked }) + session.companies.filter({ $0.id != picked }) {
                do {
                    let reports = try await session.client.intelReports(companyId: company.id, limit: 60).filter { $0.status != "draft" }
                    self.company = company
                    days = Array(Set(reports.map(\.reportDate))).sorted(by: >)
                    headline = IntelReportSummary.headline(reports)
                    headlines = Dictionary(grouping: reports, by: \.reportDate).compactMapValues { IntelReportSummary.headline($0) }
                    freshness.mark()
                    return
                } catch let error as GSAMError where error.isFeatureOff { continue }
            }
            company = nil
            freshness.mark()
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch is CancellationError {
        } catch {
            // Today keeps the row it had; the screen says why it is empty.
            if pulse == nil, briefing == nil { state = .failed(message: error.localizedDescription) }
        }
    }

    /// Shows another company's Intelligence, and remembers it.
    func choose(_ id: String) async {
        guard id != company?.id, choices.contains(where: { $0.id == id }) else { return }
        UserDefaults.standard.set(id, forKey: Self.companyKey)
        (pulse, briefing, topics, day) = (nil, nil, nil, nil)
        (boards, history, ideas, canManage, state) = ([], nil, [], false, .loading)
        await open()
    }

    private func findChoices(besides company: Company) async {
        guard choices.isEmpty, session.companies.count > 1 else { return }
        var found: Set<String> = [company.id]
        for other in session.companies where other.id != company.id {
            if (try? await session.client.intelReports(companyId: other.id, limit: 1)) != nil { found.insert(other.id) }
        }
        choices = session.companies.filter { found.contains($0.id) }
    }

    /// Reads one day (nil: the latest) with the rankings and ideas.
    func open(day: String? = nil) async {
        if case .failed = state { state = .loading }
        await SavedAnswers.first(if: state == .loading) { await open(day: day) }
        await load()
        guard let company else {
            if case .loading = state, !SavedAnswers.only { state = .loaded(false) }
            return
        }
        let client = session.client
        let date = day ?? latest ?? "latest"
        do {
            async let pulse = client.intelReport(companyId: company.id, date: date, kind: "daily_pulse")
            async let briefing = client.intelReport(companyId: company.id, date: date, kind: "ai_briefing")
            // The day's reading matters most: rankings or ideas that fail leave the rest up.
            async let boards = try? client.intelBoards(companyId: company.id)
            async let ideas = try? client.intelIdeas(companyId: company.id)
            async let topics = try? client.intelTopics(companyId: company.id)
            async let access = try? client.settingsAccess()
            let read = try await (pulse, briefing)
            let rest = await (boards, ideas, topics, access)
            // Another company was picked while this one loaded.
            guard company.id == self.company?.id else { return }
            (self.pulse, self.briefing) = read
            if let boards = rest.0, boards != self.boards { (self.boards, history) = (boards, nil) }
            if let ideas = rest.1 { self.ideas = ideas }
            if let topics = rest.2 { self.topics = topics }
            if let access = rest.3 { canManage = access.canManageCompany(company.id) }
            self.day = day == latest ? nil : day
            state = .loaded(true)
            await findChoices(besides: company)
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch is CancellationError {
        } catch {
            if pulse == nil, briefing == nil { state = .failed(message: error.localizedDescription) } else { problem = error.localizedDescription }
        }
    }

    /// Reads the rankings' scores by day, once. False when they did not load.
    func loadHistory() async -> Bool {
        guard history == nil, let company else { return true }
        let read = try? await session.client.intelBoardHistory(companyId: company.id)
        // Another company was picked while this one loaded.
        guard company.id == self.company?.id else { return true }
        history = read
        return read != nil || Task.isCancelled
    }

    /// One name's scores, oldest first; nil until they are read.
    func scores(of rank: IntelRank) -> [IntelScore]? {
        history.map { all in all.first { $0.board == rank.board }?.scores(of: rank.entry.name) ?? [] }
    }

    /// The day on screen, as it is read aloud; nil when there is nothing to read.
    var script: String? {
        Self.script(headline: pulse?.headline ?? briefing?.headline, stories: stories, trends: trends, quickWin: pulse?.sections.quickWin)
    }

    /// About two minutes of speech; the server reads up to 4000 characters.
    nonisolated static let maxSpoken = 1800

    /// One spoken sentence: no web addresses, and it ends.
    nonisolated static func say(_ text: String?) -> String? {
        guard let text = text?.replacing(/https?:\/\/\S+/, with: "").replacing(/\s+/, with: " ").trimmingCharacters(in: .whitespaces),
              let last = text.last else { return nil }
        return ".!?".contains(last) ? text : text + "."
    }

    private nonisolated static func tell(_ story: IntelStory) -> String? {
        say(story.title).map { ([story.rumoured ? "Not confirmed." : nil, $0, say(story.summary)]).compactMap(\.self).joined(separator: " ") }
    }

    /// Whole items only: one that does not fit is left out, with all after it.
    private nonisolated static func fit(_ items: [String], in room: Int) -> [String] {
        var left = room
        return Array(items.prefix { left -= $0.count + 1; return left >= 0 })
    }

    /// One story as its page has it, in about three minutes at most.
    nonisolated static func script(_ story: IntelStory) -> String {
        let parts: [String?] = [tell(story)] + story.points.map(say) + [
            say(story.action).map { "Do this. " + $0 }, say(story.analysis), say(story.lens).map { "What it means for us. " + $0 },
        ]
        return fit(parts.compactMap(\.self), in: 3000).joined(separator: " ")
    }

    /// The saved stories one after another, the newest first.
    nonisolated static func script(saved: [IntelStory]) -> String {
        (["Your saved stories."] + fit(saved.compactMap(tell), in: 3000) + ["That is all."]).joined(separator: " ")
    }

    nonisolated static func script(headline: String?, stories: [IntelStory], trends: [IntelStory], quickWin: IntelReport.QuickWin?) -> String? {
        var body: [String] = []
        if let lead = stories.first.flatMap(tell) { body.append("The top story. " + lead) }
        body += stories.dropFirst().prefix(3).compactMap(tell)
        body += trends.prefix(2).compactMap(tell)
        let win = quickWin.flatMap { win in say(win.title).map { "Today's quick win. " + [$0, say(win.action)].compactMap(\.self).joined(separator: " ") } }
        guard !body.isEmpty || win != nil else { return nil }
        let opening = say(headline) ?? "Here is the news in your field."
        let closing = [win, "That is all."].compactMap(\.self).joined(separator: " ")
        return ([opening] + fit(body, in: maxSpoken - opening.count - closing.count - 1) + [closing]).joined(separator: " ")
    }

    /// Owners and admins; the server checks again.
    func save(_ new: IntelTopics) async throws {
        guard let company else { return }
        try await session.client.saveIntelTopics(companyId: company.id, new)
        topics = IntelTopics(configured: true, topics: new.topics, sectionTitles: new.sectionTitles)
    }

    func dismiss(_ idea: IntelIdea) async { await act(on: idea) { try await $0.setIntelIdea(id: idea.id, status: "dismissed") } }
    func restore(_ idea: IntelIdea) async { await act(on: idea) { try await $0.setIntelIdea(id: idea.id, status: "new") } }

    /// The new task's idea, or nil when the server said no.
    func makeTask(_ idea: IntelIdea) async -> IntelIdea? { await act(on: idea) { try await $0.makeIntelTask(id: idea.id) } }

    @discardableResult
    private func act(on idea: IntelIdea, _ work: (GSAMClient) async throws -> IntelIdea) async -> IntelIdea? {
        guard busy.insert(idea.id).inserted else { return nil }
        defer { busy.remove(idea.id) }
        do {
            let new = try await work(session.client)
            if let index = ideas.firstIndex(where: { $0.id == idea.id }) { ideas[index] = new }
            return new
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            problem = settingsReason(error)
        }
        return nil
    }

    /// Sources open in Safari inside the app: real https addresses only.
    nonisolated static func web(_ text: String?) -> URL? {
        guard let text, let url = URL(string: text), url.scheme?.lowercased() == "https", url.host()?.isEmpty == false else { return nil }
        return url
    }

    /// "Today", "Yesterday" or "Monday 21 December".
    nonisolated static func dayLabel(_ day: String, now: Date = .now) -> String {
        guard let date = WSDay.date(day) else { return day }
        let calendar = Calendar.current
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.wide).day().month(.wide))
    }
}
