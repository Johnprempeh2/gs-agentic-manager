import Foundation
import Testing
@testable import GSAM

@Suite struct DecisionAlertsTests {
    static func card(_ id: String, desk: Bool = false, input: Bool = false, severity: String = "high") throws -> DecisionCard {
        let json = """
        {"id":"\(id)","kind":"approval","task":null,"title":"Ship \(id)","decision":"Approve it.","why":{"text":"x","waitingSince":null},
         "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. Checks passed.","actionId":"approve"},
         "questions":[],"reason":"r","waiting":{"id":"ag1","name":"Everest"},"nextStep":"n","severity":"\(severity)",
         "activityAt":"2026-12-15T10:00:00.000Z","atDesk":\(desk ? #"{"command":"gh auth login"}"# : "null"),
         "actions":[{"id":"approve","label":"Approve","description":"d","recommended":true,"disabledReason":null,"type":"request",
           "requests":[{"method":"POST","path":"/approvals/a/approve","body":{}}],"href":null,
           "input":\(input ? #"{"field":"note","type":"text","label":"Why","required":true,"options":null}"# : "null")}]}
        """
        return try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    @Test func firstCheckOnlyRemembers() throws {
        #expect(DecisionAlerts.newCards([try Self.card("a")], seen: nil).isEmpty)
    }

    @Test func alertsOnlyNewPhoneCards() throws {
        let cards = [try Self.card("a"), try Self.card("b"), try Self.card("c", desk: true)]
        #expect(DecisionAlerts.newCards(cards, seen: ["a"]).map(\.id) == ["b"])
    }

    @Test func approveButtonOnlyWhenOneTapCanDecide() throws {
        let tap = DecisionAlerts.content(for: try Self.card("a"), company: nil)
        #expect(tap.categoryIdentifier == "\(DecisionAlerts.category):Approve")
        #expect(tap.body == "Approve it.\nEverest: Approve. Checks passed.")
        #expect(tap.interruptionLevel == .timeSensitive)
        let needsInput = DecisionAlerts.content(for: try Self.card("b", input: true, severity: "low"), company: nil)
        #expect(needsInput.categoryIdentifier.isEmpty)
        #expect(needsInput.interruptionLevel == .active)
    }
}

@Suite struct RemotePushTests {
    @Test func tokenIsLowercaseHex() {
        #expect(RemotePush.hex(Data([0x0a, 0xff, 0x00])) == "0aff00")
    }

    @Test func webLinksOpenTheMatchingScreen() {
        #expect(RemotePush.deepLink(forWebPath: "/GRE/inbox/mine").absoluteString == "gsam://inbox")
        // A single task or deal opens that screen, through gsam://open.
        #expect(DeepLink(url: RemotePush.deepLink(forWebPath: "/GRE/issues/GRE-12")) == .open("/GRE/issues/GRE-12"))
        #expect(RemotePush.deepLink(forWebPath: "/GRE/issues").absoluteString == "gsam://tasks")
        #expect(RemotePush.deepLink(forWebPath: "/GRE/decisions").absoluteString == "gsam://decisions")
        #expect(DeepLink(url: RemotePush.deepLink(forWebPath: "/GRE/pipelines/p1/cases/c1")) == .open("/GRE/pipelines/p1/cases/c1"))
        #expect(RemotePush.deepLink(forWebPath: "/GRE/today").absoluteString == "gsam://today")
    }
}
