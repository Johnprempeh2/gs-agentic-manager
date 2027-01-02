import Foundation
import Testing
@testable import GSAM

/// "Deals to look after": the server's closing and quiet deals as one list, each deal once.
@MainActor
struct DealWatchTests {
    private let company = Company(id: "c1", name: "Acme", issuePrefix: "ACM")

    /// As `quietClientsService` answers.
    private let closing = #"""
    {"days":30,"total":3,"overdueCount":1,"valueByCurrency":[{"currency":"GBP","value":20500,"count":3}],"deals":[
      {"caseId":"a","title":"Launch","pipelineName":"New","stageName":"Proposal","organisationName":"Lumen","expectedCloseDate":"2026-12-18","overdue":true,"value":12500,"currency":"GBP","href":"/ACM/pipelines/p/items/a"},
      {"caseId":"b","title":"Renewal","pipelineName":"New","stageName":"Meeting","organisationName":null,"expectedCloseDate":"2027-01-08","overdue":false,"value":null,"currency":null,"href":"/ACM/pipelines/p/items/b"}]}
    """#
    private let quiet = #"""
    {"days":30,"total":60,"clients":[
      {"caseId":"q","title":"Old lead","pipelineId":"p","pipelineName":"New","stageName":"Lead","organisationName":"Copper","lastTouchAt":"2026-10-28T09:00:00.000Z","lastTouchLabel":"Call: First call","quietDays":63,"href":"/ACM/pipelines/p/items/q"},
      {"caseId":"a","title":"Launch","pipelineId":"p","pipelineName":"New","stageName":"Proposal","organisationName":"Lumen","lastTouchAt":null,"lastTouchLabel":null,"quietDays":45,"href":"/ACM/pipelines/p/items/a"}]}
    """#

    private func model(_ closing: FakeTransport.Reply, _ quiet: FakeTransport.Reply) -> DealWatchModel {
        let transport = FakeTransport()
        transport.on("/api/companies/c1/search/closing-deals", closing)
        transport.on("/api/companies/c1/search/quiet-clients", quiet)
        return DealWatchModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
    }

    @Test func eachDealIsListedOnceWithWhyItIsThere() throws {
        let decoder = GSAMClient.decoder
        let watch = DealWatch([(company, try decoder.decode(ClosingDeals.self, from: Data(closing.utf8)), try decoder.decode(QuietDeals.self, from: Data(quiet.utf8)))])
        #expect(watch.late.rows.map(\.id) == ["a"])
        #expect(watch.soon.rows.map(\.id) == ["b"])
        #expect(watch.quiet.rows.map(\.id) == ["q"])
        // The server lists 50 at most: the counts are its own, less the quiet deal named above.
        #expect(watch.summary == "1 past its date · 2 due soon · 59 gone quiet")
        #expect(watch.quiet.more == 58)

        let now = ISO8601DateFormatter().date(from: "2026-12-30T12:00:00Z")!
        #expect(watch.late.rows[0].facts == "Lumen · Proposal · £12,500")
        #expect(watch.late.rows[0].reason(now: now) == "Was due \(WSDay.label("2026-12-18")!), 12 days ago. No contact for 45 days")
        #expect(watch.soon.rows[0].facts == "Meeting")
        #expect(watch.soon.rows[0].reason(now: now) == "Due \(WSDay.label("2027-01-08")!), in 9 days")
        #expect(watch.quiet.rows[0].reason(now: now) == "No contact for 63 days")
        #expect(AppLink(href: watch.quiet.rows[0].deal.href) == .pipeline(prefix: "ACM", id: "p", dealId: "q"))

        let ask = watch.quiet.rows[0].followUp
        #expect(ask.companyId == "c1")
        #expect(ask.draft == "Draft a short follow-up for the deal \"Old lead\" with \"Copper\". No contact for 63 days. The last was \"Call: First call\". Show me the message before anything is sent.")
        #expect(watch.late.rows[0].followUp.draft.contains("past its closing date"))
        #expect(DealWatch([]).summary == nil)

        // Two companies: one list, soonest first, each row knowing whose it is.
        let earlier = try decoder.decode(ClosingDeals.self, from: Data(closing.replacing("2026-12-18", with: "2026-12-01").replacing(#""caseId":"a""#, with: #""caseId":"z""#).utf8))
        let both = DealWatch([(company, try decoder.decode(ClosingDeals.self, from: Data(closing.utf8)), QuietDeals(clients: [], total: 0)),
                              (Company(id: "c2", name: "Beta", issuePrefix: "BET"), earlier, QuietDeals(clients: [], total: 0))])
        #expect(both.late.rows.map(\.company.name) == ["Beta", "Acme"])
        #expect(both.summary == "2 past their date · 4 due soon")
    }

    @Test func anOlderServerShowsNothingAndAFaultSaysSo() async {
        let old = model(.init(status: 404, body: "{}"), .init(status: 404, body: "{}"))
        await old.load()
        #expect(old.state == .loaded(DealWatch([])))
        #expect(old.summary == nil)

        let broken = model(.init(body: closing), .init(status: 500, body: #"{"error":"No"}"#))
        await broken.load()
        guard case .failed = broken.state else { Issue.record("a fault must be shown"); return }
        #expect(broken.summary == "Could not check your deals")
    }

    /// A late deal gets a new date in one tap: over the deal's own fields as they are now, and Undo puts the old one back.
    @Test func aLateDealGetsANewDate() async throws {
        let transport = FakeTransport()
        func deal(_ day: String, _ version: Int) -> String {
            #"{"id":"a","title":"Launch","summary":null,"stageId":"s1","caseKey":null,"organisationId":"o1","version":\#(version),"updatedAt":null,"fields":{"expectedCloseDate":"\#(day)","dealValue":12500,"source":"Fair"}}"#
        }
        func page(_ day: String, _ version: Int) -> FakeTransport.Reply { .init(body: #"{"case":\#(deal(day, version)),"stage":null}"#) }
        // Somebody moved it by a day after the list was read: Undo goes back to theirs.
        transport.on("GET /api/cases/a", page("2026-12-19", 3), page("2099-01-08", 4), page("2099-01-08", 4))
        transport.on("PATCH /api/cases/a", .init(body: deal("2099-01-08", 4)), .init(status: 403, body: #"{"error":"Viewers cannot change deals"}"#), .init(body: deal("2026-12-19", 5)))
        transport.on("/api/companies/c1/search/closing-deals", .init(body: closing))
        transport.on("/api/companies/c1/search/quiet-clients", .init(body: quiet))
        let model = DealWatchModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        await model.load()
        guard case let .loaded(watch) = model.state else { Issue.record("not loaded"); return }
        let late = try #require(watch.late.rows.first)

        await model.move(late.deal, to: "2099-01-08")
        let sent = try #require(transport.sent.last { $0.httpMethod == "PATCH" }?.httpBody)
        #expect(try JSONDecoder().decode([String: JSONValue].self, from: sent) == [
            "expectedVersion": .number(3), "fields": .object(["expectedCloseDate": .string("2099-01-08"), "dealValue": .number(12500), "source": .string("Fair")])])
        #expect(model.lastChange?.undo == ["day": .string("2026-12-19")])

        // Refused: the way back stays, and the page says why.
        await model.undo()
        #expect(model.lastChange != nil && model.actionError != nil)
        await model.undo()
        #expect(model.lastChange == nil)
        let back = String(decoding: transport.sent.last { $0.httpMethod == "PATCH" }?.httpBody ?? Data(), as: UTF8.self)
        #expect(back.contains("2026-12-19"))
    }

    @Test func aCallAboutAQuietDealGoesOnItsClient() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/cases/q", .init(body: #"{"case":{"id":"q","title":"Old lead","summary":null,"stageId":"s1","caseKey":null,"organisationId":"o7","version":1,"updatedAt":null,"fields":{}},"stage":null}"#),
                     .init(body: #"{"case":{"id":"q","title":"Old lead","summary":null,"stageId":"s1","caseKey":null,"organisationId":null,"version":2,"updatedAt":null,"fields":{}},"stage":null}"#),
                     .init(status: 500, body: #"{"error":"No"}"#))
        transport.on("/api/companies/c1/organisations/o7", .init(body: #"{"organisation":{"id":"o7","name":"Copper"},"contacts":[{"id":"p1","name":"Ama"}]}"#))
        transport.on("/api/companies/c1/search/closing-deals", .init(body: closing))
        transport.on("/api/companies/c1/search/quiet-clients", .init(body: quiet))
        let model = DealWatchModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        await model.load()
        guard case let .loaded(watch) = model.state else { Issue.record("not loaded"); return }
        let row = try #require(watch.quiet.rows.first)
        let found = await model.client(of: row)
        #expect(found?.client.item.name == "Copper")
        #expect(found?.people.map(\.name) == ["Ama"])
        // Its client is gone, then a fault: both say so instead of doing nothing.
        for _ in 1 ... 2 {
            #expect(await model.client(of: row) == nil)
            #expect(model.actionError != nil)
            model.actionError = nil
        }
    }

    /// The sample company: writing down a call takes the quiet deal off the list, a later date the closing one.
    @Test func theSampleDealsLeaveOnceLookedAfter() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        #expect(try await client.quietDeals(companyId: "harbour").clients.map(\.title) == ["Copper Lane opening night"])
        let closing = try await client.closingDeals(companyId: "harbour")
        #expect(closing.deals.map(\.title) == ["Brook & Co, second year"])
        #expect(closing.overdueCount == 0)
        _ = try await client.logContact(ContactLog(kind: .call), companyId: "harbour", clientId: "copper", dealId: "d4")
        #expect(try await client.quietDeals(companyId: "harbour").total == 0)
        #expect(try await client.closingDeals(companyId: "harbour", days: 7).total == 0)
    }
}
