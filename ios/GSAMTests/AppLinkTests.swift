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
        #expect(AppLink(href: "/GRE/approvals") == .tab("decisions"))
        #expect(AppLink(href: "/GRE/approvals/ap1") == .approval("ap1"))
        #expect(AppLink(href: "https://gsam.example.ts.net:3100/GRE/approvals/ap1", server: server) == .approval("ap1"))
        #expect(AppLink(href: "https://elsewhere.example.com/GRE/approvals/ap1", server: server) == .web("https://elsewhere.example.com/GRE/approvals/ap1"))
        #expect(AppLink(href: "/GRE/inbox/mine") == .tab("inbox"))
        #expect(AppLink(href: "/GRE/dashboard") == .tab("today"))
        #expect(AppLink(href: "/GRE") == .tab("today"))
        #expect(AppLink(href: "/GRE/issues") == .tab("tasks"))
        #expect(AppLink(href: "/GRE/projects") == .tab("projects"))
        #expect(AppLink(href: "/calendar") == .tab("calendar"))
        #expect(AppLink(href: "/GRE/intelligence") == .tab("intelligence"))
        #expect(AppLink(href: "/GRE/chats/my agent").tabURL == URL(string: "gsam://agent/my%20agent"))
        #expect(AppLink(href: "/GRE/decisions").tabURL == URL(string: "gsam://decisions"))
        #expect(AppLink(href: "/GRE/goals/g1").tabURL == nil)
    }

    /// The Desk's plan, budget and join request cards.
    @Test func settingsPagesOpenInTheApp() {
        for (href, section) in ["/GRE/billing": "billing", "/billing": "billing", "/GRE/costs": "budgets", "/GRE/settings/access": "members",
                                "/GRE/apps/x1": "connectors", "/apps": "connectors", "/GRE/apps/mailboxes": "mailboxes", "/GRE/apps/connect/slack": "addConnector",
                                "/GRE/apps/access": "agentAccess", "/GRE/budgets": "budgets", "/GRE/routines/r1": "routines",
                                "/company/settings/invites": "invites", "/GRE/company/settings/secrets": "secrets",
                                "/company/settings/integrations": "integrations", "/company/settings/pipelines-access": "pipelineAccess",
                                "/company/settings/get-help": "support", "/company/settings/instance/environments": "environments"] {
            #expect(AppLink(href: href) == .settings(section), "\(href)")
            #expect(SettingsView.path(forSection: section).count == 1, "\(section)")
        }
    }

    /// Whole lists, with and without the company's prefix, and the app's own names for its pages.
    @Test func wholeListsOpenInTheApp() {
        for (href, page) in ["/GRE/clients": AppPage.clients, "/GRE/organisations": .clients, "/organisations": .clients, "/GRE/pipelines": .pipelines,
                             "/pipelines?view=board": .pipelines, "/GRE/goals": .goals, "/GRE/deliverables": .deliverables, "/GRE/agents": .agents,
                             "/GRE/agents/all": .agents, "/agents/paused": .agents] {
            #expect(AppLink(href: href) == .page(page), "\(href)")
            #expect(AppLink(href: href).isScreen, "\(href)")
        }
        #expect(AppLink(href: "/GRE/agents/new") == .settings("hire"))
        for page in AppPage.allCases {
            let text = "gsam://page/\(page.rawValue)"
            #expect(AppLink(href: text) == .page(page))
            #expect(DeepLink(url: URL(string: text)!) == .open(text))
            #expect(!page.title.isEmpty && !page.symbol.isEmpty && !page.detail.isEmpty, "\(page)")
        }
    }

    @Test func keepsTheRestOnTheWeb() {
        #expect(AppLink(href: "/agents/ag3/runtime") == .web("/agents/ag3/runtime"))
        #expect(AppLink(href: "/GRE/appstore") == .web("/GRE/appstore"))
        #expect(!AppLink(href: "/GRE/weekly-report").isScreen)
    }

    @Test func fullURLsOnlyOnThisServer() {
        #expect(AppLink(href: "https://gsam.example.ts.net:3100/GRE/goals/g1", server: server) == .goal(prefix: "GRE", id: "g1"))
        let site = "https://client-site.netlify.app/GRE/issues/GRE-1"
        #expect(AppLink(href: site, server: server) == .web(site))
    }
}

@Suite struct LeadLinkTests {
    let server = URL(string: "https://gsam.example.ts.net:3100")!

    @Test func defaultLeadOpensItsSettingsPage() {
        for text in ["gsam://settings/lead", "gsam://settings/default-lead"] {
            #expect(AppLink(href: text) == .settings("lead"), "\(text)")
            #expect(AppLink(opening: URL(string: text)!, server: server) == .settings("lead"), "\(text)")
            // From outside the app it arrives as `open`, through the same routing.
            #expect(DeepLink(url: URL(string: text)!) == .open(text))
        }
        #expect(AppLink(href: "gsam://settings/notifications") == .settings("notifications"))
    }
}

@MainActor
@Suite struct ApprovalLinkTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    /// A card whose rows name `approval`; `approvePath` is its Approve request.
    static func card(_ id: String, approval: String?, approvePath: String? = nil) -> String {
        let items = approval.map { #"[{"sourceKind":"approval","subject":{"id":"\#($0)","metadata":null},"relatedIssue":null}]"# } ?? "[]"
        let actions = approvePath.map {
            #"[{"id":"approve","label":"Approve","description":"d","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"\#($0)","body":{}}],"href":null,"input":null}]"#
        } ?? "[]"
        return """
        {"id":"\(id)","kind":"approval","task":null,"title":"T \(id)","decision":"Decide \(id)",
         "why":{"text":"Why","waitingSince":"2026-12-15T12:00:00.000Z"},"recommendation":null,"questions":[],
         "reason":"r","waiting":null,"nextStep":"n","severity":"high","activityAt":"2026-12-15T12:00:00.000Z",
         "actions":\(actions),"atDesk":null,"items":\(items)}
        """
    }

    func loadedDecisions(_ cards: [String]) async -> DecisionsModel {
        transport.on("GET /api/companies/c1/decisions-feed", json: #"{"count":\#(cards.count),"assignableAgents":[],"cards":[\#(cards.joined(separator: ","))]}"#)
        let model = DecisionsModel(session: session)
        await model.load()
        return model
    }

    @Test func anApprovalIdFindsItsCard() async throws {
        let decisions = await loadedDecisions([
            Self.card("card-a", approval: "ap-other"),
            Self.card("card-b", approval: "ap1"),
            Self.card("card-c", approval: nil, approvePath: "/approvals/ap2/approve"),
        ])
        let client = session.client

        #expect(try await ApprovalLink.resolve("ap1", cards: decisions.phoneCards, client: client) == .card("c1/card-b"))
        // A card that only names the approval in its Approve request.
        #expect(try await ApprovalLink.resolve("ap2", cards: decisions.phoneCards, client: client) == .card("c1/card-c"))
        // Found on the feed: nothing more asked of the server.
        #expect(!transport.sent.contains { $0.url?.path().contains("/api/approvals/") == true })
    }

    @Test func aDecidedApprovalShowsDecidedWithItsTask() async throws {
        let decisions = await loadedDecisions([Self.card("card-a", approval: "ap-other")])
        transport.on("GET /api/approvals/ap9/issues", json: #"[{"id":"i9","identifier":"GRE-9","title":"Ship the site","status":"done"}]"#)
        transport.on("GET /api/approvals/ap9", json: #"{"id":"ap9","status":"approved","type":"publish"}"#)

        let result = try await ApprovalLink.resolve("ap9", cards: decisions.phoneCards, client: session.client)

        #expect(result == .gone(status: "approved", task: .init(id: "i9", identifier: "GRE-9", title: "Ship the site")))
        #expect(ApprovalLinkSheet.decidedMessage("approved") == "It was approved.")
        #expect(ApprovalLinkSheet.decidedMessage("revision_requested") == "It no longer waits on you.")
    }

    @Test func aDecidedApprovalStillShowsWhenItsTasksDoNotLoad() async throws {
        let decisions = await loadedDecisions([])
        transport.on("GET /api/approvals/ap9/issues", json: #"{"error":"boom"}"#, status: 500)
        transport.on("GET /api/approvals/ap9", json: #"{"id":"ap9","status":"rejected"}"#)

        #expect(try await ApprovalLink.resolve("ap9", cards: decisions.phoneCards, client: session.client) == .gone(status: "rejected", task: nil))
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
