import Foundation
import Testing
@testable import GSAM

@Suite struct RichTextTests {
    typealias Block = RichText.Block
    typealias Item = RichText.ListItem

    /// A diff reads as what is added and what is removed, and no changed line is left out.
    @Test func machineTimesReadAsADayAndATime() throws {
        let date = try Date("2026-03-04T09:05:00Z", strategy: .iso8601)
        let time = date.formatted(.dateTime.day().month(.abbreviated).hour().minute().year())
        #expect(RichText.readableTimes("Sent 2026-03-04T09:05:00Z.") == "Sent \(time).")
        #expect(RichText.readableTimes("Sent 2026-03-04T10:05+01:00, read 2026-03-04T09:05:00.123Z") == "Sent \(time), read \(time)")
        // Code, links and things that only look like a time stay.
        for text in ["`2026-03-04T09:05:00Z`", "[log](/runs/2026-03-04T09:05:00Z)", "https://example.com/2026-03-04T09:05:00Z", "2026-03-04T09:05", "2026-13-44T99:05:00Z", "The plan: T-shirts"] {
            #expect(RichText.readableTimes(text) == text)
        }
        #expect(String(RichText.inline("**Done** 2026-03-04T09:05:00Z").characters) == "Done \(time)")
    }

    @Test func aDiffIsLinesAddedAndRemoved() throws {
        let text = "--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -3,3 +3,4 @@ How you read\n Keep this.\n-Old rule.\n+New rule.\n+- And a bullet.\n@@ -9 +10 @@\n--- not a file name"
        let change = try #require(CodeChange(language: "diff", text))
        #expect(change.lines.map(\.text) == ["AGENTS.md", "How you read", "Keep this.", "Old rule.", "New rule.", "- And a bullet.", "…", "-- not a file name"])
        #expect(change.lines.map(\.kind) == [.note, .note, .same, .removed, .added, .added, .note, .removed])
        #expect(change.summary == "2 lines added, 2 removed")
        #expect(change.isProse)
        #expect(CodeChange(language: "diff", "--- /dev/null\n+++ b/run.sh\n@@ -0,0 +1 @@\n+echo hi")?.lines.first?.text == "New file: run.sh")
        #expect(CodeChange(language: "diff", "--- a/run.sh\n+++ b/run.sh\n+echo hi")?.isProse == false)
        #expect(CodeChange(language: "diff", "diff --git a/run.sh b/run.sh\nindex 1a2b..3c4d 100644\n--- a/run.sh\n+++ b/run.sh\n+echo hi")?.lines.map(\.text) == ["run.sh", "echo hi"])
        #expect(CodeChange(language: "diff", "+One")?.summary == "1 line added")
        #expect(CodeChange(language: "swift", "+ 1") == nil)
        #expect(CodeChange(language: nil, "-one") == nil)
    }

    @Test func plainTextIsOneParagraph() {
        #expect(RichText.blocks("Good morning John.\nThree tasks finished.") == [.paragraph("Good morning John.\nThree tasks finished.")])
        #expect(RichText.blocks("") == [])
        // Odd input stays text: no space after #, a lone pipe, a hashtag.
        #expect(RichText.blocks("#hashtag | not a table") == [.paragraph("#hashtag | not a table")])
    }

    @Test func headingsUpToThreeLevels() {
        #expect(RichText.blocks("# One\n## Two\n### Three\n#### Four") == [
            .heading(level: 1, text: "One"), .heading(level: 2, text: "Two"),
            .heading(level: 3, text: "Three"), .heading(level: 3, text: "Four"),
        ])
    }

    @Test func bulletNumberedAndNestedLists() {
        #expect(RichText.blocks("- a\n* b\n  - inner\n+ c") == [.list([
            Item(level: 0, number: nil, text: "a"), Item(level: 0, number: nil, text: "b"),
            Item(level: 1, number: nil, text: "inner"), Item(level: 0, number: nil, text: "c"),
        ])])
        #expect(RichText.blocks("1. first\n2) second\n   carried on") == [.list([
            Item(level: 0, number: "1.", text: "first"), Item(level: 0, number: "2.", text: "second\ncarried on"),
        ])])
    }

    @Test func fencedCodeKeepsItsLinesAndLanguage() {
        #expect(RichText.blocks("Run:\n```bash\nls -la\n  # not a heading\n```\nDone") == [
            .paragraph("Run:"), .code(language: "bash", text: "ls -la\n  # not a heading"), .paragraph("Done"),
        ])
        // Still streaming: an open fence runs to the end.
        #expect(RichText.blocks("```\nlet a = 1") == [.code(language: nil, text: "let a = 1")])
    }

    @Test func pipeTablesWithAHeaderRow() {
        #expect(RichText.blocks("| A | B |\n|---|:-:|\n| 1 | 2 |\n| 3 |") == [
            .table(header: ["A", "B"], rows: [["1", "2"], ["3", ""]]),
        ])
    }

    @Test func quotesAndRules() {
        #expect(RichText.blocks("> one\n> two\n\n---") == [.quote("one\ntwo"), .rule])
    }

    @Test func aMixedReply() {
        let blocks = RichText.blocks(DemoExtra.richReply)
        #expect(blocks.first == .heading(level: 2, text: "Innovation Day deck, version 3"))
        #expect(blocks.contains { if case .table = $0 { true } else { false } })
        #expect(blocks.contains { if case .code(language: "bash", _) = $0 { true } else { false } })
        #expect(blocks.contains(.quote("Keep it under twenty minutes. Your note, Tuesday.")))
        #expect(blocks.filter { if case .list = $0 { true } else { false } }.count == 2)
    }

    @Test func inlineLinksTaskIdsAndBareAddresses() {
        let text = RichText.inline("See GRE-12 and https://x.test/a, or `https://code.test`.", issuePrefixes: ["GRE"])
        let links = text.runs.compactMap(\.link).map(\.absoluteString)
        #expect(links == ["/GRE/issues/GRE-12", "https://x.test/a"])
        #expect(String(text.characters) == "See GRE-12 and https://x.test/a, or https://code.test.")
        // A look a colleague shares in a chat.
        #expect(RichText.inline("My look: gsam://look?theme=teal.").runs.compactMap(\.link?.absoluteString) == ["gsam://look?theme=teal"])
    }
}
