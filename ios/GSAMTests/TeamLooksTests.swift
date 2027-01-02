import SwiftUI
import Testing
@testable import GSAM

@MainActor
struct TeamLooksTests {
    private func row(_ id: Int, picture: String? = "/api/agent-avatars/gem-v2/gs-lime/refined.brilliant.face.rest.png", company: String = "c1") -> AgentRow {
        AgentRow(company: Company(id: company, name: "Fernway", issuePrefix: "FER"),
                 agent: Agent(id: "a\(id)", name: "Agent \(id)", title: nil, role: nil, status: "idle", reportsTo: nil, avatarUrl: picture), tasks: [], isLead: false)
    }

    @Test(arguments: [(true, true, 104), (true, false, 144), (false, false, 56), (false, true, 175)]) func nobodyLooksLikeAnother(newer: Bool, allColours: Bool, count: Int) {
        let team = (0 ..< count).map { row($0) }
        let looks = TeamLooks(style: nil, allColours: allColours).looks(for: team, newer: newer)
        #expect(looks.count == count)
        #expect(Set(looks.values.map { "\($0.palette) \($0.shape)" }).count == count)
        if !newer { #expect(looks.values.allSatisfy { !$0.isNew && GemLook.Style.first.contains($0.style) }) }
    }

    @Test func eighteenFacesGoRoundBeforeOneComesBackAndNobodySleeps() {
        let looks = TeamLooks().looks(for: (0 ..< 18).map { row($0) }, newer: true)
        #expect(Set(looks.values.map(\.front)).count == 18)
        #expect(!looks.values.contains { $0.front == .face(.sleepy) })
        #expect((0 ..< 200).allSatisfy { _ in GemLook.random(newer: true, not: GemLook(palette: "gs-lime")).front != .face(.sleepy) })
    }

    @Test func oneStyleIsForEverybodyAndASymbolAndAHatStay() {
        let team = [row(1), row(2, picture: "/api/agent-avatars/gem-v2/gs-tide/refined.oval.star.rest.png"), row(3, picture: "/api/agent-avatars/gem-v2/gs-tide/refined.oval.face.hardhat.rest.png")]
        let looks = TeamLooks(style: .marble).looks(for: team, newer: true)
        #expect(looks.values.allSatisfy { $0.style == .marble })
        #expect(looks["a2"]?.front == .symbol("star"))
        #expect(looks["a3"]?.wears == .hardhat && looks["a1"]?.wears == nil)
        let same = TeamLooks(style: .opal, newFaces: false).looks(for: team, newer: true)
        #expect(same["a1"]?.front == .face(.smile))
    }

    @Test func hatsForEverybodyOrForNobody() {
        let team = (0 ..< 8).map { row($0) } + [row(8, picture: "/api/agent-avatars/gem-v2/gs-tide/refined.oval.face.crown.rest.png")]
        func worn(_ clothes: TeamLooks.Clothes, newer: Bool = true) -> [GemLook.Wear?] {
            let looks = TeamLooks(clothes: clothes).looks(for: team, newer: newer)
            return team.map { looks[$0.id]?.wears }
        }
        #expect(worn(.all(.party)).allSatisfy { $0 == .party })
        #expect(worn(.all(nil)).allSatisfy { $0 == nil })
        #expect(worn(.asNow).compactMap { $0 } == [.crown])
        #expect(Set(worn(.mixed).prefix(8).compactMap { $0 }).count == 8)
        // Only a hat: everybody keeps the gem and the face they have.
        let hats = TeamLooks(newGems: false, newFaces: false, clothes: .all(.party)).looks(for: team, newer: true)
        for row in team {
            var now = GemLook(picture: row.agent.avatarUrl)
            now?.wears = .party
            #expect(hats[row.id] == now)
        }
        // A server from before hats refuses them.
        #expect(worn(.all(.party), newer: false).allSatisfy { $0 == nil })
    }

    /// The Agents page opened from Search or a link has its own copy of the team. It kept the old looks.
    @Test func aNewLookShowsOnAPageOpenedFromALink() async throws {
        func agents(_ style: String) -> FakeTransport.Reply {
            .init(body: #"[{"id":"a1","name":"Ada","status":"idle","avatarUrl":"/api/agent-avatars/gem-v2/gs-lime/\#(style).brilliant.face.rest.png"}]"#)
        }
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", agents("refined"), agents("obsidian"))
        transport.on("GET /api/companies/c1/issues", json: "[]")
        var asked: Int { transport.sent.filter { $0.url?.path() == "/api/companies/c1/agents" }.count }
        let session = TaskThreadsTests.session(transport)
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        window.rootViewController = UIHostingController(rootView: NavigationStack { AppLinkView(link: .page(.agents), session: session, onSessionEnded: {}) })
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        await eventually { asked > 0 }
        // Another test may have told it too.
        let first = asked
        #expect(first > 0)
        // Told once a second: on a busy machine the first load is still under way, and takes the news with it.
        for _ in 0 ..< 60 where asked <= first {
            session.client.agentsStore.clear()
            NotificationRouter.shared.teamChanged += 1
            await eventually(.seconds(1)) { asked > first }
        }
        #expect(asked > first, "the page kept the looks it had")
    }

    @Test func aPhotoStaysAndOtherCompaniesStayOut() {
        let rows = [row(1), row(2, picture: "/api/assets/x/content"), row(3, picture: nil), row(4, company: "c2"), row(5, picture: "/api/agent-avatars/gem-v1/gs-lime/flat.brilliant.rest.png?size=512")]
        #expect(TeamLooks.team(rows, companyId: "c1").map(\.id) == ["a1", "a5"])
    }
}
