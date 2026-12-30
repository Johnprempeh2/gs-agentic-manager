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

    /// Skipping sends nothing, so the end must not say all clear.
    @Test func whatWasOnlySkippedStillWaits() throws {
        let cards = try Self.cards(["a", "b", "c"])
        func ids(_ list: [CompanyDecision]) -> [String] { list.map(\.card.id) }
        var deck = TriageDeck(cards)
        #expect(ids(deck.top) == ["a", "b"] && !deck.canGoBack)

        deck.pass(cards[0].id)
        deck.decide(cards[1].id)
        // It is still on top while it flies off.
        #expect(ids(deck.top) == ["b", "c"])
        deck.pass(cards[1].id)
        #expect(ids(deck.top) == ["c"])

        // Back to the skipped one, then on: the decided one does not come round again.
        deck.goBack()
        #expect(ids(deck.top) == ["a", "c"] && !deck.canGoBack)
        deck.pass(cards[0].id)
        #expect(deck.current?.card.id == "c")
        deck.pass(cards[2].id)
        #expect(deck.current == nil)

        // One came in meanwhile. The decided one may still be listed until the server catches up.
        let new = try Self.cards(["d"])
        #expect(ids(deck.waiting(now: cards + new)) == ["a", "c", "d"])
        deck.again(deck.waiting(now: cards + new))
        #expect(deck.index == 1 && deck.cards.count == 4 && deck.current?.card.id == "a")
        for card in [cards[0], cards[2], new[0]] { deck.decide(card.id); deck.pass(card.id) }
        #expect(deck.current == nil && deck.waiting(now: []).isEmpty)
    }

    @Test func aFailedOrUndoneDecisionComesBack() throws {
        let cards = try Self.cards(["a", "b", "c"])
        var deck = TriageDeck(cards)
        deck.decide(cards[0].id)
        deck.pass(cards[0].id)
        deck.pass(cards[1].id)
        // Undo "a": the skipped one after it comes round again.
        deck.show(cards[0].id)
        #expect(deck.current?.card.id == "a" && !deck.canGoBack)
        deck.decide(cards[0].id)
        deck.pass(cards[0].id)
        #expect(deck.current?.card.id == "b")
        // The send failed: it goes to the end, and "b" stays on top.
        deck.putBack(cards[0])
        #expect(deck.current?.card.id == "b" && deck.cards.map(\.card.id) == ["b", "c", "a"])

        // Not now pauses the task, unless it was undone or never arrived.
        deck.decide(cards[1].id, pauses: true)
        #expect(deck.paused == [cards[1].id])
        deck.show(cards[1].id)
        #expect(deck.paused.isEmpty)
        deck.decide(cards[1].id, pauses: true)
        deck.putBack(cards[1])
        #expect(deck.paused.isEmpty)

        // Offline, a send can fail before the card has left the top.
        deck.decide(cards[1].id)
        deck.putBack(cards[1])
        deck.pass(cards[1].id)
        for card in [cards[2], cards[0]] { deck.decide(card.id); deck.pass(card.id) }
        #expect(deck.waiting(now: []).map(\.card.id) == ["b"])
        // Or after the last card has gone: it is on top again.
        deck.putBack(cards[0])
        #expect(deck.current?.card.id == "a")
    }

    static func cards(_ ids: [String]) throws -> [CompanyDecision] {
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        let feed = DecisionsTests.feed(ids.map { DecisionsTests.card(id: $0, severity: "low", at: "2026-12-15T10:00:00.000Z", actions: "[\(DecisionsTests.approve)]") })
        return try GSAMClient.decoder.decode(DecisionsFeed.self, from: Data(feed.utf8)).cards.map { CompanyDecision(company: company, card: $0, agents: []) }
    }
}
