import Foundation
import Testing
@testable import GSAM

@Suite struct YourDayTests {
    @Test func linesPutFocusAndLateWorkFirstAndOpenTheirScreens() throws {
        let json = #"""
        {"dueToday":{"count":2,"items":[{"id":"a","identifier":"GRE-1","title":"Late one","dueDate":"2026-12-10"},{"id":"b","identifier":null,"title":"Today one","dueDate":"2026-12-16"}]},
         "finished":{"count":1,"items":[{"id":"c","identifier":"GRE-3","title":"Done one","dueDate":null}]},
         "stuck":{"count":0,"items":[]},
         "deals":{"won":1,"lost":0,"items":[{"id":"d","pipelineId":"p","title":"Big deal","outcome":"won"}]},
         "handoff":{"focus":{"text":"Ship it","by":"Claude Code"},"waiting":null}}
        """#
        let summary = try JSONDecoder().decode(MorningSummary.self, from: Data(json.utf8))
        let lines = YourDayModel.lines(for: summary, company: Company(id: "c1", name: "G", issuePrefix: "GRE"), today: "2026-12-16")
        #expect(lines.map(\.kind) == [.focus, .late, .due, .dealWon, .done])
        #expect(lines[1].href == "/GRE/issues/GRE-1")
        #expect(lines[2].href == "/GRE/issues/b")
        #expect(lines[3].href == "/GRE/pipelines/p/cases/d")
        #expect(lines[0].href == nil)
    }
}
