import Foundation
import SwiftUI
import Testing
@testable import GSAM

/// Writing down a call, a meeting or a note, and the question after a call.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct LogContactTests {
    private let dana = try! GSAMClient.decoder.decode(WSContact.self, from: Data(#"{"id":"k1","name":"Dana Ellis","phone":"+44 7700 900123"}"#.utf8))
    private let start = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func aCallAsksHowItWentWithWhoAndHowLong() throws {
        let call = CallMade(to: try #require(URL(string: "tel:+447700900123")), people: [dana], now: start)
        // iOS asks first: the app is only inactive, and comes back when they say no.
        let refused = try #require(call.after(.inactive, now: start + 1)?.after(.active, now: start + 3))
        #expect(refused.ended == nil)

        let made = try #require(refused.after(.background, now: start + 5)?.after(.inactive, now: start + 700)?.after(.active, now: start + 701))
        #expect(made.question == "How did it go with Dana Ellis?")
        let log = ContactLog(after: made)
        #expect(log.kind == .call && log.contactId == "k1" && log.at == start + 5 && log.minutes == 12)
        // Leaving the app again does not make the call longer.
        #expect(made.after(.background, now: start + 900)?.after(.active, now: start + 9_000) == made)
    }

    @Test func leavingTheAppMuchLaterIsNotTheCall() throws {
        let call = CallMade(to: try #require(URL(string: "tel:0201")), people: [dana], now: start)
        #expect(call.question == "How did it go?")
        #expect(call.after(.background, now: start + 300) == nil)
    }

    @Test func onlyWhatWasSaidIsSent() {
        var log = ContactLog(kind: .note)
        #expect(log.problem != nil)
        log.words = "  Ring on Mondays "
        #expect(log.problem == nil && log.body(dealId: nil) == ["kind": .string("note"), "body": .string("Ring on Mondays")])

        log = ContactLog(kind: .meeting)
        (log.at, log.contactId, log.minutes) = (start, "k1", 45)
        // A call or a meeting needs no words: that it happened is worth keeping.
        #expect(log.problem == nil)
        #expect(log.body(dealId: "d1") == ["kind": .string("meeting"), "contactId": .string("k1"), "caseId": .string("d1"),
                                           "occurredAt": .string("2027-01-15T08:00:00Z"), "durationMinutes": .number(45)])
    }

    @Test func anOlderServerSaysSoAndOtherFaultsStayTheirOwn() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/organisations/o1/timeline", .init(status: 404, body: #"{"error":"API route not found"}"#),
                     .init(status: 404, body: #"{"error":"Organisation not found"}"#))
        let client = TaskThreadsTests.session(transport).client
        for expected in ["Your GSAM can keep this after its next update. Nothing was saved.", "GSAM said: Organisation not found"] {
            do {
                try await client.logContact(ContactLog(), companyId: "c1", clientId: "o1", dealId: nil)
                Issue.record("It was refused")
            } catch { #expect(error.localizedDescription == expected) }
        }
    }

    /// In the sample company it lands at the top of the client's page and the deal's, and can be taken off again.
    @Test func theSampleKeepsItAndRemovesIt() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let company = try #require(try await client.companies().first)
        let before = try await client.wsClientHistory(companyId: company.id, id: "lumen").contact
        #expect(before.allSatisfy { !$0.isOurs })
        var log = ContactLog(kind: .call)
        (log.words, log.contactId, log.minutes) = ("Said yes", "c1", 5)
        try await client.logContact(log, companyId: company.id, clientId: "lumen", dealId: "d1")

        let after = try await client.wsClientHistory(companyId: company.id, id: "lumen").contact
        let entry = try #require(after.first { $0.isOurs })
        #expect(after.count == before.count + 1 && entry.title == "Call" && !entry.isPlanned && entry.body == "Said yes")
        #expect(entry.detail.hasSuffix("5 min · Sam with Dana Ellis"))
        #expect(after.filter { !$0.isPlanned }.first?.id == entry.id)
        #expect(try await client.wsDealHistory(id: "d1").contact.contains { $0.id == entry.id })

        try await client.removeContactLog(entry.id, companyId: company.id, clientId: "lumen")
        #expect(try await client.wsClientHistory(companyId: company.id, id: "lumen").contact == before)
    }
}
