import Foundation
import SwiftUI
import Testing
import WidgetKit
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

    // MARK: The widget

    @Test func theWidgetAddsCompaniesUpCurrencyByCurrency() throws {
        let decoder = JSONDecoder()
        let first = try decoder.decode(SalesTotals.Open.self, from: Data(open.utf8))
        let won = try decoder.decode(SalesTotals.Closed.self, from: Data(#"""
        {"days":30,"won":{"count":2,"valueByCurrency":[{"currency":"GBP","value":31000}],"deals":[]},"lost":{"count":1,"valueByCurrency":[],"deals":[],"reasons":[]}}
        """#.utf8))
        var totals = SalesTotals()
        #expect(totals.isEmpty)
        totals.add(open: first, closed: won)
        totals.add(open: first, closed: won)
        #expect(totals.open.count == 6)
        #expect(totals.open.headline == "£25,000 + €4,000" && totals.open.detail == "6 deals")
        #expect(totals.won.headline == "£62,000" && totals.won.detail == "4 deals")
        #expect(totals.lost.headline == "2" && totals.lost.detail == "deals", "no value: the number of deals instead of a made-up £0")
        totals.won.add([SalesMoney(currency: "USD", value: 1), SalesMoney(currency: "EUR", value: 1)], count: 1)
        #expect(totals.won.headline == "5" && totals.won.detail == "deals, 3 currencies", "never an amount cut short")
    }

    /// Every size, light and dark; saved as PNGs when GSAM_WIDGET_RENDER_DIR is set.
    @Test func theWidgetRendersEverySize() throws {
        let folder = ProcessInfo.processInfo.environment["GSAM_WIDGET_RENDER_DIR"].map { URL(fileURLWithPath: $0) }
        let two = SalesEntry.State.totals(SalesTotals(
            won: .init(count: 12, valueByCurrency: [.init(currency: "GBP", value: 1_231_000), .init(currency: "EUR", value: 84_200)]),
            lost: .init(count: 3), open: .init(count: 41, valueByCurrency: [.init(currency: "GBP", value: 2_460_500)])))
        let shots: [(String, WidgetFamily, CGSize, SalesEntry.State)] = [
            ("small", .systemSmall, CGSize(width: 158, height: 158), SalesEntry.sample.state),
            ("small-two", .systemSmall, CGSize(width: 158, height: 158), two),
            ("small-three", .systemSmall, CGSize(width: 158, height: 158), .totals(SalesTotals(
                won: .init(count: 12, valueByCurrency: ["GBP", "EUR", "USD"].map { .init(currency: $0, value: 5_000) }),
                open: .init(count: 1, valueByCurrency: [.init(currency: nil, value: 900)])))),
            ("small-empty", .systemSmall, CGSize(width: 158, height: 158), .totals(SalesTotals())),
            ("small-old", .systemSmall, CGSize(width: 158, height: 158), .notOffered),
            ("medium", .systemMedium, CGSize(width: 364, height: 170), SalesEntry.sample.state),
            ("medium-two", .systemMedium, CGSize(width: 364, height: 170), two),
            ("rectangular", .accessoryRectangular, CGSize(width: 172, height: 76), SalesEntry.sample.state),
            ("rectangular-out", .accessoryRectangular, CGSize(width: 172, height: 76), .signedOut),
        ]
        for scheme in [ColorScheme.light, .dark] {
            for (name, family, size, state) in shots {
                let accessory = family == .accessoryRectangular
                let view = SalesWidgetView(entry: SalesEntry(date: .now, state: state), family: family)
                    .padding(accessory ? 0 : 16)
                    .frame(width: size.width, height: size.height)
                    .background { if accessory { Color(white: scheme == .dark ? 0.12 : 0.55) } else { WidgetBackground() } }
                    .environment(\.colorScheme, scheme)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 2
                let png = try #require(renderer.uiImage?.pngData())
                if let folder { try png.write(to: folder.appending(path: "sales-\(name)-\(scheme == .dark ? "dark" : "light").png")) }
            }
        }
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
