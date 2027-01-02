import Foundation
import Testing
@testable import GSAM

/// Search everything: the server request, every result kind, local matching,
/// merging, recent searches and where a tapped result opens.
@MainActor
@Suite struct SearchTests {
    let transport = FakeTransport()
    let gre = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")
    let sec = Company(id: "c2", name: "Second Co", issuePrefix: "SEC")

    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [gre, sec]
        )
    }

    static func result(_ id: String, _ type: String, _ title: String, _ href: String, extra: String = "") -> String {
        #"{"id":"\#(id)","type":"\#(type)","score":1,"title":"\#(title)","href":"\#(href)","matchedFields":[],"sourceLabel":"Label","snippet":"Snippet \#(id)","snippets":[],"updatedAt":null,"previewImageUrl":null\#(extra)}"#
    }

    static let everyKind = """
    {"query":"deck","normalizedQuery":"deck","scope":"all","sort":"relevance","limit":10,"offset":0,"hasMore":false,"countsByType":{},"zeroResults":null,"results":[
     \(result("i1", "issue", "GRE-12 Innovation Day deck", "/GRE/issues/GRE-12", extra: #","issue":{"id":"i1","identifier":"GRE-12","title":"Innovation Day deck","status":"in_progress","priority":"high","assigneeAgentId":null,"assigneeUserId":null,"projectId":null,"updatedAt":"2026-12-01T00:00:00.000Z"}"#)),
     \(result("p1", "project", "Innovation Day", "/GRE/projects/p1")),
     \(result("ag1", "agent", "Everest", "/GRE/agents/ag1")),
     \(result("w1", "artifact", "Deck v3.pdf", "/GRE/issues/GRE-12#work-product-w1")),
     \(result("f1", "file", "deck.pdf", "/GRE/issues/GRE-12")),
     \(result("organisation:o1", "record", "Northwind", "/GRE/organisations/o1", extra: #","record":{"kind":"organisation","subtitle":"Client in Sales"}"#)),
     \(result("client:c7", "record", "Meridian phase 2", "/GRE/pipelines/pl1/items/c7", extra: #","record":{"kind":"client","subtitle":null}"#)),
     \(result("x1", "hologram", "Something new", "/GRE/holograms/x1"))
    ]}
    """

    // MARK: Request

    @Test func asksEachCompanysSearchWithTheQueryAndALimit() async throws {
        transport.on("GET /api/companies/c1/search", json: #"{"results":[]}"#)
        transport.on("GET /api/companies/c2/search", json: #"{"results":[]}"#)
        let model = SearchModel(session: session)
        await model.search("  café deck ")

        let sent = transport.sent
        #expect(sent.count == 2)
        for (request, company) in zip(sent.sorted { $0.url!.path() < $1.url!.path() }, ["c1", "c2"]) {
            let url = try #require(request.url)
            #expect(request.httpMethod == "GET")
            #expect(url.path() == "/api/companies/\(company)/search")
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            #expect(items.first { $0.name == "q" }?.value == "café deck")
            #expect(items.first { $0.name == "limit" }?.value == "10")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer board-token")
        }
        #expect(model.status == .done)
        #expect(model.searched == "café deck")
    }

    @Test func anEmptyQueryAsksNothing() async {
        let model = SearchModel(session: session)
        await model.search("   ")
        #expect(transport.sent.isEmpty)
        #expect(model.status == .idle)
    }

    // MARK: Decoding

    @Test func decodesEveryKindAndKeepsAnUnknownOne() throws {
        let response = try GSAMClient.decoder.decode(CompanySearchResponse.self, from: Data(Self.everyKind.utf8))
        let hits = response.results.map { SearchHit($0, company: gre, server: Fixtures.baseURL) }
        #expect(hits.map(\.kind) == [.task, .project, .agent, .deliverable, .file, .client, .client, .other])
        #expect(hits.map(\.id) == [
            "task:i1", "project:p1", "agent:ag1", "deliverable:w1", "file:f1",
            "record:organisation:o1", "record:client:c7", "hologram:x1",
        ])
        #expect(hits[0].status == "in_progress")
        #expect(hits[0].subtitle == "Snippet i1")
        #expect(response.results[5].record == .init(kind: "organisation", subtitle: "Client in Sales"))
        #expect(hits.allSatisfy { $0.company == gre })
    }

    @Test func serverResultsBecomeHitsForEachCompanyAndOneFailureStillShowsTheRest() async {
        transport.on("GET /api/companies/c1/search", json: Self.everyKind)
        transport.on("GET /api/companies/c2/search", json: #"{"error":"boom"}"#, status: 500)
        let model = SearchModel(session: session)
        await model.search("deck")
        #expect(model.server.count == 8)
        #expect(model.status == .done)
    }

    @Test func offlineWhenNoCompanyCanBeReached() async {
        transport.on("GET /api/companies/", FakeTransport.Reply(error: URLError(.notConnectedToInternet)))
        let model = SearchModel(session: session)
        await model.search("deck")
        #expect(model.status == .offline)
        #expect(model.server.isEmpty)
    }

    @Test func aServerErrorIsSaidPlainly() async {
        transport.on("GET /api/companies/", json: #"{"error":"Search rate limit exceeded"}"#, status: 429)
        let model = SearchModel(session: session)
        await model.search("deck")
        #expect(model.status == .failed("That was too much at once. Wait a minute, then try again."))
    }

    @Test func signedOutEndsTheSession() async {
        transport.on("GET /api/companies/", json: "{}", status: 401)
        var ended = false
        let model = SearchModel(session: session) { ended = true }
        await model.search("deck")
        #expect(ended)
    }

    // MARK: Local matching

    func agentRow(_ id: String, _ name: String, title: String?) -> AgentRow {
        AgentRow(company: gre, agent: Agent(id: id, name: name, title: title, role: nil, status: "running", reportsTo: nil), tasks: [], isLead: false)
    }

    func chat(_ id: String, name: String, preview: String?, issueId: String?) -> Conversation {
        Conversation(id: id, kind: issueId == nil ? .agent : .group, company: gre, name: name, agentId: nil, issueId: issueId,
                     lastMessageAt: nil, lastMessagePreview: preview, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:])
    }

    func decision(_ id: String, title: String, taskId: String?) throws -> CompanyDecision {
        let task = taskId.map { #"{"kind":"issue","id":"\#($0)","title":"t","identifier":"GRE-9","status":"todo","href":"/GRE/issues/GRE-9"}"# } ?? "null"
        let json = DecisionsTests.card(id: id, severity: "high", at: "2026-12-01T00:00:00.000Z", actions: "[]")
            .replacingOccurrences(of: #""task":null"#, with: #""task":\#(task)"#)
            .replacingOccurrences(of: #""title":"T \#(id)""#, with: #""title":"\#(title)""#)
        return CompanyDecision(company: gre, card: try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8)), agents: [])
    }

    @Test func localMatchingIgnoresCaseAndAccentsAndNeedsEveryWord() throws {
        #expect(SearchText.matches("CAFE", ["Café Nero"]))
        #expect(SearchText.matches("café", ["CAFE"]))
        #expect(SearchText.matches("nero cafe", ["Café", nil, "Nero"]))
        #expect(!SearchText.matches("cafe tea", ["Café Nero"]))
        #expect(!SearchText.matches("  ", ["anything"]))

        let hits = SearchHit.local(
            "rené",
            agents: [agentRow("ag1", "René", title: "Designer"), agentRow("ag2", "Mica", title: nil)],
            decisions: [try decision("d1", title: "Approve Rene's budget", taskId: "i9")],
            chats: [chat("chat:tc1", name: "Ops room", preview: "rene says hi", issueId: "tc1"), chat("agent:ag2", name: "Mica", preview: "hello", issueId: nil)]
        )
        #expect(hits.map(\.kind) == [.decision, .chat, .agent])
        #expect(hits.map(\.id) == ["task:i9", "task:tc1", "agent:ag1"])
    }

    // MARK: The app's own pages

    @Test func findsPagesAndSettingsByNameThenByOtherWords() {
        let everyone = SettingsCatalog.visible(access: .none, companyId: nil, sample: false)
        func titles(_ query: String) -> [String] { SearchHit.pages(query, settings: everyone).map(\.title) }
        #expect(titles("clients").first == "Clients")
        #expect(titles("Theme").first == "Theme and background")
        #expect(titles("notif").first == "Notifications")
        #expect(titles("okr") == ["Goals"], "a word that is only a keyword")
        #expect(titles("dark mode") == ["Theme and background"])
        #expect(titles("dark clients").isEmpty, "every word has to be there")
        #expect(!titles("art").contains("Quick starts"), "only from the start of a word")
        #expect(titles("c").isEmpty, "one letter is too few")
        #expect(titles("yo").count <= 4 && titles("your").count <= 7)
        #expect(titles("new") == ["New task", "New message", "New project", "New session", "New client", "New goal", "What's new"])
        #expect(titles("intelligence").first == "Intelligence" && titles("rankings") == ["Intelligence"])
        #expect(SearchHit.pages("new client", settings: everyone).first?.target == .create(.client))
        #expect(titles("upgrade") == ["Plan and billing"] && titles("avatar") == ["Your profile"])
        // Rows the person may not see are never offered.
        #expect(!everyone.contains { $0.id == "secrets" } && !titles("secrets").contains { $0 == "Secrets" })
        #expect(SearchHit.pages("theme", settings: everyone).first?.target == .screen(.settings("appearance")))
        #expect(SearchHit.pages("clients", settings: everyone).first?.target == .screen(.page(.clients)))
    }

    @Test func highlightsEveryWordWhateverItsCaseOrAccents() {
        let text = "Café deck: the DECK"
        let ranges = SearchText.ranges(of: "deck cafe", in: text)
        #expect(ranges.map { String(text[$0]) } == ["Café", "deck", "DECK"])
        #expect(SearchText.ranges(of: "zzz", in: text).isEmpty)
    }

    // MARK: Merging

    @Test func localFirstThenTheServersNewOnesEachThingOnce() throws {
        let response = try GSAMClient.decoder.decode(CompanySearchResponse.self, from: Data(Self.everyKind.utf8))
        let server = response.results.map { SearchHit($0, company: gre, server: Fixtures.baseURL) }
        let local = SearchHit.local(
            "e", agents: [agentRow("ag1", "Everest", title: nil)], decisions: [try decision("d1", title: "Release", taskId: "i1")], chats: []
        )
        let merged = SearchHit.merge(local: local, server: server)
        #expect(merged.count == 8, "the agent and the decision's task are not listed twice")
        #expect(merged.first { $0.id == "agent:ag1" }?.subtitle == nil, "the local agent wins")
        #expect(merged.first { $0.id == "task:i1" }?.kind == .decision, "a task with an open decision shows as the decision")

        let groups = SearchHit.grouped(merged)
        #expect(groups.map(\.kind) == [.decision, .agent, .project, .deliverable, .file, .client, .other])
        #expect(groups.first { $0.kind == .client }?.hits.map(\.title) == ["Northwind", "Meridian phase 2"])
    }

    // MARK: Recent searches

    @Test func recentSearchesAreNewestFirstWithoutRepeatsCappedAndClearable() throws {
        let defaults = try #require(UserDefaults(suiteName: "SearchTests.recent"))
        defaults.removePersistentDomain(forName: "SearchTests.recent")
        let recents = RecentSearches(defaults: defaults)
        for query in ["one", "two", " ", "three"] { recents.add(query) }
        #expect(recents.items == ["three", "two", "one"])
        recents.add("  TWO ")
        #expect(recents.items == ["TWO", "three", "one"])
        for index in 0 ..< 10 { recents.add("q\(index)") }
        #expect(recents.items.count == 8)
        #expect(recents.items.first == "q9")
        #expect(!recents.items.contains("one"))
        recents.clear()
        #expect(recents.items.isEmpty)
    }

    // MARK: Opening

    @Test func eachResultOpensItsOwnAppScreen() throws {
        let response = try GSAMClient.decoder.decode(CompanySearchResponse.self, from: Data(Self.everyKind.utf8))
        let targets = response.results.map { SearchHit($0, company: gre, server: Fixtures.baseURL).target }
        #expect(targets == [
            .screen(.task(prefix: "GRE", id: "GRE-12")),
            .screen(.project(prefix: "GRE", id: "p1")),
            .screen(.agent(prefix: "GRE", id: "ag1")),
            .screen(.deliverable(prefix: "GRE", id: "w1", taskId: "GRE-12")),
            .screen(.task(prefix: "GRE", id: "GRE-12")),
            .screen(.client(prefix: "GRE", id: "o1")),
            .screen(.pipeline(prefix: "GRE", id: "pl1", dealId: "c7")),
            .screen(.web("/GRE/holograms/x1")),
        ])

        let chatRow = chat("chat:tc1", name: "Ops room", preview: "deck", issueId: "tc1")
        let local = SearchHit.local(
            "deck", agents: [agentRow("ag1", "Deckard", title: nil)], decisions: [try decision("task:i9", title: "Deck", taskId: "i9")], chats: [chatRow]
        )
        #expect(local.map(\.target) == [.deepLink(.decision("task:i9")), .chat(chatRow), .screen(.agent(prefix: "GRE", id: "ag1"))])
    }
}
