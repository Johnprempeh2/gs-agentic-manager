import Foundation
import Testing
@testable import GSAM

/// "Recent contact": every client's calls, meetings, emails and notes in one list.
@MainActor
struct RecentContactTests {
    /// As `recentActivity` in quiet-clients.ts answers.
    private static let answer = #"""
    {"days":7,"total":60,"clientCount":2,"byKind":[["Call",40],["Email",20]],"activity":[
      {"id":"a","kindLabel":"Call","title":"Pricing","clientName":"Launch","ownerName":"Ben","occurredAt":"2026-12-30T14:08:00.000Z","href":"/ACM/pipelines/p/items/d"},
      {"id":"b","kindLabel":"Call","title":"Call","clientName":"Lumen","ownerName":null,"occurredAt":"2026-12-30T09:00:00.000Z","href":"/ACM/organisations/o"},
      {"id":"c","kindLabel":"Email","title":"Dates","clientName":null,"ownerName":null,"occurredAt":"2026-12-28T09:00:00.000Z","href":"/ACM/organisations"}]}
    """#

    private func model(_ replies: FakeTransport.Reply...) -> (RecentContactModel, FakeTransport) {
        let transport = FakeTransport()
        for reply in replies { transport.on("/api/companies/c1/search/recent-client-activity", reply) }
        return (RecentContactModel(session: TaskThreadsTests.session(transport), onSessionEnded: {}), transport)
    }

    @Test func itIsListedDayByDayWithItsKinds() async throws {
        let (model, transport) = model(.init(body: Self.answer))
        await model.load()
        guard case let .loaded(answer?) = model.state else { Issue.record("not loaded"); return }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        #expect(answer.byDay(calendar: calendar).map { $0.rows.map(\.id) } == [["a", "b"], ["c"]])
        #expect(answer.byDay(kind: "Email", calendar: calendar).map { $0.rows.map(\.id) } == [["c"]])
        #expect(answer.kinds == ["Call", "Email"])
        // A title that only repeats the kind is not said twice.
        #expect(answer.rows.map(\.entry.facts) == ["Call · Launch · Ben", "Lumen", "Email"])
        // The server lists 50 at most: the count is its own.
        #expect(model.summary == "60 in the last 7 days")
        #expect(transport.sent.last?.url?.query()?.contains("days=7") == true)
    }

    @Test func aFeatureThatIsOffShowsNothingAndAFailureSaysSo() async {
        let (off, _) = model(.init(status: 404, body: "{}"))
        await off.load()
        #expect(off.state == .loaded(nil))
        #expect(off.summary == nil)

        let (broken, _) = model(.init(status: 500, body: "{}"))
        await broken.load()
        #expect(broken.summary == "Could not load your recent contact")
    }

    @Test func theSampleCompanyCountsACallWrittenDownNow() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let before = try await client.recentContact(companyId: "harbour", days: 7)
        #expect(before.activity.map(\.kindLabel) == ["Email", "Call", "Meeting", "Note"])
        // Lumen and its deal count as two, as on the server.
        #expect(Set(before.activity.compactMap(\.clientName)) == ["Brook & Co, second year", "Lumen spring launch", "Tidewater Rooms", "Lumen Events"])
        #expect(before.clientCount == 4)
        // The meeting planned for next week has not happened yet.
        #expect(!before.activity.contains { $0.title == "Walk round the venue" })

        var call = ContactLog(kind: .call)
        call.words = "Wants a June date"
        _ = try await client.logContact(call, companyId: "harbour", clientId: "fern", dealId: nil)
        let after = try await client.recentContact(companyId: "harbour", days: 7)
        #expect(after.total == before.total + 1)
        #expect(after.activity.first?.title == "Wants a June date")
        #expect(after.activity.first?.href == "/HAR/organisations/fern")
        #expect(after.clientCount == before.clientCount + 1)
    }
}
