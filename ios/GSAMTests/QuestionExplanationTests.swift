import Foundation
import Testing
@testable import GSAM

/// The agent's numbered explanation, read into labelled points (TestFlight ticket, 18 Dec 2026).
@Suite struct QuestionExplanationTests {
    static let ticket = "1. Problem now: ideas are spread across four places. 2. Change: one register in GSAM. 3. Cost and risk: about two hours; low risk. 4. Yes: one list. 5. My recommendation: yes."

    static func question(help: String?, options: [AgentQuestionSet.Question.Option]) -> AgentQuestionSet.Question {
        AgentQuestionSet.Question(id: "q1", prompt: "Set up the register?", helpText: help, selectionMode: "single", options: options)
    }

    static let options: [AgentQuestionSet.Question.Option] = [
        .init(id: "yes", label: "Yes, set up the register"),
        .init(id: "no", label: "No, keep things as they are"),
        .init(id: "later", label: "Not yet"),
        .init(id: "decide", label: "You decide, Everest (Everest takes its recommendation)"),
    ]

    @Test func labelledItemsBecomeLabelledPoints() {
        let points = QuestionExplanation.points(Self.ticket)
        #expect(points.map(\.label) == ["Problem now", "Change", "Cost and risk", "Yes", "My recommendation"])
        #expect(points[0].text == "Ideas are spread across four places.")
        #expect(points[2].text == "About two hours; low risk.")
        #expect(QuestionExplanation.symbol(for: "Problem now") == "exclamationmark.triangle")
        #expect(QuestionExplanation.symbol(for: "My recommendation") == "hand.thumbsup")
    }

    @Test func itemsOnTheirOwnLinesWithALeadIn() {
        let points = QuestionExplanation.points("Two things to weigh.\n1) It is quicker.\n2) It costs less, about 5. a month.")
        #expect(points == [
            ExplanationPoint(text: "Two things to weigh."),
            ExplanationPoint(text: "It is quicker."),
            ExplanationPoint(text: "It costs less, about 5. a month."),
        ])
    }

    @Test func unlabelledProseStaysParagraphs() {
        #expect(QuestionExplanation.points("We ship on Friday. Version 2. is ready.") == [ExplanationPoint(text: "We ship on Friday. Version 2. is ready.")])
        #expect(QuestionExplanation.points("First paragraph.\n\nSecond one.").map(\.text) == ["First paragraph.", "Second one."])
        // A long sentence with a colon is not a label.
        #expect(QuestionExplanation.points("The plan we agreed last week with the client: ship it.").first?.label == nil)
    }

    /// Markdown is laid out, not printed (APP-76): code and long ids wait under Technical details.
    /// What a task's own page explains and lays out.
    @Test func aTaskIsExplainedFromItsOwnWords() {
        let table = "## Photos\n\n| Folder | Size |\n|---|---|\n| Events | **40 GB** |\n\n```\nmake tidy\n```\n\nDone when:\n- It is under 10 GB."
        #expect(ExplainDecision.input(task: "Keep **fewer** photos", text: table) == "Task: Keep fewer photos\nDetails: Photos Folder | Size Events | 40 GB Done when: It is under 10 GB.")
        #expect(ExplainDecision.Subject.task(table).labels.last == "Done when:")
        #expect(ExplainDecision.Subject.task("This task closes by itself when the number is back.").labels.count == 3)
        // The model makes up an end, so a task that names none shows none.
        let made = DecisionExplanation(asked: "This task is about old photos.", ifYes: "It matters because the folder is slow.", watchOut: "Someone notices.")
        let lines = ExplainDecision.lines(made, of: .task("The folder is full of photos. Please sort them."))
        #expect(lines.map(\.label) == ["What it is about:", "Why it matters:"])
        #expect(lines.map(\.text) == ["Old photos.", "The folder is slow."])
        #expect(ExplainDecision.lines(DecisionExplanation(asked: "Old photos.", ifYes: "Not said."), of: .task("x")).count == 1)
    }

    @Test func aPageOfMarkdownKeepsItsCodeApart() throws {
        let id = "agent:00000000-1111-2222-3333-444444444444:instructions"
        let page = try #require(QuestionExplanation.page("## Change\n\n**Target:** `\(id)` (the rules), part 2.\n\n```diff\n--- a\n+++ b\n```\n\n- One line\n- No cost"))
        #expect(page.reading == [.heading(level: 2, text: "Change"), .paragraph("**Target:** the rules, part 2."),
                                 .list([.init(level: 0, number: nil, text: "One line"), .init(level: 0, number: nil, text: "No cost")])])
        #expect(page.technical == [.code(language: "diff", text: "--- a\n+++ b"), .paragraph("the rules: `\(id)`")])
        #expect(page.gist == "**Target:** the rules, part 2.")
        #expect(QuestionExplanation.page("Two reasons:\n- Quicker\n- Cheaper")?.technical.isEmpty == true)
        // These still read as points.
        for text in [nil, "", Self.ticket, "First paragraph.\n\nSecond **one**.", "1. One\n2. Two"] { #expect(QuestionExplanation.page(text) == nil) }
        #expect(QuestionExplanation.points("1. **Cost:** low. 2. **Recommendation**: yes") == [
            ExplanationPoint(label: "Cost", text: "Low."), ExplanationPoint(label: "Recommendation", text: "Yes"),
        ])
        // Explain reads the words, not the code, and keeps to the model's room.
        #expect(ExplainDecision.input(ask: "Add the **rule**?", why: "## Change\n\nOne line.\n\n```diff\n+ x\n```\n\nNo cost.") == "Asked: Add the rule?\nWhy: Change One line. No cost.")
        #expect(ExplainDecision.input(ask: "Add it?", why: "One two three four", wordCap: 6) == "Asked: Add it?\nWhy: One two…")
        #expect(String(RichText.words("**Ship** `one`, see [the plan](https://example.com)").characters) == "Ship one, see the plan")
    }

    @Test func emptyInputHasNoPoints() {
        #expect(QuestionExplanation.points(nil).isEmpty)
        #expect(QuestionExplanation.points("  \n ").isEmpty)
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: nil, options: Self.options)) == nil)
    }

    @Test func spotsTheRecommendedOption() {
        #expect(QuestionExplanation.recommendation(QuestionExplanation.points(Self.ticket)) == "Yes")
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: Self.ticket, options: Self.options)) == "yes")
        // Unnumbered prose and a multi-word pick.
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: "Hard call.\nRecommended: you decide, Everest.", options: Self.options)) == "decide")
        // "no" is not "Not yet".
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: "My recommendation: no.", options: Self.options)) == "no")
        // A pick that matches nothing, or two options alike, marks nothing.
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: "My recommendation: wait", options: Self.options)) == nil)
        let twins: [AgentQuestionSet.Question.Option] = [.init(id: "a", label: "Yes, now"), .init(id: "b", label: "Yes, later")]
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: "My recommendation: yes", options: twins)) == nil)
        // The server's flag wins over the prose.
        var flagged = Self.options
        flagged[2].recommended = true
        #expect(QuestionExplanation.recommendedOptionId(Self.question(help: Self.ticket, options: flagged)) == "later")
    }

    /// One long block reads as short paragraphs with the question on its own; a closed card shows the question.
    @Test func aLongQuestionComesInParts() {
        func parts(_ text: String) -> [String] { LongAsk.parts(text).map { ($0.asks ? "? " : "") + $0.text } }
        let long = "I tried both headers this week. Version 2.1 is easier to read in daylight. The other one fits the dark theme. Four people looked at them on Tuesday. Two liked each. Which header should I ship to the board? The old one stays until you choose."
        #expect(parts(long) == [
            "I tried both headers this week. Version 2.1 is easier to read in daylight.",
            "The other one fits the dark theme. Four people looked at them on Tuesday.",
            "Two liked each.", "? Which header should I ship to the board?", "The old one stays until you choose.",
        ])
        #expect(LongAsk.short(long) == "Which header should I ship to the board?")
        // Short enough to read at once.
        #expect(parts("The deck is ready. May I send it?") == ["? The deck is ready. May I send it?"])
        #expect(LongAsk.short("The deck is ready. May I send it?") == "The deck is ready. May I send it?")
        // No question in it: the words as they are.
        let told = String(repeating: "The team checks each page by hand. ", count: 7).trimmingCharacters(in: .whitespaces)
        #expect(LongAsk.short(told) == told)
        #expect(LongAsk.parts(told).count == 4)
        #expect(LongAsk.parts(told).filter(\.asks).isEmpty)
        // Lines stay apart, and bold over two parts keeps the text whole.
        #expect(parts("One thing.\nAnother thing.\n" + told).prefix(2) == ["One thing.", "Another thing."])
        #expect(parts("**" + told + "**").count == 1)
    }

    /// A long message: one sentence from the phone, then the question in its own words.
    @Test func aMessageKeepsItsOwnQuestion() {
        func ask(_ text: String) -> String? { ExplainDecision.question(in: text) }
        #expect(ask("The form fails.\n\n## Why did it fail?\n\nI suggest option 1. Which one do you want?") == "I suggest option 1. Which one do you want?")
        #expect(ask("All done. Can you ask Priya whether I may change **it** this week? I will wait.") == "Can you ask Priya whether I may change it this week?")
        #expect(ask("Please send me the photos before Friday at noon.") == "Please send me the photos before Friday at noon.")
        #expect(ask("So what happened? It ran. It passed. It went out. Nobody noticed.") == nil)
        #expect(ask("| Ready? |\n\n```\nok?\n```\n\nAll is well.") == nil)
        #expect(ask("") == nil)
        #expect(ask("May I send the offer to Harbour on Monday? Let me know before Friday at noon, please.") == "May I send the offer to Harbour on Monday?")

        let short = DecisionExplanation(asked: "The booking form fails.")
        let lines = ExplainDecision.lines(short, of: .message("It fails. Should we ship the fix before Monday morning?", from: "Everest"))
        #expect(lines.map(\.label) == ["In short:", "Everest asks:"])
        #expect(lines.last?.text == "\u{201C}Should we ship the fix before Monday morning?\u{201D}")
        #expect(ExplainDecision.lines(short, of: .message("It fails.", from: nil)).count == 1)
        #expect(ExplainDecision.lines(nil, of: .message("Is it on?", from: nil)).isEmpty)
        #expect(ExplainDecision.input(message: "**Done.**\n```\nx\n```\nAll four.", wordCap: 3) == "Message: Done. All\u{2026}")
    }
}
