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

    @Test func theLeadIsTheChosenAgentElseTheCEO() {
        let agents = [
            Agent(id: "ag1", name: "Everest", title: nil, role: "ceo", status: "idle", reportsTo: nil),
            Agent(id: "ag2", name: "Mica", title: nil, role: "designer", status: "idle", reportsTo: "ag1"),
        ]
        let plain = Company(id: "c1", name: "GI", issuePrefix: "GRE")
        #expect(ProblemReport.assignee(agents, company: plain)?.id == "ag1")
        let chosen = Company(id: "c1", name: "GI", issuePrefix: "GRE", defaultChatAgentId: "ag2")
        #expect(ProblemReport.assignee(agents, company: chosen)?.id == "ag2")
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

        await sender.send(session: session, company: company, text: "It froze", details: details, screenshot: Data([1, 2, 3]))
        guard case .failed = sender.state else { Issue.record("expected a failure, got \(sender.state)"); return }
        await sender.send(session: session, company: company, text: "It froze", details: details, screenshot: Data([1, 2, 3]))

        #expect(sender.state == .sent(CreatedIssue(id: "i9", identifier: "GRE-9", title: "App problem: It froze", deduplicated: nil), lead: "Everest"))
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
        await sender.send(session: nil, company: Company(id: "c1", name: "GI", issuePrefix: "GRE"), text: "x", details: details, screenshot: nil)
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
