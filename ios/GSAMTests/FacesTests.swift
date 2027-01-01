import Foundation
import Testing
@testable import GSAM

/// Rows that only know who it is show that person's or agent's picture.
@MainActor
struct FacesTests {
    @Test func aPictureIsKeptAndForgotten() {
        let faces = Faces()
        faces.keep([("ben", "Ben", "/api/assets/1/content"), ("ama", nil, nil), ("eve", "Eve", "https://elsewhere.example/me.png")])
        #expect(faces.path("ben") == "/api/assets/1/content")
        // Another server's picture is never fetched.
        #expect(faces.path("ama") == nil && faces.path("eve") == nil && faces.path(nil) == nil)
        // A list without Ben says nothing about him; one without his picture does.
        faces.keep([("ama", "Ama", "/api/assets/2/content")])
        #expect(faces.path("ben") != nil && faces.path("ama") != nil)
        faces.keep([("ben", "Ben", nil)])
        #expect(faces.path("ben") == nil && faces.name("ben") == "Ben")
    }

    @Test func readingTheCompanyFillsThem() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        _ = try await client.people(companyId: "harbour", except: nil)
        let agents = try await client.agents(companyId: "harbour")
        #expect(Faces.shared.path("priya").flatMap(GemLook.init(path:))?.shape == .heart)
        #expect(!agents.isEmpty && agents.allSatisfy { Faces.shared.path($0.id) != nil })
    }

    @Test func aDirectChatKnowsTheOtherPerson() throws {
        let chat = try JSONDecoder().decode(TeamChatSummary.self, from: Data(#"{"id":"t","kind":"direct","title":"","members":[{"type":"user","id":"me","name":"Me"},{"type":"user","id":"ben","name":"Ben"}],"unreadCount":0,"muted":false}"#.utf8))
        let company = Company(id: "c", name: "C", issuePrefix: "C")
        #expect(ConversationsModel.row(for: chat, company: company, me: "me").personId == "ben")
    }

    /// A group is pictured by who else is in it, its agents in front.
    @Test func aGroupShowsTheOthers() throws {
        let chat = try JSONDecoder().decode(TeamChatSummary.self, from: Data(#"{"id":"t","kind":"group","title":"Ops","members":[{"type":"user","id":"me","name":"Me"},{"type":"user","id":"ben","name":"Ben"},{"type":"agent","id":"ada","name":"Ada"}],"unreadCount":0,"muted":false}"#.utf8))
        let row = ConversationsModel.row(for: chat, company: Company(id: "c", name: "C", issuePrefix: "C"), me: "me")
        #expect(row.faces == ["ada", "ben"] && row.personId == nil)
    }
}
