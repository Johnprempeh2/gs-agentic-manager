import Foundation
import SwiftUI
import Testing
import WidgetKit
@testable import GSAM

@MainActor
@Suite struct IntelligenceTests {
    let transport = FakeTransport()

    private func session(_ count: Int = 1) -> Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: Array(try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8)).prefix(count))
        )
    }

    private let list = #"{"reports":[{"reportDate":"2026-12-24","kind":"ai_briefing","status":"published","headline":"Briefing"},{"reportDate":"2026-12-25","kind":"daily_pulse","status":"draft","headline":"Not yet"},{"reportDate":"2026-12-24","kind":"daily_pulse","status":"published","headline":"Pulse"},{"reportDate":"2026-12-23","kind":"daily_pulse","status":"published"}]}"#

    @Test func aCompanyWithoutItShowsNothing() async {
        transport.on("/intelligence/reports", json: #"{"error":"Off","code":"not_entitled"}"#, status: 403)
        let model = IntelligenceModel(session: session())
        await model.open()
        #expect(!model.isOn)
        #expect(model.headline == nil)
    }

    @Test func theFirstCompanyThatHasItIsUsedAndDraftsAreSkipped() async {
        transport.on("/companies/c1/intelligence/reports", json: "{}", status: 404)
        transport.on("/companies/c2/intelligence/reports", json: list)
        let model = IntelligenceModel(session: session(2))
        await model.load()
        #expect(model.company?.id == "c2")
        #expect(model.days == ["2026-12-24", "2026-12-23"])
        #expect(model.headline == "Pulse")
    }

    @Test func catchUpListsTheDaysMissedByHeadline() async {
        transport.on("/intelligence/reports", json: #"{"reports":[{"reportDate":"2026-12-24","kind":"daily_pulse","status":"published","headline":"D"},{"reportDate":"2026-12-23","kind":"ai_briefing","status":"published","headline":"C"},{"reportDate":"2026-12-22","kind":"daily_pulse","status":"published"},{"reportDate":"2026-12-21","kind":"daily_pulse","status":"published","headline":"A"}]}"#)
        let model = IntelligenceModel(session: session())
        await model.load()
        // Not the latest (it is on screen), nor a day with no headline.
        #expect(model.missed(since: "2026-12-20") == ["2026-12-23", "2026-12-21"])
        #expect(model.missed(since: "2026-12-21") == ["2026-12-23"])
        #expect(model.missed(since: "2026-12-24") == [])
        // Someone new has missed nothing.
        #expect(model.missed(since: "") == [])
        #expect(model.headlines["2026-12-23"] == "C")
    }

    @Test func aSecondCompanyCanBePicked() async {
        // The pick outlives the app, so one from an earlier run goes first.
        UserDefaults.standard.removeObject(forKey: IntelligenceModel.companyKey)
        defer { UserDefaults.standard.removeObject(forKey: IntelligenceModel.companyKey) }
        transport.on("/companies/c1/intelligence/reports/", .init(body: #"{"reportDate":"2026-12-24","headline":"One","sections":{}}"#))
        transport.on("/companies/c2/intelligence/reports/", .init(body: #"{"reportDate":"2026-12-24","headline":"Two","sections":{}}"#))
        transport.on("/intelligence/reports", json: list)
        let model = IntelligenceModel(session: session(2))
        await model.open()
        #expect(model.choices.map(\.id) == ["c1", "c2"])
        #expect(model.pulse?.headline == "One")
        await model.choose("c2")
        #expect(model.company?.id == "c2")
        #expect(model.pulse?.headline == "Two")
        // An unknown company changes nothing, and Today opens on the one picked.
        await model.choose("c9")
        #expect(model.company?.id == "c2")
        let next = IntelligenceModel(session: session(2))
        await next.load()
        #expect(next.company?.id == "c2")
    }

    @Test func openingReadsTheDayAndSurvivesMissingParts() async {
        // One of the two reports is there; the rankings fail; the lead story comes first.
        transport.on("/intelligence/reports/2026-12-24", .init(body: #"{"reportDate":"2026-12-24","sections":{"news":[{"headline":"Second"},{"headline":"First","lead":true,"url":"https://example.com/a"}],"trends":[{"headline":"T","freshness":"emerging","url":"javascript:alert(1)"}]}}"#))
        transport.on("/intelligence/reports", json: list)
        transport.on("/intelligence/boards", json: "{}", status: 500)
        transport.on("/intelligence/recommendations", json: #"{"recommendations":[{"id":"i1","title":"A","status":"new"},{"id":"i2","title":"B","status":"dismissed"}]}"#)
        let model = IntelligenceModel(session: session())
        await model.open()
        #expect(model.state == .loaded(true))
        #expect(model.stories.map(\.title) == ["First", "Second"])
        #expect(model.stories[0].domain == "example.com")
        #expect(model.trends[0].tag == "Emerging")
        #expect(model.trends[0].url == nil)
        #expect(model.boards.isEmpty)
        #expect(model.openIdeas.map(\.id) == ["i1"])
    }

    @Test func aNameOnARankingShowsItsScoresOverTime() async throws {
        transport.on("/intelligence/boards/history", json: #"{"history":[{"board":"b","points":[{"snapshotDate":"2026-12-22","scores":{"north star":90}},{"snapshotDate":"2026-12-23","scores":{"north star":null}},{"snapshotDate":"2026-12-24","scores":{"north star":94.5,"other":1}}]}]}"#)
        transport.on("/intelligence/boards", json: #"{"boards":[{"board":"b","label":"Assistants","comparedTo":"2026-12-17","entries":[{"name":"North Star","rank":1,"score":94.5,"movement":{"rankDelta":2}},{"name":"Fresh","rank":2,"movement":{"isNew":true}}]}]}"#)
        transport.on("/intelligence/reports/", json: #"{"reportDate":"2026-12-24","sections":{}}"#)
        transport.on("/intelligence/reports", json: list)
        let model = IntelligenceModel(session: session())
        await model.open()
        let ranks = model.boards.flatMap(\.ranks)
        let star = try #require(ranks.first)
        #expect(star.change == "Up 2 since \(try #require(WSDay.label("2026-12-17")))")
        #expect(ranks.last?.change == "New on this ranking")
        #expect(model.scores(of: star) == nil)
        #expect(await model.loadHistory())
        // A day without a score is a gap, not a zero.
        #expect(model.scores(of: star)?.map(\.score) == [90, 94.5])
        #expect(model.scores(of: ranks[1]) == [])
    }

    @Test func twoNamesAreComparedOnTheDaysTheyShare() throws {
        func scores(_ days: [(String, Double)]) throws -> [IntelScore] { try days.map { IntelScore(day: try #require(WSDay.date($0.0)), score: $0.1) } }
        let star = try scores([("2026-12-20", 80), ("2026-12-22", 90), ("2026-12-24", 94.5)])
        let rising = try scores([("2026-12-22", 91), ("2026-12-24", 93)])
        #expect(IntelScore.gap("Star", star, and: "Rising", rising)?.hasPrefix("Star is 1.5 above Rising. On ") == true)
        #expect(IntelScore.gap("Star", star, and: "Rising", rising)?.hasSuffix(" it was 1 below.") == true)
        #expect(IntelScore.gap("Star", star, and: "New", try scores([("2026-12-24", 94.5)])) == "Star is level with New.")
        // One has no score for the newest day: nothing to say about today.
        #expect(IntelScore.gap("Star", star, and: "Gone", try scores([("2026-12-22", 91)])) == nil)
        #expect(IntelScore.gap("Star", star, and: "Nobody", []) == nil)
    }

    @Test func searchFindsNamesStoriesAndPastHeadlines() async throws {
        transport.on("/intelligence/boards", json: #"{"boards":[{"board":"b","label":"Assistants","entries":[{"name":"North Star","rank":1},{"name":"Other","rank":2}]}]}"#)
        transport.on("/intelligence/reports/", json: #"{"reportDate":"2026-12-24","sections":{"news":[{"headline":"A star is born","sourceName":"Example"}]}}"#)
        transport.on("/intelligence/reports", json: #"{"reports":[{"reportDate":"2026-12-24","kind":"daily_pulse","status":"published","headline":"Quiet day"},{"reportDate":"2026-12-20","kind":"daily_pulse","status":"published","headline":"Stars align"}]}"#)
        let model = IntelligenceModel(session: session())
        #expect(model.find("star", saved: []).isEmpty)
        await model.open()
        #expect(model.state == .loaded(true))
        let hits = model.find("star", saved: model.stories)
        // The saved copy of the day's story shares its id, so Search lists it once.
        #expect(SearchHit.merge(local: hits, server: []).map(\.title) == ["North Star", "A star is born", "Stars align"])
        #expect(hits.last?.target == .intelligence(IntelFind(page: .day("2026-12-20"), companyId: "c1")))
        #expect(model.find(" ", saved: model.stories).isEmpty)
    }

    @Test func aNameIsFollowedForItsCompany() throws {
        let rank = { (name: String, place: Int) in IntelRank(board: "b", label: "B", scoreLabel: nil, comparedTo: nil, entry: .init(name: name, rank: place)) }
        var data = FollowedRank.toggle(rank("Star", 3), companyId: "c1", in: Data())
        // Another place on another day is the same name.
        #expect(FollowedRank.has(rank("star", 1), companyId: "c1", in: data))
        #expect(!FollowedRank.has(rank("Star", 3), companyId: "c2", in: data))
        #expect(!FollowedRank.has(rank("Star", 3), companyId: nil, in: data))
        data = FollowedRank.toggle(rank("Star", 1), companyId: "c1", in: data)
        #expect(!FollowedRank.has(rank("Star", 3), companyId: "c1", in: data))
    }

    @Test func topicsKeepTheirKeysAndTheServersLimits() {
        #expect(IntelTopic.key(for: "Investment banking", taken: []) == "investment_banking")
        #expect(IntelTopic.key(for: "Café & bars!", taken: ["cafe_bars", "cafe_bars_2"]) == "cafe_bars_3")
        #expect(IntelTopic.key(for: "日本", taken: []) == "topic")
        #expect(IntelTopic.key(for: String(repeating: "a", count: 60), taken: []).count == 34)
        #expect(IntelTopic.list(" Reuters \n\nReuters\nFT, the paper", longest: 200) == ["Reuters", "FT, the paper"])
        #expect(IntelTopic.list("IPO, M&A,,IPO", commas: true, longest: 3) == ["IPO", "M&A"])

        var topics = IntelTopics()
        for _ in 0 ..< 2 { topics.add(" Competitors ") }
        #expect(topics.topics.map(\.label) == ["Competitors"])
        #expect(!topics.spare.contains { $0.label == "Competitors" })
        topics.add("Venues")
        topics.moveToTop("venues")
        #expect(topics.topics.map(\.key) == ["venues", "competitors"])
        #expect(topics.problem == nil)
        topics.topics[0].label = "competitors "
        #expect(topics.problem != nil)
        for number in 0 ..< 20 { topics.add("Topic \(number)") }
        #expect(topics.topics.count == IntelTopics.most)
    }

    @Test func savingTopicsSendsTheWholeListAndKeepsTheHeadings() async throws {
        transport.on("PUT /api/companies/c1/intelligence/settings", json: "{}")
        transport.on("/companies/c1/intelligence/settings", json: #"{"companyId":"c1","configured":true,"topics":[{"key":"markets","label":"Markets","covers":"Prices","sources":["Reuters"],"keywords":["FTSE"],"leaderboard":true,"scoreLabel":"Index"}],"sectionTitles":{"trends":"Moves"},"updatedAt":null}"#)
        transport.on("/intelligence/reports/", json: "{}", status: 404)
        transport.on("/intelligence/reports", json: list)
        transport.on("/api/cli-auth/me", json: #"{"memberships":[{"companyId":"c1","membershipRole":"admin","status":"active"}]}"#)
        let model = IntelligenceModel(session: session())
        await model.open()
        #expect(model.canManage)
        var topics = try #require(model.topics)
        topics.add("Venues")
        try await model.save(topics)
        #expect(model.topics?.topics.map(\.key) == ["markets", "venues"])
        let sent = try #require(transport.sent.last { $0.httpMethod == "PUT" }?.httpBody)
        let body = try #require(try JSONSerialization.jsonObject(with: sent) as? [String: Any])
        #expect(Set(body.keys) == ["topics", "sectionTitles"])
        #expect(body["sectionTitles"] as? [String: String] == ["trends": "Moves"])
        let rows = try #require(body["topics"] as? [[String: Any]])
        #expect(rows[0]["scoreLabel"] as? String == "Index")
        #expect(Set(rows[1].keys) == ["key", "label", "covers", "sources", "keywords", "leaderboard"])
    }

    @Test func anIdeaBecomesATaskOrIsPutAway() async {
        transport.on("/recommendations/i1/task", json: #"{"id":"i1","title":"A","status":"accepted","issueId":"x","issueIdentifier":"GRE-9"}"#, status: 201)
        transport.on("PATCH /api/intelligence/recommendations/i2", json: #"{"error":"Nope"}"#, status: 422)
        transport.on("/intelligence/recommendations", json: #"{"recommendations":[{"id":"i1","title":"A","status":"new"},{"id":"i2","title":"B","status":"new"}]}"#)
        transport.on("/intelligence/reports/", json: "{}", status: 404)
        transport.on("/intelligence/reports", json: list)
        transport.on("/intelligence/boards", json: "{}")
        let model = IntelligenceModel(session: session())
        await model.open()
        let made = await model.makeTask(model.ideas[0])
        #expect(made?.issueIdentifier == "GRE-9")
        #expect(model.openIdeas.map(\.id) == ["i2"])
        await model.dismiss(model.ideas[1])
        // Refused: it stays, and the reason shows.
        #expect(model.openIdeas.map(\.id) == ["i2"])
        #expect(model.problem != nil)
    }

    @Test func theDayIsReadAloudInWholeSentences() throws {
        let story = { (title: String, verdict: String?) in IntelStory(IntelReport.News(headline: title, verdict: verdict), index: 0) }
        let win = IntelReport.QuickWin(title: "Try it", action: "See https://example.com/x now")
        let script = try #require(IntelligenceModel.script(headline: "GPT-6 is here", stories: [story("Is it fast?", "Yes")], trends: [], quickWin: win))
        // Model names stay (the briefing's cleaner would drop "GPT-6"), web addresses go.
        #expect(script == "GPT-6 is here. The top story. Is it fast? Yes. Today's quick win. Try it. See now. That is all.")
        #expect(IntelligenceModel.script(headline: "H", stories: [], trends: [], quickWin: nil) == nil)
        let long = String(repeating: "word ", count: 120)
        let capped = try #require(IntelligenceModel.script(headline: "H", stories: (0 ..< 4).map { story("S\($0)", long) }, trends: [], quickWin: win))
        #expect(capped.count <= IntelligenceModel.maxSpoken)
        #expect(capped.hasSuffix("That is all."))
    }

    @Test func aStoryAndTheSavedOnesAreReadAloud() {
        let long = String(repeating: "word ", count: 500)
        var story = IntelStory(IntelReport.News(headline: "GPT-6 is here", verdict: "It is fast", points: ["See https://example.com/x now", "Twice as quick"], action: "Try it", take: long, lens: "Less waiting", rumoured: true), index: 0)
        // Each part whole: an analysis that is too long for it goes, with what comes after it.
        let opening = "Not confirmed. GPT-6 is here. It is fast. See now. Twice as quick. Do this. Try it."
        let meaning = " What it means for us. Less waiting."
        #expect(IntelligenceModel.script(story) == opening + " " + long.trimmingCharacters(in: .whitespaces) + "." + meaning)
        story.analysis = long + long
        #expect(IntelligenceModel.script(story) == opening)
        story.analysis = nil
        #expect(IntelligenceModel.script(story) == opening + meaning)
        let other = IntelStory(IntelReport.News(headline: "Second"), index: 1)
        #expect(IntelligenceModel.script(saved: [story, other]) == "Your saved stories. Not confirmed. GPT-6 is here. It is fast. Second. That is all.")
    }

    @Test func aStoryLeadsToTheNext() {
        let list = ["A", "B", "C"].enumerated().map { IntelStory(IntelReport.News(headline: $0.element), index: $0.offset) }
        #expect(IntelStory.next(after: list[0], in: list)?.story == list[1])
        #expect(IntelStory.next(after: list[0], in: list)?.place == 2)
        #expect(IntelStory.next(after: list[2], in: list) == nil)
    }

    @Test func aStoryIsSavedOnceForItsCompany() {
        let first = IntelStory(IntelReport.News(headline: "A", url: "https://example.com/a"), index: 0)
        let moved = IntelStory(IntelReport.News(headline: "A", url: "https://example.com/a"), index: 3)
        let other = IntelStory(IntelReport.News(headline: "B"), index: 1)
        var data = SavedStory.toggle(first, companyId: "c1", in: Data())
        data = SavedStory.toggle(other, companyId: "c1", in: data)
        #expect(SavedStory.stories(data, companyId: "c1").map(\.title) == ["B", "A"])
        #expect(SavedStory.stories(data, companyId: "c2").isEmpty)
        // The same story in another place that day is the same story.
        #expect(SavedStory.has(moved, companyId: "c1", in: data))
        data = SavedStory.toggle(moved, companyId: "c1", in: data)
        #expect(SavedStory.stories(data, companyId: "c1") == [other])
        for index in 0 ..< 120 { data = SavedStory.toggle(.init(IntelReport.News(headline: "S\(index)"), index: 0), companyId: "c1", in: data) }
        #expect(SavedStory.stories(data, companyId: "c1").count == SavedStory.limit)
        #expect(SavedStory.stories(data, companyId: "c1").first?.title == "S119")
    }

    @Test func theHeadlineIsTheNewestDaysAndNeverOld() {
        let reports = [
            IntelReportSummary(reportDate: "2026-12-25", kind: "daily_pulse", status: "draft", headline: "Not out yet"),
            IntelReportSummary(reportDate: "2026-12-24", kind: "ai_briefing", status: "published", headline: "Briefing"),
            IntelReportSummary(reportDate: "2026-12-24", kind: "daily_pulse", status: "published", headline: "Pulse"),
            IntelReportSummary(reportDate: "2026-12-23", kind: "daily_pulse", status: "published", headline: "Old"),
        ]
        #expect(IntelReportSummary.headline(reports) == "Pulse")
        #expect(IntelReportSummary.headline(reports, since: "2026-12-24") == "Pulse")
        #expect(IntelReportSummary.headline(reports, since: "2026-12-25") == nil)
        // The briefing keeps a model's name; its task-ID cleaner would drop it.
        #expect(BriefingScript.build(.init(news: "GPT-6 is here"), hour: 8).contains("In the news: GPT-6 is here."))
    }

    @Test func theNewsLinkOpensIntelligence() {
        #expect(DeepLink(url: DeepLink.intelligence.url) == .intelligence)
        #expect(HomeView.route(.intelligence, from: .messages).tab == .today)
        #expect(IntelReportSummary.yesterday(ISO8601DateFormatter().date(from: "2027-01-01T12:00:00Z")!) == "2026-12-31")
    }

    @Test func siriSaysTheHeadlineAndPassesOverACompanyWithoutNews() async throws {
        let transport = FakeTransport()
        let today = YourDayModel.isoDay(.now)
        transport.on("GET /api/companies/c1/intelligence/reports", json: "{}", status: 403)
        transport.on("GET /api/companies/c2/intelligence/reports", json: #"{"reports":[{"reportDate":"\#(today)","kind":"daily_pulse","headline":"GPT-6 is here"}]}"#)
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"One"},{"id":"c2","name":"Two"}]"#)
        let siri = SiriCommands(client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport))
        #expect(try await siri.news() == "In the news: GPT-6 is here.")
    }

    /// Every size, light and dark; saved as PNGs when GSAM_WIDGET_RENDER_DIR is set.
    @MainActor @Test func theNewsWidgetRendersEverySize() throws {
        let folder = ProcessInfo.processInfo.environment["GSAM_WIDGET_RENDER_DIR"].map { URL(fileURLWithPath: $0) }
        let long = NewsEntry.State.news("A long headline about a new model that costs half as much, reads whole contracts and is on sale today")
        let shots: [(String, WidgetFamily, CGSize, NewsEntry.State)] = [
            ("small", .systemSmall, CGSize(width: 170, height: 170), NewsEntry.sample.state),
            ("small-long", .systemSmall, CGSize(width: 170, height: 170), long),
            ("small-none", .systemSmall, CGSize(width: 170, height: 170), .none),
            ("medium", .systemMedium, CGSize(width: 364, height: 170), long),
            ("rectangular", .accessoryRectangular, CGSize(width: 172, height: 76), long),
        ]
        for scheme in [ColorScheme.light, .dark] {
            for (name, family, size, state) in shots {
                let accessory = family == .accessoryRectangular
                let view = NewsWidgetView(entry: NewsEntry(date: .now, state: state), family: family)
                    .padding(accessory ? 0 : 16)
                    .frame(width: size.width, height: size.height)
                    .background { if accessory { Color(white: scheme == .dark ? 0.12 : 0.55) } else { WidgetBackground() } }
                    .environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 2
                let png = try #require(renderer.uiImage?.pngData())
                if let folder { try png.write(to: folder.appending(path: "news-\(name)-\(scheme == .dark ? "dark" : "light").png")) }
            }
        }
    }

    @Test func aTaskSaysWhereItCameFrom() {
        var news = IntelReport.News(headline: "GPT-6 is here", url: "https://example.com/a", verdict: "Half the price.")
        news.sourceName = "Example News"
        news.action = "Compare it with what we use."
        news.rumoured = true
        let story = IntelTask(IntelStory(news, index: 0))
        #expect(story.title == "Look into: GPT-6 is here")
        #expect(story.details == "From: Intelligence, Example News\n\nHalf the price.\n\nReported, not confirmed.\n\nDo this: Compare it with what we use.\n\nhttps://example.com/a")
        #expect(IntelTask(IntelStory(IntelReport.News(headline: "A"), index: 0)).details == "From: Intelligence", "nothing it does not know")
        let tool = IntelTask(IntelStory(IntelReport.Tool(name: "Paperlane", what: "Reads invoices.", pricing: "Free plan")))
        #expect(tool.details == "From: Intelligence, tool\n\nReads invoices.\n\nCost: Free plan", "its price is not where it comes from")
        let win = IntelTask(IntelReport.QuickWin(title: "Try it", action: "See the page", url: "javascript:alert(1)"))
        #expect(win.title == "Try it" && win.details == "From: Intelligence, quick win\n\nSee the page", "only a web address goes in")
        let chance = IntelTask(IntelReport.Opportunity(title: "Offer a check", targetClients: "Schools", nextStep: "Call two"))
        #expect(chance.details == "From: Intelligence, opportunity\n\nFor: Schools\n\nNext step: Call two")
    }

    @Test func onlyRealHttpsAddressesOpen() {
        #expect(IntelligenceModel.web("https://example.com/x") != nil)
        for bad in ["http://example.com", "javascript:alert(1)", "file:///etc/passwd", "https://", ""] {
            #expect(IntelligenceModel.web(bad) == nil, "\(bad)")
        }
    }
}

@Suite struct EnquiryTests {
    @Test func theEmailSaysOnlyWhatWasTyped() throws {
        var enquiry = GSAMEnquiry()
        #expect(!enquiry.ready)
        #expect(!enquiry.started)
        enquiry.name = " Ada "
        enquiry.company = "Brook & Sons + Co"
        #expect(enquiry.ready)
        #expect(!enquiry.body.contains("Team size"))
        #expect(!enquiry.body.contains("Work to hand over"))
        enquiry.areas = [.website, .crm]
        enquiry.size = "Under 10"
        #expect(enquiry.subject == "GSAM for Brook & Sons + Co")
        #expect(enquiry.body.contains("Name: Ada\nCompany: Brook & Sons + Co\nTeam size: Under 10"))
        #expect(enquiry.body.contains("- Sales and CRM\n- Website"))
        // "&" and "+" survive the trip to another mail app.
        let url = try #require(enquiry.mailto)
        #expect(url.absoluteString.hasPrefix("mailto:\(GSAMEnquiry.address)?subject="))
        #expect(url.absoluteString.contains("Brook%20%26%20Sons%20%2B%20Co"))
    }

    @Test func anUnsentEnquiryIsKeptUntilItIsEmptied() throws {
        let defaults = try #require(UserDefaults(suiteName: "enquiry-draft-test"))
        defer { defaults.removePersistentDomain(forName: "enquiry-draft-test") }
        #expect(GSAMEnquiry.draft(in: defaults) == nil)
        let begun = GSAMEnquiry(areas: [.website, .crm], size: "Under 10", name: "Ada", note: "Quotes")
        begun.keep(in: defaults)
        #expect(GSAMEnquiry.draft(in: defaults) == begun)
        // A plan request belongs to a signed-in company and never touches it.
        GSAMEnquiry(purpose: .plan, company: "Brook").keep(in: defaults)
        #expect(GSAMEnquiry.draft(in: defaults) == begun)
        GSAMEnquiry().keep(in: defaults)
        #expect(defaults.object(forKey: GSAMEnquiry.draftKey) == nil)
        defaults.set(Data("old".utf8), forKey: GSAMEnquiry.draftKey)
        #expect(GSAMEnquiry.draft(in: defaults) == nil)
    }

    @Test func theirFirstAgentCanStartFromTheEnquiry() throws {
        let defaults = try #require(UserDefaults(suiteName: "enquiry-sent-test"))
        defer { defaults.removePersistentDomain(forName: "enquiry-sent-test") }
        let asked = GSAMEnquiry(areas: [.booking, .crm], size: "11 to 50", name: "Ada", company: "Brook", note: " Chasing quotes ")
        asked.keep(in: defaults)
        asked.handOver(in: defaults)
        #expect(GSAMEnquiry.sent(in: defaults) == asked)
        #expect(GSAMEnquiry.draft(in: defaults) == nil)
        #expect(defaults.double(forKey: GSAMEnquiry.askedKey) > 0)
        // The work only: the agent already knows who they are.
        #expect(asked.brief == "We want help with:\n- Sales and CRM\n- Booking\n\nChasing quotes\n\nTeam size: 11 to 50")
        #expect(asked.gist == "Sales and CRM, Booking")
        #expect(GSAMEnquiry(size: "Under 10", name: "Ada", company: "Brook").brief == nil)
        // A signed-in company's plan request is not a first job.
        defaults.removeObject(forKey: GSAMEnquiry.sentKey)
        GSAMEnquiry(purpose: .plan, areas: [.crm], company: "Brook").handOver(in: defaults)
        #expect(GSAMEnquiry.sent(in: defaults) == nil)
    }

    @Test func onlyTheOpeningQuestionTakesTheEnquiry() {
        typealias Question = AgentQuestionSet.Question
        let opening = Question(id: "q", prompt: "What would you like to do?", options: [.init(id: "interview", label: "Interview me"), .init(id: "task", label: "I have a task", freeText: true)])
        #expect(QuestionRules.interview(opening) == "interview")
        // The answer goes with that choice, as the website sends a typed note.
        #expect(QuestionRules.answers([opening], ["q": .init(optionIds: ["interview"], note: "Booking")]) == [.init(questionId: "q", optionIds: ["interview"], otherText: "Booking")])
        #expect(QuestionRules.interview(Question(id: "q", prompt: "Which?", options: [.init(id: "task", label: "Task")])) == nil)
        #expect(QuestionRules.interview(Question(id: "q", prompt: "Which?", options: [])) == nil)
    }

    @Test func thePlanSaysWhenItCanBeCancelled() {
        #expect(BillingView.Status(state: "active").canCancel)
        #expect(!BillingView.Status(state: "cancel_pending").canCancel)
        #expect(BillingView.Status(state: "cancel_pending").canAskToRenew)
        #expect(BillingView.Status(state: "cancel_pending").title == "Cancelled")
        #expect(BillingSettingsView.cancelMessage(.init(currentPeriodEnd: "2027-08-31")).contains(BillingSettingsView.day("2027-08-31")))
        #expect(BillingView.Account.Module(key: "crm_write_back").title == "CRM write-back")
        #expect(BillingView.Account.Module(key: "software_development").title == "Software development")
    }

    @Test func aPlanChangeSaysWhatWasPicked() {
        var change = PlanChange()
        #expect(change.summary.isEmpty)
        let owned = ["crm", "website_analytics"]
        // Only what is not on the plan, and only add-ons whose base is.
        #expect(change.offered(owned: owned).contains(.writeBack))
        #expect(!change.offered(owned: owned).contains(.crm))
        #expect(!change.offered(owned: owned).contains(.board))
        change.toggleAdd(.strategy)
        #expect(change.offered(owned: owned).contains(.board))
        change.toggleAdd(.board)
        change.toggleAdd(.strategy)
        #expect(change.add.isEmpty, "Board cannot stay without Strategy")
        change.toggleAdd(.marketing)
        change.toggleAdd(.booking)
        change.remove = ["website_analytics"]
        change.note = "  From March "
        #expect(change.summary == "Add: Booking, Marketing\nTake away: Website analytics\nFrom March")
        change.note = String(repeating: "a", count: 5000)
        #expect(change.summary.count == SupportDraft.summaryMax)
    }

    @Test func theRenewalReminderComesTwoWeeksBefore() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let now = try Date("2026-12-25T10:00:00Z", strategy: .iso8601)
        #expect(RenewalReminder.date(renewsOn: "2027-09-01", now: now, calendar: calendar) == (try Date("2027-08-18T09:00:00Z", strategy: .iso8601)))
        // Too close, not renewing, or not a date: nothing to set.
        #expect(RenewalReminder.date(renewsOn: "2027-01-05", now: now, calendar: calendar) == nil)
        #expect(RenewalReminder.date(renewsOn: nil, now: now, calendar: calendar) == nil)
        #expect(RenewalReminder.date(renewsOn: "soon", now: now, calendar: calendar) == nil)
        let request = try #require(RenewalReminder.request(renewsOn: "2027-09-01", now: now, calendar: calendar))
        #expect(request.content.body.contains(BillingSettingsView.day("2027-09-01")))
        #expect(SettingsView.path(forSection: "billing") == [.billing])
    }

    @Test func cancellingAsksTheServerOnce() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/instance/billing-account/cancel", json: "{}")
        try await GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport).cancelPlan()
        #expect(transport.sent.count == 1)
    }
}

@Suite struct LookAroundTests {
    @Test func theAnswerDecidesWhatHappens() {
        #expect(LookAround.outcome(approved: true).map(\.id) == ["sent", "booked", "crm"])
        // "Not now" never sends anything.
        #expect(!LookAround.outcome(approved: false).map(\.id).contains("sent"))
        #expect(LookAround.outcome(approved: false).count >= 2)
    }

    /// The sample is made up: no agent of ours, no server, nothing saved.
    /// (The repo's hygiene check keeps client names out of every file.)
    @Test func theSampleIsMadeUp() throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "GSAM/Features/Onboarding/LookAround.swift")
        let source = try String(contentsOf: file, encoding: .utf8)
        for name in ["Everest", "GSAMClient", "UserDefaults.standard.set"] {
            #expect(!source.contains(name), "\(name)")
        }
        #expect(Set(LookAround.team.map(\.id)).count == LookAround.team.count)
        // Everyone but the lead can be asked for, in the order they are shown.
        #expect(LookAround.team.filter { $0.area == nil }.map(\.name) == [LookAround.lead])
        #expect(LookAround.roles([.website, .crm]) == "Sales and Website")
        #expect(Set(LookAround.questions.map(\.id)).count == LookAround.questions.count)
    }
}
