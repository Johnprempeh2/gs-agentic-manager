import Foundation
import Testing
@testable import GSAM

/// "Since you were last here": the server's work digest, said once per thing, and marked read when seen.
@MainActor
struct SinceLastVisitTests {
    /// As `agentWorkDigestService` answers.
    private func digest(since: String) -> String {
        #"""
        {"companyId":"c1","since":"\#(since)","sinceSource":"last_visit","generatedAt":"2026-12-31T09:00:00.000Z",
         "counts":{"tasksFinished":1,"tasksStarted":2,"decisionsRaised":1,"failures":2},
         "agents":[{"agentId":"a","agentName":"Ada","counts":{"tasksFinished":1,"tasksStarted":2,"decisionsRaised":1,"failures":2},"items":[
          {"kind":"task_finished","label":"Finished ACM-1: Faster board","at":"2026-12-31T08:00:00.000Z","issueId":"i1","issueIdentifier":"ACM-1","runId":null},
          {"kind":"task_started","label":"Started ACM-1: Faster board","at":"2026-12-31T07:00:00.000Z","issueId":"i1","issueIdentifier":"ACM-1","runId":null},
          {"kind":"task_started","label":"Started ACM-2: Price list","at":"2026-12-31T06:00:00.000Z","issueId":"i2","issueIdentifier":"ACM-2","runId":null},
          {"kind":"run_failed","label":"Run failed on ACM-3: Send the invoice","at":"2026-12-31T05:00:00.000Z","issueId":"i3","issueIdentifier":"ACM-3","runId":"r1"},
          {"kind":"run_failed","label":"Run failed on ACM-3: Send the invoice","at":"2026-12-31T04:00:00.000Z","issueId":"i3","issueIdentifier":"ACM-3","runId":"r2"},
          {"kind":"decision_raised","label":"Asked for approval: Hire agent","at":"2026-12-31T03:00:00.000Z","issueId":null,"issueIdentifier":null,"runId":null}]}]}
        """#
    }

    private func model(_ reply: FakeTransport.Reply) -> (AwayModel, FakeTransport) {
        let transport = FakeTransport()
        transport.on("agent-work-digest/visit", .init(body: "{}"))
        transport.on("agent-work-digest", reply)
        return (AwayModel(session: TaskThreadsTests.session(transport), onSessionEnded: {}), transport)
    }

    @Test func eachThingIsSaidOnceInPlainWords() throws {
        let read = try GSAMClient.decoder.decode(WorkDigest.self, from: Data(digest(since: "2026-12-30T18:20:00.000Z").utf8))
        let lines = read.agents[0].lines
        #expect(lines.map(\.title) == ["Hire agent", "Send the invoice", "Faster board", "Price list"])
        #expect(lines.map(\.what) == ["Asked for approval", "Stopped with an error, 2 times", "Finished", "Started"])
        #expect(lines.map(\.taskId) == [nil, "ACM-3", "ACM-1", "ACM-2"])
        #expect(lines.summary == "1 task finished · 1 question for you · 1 started · 1 error")

        let section = AwaySection(company: Company(id: "c1", name: "Acme", issuePrefix: "ACM"), digest: read)
        #expect(section.since().hasPrefix("Since "))
        #expect(section.update.hasPrefix("Acme. Since ") && section.update.contains("Ada\n- Asked for approval: Hire agent\n") && section.update.hasSuffix("- Finished: Faster board\n- Started: Price list"))
        #expect(!section.update.contains("ACM-") && !section.update.contains("you"), "an update for other people")
    }

    @Test func todaySaysItOnlyAfterATimeAway() async {
        let (away, transport) = model(.init(body: digest(since: "2026-12-01T18:20:00.000Z")))
        await away.load()
        #expect(away.summary == "1 task finished · 1 question for you · 1 error")
        guard case let .loaded(sections) = away.state else { Issue.record("not loaded"); return }
        await away.read(sections)
        #expect(transport.sent.contains { $0.httpMethod == "POST" && $0.url?.path().hasSuffix("/api/companies/c1/agent-work-digest/visit") == true })

        let (fresh, _) = model(.init(body: digest(since: Date().ISO8601Format())))
        await fresh.load()
        #expect(fresh.summary == nil, "just looked")

        let (old, _) = model(.init(status: 404, body: "{}"))
        await old.load()
        #expect(old.state == .loaded([]) && old.summary == nil)

        let (broken, _) = model(.init(status: 500, body: "{}"))
        await broken.load()
        guard case .failed = broken.state else { Issue.record("a fault must be shown"); return }
    }

    /// The server refuses a read-only member's visit: the phone asks from its own date, until the server takes one.
    @Test func aReadOnlyMembersVisitIsRememberedHere() async throws {
        let company = "viewer-\(UUID())", transport = FakeTransport()
        transport.on("agent-work-digest/visit", .init(status: 403, body: #"{"error":"Viewer access is read-only"}"#), .init(body: "{}"))
        transport.on("agent-work-digest", .init(body: digest(since: "2026-12-30T18:20:00.000Z")))
        let client = TaskThreadsTests.session(transport).client
        func asked() async throws -> String? {
            _ = try await client.workDigest(companyId: company)
            return transport.sent.last?.url?.query()
        }
        #expect(try await asked() == nil)
        try await client.recordDigestVisit(companyId: company)
        #expect(try await asked()?.hasPrefix("since=20") == true)
        try await client.recordDigestVisit(companyId: company)
        #expect(try await asked() == nil, "the server remembers it now")
    }

    /// The sample company: reading it empties it, and what is finished afterwards comes back.
    @Test func theSampleRemembersTheVisit() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let before = try await client.workDigest(companyId: "harbour")
        #expect(before.agents.flatMap(\.lines).summary.hasPrefix("3 tasks finished · 3 questions for you"))
        #expect(Set(before.agents.map(\.agentName)).isSuperset(of: ["Noah", "Iris", "Theo"]))
        #expect(before.agents.flatMap(\.lines).contains { $0.title == "Send the proposal to Lumen Events" && $0.what == "Asked for a decision" })
        try await client.recordDigestVisit(companyId: "harbour")
        #expect(try await client.workDigest(companyId: "harbour").agents.isEmpty)
    }
}
