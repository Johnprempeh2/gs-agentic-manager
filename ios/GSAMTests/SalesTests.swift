import Foundation
import Testing
@testable import GSAM

/// "Your sales": the server's two answers, added up honestly.
@MainActor
struct SalesTests {
    /// As `quietClientsService(db).pipelineSummary` answers.
    private let open = #"""
    {"ownerFilter":null,"total":3,"valueByCurrency":[{"currency":"GBP","value":12500,"count":1},{"currency":"EUR","value":2000,"count":1},{"currency":null,"value":0,"count":1}],
     "stages":[{"pipelineId":"p1","pipelineName":"New","stageName":"Lead","count":3,"valueByCurrency":[{"currency":"GBP","value":12500}]}],"topDeals":[],"owners":[],
     "missing":{"closeDate":1,"value":1,"owner":3,"organisation":1,"deals":[
      {"caseId":"d1","title":"A","pipelineName":"New","stageName":"Lead","missing":["closeDate","value","owner","organisation"],"href":"/ACM/pipelines/p1/items/d1"},
      {"caseId":"d2","title":"B","pipelineName":"New","stageName":"Lead","missing":["owner"],"href":"/ACM/pipelines/p1/items/d2"}]}}
    """#

    private func closed(_ days: Int, won: Int) -> String {
        #"""
        {"days":\#(days),"won":{"count":\#(won),"valueByCurrency":[],"deals":[]},
         "lost":{"count":1,"valueByCurrency":[],"deals":[{"caseId":"l1","title":"C","pipelineId":"p1","pipelineName":"New","organisationName":null,"closedOn":"2026-12-20","value":null,"currency":null,"lostReason":"Price","href":"/ACM/pipelines/p1/items/l1"}],"reasons":[{"reason":"Price","count":1}]}}
        """#
    }

    @Test func theNumbersAreAddedUpHonestly() async throws {
        let transport = FakeTransport()
        transport.on("search/pipeline-summary", .init(body: open))
        transport.on("search/won-lost", .init(body: closed(30, won: 2)), .init(body: closed(90, won: 5)))
        let model = SalesModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        #expect(model.summary == nil)
        await model.load()
        #expect(model.summary == "3 open · 2 won in the last 30 days")
        guard case let .loaded(sections) = model.state else { Issue.record("not loaded"); return }
        #expect(sections[0].open.valueByCurrency.text == "£12,500 + €2,000", "currencies stay apart, and nothing for no value")
        #expect(sections[0].closed.won.valueByCurrency.text == nil)
        #expect(sections[0].gaps.map(\.deal.caseId) == ["d1"], "a missing owner alone is no gap")
        #expect(sections[0].gaps.first?.text == "No value, closing date, or client" || sections[0].gaps.first?.text == "No value, closing date or client")

        await model.show(90)
        #expect(model.summary == "3 open · 5 won in the last 90 days")
        #expect(transport.sent.last { $0.url?.path().hasSuffix("won-lost") == true }?.url?.query()?.contains("days=90") == true)
    }

    /// Back from a deal the numbers are asked for again, even seconds later.
    @Test func comingBackFromADealAsksAgain() async {
        let transport = FakeTransport()
        transport.on("search/pipeline-summary", .init(body: open))
        transport.on("search/won-lost", .init(body: closed(30, won: 2)), .init(body: closed(30, won: 3)))
        let model = SalesModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
        await model.load()
        await model.loadIfStale()
        #expect(model.summary == "3 open · 2 won in the last 30 days", "still fresh")
        model.expire()
        await model.loadIfStale()
        #expect(model.summary == "3 open · 3 won in the last 30 days")
    }

    @Test func anOlderServerShowsNothingAndAFaultIsSaid() async {
        for (status, summary) in [(404, nil), (500, "Could not add up your deals")] as [(Int, String?)] {
            let transport = FakeTransport()
            transport.on("search/", .init(status: status, body: "{}"))
            let model = SalesModel(session: TaskThreadsTests.session(transport), onSessionEnded: {})
            await model.load()
            #expect(model.summary == summary)
        }
    }

    /// The sample company: four open, one won and one lost this month, one more won within the year.
    @Test func theSampleCompanyAddsUp() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = Company(id: "harbour", name: "Harbour Studio", issuePrefix: "HAR")
        let open = try await client.openSales(companyId: "harbour"), month = try await client.closedSales(companyId: "harbour", days: 30)
        #expect(open.total == 4 && open.valueByCurrency.text == "£23,600")
        #expect(month.won.valueByCurrency.text == "£2,400" && month.lost.reasons?.map(\.reason) == ["Chose somebody closer"])
        #expect(try await client.closedSales(companyId: "harbour", days: 365).won.count == 2)

        // Filled in as the deal form writes them, both count at once.
        let deal = try #require(try await client.wsDeals(pipelineId: "work").first { $0.id == "d4" })
        let fields = try await client.wsPipeline(id: "work").dealFields, opened = DealDraft(deal.case, fields: fields)
        var draft = opened
        (draft.value, draft.fields["expectedCloseDate"]) = ("5000", "2027-02-01")
        _ = try await client.updateDeal("d4", draft.changes(from: opened, onto: deal.case, fields: fields, currency: "GBP"))
        let after = try await client.openSales(companyId: "harbour")
        #expect(after.valueByCurrency.text == "£28,600" && !after.missing.deals.contains { $0.caseId == "d4" })
        #expect(SalesSection(company: company, open: open, closed: month).gaps.contains { $0.deal.caseId == "d4" && $0.text.contains("value") })
    }

    /// A pipeline without a date field of its own still asks for the closing day, once, under the name the server reads.
    @Test func everyDealFormAsksForAClosingDate() throws {
        func pipeline(_ fields: String) throws -> WSPipeline {
            try GSAMClient.decoder.decode(WSPipeline.self, from: Data(#"{"id":"p1","name":"New"\#(fields)}"#.utf8))
        }
        let plain = try pipeline("").dealFields
        #expect(plain.map(\.key) == ["expectedCloseDate"] && plain.first?.label == "Closing date")
        let own = try pipeline(#","fieldDefinitions":[{"id":"f1","key":"expectedCloseDate","label":"Signs on","type":"date"}]"#).dealFields
        #expect(own.map(\.label) == ["Signs on"])

        let empty = DealDraft(nil, fields: plain)
        #expect(empty.changes(from: empty, onto: nil, fields: plain, currency: nil)["fields"] == nil, "left alone, no date is written")
        var draft = empty
        draft.fields["expectedCloseDate"] = "2027-02-01"
        #expect(draft.changes(from: empty, onto: nil, fields: plain, currency: nil)["fields"] == .object(["expectedCloseDate": .string("2027-02-01")]))
    }

    /// A lead brought in from another system keeps its own names for the value and the currency.
    @Test func aLeadsValueStaysUnderItsOwnName() throws {
        let lead = try GSAMClient.decoder.decode(WSCase.self, from: Data(#"{"id":"d1","title":"A","stageId":"s1","version":1,"fields":{"leadValue":900}}"#.utf8))
        let opened = DealDraft(lead, fields: [])
        #expect(opened.value == "900")
        var draft = opened
        draft.value = "1200"
        #expect(draft.changes(from: opened, onto: lead, fields: [], currency: "USD")["fields"] == .object(["leadValue": .number(1200), "leadCurrency": .string("USD")]))
    }
}
