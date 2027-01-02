import Foundation
import Testing
@testable import GSAM

/// "Fill them in": only what a deal lacks, laid over its newest version.
@Suite struct DealGapsTests {
    private func deal(_ fields: String, version: Int = 3, client: String? = "o1") throws -> WSCaseRow {
        try JSONDecoder().decode(WSCaseRow.self, from: Data(#"""
        {"case":{"id":"d1","title":"Website","summary":null,"stageId":"s1","caseKey":null,"organisationId":\#(client.map { "\"\($0)\"" } ?? "null"),"version":\#(version),"updatedAt":null,"fields":\#(fields)},
         "stage":{"id":"s1","key":"lead","name":"Lead","kind":"open"}}
        """#.utf8))
    }

    private let day = WSPipelineField.closingDate.key

    @Test func itAsksOnlyForWhatIsStillMissing() throws {
        let all = ["value", "closeDate", "organisation"]
        let form = DealGapDraft(try deal(#"{"leadValue":900}"#), missing: all)
        #expect(!form.asksValue && form.asksDate && !form.asksClient)
        // A day the server cannot read counts as missing, and is not wiped when it is left alone.
        let odd = DealGapDraft(try deal(#"{"dealValue":900,"expectedCloseDate":"31/12/2026"}"#), missing: all)
        #expect(odd.asksDate && !odd.isTouched && odd.changes(currency: nil).isEmpty)
        #expect(DealGapDraft(try deal(#"{"dealValue":900,"expectedCloseDate":"2026-12-31"}"#), missing: all).isComplete)
    }

    @Test func itKeepsTheOtherFieldsAndNamesTheCurrency() throws {
        var form = DealGapDraft(try deal(#"{"source":"Fair"}"#), missing: ["value", "closeDate"])
        form.draft.value = "1200"
        form.draft.fields[day] = "2027-01-31"
        #expect(form.changes(currency: "EUR") == ["fields": .object(["source": .string("Fair"), "dealValue": .number(1200), "dealCurrency": .string("EUR"), day: .string("2027-01-31")])])
        form.draft.value = "about 5"
        #expect(form.draft.valueProblem != nil)
    }

    @Test func aChangeBySomebodyElseKeepsWhatWasTyped() async throws {
        let transport = FakeTransport()
        transport.on("PATCH /api/cases/d1", .init(status: 409, body: #"{"error":"Version conflict"}"#))
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)
        var form = DealGapDraft(try deal("{}"), missing: ["value", "closeDate"])
        form.draft.value = "500"
        form.draft.fields[day] = "2027-02-28"
        await #expect(throws: GSAMError.server(status: 409, message: "Somebody else changed this deal just now. Save again to add your changes to theirs.")) {
            _ = try await client.editDeal(form.deal.case, form.changes(currency: nil))
        }
        let sent = String(decoding: transport.sent.last?.httpBody ?? Data(), as: UTF8.self)
        #expect(sent.contains(#""expectedVersion":3"#))
        // They filled in the day meanwhile: theirs stays, the value typed here is still to be saved.
        let next = form.onto(try deal(#"{"expectedCloseDate":"2027-03-31"}"#, version: 4), missing: ["value", "closeDate"])
        #expect(next.deal.case.version == 4 && !next.asksDate && next.draft.value == "500")
        #expect(next.changes(currency: nil) == ["fields": .object(["expectedCloseDate": .string("2027-03-31"), "dealValue": .number(500)])])
    }

    @Test func theLeadGetsFiveDealsAndHowManyMore() throws {
        let gaps = (1 ... 7).map { (deal: OpenSales.Missing.Deal(caseId: "d\($0)", title: "Deal \($0)", missing: ["value"], href: ""), text: "No value") }
        #expect(DealGaps.request(gaps).hasSuffix("- Deal 5: no value\nand 2 more"))
    }

    @Test func monthEndsAreAtLeastAWeekAway() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        func ends(_ now: String) -> [String] { DealGapDraft.monthEnds(now: ISO8601.parse(now)!, calendar: calendar).map(\.day) }
        #expect(ends("2026-12-31T10:00:00Z") == ["2027-01-31", "2027-02-28", "2027-03-31"])
        #expect(ends("2027-01-05T10:00:00Z") == ["2027-01-31", "2027-02-28", "2027-03-31"])
    }

    /// In the sample company it can be tried for real: the numbers go up and the deal leaves the list.
    @Test func fillingOneInTakesItOffTheList() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let before = try await client.openSales(companyId: "harbour")
        let gap = try #require(before.missing.deals.first { $0.missing.contains("value") })
        var form = DealGapDraft(try await client.wsDeal(id: gap.caseId), missing: gap.missing)
        form.draft.value = "2500"
        if form.asksDate { form.draft.fields[day] = "2027-01-31" }
        _ = try await client.editDeal(form.deal.case, form.changes(currency: "GBP"))
        let after = try await client.openSales(companyId: "harbour")
        #expect(after.missing.value == before.missing.value - 1)
        #expect(after.valueByCurrency.reduce(0) { $0 + $1.value } == before.valueByCurrency.reduce(0) { $0 + $1.value } + 2500)
    }
}
