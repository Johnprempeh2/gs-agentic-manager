import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TriageTests {
    @Test func dragPastThresholdDecides() {
        #expect(TriageVerdict.forDrag(TriageVerdict.threshold) == .yes)
        #expect(TriageVerdict.forDrag(-TriageVerdict.threshold - 1) == .notNow)
        #expect(TriageVerdict.forDrag(TriageVerdict.threshold - 1) == nil)
        #expect(TriageVerdict.forDrag(0) == nil)
    }

    @Test func stepFollowsTheAction() throws {
        let decoder = GSAMClient.decoder
        func action(_ json: String) throws -> DecisionCardAction {
            try decoder.decode(DecisionCardAction.self, from: Data(json.utf8))
        }
        let approve = try action(DecisionsTests.approve)
        let reject = try action(DecisionsTests.reject)
        let link = try action(#"{"id":"open","label":"Open","description":"d","recommended":false,"disabledReason":null,"type":"link","requests":[],"href":"/GRE/issues/GRE-1","input":null}"#)
        #expect(TriageStep.for(approve) == .run(approve))
        #expect(TriageStep.for(reject) == .ask(reject))
        #expect(TriageStep.for(link) == .open("/GRE/issues/GRE-1"))
        #expect(TriageStep.for(nil) == .skip)
    }
}
