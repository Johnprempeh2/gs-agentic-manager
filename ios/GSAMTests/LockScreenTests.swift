import Foundation
import Testing
@testable import GSAM

/// The Lock Screen widgets' words, the Home Screen quick actions and their links.
@MainActor
@Suite struct LockScreenTests {
    @Test func inlineCountsDecisionsAndWorkingAgents() {
        #expect(LockText.inline(decisions: 0) == "All clear")
        #expect(LockText.inline(decisions: 1) == "1 decision")
        #expect(LockText.inline(decisions: 3, working: 2) == "3 decisions · 2 working")
        #expect(LockText.inline(decisions: 0, working: 1) == "All clear · 1 working")
        #expect(LockText.inline(decisions: 12, working: 0) == "12 decisions")
    }

    @Test func rectangularShowsTheTopTitleAndHowManyWait() {
        #expect(LockText.rectangular(count: 0, top: nil) == ("Nothing needs you", nil))
        #expect(LockText.rectangular(count: 1, top: "Approve the launch") == ("Approve the launch", "1 waiting"))
        #expect(LockText.rectangular(count: 7, top: "Hire a\n designer") == ("Hire a designer", "7 waiting"))
        #expect(LockText.rectangular(count: 2, top: nil) == ("Decisions", "2 waiting"))
    }

    @Test func rectangularShortensLongTitles() {
        let long = String(repeating: "word ", count: 40)
        let title = LockText.rectangular(count: 1, top: long).title
        #expect(title.count == 80)
        #expect(title.hasSuffix("…"))
        #expect(!title.dropLast().hasSuffix(" "))
    }

    @Test func quickActionsOpenTheirDeepLinks() {
        #expect(QuickAction.link(forType: "ask-lead") == .agent(DeepLink.lead))
        #expect(QuickAction.link(forType: "briefing") == .briefing)
        #expect(QuickAction.link(forType: "decisions") == .decisions)
        #expect(QuickAction.link(forType: "new-task") == .newTask)
        #expect(QuickAction.link(forType: "com.other.app.thing") == nil)
    }

    @Test func quickActionsNameTheLeadElseYourLead() {
        #expect(QuickAction.items(lead: "Everest").map(\.localizedTitle) == ["Ask Everest", "Your briefing", "Desk", "New task"])
        #expect(QuickAction.items(lead: nil).first?.localizedTitle == "Ask your lead")
    }

    @Test func quickActionWaitsAsAPendingLinkUntilHomeShows() {
        let item = QuickAction.items(lead: nil)[1]
        #expect(QuickAction.perform(item))
        #expect(NotificationRouter.shared.pendingLink == .briefing)
        NotificationRouter.shared.pendingLink = nil
    }

    @Test func briefingNewTaskAndDecisionLinksRoundTrip() {
        #expect(DeepLink(url: URL(string: "gsam://briefing")!) == .briefing)
        #expect(DeepLink.briefing.url.absoluteString == "gsam://briefing")
        #expect(DeepLink(url: URL(string: "gsam://new-task")!) == .newTask)
        #expect(DeepLink(url: URL(string: "gsam://decision/card-1")!) == .decision("card-1"))
        #expect(DeepLink(url: URL(string: "gsam://decision")!) == .decisions)
        for link in [DeepLink.briefing, .newTask, .newMessage, .search, .decision("c 1")] {
            #expect(DeepLink(url: link.url) == link)
        }
    }

    /// A control's button hands its link to the app. Apple's own OpenURLIntent does nothing on a control.
    @Test func aControlsButtonOpensItsLink() async throws {
        let app = OpenLinkIntent.open
        defer { OpenLinkIntent.open = app }
        var opened: [DeepLink] = []
        OpenLinkIntent.open = { opened.append($0) }
        for link in [DeepLink.agent(DeepLink.lead), .briefing, .open("gsam://page/sales")] {
            _ = try await OpenLinkIntent(link).perform()
        }
        #expect(opened == [.agent(DeepLink.lead), .briefing, .open("gsam://page/sales")])
        #expect(OpenLinkIntent.openAppWhenRun)
    }

    /// The Control Centre button "Open a page": every choice opens a page, under the app's own name and picture for it.
    @Test func everyControlPageOpensAndIsNamedLikeTheApp() throws {
        for choice in ControlPage.allCases {
            #expect(DeepLink(url: choice.link.url) == choice.link)
            guard case let .open(href) = choice.link else { continue }
            let page = try #require(AppPage(rawValue: choice.rawValue), "\(href) is not a page")
            #expect(String(localized: choice.title) == page.title)
            #expect(choice.symbol == page.symbol)
        }
    }
}
