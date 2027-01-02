import Foundation
import SwiftUI
import Testing
@testable import GSAM

@Suite struct ChatRunTests {
    private let noon = Date(timeIntervalSince1970: 1_765_886_400)

    private func message(_ id: String, fromMe: Bool = false, author: String? = "Everest", at offset: TimeInterval = 0) -> ChatModel.Message {
        ChatModel.Message(id: id, body: id, createdAt: noon.addingTimeInterval(offset), fromMe: fromMe, author: fromMe ? nil : author)
    }

    @Test func aRunIsOneSenderInARow() {
        let first = message("a"), second = message("b", at: 60), mine = message("c", fromMe: true, at: 120)
        #expect(ChatRun.starts(first, after: nil))
        #expect(!ChatRun.starts(second, after: first))
        #expect(!ChatRun.ends(first, before: second))
        #expect(ChatRun.ends(second, before: mine))
        #expect(ChatRun.starts(mine, after: second))
        #expect(ChatRun.ends(mine, before: nil))
    }

    @Test func anotherAgentStartsANewRun() {
        let everest = message("a"), mason = message("b", author: "Mason", at: 60)
        #expect(ChatRun.starts(mason, after: everest))
        #expect(ChatRun.ends(everest, before: mason))
    }

    @Test func aNewDayStartsANewRun() {
        let today = message("a"), tomorrow = message("b", at: 86_400)
        #expect(ChatRun.starts(tomorrow, after: today))
        #expect(ChatRun.ends(today, before: tomorrow))
    }

    @Test func onlyTheLastOfYourBubblesHasTheTail() {
        let first = MessageBubble.corners(fromMe: true, startsRun: true, endsRun: false)
        let middle = MessageBubble.corners(fromMe: true, startsRun: false, endsRun: false)
        let single = MessageBubble.corners(fromMe: true, startsRun: true, endsRun: true)
        #expect(first.topTrailing == 18)
        #expect(middle.topTrailing == 6)
        #expect(single.topTrailing == 18 && single.bottomTrailing == 6)
        #expect(first.topLeading == 18 && first.bottomLeading == 18)
    }

    @Test func theirTailIsUnderTheirNameAndTheRunEndsRound() {
        let first = MessageBubble.corners(fromMe: false, startsRun: true, endsRun: false)
        let last = MessageBubble.corners(fromMe: false, startsRun: false, endsRun: true)
        #expect(first.topLeading == 6 && first.bottomLeading == 6)
        #expect(last.bottomLeading == 18)
        #expect(first.topTrailing == 18 && first.bottomTrailing == 18)
    }

    @Test func thePillShowsOnlyForAReplyWhileScrolledUp() {
        let reply = message("a"), mine = message("b", fromMe: true)
        #expect(ChatRun.showsNewReplyPill(isAtBottom: false, newest: reply))
        #expect(!ChatRun.showsNewReplyPill(isAtBottom: true, newest: reply))
        #expect(!ChatRun.showsNewReplyPill(isAtBottom: false, newest: mine))
        #expect(!ChatRun.showsNewReplyPill(isAtBottom: false, newest: nil))
    }

    @Test func aBubbleTakesAboutFourFifthsOfTheChat() {
        // iPhone 16 Pro width: 361pt of room after the side margins.
        #expect(ChatLayout.bubbleMaxWidth(in: 393) == (393 - 32) * 0.8)
        // A wide screen keeps a comfortable line length.
        #expect(ChatLayout.bubbleMaxWidth(in: 1024) == 520)
        // Before the first layout there is no width yet, so no cap.
        #expect(ChatLayout.bubbleMaxWidth(in: 0) == .infinity)
    }

    @Test func everyMessageStandsClearAndANewSenderMoreSo() {
        // More than the 10pt between two paragraphs of one message, or a run reads as one clump.
        #expect(ChatLayout.gapAbove(startsRun: true, startsDay: false) == 22)
        #expect(ChatLayout.gapAbove(startsRun: false, startsDay: false) == 12)
        // The day pill already gives the first message of a day its space.
        #expect(ChatLayout.gapAbove(startsRun: true, startsDay: true) == 0)
    }

    @Test func aLongReplyFoldsToTwelveLines() {
        let line: CGFloat = 24
        // A few paragraphs, or just past twelve lines: shown whole.
        #expect(!ChatLayout.folds(height: line * 6, lineHeight: line))
        #expect(!ChatLayout.folds(height: line * 14, lineHeight: line))
        // A wall of prose folds to its first twelve lines.
        #expect(ChatLayout.folds(height: line * 14 + 1, lineHeight: line))
        #expect(ChatLayout.foldedHeight(lineHeight: line) == line * 12)
        // Not measured yet: never folds.
        #expect(!ChatLayout.folds(height: 0, lineHeight: line))
        #expect(!ChatLayout.folds(height: 500, lineHeight: 0))
        // Bigger text has bigger lines, so the same reply folds at the same line count.
        #expect(!ChatLayout.folds(height: line * 14, lineHeight: line * 2) && ChatLayout.folds(height: line * 30, lineHeight: line * 2))
    }

    @Test func theTimeSitsOnTheLastLineOnlyAfterWords() {
        #expect(RichText.endsInText(RichText.blocks("Done.\n\n- one\n- two")))
        #expect(RichText.endsInText(RichText.blocks("## Heading")))
        #expect(!RichText.endsInText(RichText.blocks("Run this:\n```\nls\n```")))
        #expect(!RichText.endsInText(RichText.blocks("| a | b |\n|---|---|\n| 1 | 2 |")))
        #expect(!RichText.endsInText([]))
    }

    @Test func seenJoinsTheLastTimeOnOneQuietLine() {
        #expect(ChatLayout.footer(time: "15:27", seen: "Seen 15:28") == "15:27 · Seen 15:28")
        #expect(ChatLayout.footer(time: "15:27", seen: nil) == "15:27")
    }
}
