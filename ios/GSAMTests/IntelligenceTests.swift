import Foundation
import Testing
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
        #expect(IntelligenceModel.headline(reports) == "Pulse")
        #expect(IntelligenceModel.headline(reports, since: "2026-12-24") == "Pulse")
        #expect(IntelligenceModel.headline(reports, since: "2026-12-25") == nil)
        // The briefing keeps a model's name; its task-ID cleaner would drop it.
        #expect(BriefingScript.build(.init(news: "GPT-6 is here"), hour: 8).contains("In the news: GPT-6 is here."))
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

    @Test func thePlanSaysWhenItCanBeCancelled() {
        #expect(BillingView.Status(state: "active").canCancel)
        #expect(!BillingView.Status(state: "cancel_pending").canCancel)
        #expect(BillingView.Status(state: "cancel_pending").canAskToRenew)
        #expect(BillingView.Status(state: "cancel_pending").title == "Cancelled")
        #expect(BillingSettingsView.cancelMessage(.init(currentPeriodEnd: "2027-08-31")).contains(BillingSettingsView.day("2027-08-31")))
        #expect(BillingView.Account.Module(key: "crm_write_back").title == "CRM write-back")
        #expect(BillingView.Account.Module(key: "software_development").title == "Software development")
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
        #expect(Set(LookAround.questions.map(\.id)).count == LookAround.questions.count)
    }
}
