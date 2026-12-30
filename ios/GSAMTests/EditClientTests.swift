import Foundation
import Testing
@testable import GSAM

/// Changing a client and its people: only what changed is sent.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct EditClientTests {
    private let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))

    private static func organisation(_ fields: String) throws -> WSOrganisation {
        try GSAMClient.decoder.decode(WSOrganisation.self, from: Data(#"{"id":"o1","name":"Acme",\#(fields)}"#.utf8))
    }

    @Test func onlyWhatChangedIsSent() throws {
        let org = try Self.organisation(#""status":"prospect","phone":"020 7946 0000","industry":"Retail","domain":"acme.example""#)
        var draft = ClientDraft(org)
        #expect(draft.changes(from: org).isEmpty)
        draft.status = "client"
        draft.phone = "  "
        draft.name = " Acme "
        #expect(draft.changes(from: org) == ["status": .string("client"), "phone": .null])

        // Only a domain on file: a new address is its website, and clearing it clears the domain.
        draft = ClientDraft(org)
        draft.website = "acme.example/shop"
        #expect(draft.changes(from: org) == ["website": .string("acme.example/shop")])
        draft.website = ""
        #expect(draft.changes(from: org) == ["domain": .null])
    }

    @Test func aContactSendsOnlyItsChange() throws {
        let contact = try GSAMClient.decoder.decode(WSContact.self, from: Data(#"{"id":"p1","name":"Ellen","role":"Owner","email":"ellen@acme.example"}"#.utf8))
        var card = contact.draft
        #expect(contact.changes(to: card).isEmpty)
        card.phone = "07700 900123"
        card.role = ""
        #expect(contact.changes(to: card) == ["phone": .string("07700 900123"), "role": .null])
    }

    @Test func theChangeGoesToTheRightPlace() async throws {
        let transport = FakeTransport()
        transport.on("PATCH /api/companies/c1/organisations/o1", json: #"{"id":"o1","name":"Acme","status":"client"}"#)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport)
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        let link = WSLink(company: company, item: try Self.organisation(#""status":"prospect""#))
        #expect(try await client.updateOrganisation(link, ["status": .string("client"), "phone": .null]).status == "client")
        let body = try #require(try JSONSerialization.jsonObject(with: transport.sent.first?.httpBody ?? Data()) as? [String: Any])
        #expect(body["status"] as? String == "client" && body["phone"] is NSNull && body.count == 2)
    }

    /// In the sample company a prospect becomes a client, and its contact gets a new number.
    @Test func theSampleCompanyKeepsAnEdit() async throws {
        let company = try #require(try await sample.companies().first)
        let page = try await sample.wsOrganisationPage(companyId: company.id, status: "prospect", search: "", limit: 50)
        let link = WSLink(company: company, item: try #require(page.items.first))
        _ = try await sample.updateOrganisation(link, ["status": .string("client"), "phone": .string("020 7946 0999")])
        var detail = try await sample.wsOrganisation(companyId: company.id, id: link.item.id)
        #expect(detail.organisation.status == "client" && detail.organisation.phone == "020 7946 0999")
        #expect(detail.organisation.name == link.item.name)

        let person = try #require(detail.contacts.first)
        _ = try await sample.updateContact(person.id, at: .client(link), ["phone": .string("07700 900123")])
        detail = try await sample.wsOrganisation(companyId: company.id, id: link.item.id)
        #expect(detail.contacts.first?.phone == "07700 900123" && detail.contacts.first?.name == person.name)
        #expect(try await sample.wsOrganisationPage(companyId: company.id, status: "client", search: "", limit: 50).items.contains { $0.id == link.item.id })
    }
}
