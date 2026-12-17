import Foundation
import Testing
@testable import GSAM

struct AppLinkTests {
    let server = URL(string: "https://gsam.example.ts.net:3100")!

    @Test func readsScreensFromWebPaths() {
        #expect(AppLink(href: "/GRE/issues/GRE-123") == .task(prefix: "GRE", id: "GRE-123"))
        #expect(AppLink(href: "/GRE/issues/9f1c2d3e-0000-4000-8000-000000000000#interaction-i1")
            == .task(prefix: "GRE", id: "9f1c2d3e-0000-4000-8000-000000000000"))
        // A work product opens the review screen, falling back to its task.
        #expect(AppLink(href: "/GRE/issues/GRE-4#work-product-w1") == .deliverable(prefix: "GRE", id: "w1", taskId: "GRE-4"))
        #expect(AppLink(href: "/GRE/projects/innovation-day/issues?x=1") == .project(prefix: "GRE", id: "innovation-day"))
        #expect(AppLink(href: "/GRE/goals/g1") == .goal(prefix: "GRE", id: "g1"))
        #expect(AppLink(href: "/GRE/pipelines/p1/cases/c9") == .pipeline(prefix: "GRE", id: "p1", dealId: "c9"))
        #expect(AppLink(href: "/GRE/pipelines/p1") == .pipeline(prefix: "GRE", id: "p1"))
        #expect(AppLink(href: "/GRE/organisations/o1") == .client(prefix: "GRE", id: "o1"))
        #expect(AppLink(href: "/GRE/clients/o2") == .client(prefix: "GRE", id: "o2"))
        #expect(AppLink(href: "/GRE/agents/ag1") == .agent(prefix: "GRE", id: "ag1"))
        #expect(AppLink(href: "/GRE/agents/ag1/runs/r1") == .agent(prefix: "GRE", id: "ag1"))
        #expect(AppLink(href: "/issues/GRE-5") == .task(prefix: nil, id: "GRE-5"))
    }

    @Test func readsTabs() {
        #expect(AppLink(href: "/GRE/decisions?decisionId=d1") == .tab("decisions"))
        #expect(AppLink(href: "/GRE/approvals/ap1") == .tab("decisions"))
        #expect(AppLink(href: "/GRE/inbox/mine") == .tab("inbox"))
        #expect(AppLink(href: "/GRE/dashboard") == .tab("today"))
        #expect(AppLink(href: "/GRE") == .tab("today"))
        #expect(AppLink(href: "/GRE/issues") == .tab("tasks"))
        #expect(AppLink(href: "/GRE/decisions").tabURL == URL(string: "gsam://decisions"))
        #expect(AppLink(href: "/GRE/goals/g1").tabURL == nil)
    }

    @Test func keepsTheRestOnTheWeb() {
        #expect(AppLink(href: "/GRE/settings/access") == .web("/GRE/settings/access"))
        #expect(AppLink(href: "/agents/ag3/runtime") == .web("/agents/ag3/runtime"))
        #expect(AppLink(href: "/GRE/apps/x1") == .web("/GRE/apps/x1"))
        #expect(!AppLink(href: "/GRE/costs").isScreen)
    }

    @Test func fullURLsOnlyOnThisServer() {
        #expect(AppLink(href: "https://gsam.example.ts.net:3100/GRE/goals/g1", server: server) == .goal(prefix: "GRE", id: "g1"))
        let site = "https://client-site.netlify.app/GRE/issues/GRE-1"
        #expect(AppLink(href: site, server: server) == .web(site))
    }
}

@Suite struct DealDetailTests {
    @Test func fieldsReadAsPlainLabels() {
        let rows = WSDealDetailView.fieldRows([
            "nextActivityDate": .string("2026-12-20"),
            "value": .number(5000),
            "contact_name": .string("Ama"),
            "notes": .string(""),
        ])
        #expect(rows.map(\.0) == ["Contact name", "Next activity date"])
        #expect(rows.first?.1 == "Ama")
    }
}
