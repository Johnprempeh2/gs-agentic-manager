import Foundation
import Testing
import UIKit
@testable import GSAM

@MainActor
struct TeamPictureTests {
    private func row(_ id: String, _ name: String, company: String = "c1", lead: Bool = false) -> AgentRow {
        AgentRow(company: Company(id: company, name: "Fernway", issuePrefix: "FER"), agent: Agent(id: id, name: name, title: "Writer", role: nil, status: "idle", reportsTo: nil), tasks: [], isLead: lead)
    }

    @Test func rowsAreEvenAndHoldEveryone() {
        #expect(TeamPicture.lines(0) == [])
        #expect(TeamPicture.lines(4) == [4])
        #expect(TeamPicture.lines(5) == [2, 3])
        #expect(TeamPicture.lines(11) == [3, 4, 4])
        for count in 1 ... 24 {
            let lines = TeamPicture.lines(count)
            #expect(lines.reduce(0, +) == count && lines.max()! - lines.min()! <= 1 && lines.max()! <= 6, "\(count): \(lines)")
        }
    }

    @Test func theLeadComesFirstAndOtherCompaniesStayOut() {
        let rows = [row("z", "zoe"), row("x", "Ann", company: "c2"), row("a", "Abe"), row("m", "Mica", lead: true)]
        #expect(TeamPicture.members(rows, companyId: "c1").map(\.name) == ["Mica", "Abe", "zoe"])
    }

    @Test func anExampleTeamSaysWhatEachWouldDo() {
        let picture = GSAMEnquiry.picture([.website, .crm], company: " Brook ")
        #expect(picture.company == "Brook" && picture.showsJobs)
        #expect(picture.members.map(\.name) == ["Lead", "Sales", "Website"])
        #expect(picture.members.allSatisfy { $0.job?.isEmpty == false && $0.picture.flatMap(GemLook.init(path:)) != nil })
        #expect(Set(GSAMEnquiry.Area.allCases.map(\.look.path) + [GSAMEnquiry.leadLook.path]).count == GSAMEnquiry.Area.allCases.count + 1)
    }

    /// One agent, a small team and one too large for the picture: always whole and always the same width.
    @Test(arguments: [1, 2, 9, 40]) func everyTeamFits(count: Int) throws {
        let members = (0 ..< count).map { TeamPicture.Member(id: "\($0)", name: "A rather long agent name \($0)", job: "Head of something long") }
        let image = try #require(TeamPictureCard.image(TeamPicture(company: "Fernway", members: members, dark: count == 2), images: [:])?.cgImage)
        #expect(image.width == 1170 && image.height >= 1464 && image.height < 2800, "\(count): \(image.width) by \(image.height)")
    }
}
