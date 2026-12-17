import Foundation
import Testing
@testable import GSAM

@Suite struct BriefingScriptTests {
    static let busy = BriefingFacts(
        name: "John",
        lead: "Everest",
        decisionCount: 4,
        decisions: [
            .init(title: "GRE-4210 Release the **November** release", waiting: "Mica", kind: "approval"),
            .init(title: "Pick the new board header", waiting: "Ridge", kind: "question"),
            .init(title: "Renew the domain, see https://example.com/renew", waiting: nil),
        ],
        late: ["Book the venue for Innovation Day"],
        due: ["Send the December invoice", "Call Northwind"],
        finishedCount: 5,
        finished: ["Draft the Innovation Day deck", "Reconcile November spend"],
        working: ["Mica", "Summit", "Flint"],
        focus: "Finish the `APNs` release"
    )

    @Test func emptyDayIsShortAndKind() {
        let script = BriefingScript.build(BriefingFacts(name: "John", lead: "Everest"), hour: 8)
        #expect(script == "Good morning John. It's Everest with your briefing. Nothing needs you right now. No one is working right now. That's your briefing. Have a good day.")
        // No name, no lead, in the evening.
        #expect(BriefingScript.build(BriefingFacts(), hour: 20).hasPrefix("Good evening. Nothing needs you"))
    }

    @Test func busyDayNamesTheTopThreeAndWhoIsWaiting() {
        let script = BriefingScript.build(Self.busy, hour: 9)
        #expect(script.hasPrefix("Good morning John. It's Everest with your briefing. Four things need you."))
        #expect(script.contains("Mica wants a yes on Release the November release."))
        #expect(script.contains("Ridge has a question about Pick the new board header."))
        #expect(script.contains("Renew the domain, see is waiting for you."))
        #expect(script.contains("And one more in the app."))
        #expect(script.contains("One task is late: Book the venue for Innovation Day."))
        #expect(script.contains("Two tasks are due today, starting with Send the December invoice."))
        #expect(script.contains("Since yesterday, five tasks finished, including Draft the Innovation Day deck and Reconcile November spend."))
        #expect(script.contains("Mica, Summit and one more are working now."))
        #expect(script.contains("You left off on Finish the APNs release."))
        #expect(script.hasSuffix("That's your briefing. Have a good day."))
        #expect(BriefingScript.sentences(script).count >= 12)
    }

    @Test func saysNoIdsLinksOrMarkdown() {
        let script = BriefingScript.build(Self.busy, hour: 9)
        #expect(script.firstMatch(of: /[A-Z]{2,}-\d+/) == nil)
        #expect(!script.contains("http"))
        for symbol in ["*", "_", "`", "#", "[", "]", "<", ">", "|"] { #expect(!script.contains(symbol)) }
    }

    @Test func staysUnderTheCapAndKeepsTheGoodbye() {
        var facts = Self.busy
        let long = String(repeating: "A very long and winding task title ", count: 8)
        facts.decisions = (0 ..< 3).map { .init(title: long + "\($0)", waiting: "Mica") }
        facts.late = [long]; facts.due = [long]; facts.finished = [long, long]; facts.focus = long
        let script = BriefingScript.build(facts, hour: 9)
        #expect(script.count <= BriefingScript.maxCharacters)
        #expect(script.count <= 4000) // the server's MAX_READ_ALOUD_CHARS
        #expect(script.hasPrefix("Good morning John."))
        #expect(script.hasSuffix("Have a good day."))
    }
}

@Suite struct BriefingSpeechTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    @Test func asksTheServerToReadItAloud() async throws {
        transport.on("POST /api/companies/c1/speech", .init(body: "RIFFwav", headers: ["Content-Type": "audio/wav", "X-Speech-Truncated": "1"]))
        let spoken = try await client.speech(companyId: "c1", text: "Good morning John.")
        #expect(spoken.audio == Data("RIFFwav".utf8))
        #expect(spoken.truncated)
        let request = try #require(transport.sent.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path() == "/api/companies/c1/speech")
        let body = try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: String]
        #expect(body == ["text": "Good morning John."])
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer board-token")
    }

    @Test func usesTheServerVoiceWhenItAnswers() async {
        transport.on("POST /api/companies/c1/speech", .init(body: "RIFFwav", headers: ["X-Speech-Truncated": "0"]))
        #expect(await BriefingVoice.choose(client: client, companyId: "c1", text: "Hi.") == .server(Data("RIFFwav".utf8), truncated: false))
    }

    @Test func fallsBackToTheIPhoneVoice() async {
        // Speech off in Settings: 422.
        transport.on("POST /api/companies/c1/speech", json: #"{"error":"Speech is not available: Speech is off in Settings."}"#, status: 422)
        #expect(await BriefingVoice.choose(client: client, companyId: "c1", text: "Hi.") == .device)
        // No server at all.
        transport.on("POST /api/companies/c2/speech", .init(error: URLError(.cannotConnectToHost)))
        #expect(await BriefingVoice.choose(client: client, companyId: "c2", text: "Hi.") == .device)
        #expect(await BriefingVoice.choose(client: client, companyId: nil, text: "Hi.") == .device)
    }

    @Test func gathersTheDayFromTheApi() async throws {
        transport.on("GET /api/cli-auth/me", json: Fixtures.account)
        transport.on("GET /api/companies/c1/decisions-feed", json: SiriBriefTests.feed)
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","title":null,"role":"ceo","status":"idle","reportsTo":null},{"id":"ag2","name":"Mica","title":null,"role":null,"status":"running","reportsTo":"ag1"}]"#)
        transport.on("GET /api/companies/c1/morning-summary", json: #"{"dueToday":{"count":1,"items":[{"id":"i1","identifier":"GRE-1","title":"Book the venue","dueDate":"2026-12-01"}]},"finished":{"count":3,"items":[{"id":"i2","identifier":"GRE-2","title":"Draft the deck","dueDate":null}]},"stuck":{"count":0,"items":[]}}"#)
        // Last: it matches every company path.
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"}]"#)

        let source = try await BriefingSource.load(client: client, today: "2026-12-17")
        #expect(source.companyId == "c1")
        #expect(source.lead?.name == "Everest")
        #expect(source.facts == BriefingFacts(
            name: "John", lead: "Everest", decisionCount: 1,
            decisions: [.init(title: "Release v2 to live", waiting: nil, kind: "approval")],
            late: ["Book the venue"], due: [], finishedCount: 3, finished: ["Draft the deck"], working: ["Mica"], focus: nil
        ))
    }
}
