import Foundation
import Testing
@testable import GSAM

@Suite struct PageLinkTests {
    private let client = GSAMClient(baseURL: URL(string: "https://gsam.example.com")!, token: "t", transport: FakeTransport())
    private let company = Company(id: "c1", name: "Acme", issuePrefix: "ACM")

    /// What Share link sends opens the same page in the app.
    @Test func aPagesAddressOpensThatPage() throws {
        let pages: [(String, AppLink)] = [
            ("issues/ACM-12", .task(prefix: "ACM", id: "ACM-12")),
            ("projects/launch", .project(prefix: "ACM", id: "launch")),
            ("goals/g1", .goal(prefix: "ACM", id: "g1")),
            ("organisations/o1", .client(prefix: "ACM", id: "o1")),
            ("pipelines/p1", .pipeline(prefix: "ACM", id: "p1")),
            ("pipelines/p1/items/d1", .pipeline(prefix: "ACM", id: "p1", dealId: "d1")),
            ("agents/a1", .agent(prefix: "ACM", id: "a1")),
            ("deliverables?open=d1", .deliverable(prefix: "ACM", id: "d1")),
            ("chats/a1", .tab("agent/a1")),
            ("messages/t1", .tab("chat/t1")),
        ]
        for (page, link) in pages {
            let url = try #require(PageLink.url(page, company: company, client: client))
            #expect(url.absoluteString == "https://gsam.example.com/ACM/\(page)")
            #expect(AppLink(href: url.absoluteString, server: client.baseURL) == link)
        }
        #expect(PageLink.url("issues/t1", company: nil, client: client)?.absoluteString == "https://gsam.example.com/issues/t1")
        #expect(PageLink.url(nil, company: company, client: client) == nil)
        #expect(PageLink.url("issues/t1", company: company, client: nil) == nil)
    }

    /// A page from another device: only GSAM's own kind, and another server's stays in the browser.
    @Test func takesOverAPageFromAnotherDevice() {
        let activity = NSUserActivity(activityType: PageLink.activityType)
        #expect(PageLink.link(from: activity) == nil)
        activity.webpageURL = URL(string: "https://gsam.example.com/ACM/issues/ACM-12")
        #expect(PageLink.link(from: activity) == .open("https://gsam.example.com/ACM/issues/ACM-12"))

        let other = NSUserActivity(activityType: NSUserActivityTypeBrowsingWeb)
        other.webpageURL = activity.webpageURL
        #expect(PageLink.link(from: other) == nil)
        #expect(AppLink(href: "https://elsewhere.example.com/ACM/issues/ACM-12", server: client.baseURL)
            == .web("https://elsewhere.example.com/ACM/issues/ACM-12"))
    }

    @Test func iOSKnowsTheHandoffType() {
        let types = Bundle.main.object(forInfoDictionaryKey: "NSUserActivityTypes") as? [String]
        #expect(types?.contains(PageLink.activityType) == true)
    }
}
