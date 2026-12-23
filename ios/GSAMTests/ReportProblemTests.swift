import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ReportProblemTests {
    static let secretToken = "tok-SECRET-0123456789abcdef"
    let transport = FakeTransport()
    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: Self.secretToken, transport: transport),
            account: Account(user: .init(id: "u1", name: "John", email: "john@example.com"), userId: "u1", companyIds: ["c1"]),
            companies: [Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")]
        )
    }

    private var details: ProblemReport.Details {
        .capture(
            session: session, companyId: "c1", screen: "Tasks", network: "Wi-Fi, GSAM answering",
            now: Date(timeIntervalSince1970: 1_800_000_000),
            info: ["CFBundleShortVersionString": "0.1.0", "CFBundleVersion": "64"]
        )
    }

    private func body(_ request: URLRequest) throws -> [String: Any] {
        try #require(JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any])
    }

    @Test func theBodyHasTheTextAndDetailsButNoSecrets() {
        let body = ProblemReport.body(text: "  The list froze.\n", details: details)

        #expect(body.hasPrefix("The list froze.\n"))
        #expect(body.contains("GSAM 0.1.0 (64)"))
        #expect(body.contains(ProblemReport.Details.deviceModel))
        #expect(body.contains("**iOS:**"))
        #expect(body.contains("Greatstone International"))
        #expect(body.contains("**Screen:** Tasks"))
        #expect(!body.contains(Self.secretToken))
        #expect(!body.contains("gsam.example.ts.net"))
        #expect(!body.contains(Fixtures.baseURL.absoluteString))
        #expect(!body.contains("john@example.com"))
    }

    @Test func theTitleIsTheFirstLine() {
        #expect(ProblemReport.title("\n  Tasks froze  \nThen it crashed") == "App problem: Tasks froze")
        #expect(ProblemReport.title("   ") == "App problem: Report from the app")
        let long = ProblemReport.title(String(repeating: "a", count: 200))
        #expect(long.count == "App problem: ".count + 80)
        #expect(long.hasSuffix("…"))
    }

    static func agent(_ id: String, _ name: String, title: String? = nil, role: String? = nil, status: String = "idle", reportsTo: String? = nil) -> Agent {
        Agent(id: id, name: name, title: title, role: role, status: status, reportsTo: reportsTo)
    }

    static let team = [
        agent("ag1", "Everest", title: "Lead agent", role: "ceo"),
        agent("ag2", "Mica", title: "Designer", role: "designer", reportsTo: "ag1"),
        agent("ag3", "Ridge", title: "Operations", role: "engineer", reportsTo: "ag1"),
        agent("ag4", "Quill", title: "Writer", role: "general", reportsTo: "ag2"),
    ]

    private func owner(_ kind: ReportKind, _ agents: [Agent], about: Agent? = nil, own: Bool = true, preferred: String? = nil) -> Agent? {
        guard case let .task(agent) = ReportRouting.owner(for: kind, agents: agents, about: about, ownInstance: own, preferredLead: preferred) else { return nil }
        return agent
    }

    @Test func ideasAndOtherReportsGoToTheLead() {
        #expect(owner(.idea, Self.team)?.id == "ag1")
        #expect(owner(.other, Self.team)?.id == "ag1")
        #expect(owner(.idea, Self.team, preferred: "ag2")?.id == "ag2")
        // A customer's idea stays in their company.
        #expect(owner(.idea, Self.team, own: false)?.id == "ag1")
    }

    @Test func agentBehaviourGoesToACoachElseTheManagerElseTheLead() {
        let mica = Self.team[1], quill = Self.team[3]
        let coach = Self.agent("ag9", "Tide", title: "Reflection Coach", role: "general", reportsTo: "ag1")
        #expect(owner(.agent, Self.team + [coach], about: quill)?.id == "ag9")
        // Matched on role as well as title, by whole words.
        let roleCoach = Self.agent("ag8", "Pebble", title: "Helper", role: "coach")
        #expect(owner(.agent, Self.team + [roleCoach], about: quill)?.id == "ag8")
        // A report about the coach goes past it.
        #expect(owner(.agent, Self.team + [coach], about: coach)?.id == "ag1")
        // No coach: the agent's manager, else the lead.
        #expect(owner(.agent, Self.team, about: quill)?.id == "ag2")
        #expect(owner(.agent, Self.team, about: mica)?.id == "ag1")
        #expect(owner(.agent, Self.team)?.id == "ag1")
        // A terminated coach or manager is skipped.
        let gone = Self.agent("ag7", "Old", title: "Coach", status: "terminated")
        #expect(owner(.agent, Self.team + [gone], about: quill)?.id == "ag2")
    }

    @Test func ownAppProblemsGoToTheIOSEngineerElseTheLead() {
        let quartz = Self.agent("ag5", "Quartz", title: "iOS Engineer", role: "engineer", reportsTo: "ag1")
        #expect(owner(.app, Self.team + [quartz])?.id == "ag5")
        #expect(owner(.app, Self.team)?.id == "ag1")
        // "curious" is not iOS.
        let curious = Self.agent("ag6", "Odd", title: "Curious engineer")
        #expect(owner(.app, Self.team + [curious])?.id == "ag1")
    }

    @Test func customerAppProblemsGoToGreatstone() {
        let quartz = Self.agent("ag5", "Quartz", title: "iOS Engineer", role: "engineer")
        let routed = ReportRouting.owner(for: .app, agents: Self.team + [quartz], ownInstance: false)
        #expect(routed == .vendor(.email(VendorSupport.address)))
        #expect(!ReportRouting.screenshotOnByDefault(routed))
        #expect(ReportRouting.screenshotOnByDefault(.task(nil)))
    }

    @Test func anEmptyTeamLeavesTheTaskUnassigned() {
        for kind in ReportKind.allCases {
            #expect(ReportRouting.owner(for: kind, agents: [], ownInstance: true) == .task(nil))
        }
    }

    @Test func ownInstanceIsGreatstonesServerOrCompany() {
        let own = URL(string: "https://gsam.tail83d26c.ts.net")!
        let other = URL(string: "https://gsam.northwind.example:3100")!
        #expect(VendorSupport.isOwnInstance(server: own, companyName: "Anything"))
        #expect(VendorSupport.isOwnInstance(server: other, companyName: "Greatstone International"))
        #expect(!VendorSupport.isOwnInstance(server: other, companyName: "Northwind Logistics"))
        #expect(!VendorSupport.isOwnInstance(server: other, companyName: nil))
        // Today's logo: the Greatstone mark is for Greatstone alone.
        func company(_ name: String, _ logo: String? = nil) -> Company { Company(id: name, name: name, issuePrefix: nil, logoUrl: logo) }
        #expect(TodayLogo.of([company("Greatstone International", "/x")]) == .greatstone)
        #expect(TodayLogo.of([company("Northwind", "/n")]) == .company(name: "Northwind", path: "/n"))
        #expect(TodayLogo.of([company("Northwind")]) == nil)
        #expect(TodayLogo.of([company("Northwind", "/n"), company("Fernway", "/f")]) == nil)
        #expect(!VendorSupport.isOwnInstance(server: URL(string: "https://gsam.tail83d26c.ts.net.evil.example")!, companyName: nil))
    }

    @Test func theEmailHasWhatIsShownAndNoSecrets() {
        let email = ProblemReport.email(text: " The list froze.\n", details: details, kind: .app, screenshot: false)
        #expect(email.subject == "GSAM App problem: The list froze.")
        #expect(email.body.hasPrefix("The list froze.\n"))
        for line in details.lines { #expect(email.body.contains("\(line.label): \(line.value)")) }
        #expect(email.body.contains("Screenshot: not sent"))
        #expect(!email.body.contains(Self.secretToken))
        #expect(!email.body.contains("gsam.example.ts.net"))
        #expect(!email.body.contains("john@example.com"))
        #expect(ProblemReport.email(text: "x", details: details, kind: .app, screenshot: true).body.contains("Screenshot: attached"))
    }

    @Test func aCustomersAppProblemNeverMakesATask() async {
        let customer = Session(
            client: GSAMClient(baseURL: URL(string: "https://gsam.northwind.example")!, token: Self.secretToken, transport: transport),
            account: session.account,
            companies: [Company(id: "c1", name: "Northwind Logistics", issuePrefix: "NWL")]
        )
        let sender = ProblemSender()
        await sender.send(session: customer, company: customer.companies[0], draft: .init(kind: .app, text: "It froze"), details: details, screenshot: Data([1]))
        #expect(transport.sent.isEmpty)
        guard case .failed = sender.state else { Issue.record("expected no send, got \(sender.state)"); return }
    }

    @Test func anAgentReportNamesTheAgentAndGoesToTheManager() async throws {
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","role":"ceo","status":"idle"},{"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"idle","reportsTo":"ag1"},{"id":"ag4","name":"Quill","title":"Writer","status":"idle","reportsTo":"ag2"}]"#)
        transport.on("POST /api/companies/c1/issues", json: #"{"id":"i9","identifier":"GRE-9","title":"Agent behaviour: Wrong file"}"#, status: 201)
        let sender = ProblemSender()
        await sender.send(
            session: session, company: session.companies[0],
            draft: .init(kind: .agent, text: "Wrong file", aboutId: "ag4", expected: "An SVG"), details: details, screenshot: nil
        )
        #expect(sender.state == .sent(CreatedIssue(id: "i9", identifier: "GRE-9", title: "Agent behaviour: Wrong file", deduplicated: nil), assignee: "Mica"))
        let create = try #require(transport.sent.first { $0.httpMethod == "POST" })
        #expect(try body(create)["assigneeAgentId"] as? String == "ag2")
        #expect(try body(create)["title"] as? String == "Agent behaviour: Wrong file")
        let description = try #require(try body(create)["description"] as? String)
        #expect(description.contains("**About:** Quill (Writer)"))
        #expect(description.contains("**Expected:** An SVG"))
        #expect(description.contains("**Type:** Agent behaviour"))
    }

    @Test func aRetryReusesTheRequestId() async throws {
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","role":"ceo","status":"idle"}]"#)
        // Routes match by "contains": the attachment route before the generic one.
        transport.on("POST /api/companies/c1/issues/i9/attachments", json: #"{"id":"at1","contentType":"image/jpeg","contentPath":"/api/attachments/at1/content"}"#, status: 201)
        transport.on("POST /api/companies/c1/issues",
                     FakeTransport.Reply(status: 500, body: #"{"error":"boom"}"#),
                     FakeTransport.Reply(status: 201, body: #"{"id":"i9","identifier":"GRE-9","title":"App problem: It froze"}"#))
        let sender = ProblemSender()
        let company = session.companies[0]

        await sender.send(session: session, company: company, draft: .init(kind: .app, text: "It froze"), details: details, screenshot: Data([1, 2, 3]))
        guard case .failed = sender.state else { Issue.record("expected a failure, got \(sender.state)"); return }
        await sender.send(session: session, company: company, draft: .init(kind: .app, text: "It froze"), details: details, screenshot: Data([1, 2, 3]))

        #expect(sender.state == .sent(CreatedIssue(id: "i9", identifier: "GRE-9", title: "App problem: It froze", deduplicated: nil), assignee: "Everest"))
        let creates = transport.sent.filter { $0.httpMethod == "POST" && $0.url?.path() == "/api/companies/c1/issues" }
        #expect(creates.count == 2)
        let keys = try creates.map { try body($0)["idempotencyKey"] as? String }
        #expect(keys[0] != nil && keys[0] == keys[1])
        #expect(try body(creates[1])["assigneeAgentId"] as? String == "ag1")
        #expect(try body(creates[1])["title"] as? String == "App problem: It froze")
        #expect(transport.sent.contains { $0.url?.path() == "/api/companies/c1/issues/i9/attachments" })
        let sentText = transport.sent.compactMap { $0.httpBody.map { String(decoding: $0, as: UTF8.self) } }.joined()
        #expect(!sentText.contains(Self.secretToken))
    }

    @Test func nothingIsSentWhenSignedOut() async {
        let sender = ProblemSender()
        await sender.send(session: nil, company: Company(id: "c1", name: "GI", issuePrefix: "GRE"), draft: .init(kind: .idea, text: "x"), details: details, screenshot: nil)
        guard case .failed = sender.state else { Issue.record("expected a failure"); return }
        #expect(transport.sent.isEmpty)
    }

    @Test func turningShakeOffStopsTheTrigger() {
        let defaults = UserDefaults.fresh
        #expect(ReportProblem.shakeOpens(defaults))
        defaults.set(false, forKey: ReportProblem.shakeKey)
        #expect(!ReportProblem.shakeOpens(defaults))
        let report = ReportProblem()
        report.session = session
        #expect(!report.shook(defaults: defaults))
        // On, but signed out: still nothing.
        defaults.set(true, forKey: ReportProblem.shakeKey)
        report.session = nil
        #expect(!report.shook(defaults: defaults))
    }
}
