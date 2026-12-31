import Foundation
import Testing
@testable import GSAM

/// "Look up a client in GSAM", and the page that lists what Siri understands.
@Suite struct ClientLookUpTests {
    let transport = FakeTransport()

    private var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }

    private func commands(companies: String = #"[{"id":"c1","name":"Acme","issuePrefix":"ACM"}]"#) -> SiriCommands {
        // Last: it matches every company path.
        transport.on("GET /api/companies", json: companies)
        return SiriCommands(client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport),
                            now: { ISO8601.parse("2026-12-31T10:00:00Z")! })
    }

    /// As `quietClientsService(db).clientBrief` answers.
    private static func brief(_ name: String, status: String = "prospect", deals: Int = 1, touch: String = #"{"at":"2026-12-25T10:00:00.000Z","label":"Call: Budget and dates"}"#) -> String {
        let list = (1 ... max(1, deals)).prefix(deals).map { n in
            #"{"title":"Deal \#(n)","stageName":"Proposal","pipelineName":"New work","value":\#(n == 1 ? "12500" : "null"),"currency":\#(n == 1 ? "\"GBP\"" : "null"),"expectedCloseDate":\#(n == 1 ? "\"2027-01-14\"" : "null"),"href":"/ACM/pipelines/p1/items/d\#(n)"}"#
        }.joined(separator: ",")
        return #"""
        {"brief":{"organisation":{"id":"o1","name":"\#(name)","status":"\#(status)","industry":null,"country":null,"href":"/ACM/organisations/o1"},
         "people":[{"name":"Priya Shah","role":"Events Director","email":null}],"peopleCount":4,"openDeals":[\#(list)],"lastTouch":\#(touch),"quietDays":6}}
        """#
    }

    private func decode(_ text: String) throws -> ClientBrief {
        try #require(try JSONDecoder().decode(ClientBrief.Answer.self, from: Data(text.utf8)).brief)
    }

    @Test func siriSaysWhoTheyAreTheirDealsTheLastContactAndWhoToAskFor() async throws {
        transport.on("search/client-brief", json: Self.brief("Lumen Events"))
        let said = try await commands().lookUp(clientNamed: " lumen ")
        #expect(said == "Lumen Events is a prospect. One open deal: Deal 1, £12,500, at Proposal, due 14 January. Last contact 6 days ago. Call: Budget and dates. Your contact there is Priya Shah, Events Director.")
        #expect(transport.sent.last?.url?.query() == "q=lumen")
    }

    @Test func itCountsDealsHonestlyAndSaysWhenThereAreNone() throws {
        let now = ISO8601.parse("2027-01-20T10:00:00Z")!
        func say(_ text: String) throws -> String { try decode(text).spoken(now: now, calendar: calendar) }
        #expect(try say(Self.brief("A", deals: 0, touch: "null")) == "A is a prospect. No open deals. No contact is written down yet. Your contact there is Priya Shah, Events Director.")
        #expect(try say(Self.brief("A", deals: 2)).contains("2 open deals: Deal 1, £12,500, at Proposal, was due 14 January; Deal 2, at Proposal."))
        // The server lists five at most, so five may be more.
        #expect(try say(Self.brief("A", status: "former", deals: 5)).hasPrefix("A is a former client. 5 or more open deals. The newest are Deal 1"))
    }

    @Test func theExactNameWinsAcrossCompanies() async throws {
        transport.on("c1/search/client-brief", json: Self.brief("Lumen Events"))
        transport.on("c2/search/client-brief", json: Self.brief("Lumen", status: "client"))
        let said = try await commands(companies: #"[{"id":"c1","name":"Acme","issuePrefix":"ACM"},{"id":"c2","name":"Beacon","issuePrefix":"BCN"}]"#).lookUp(clientNamed: "lumen")
        #expect(said.hasPrefix("Lumen is a client."))
    }

    @Test func anUnknownNameAndAnOlderServerAreSaidPlainly() async throws {
        transport.on("search/client-brief", .init(body: #"{"brief":null}"#), .init(status: 404, body: "{}"))
        let commands = commands()
        #expect(try await commands.lookUp(clientNamed: "Nobody") == "I found no client called Nobody.")
        await #expect(throws: SiriError(message: "Your GSAM server needs an update before it can look up clients.")) {
            try await commands.lookUp(clientNamed: "Lumen")
        }
        await #expect(throws: SiriError.self) { try await commands.lookUp(clientNamed: "  ") }
    }

    /// The page promises only phrases that are built into the app.
    @Test @MainActor func everyPhraseOnTheSiriPageIsBuiltIn() throws {
        let metadata = Bundle.main.bundleURL.appending(path: "Metadata.appintents/extract.actionsdata")
        let text = try String(contentsOf: metadata, encoding: .utf8).replacingOccurrences(of: "\\/", with: "/")
        let phrases = SiriSettingsView.groups.flatMap(\.phrases).map(\.id)
        #expect(phrases.count == GSAMShortcuts.appShortcuts.count, "one row for each command")
        for phrase in phrases {
            #expect(text.contains(phrase.replacingOccurrences(of: "GSAM", with: "${applicationName}")), "Siri does not know \(phrase)")
        }
    }
}
