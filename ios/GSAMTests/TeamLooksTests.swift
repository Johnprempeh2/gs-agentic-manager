import Foundation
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

    @Test func aPhotoStaysAndOtherCompaniesStayOut() {
        let rows = [row(1), row(2, picture: "/api/assets/x/content"), row(3, picture: nil), row(4, company: "c2"), row(5, picture: "/api/agent-avatars/gem-v1/gs-lime/flat.brilliant.rest.png?size=512")]
        #expect(TeamLooks.team(rows, companyId: "c1").map(\.id) == ["a1", "a5"])
    }
}
