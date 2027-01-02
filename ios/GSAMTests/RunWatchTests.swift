import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct RunWatchTests {
    let transport = FakeTransport()

    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    func decode(_ json: String) throws -> [RunEvent] {
        try GSAMClient.decoder.decode([RunEvent].self, from: Data(json.utf8))
    }

    /// A run-log row; `prp` wraps the payload in the native PRP envelope.
    static func row(_ seq: Int, _ type: String, prp: String? = nil, payload: String = "null", level: String = "info", message: String? = nil) -> String {
        let body = prp.map { #"{"prpEvent":{"schema":"paperclip.prp.event.v1","schemaVersion":1,"runId":"r1","eventType":"\#(type)","payload":\#($0)}}"# } ?? payload
        let text = message.map { "\"\($0)\"" } ?? "null"
        return #"{"id":\#(seq),"companyId":"c1","runId":"r1","agentId":"ag1","seq":\#(seq),"eventType":"\#(type)","stream":"system","level":"\#(level)","color":null,"message":\#(text),"payload":\#(body),"createdAt":"2026-12-18T10:00:0\#(seq % 10).000Z"}"#
    }

    static func run(_ status: String, runtimeMode: String = "native") -> String {
        let finished = status == "running" ? "null" : #""2026-12-18T10:04:12.000Z""#
        return #"{"id":"r1","companyId":"c1","agentId":"ag1","status":"\#(status)","startedAt":"2026-12-18T10:00:00.000Z","finishedAt":\#(finished),"createdAt":"2026-12-18T10:00:00.000Z","error":null,"contextSnapshot":{"issueId":"i1"},"currentStatusMessage":"Editing the plan","currentToolName":"Edit","runtimeMode":"\#(runtimeMode)","logBytes":null}"#
    }

    // MARK: Decoding each event type

    @Test func decodesEachEventTypeAndKeepsUnknownOnesAsGenericRows() throws {
        let events = try decode("[" + [
            Self.row(1, "lifecycle", message: "run started"),
            Self.row(2, "item.delta", prp: #"{"item":{"id":"m1","type":"agent_message","text":"Hello "}}"#),
            Self.row(3, "item.delta", prp: #"{"item":{"id":"m1","type":"agent_message","text":"John"}}"#),
            Self.row(4, "item.started", prp: #"{"item":{"id":"t1","type":"tool_use","name":"Read","input":{"file_path":"/a/b/c/d.md"}}}"#),
            Self.row(5, "item.completed", prp: #"{"item":{"id":"t1","type":"tool_result","tool_use_id":"t1","result":"file text"}}"#),
            Self.row(6, "tool.execution.completed", prp: #"{"schema":"paperclip.tool.execution.v1","executionId":"e1","transport":"process","name":"pnpm test","status":"failed","output":"1 failed"}"#),
            Self.row(7, "error", level: "error", message: "Adapter crashed"),
            Self.row(8, "assistant", payload: #"{"content":"From a plain adapter"}"#),
            Self.row(9, "tool_call", payload: #"{"toolName":"Bash"}"#),
            Self.row(10, "research.started", prp: #"{"schema":"paperclip.research.v1","researchId":"r","query":"benchmarks","status":"running"}"#),
            Self.row(11, "run.result.accepted", prp: #"{"schema":"paperclip.run_result.v1","summary":"Plan drafted"}"#),
            Self.row(12, "usage.reported", prp: #"{"runDeltaAvailable":true}"#),
            Self.row(13, "run.startup.step", payload: #"{"step":"stage.sync","durationMs":3,"outcome":"ok"}"#),
            Self.row(14, "something.new", message: "A future event"),
        ].joined(separator: ",") + "]")
        #expect(events.count == 14)
        #expect(events[0].createdAt == ISO8601.parse("2026-12-18T10:00:01.000Z"))

        var timeline = RunTimeline()
        timeline.apply(events)
        let kinds = timeline.items.map(\.kind)
        #expect(kinds == [
            .status("Started"),
            .text("Hello John"),
            .tool(.init(name: "Read", input: .object(["file_path": .string("/a/b/c/d.md")]), output: "file text", done: true)),
            .tool(.init(name: "Bash", input: .object(["command": .string("pnpm test")]), output: "1 failed", failed: true, done: true)),
            .error("Adapter crashed"),
            .text("From a plain adapter"),
            .tool(.init(name: "Bash", done: true)),
            .tool(.init(name: "Research", input: .object(["summary": .string("benchmarks")]), done: false)),
            .status("Plan drafted"),
            .other(type: "something.new", message: "A future event"),
        ])
    }

    /// What the server writes for itself reads as a sentence, or stays away.
    @Test func theServersNotesReadAsSentences() throws {
        let told: [(String, String?)] = [
            ("run started", "Started"), ("run succeeded", "Finished"), ("run timed_out", "Ran out of time"),
            ("adapter invocation", nil), ("prestart 1240ms: workspace_scope 300, secrets 12", nil), ("run scratch cleaned", nil),
            ("stopped 2 leftover processes the run started", nil),
            ("Bounded retry exhausted after 3 scheduled attempts; no further automatic retry will be queued", "Tried enough times. It does not try again by itself."),
            ("Reused existing continuation retry 1/2", "Tries again soon (try 1 of 2)"),
            ("Run ended without an issue comment; queued one follow-up wake to require a comment", "Ended without a report, so it is asked for one"),
            ("Run ended without an issue comment after one retry; no further comment wake will be queued", "Ended without a report"),
            ("Deferred: workspace busy. Retry 2 scheduled; the run waits for the workspace to free.", "Waits until its place to work is free"),
            ("Deferred: workspace busy. No retry could be scheduled; releasing the issue for other runs.", "Could not start, because its place to work is in use"),
            // Not in the list: only the code and the ids go.
            ("waits for the shared plan", "Waits for the shared plan"),
        ]
        for (note, words) in told { #expect(RunWords.note(note) == words, "\(note)") }
        let again = try #require(RunWords.note("Scheduled bounded retry 1/3 for 2027-01-02T15:40:00.000Z"))
        #expect(again.hasPrefix("Tries again on ") && again.hasSuffix(" (try 1 of 3)"))
        #expect(!again.contains("2027-01-02T") && !again.contains("Z"))
        #expect(RunWords.kind("review_handoff.created") == "Review handoff created")

        // Both sides say that it ended: once is enough.
        var timeline = RunTimeline()
        timeline.apply(try decode("[" + [
            Self.row(1, "run.terminal", prp: #"{"runTerminalState":"succeeded"}"#), Self.row(2, "adapter.invoke", message: "adapter invocation"),
            Self.row(3, "lifecycle", message: "run succeeded"),
        ].joined(separator: ",") + "]"))
        #expect(timeline.items.map(\.kind) == [.status("Finished")])
    }

    @Test func completedMessageReplacesItsStreamedDeltas() throws {
        var timeline = RunTimeline()
        timeline.apply(try decode("[" + [
            Self.row(1, "item.delta", prp: #"{"item":{"id":"m1","type":"agent_message","text":"Half"}}"#),
            Self.row(2, "item.completed", prp: #"{"item":{"id":"m1","type":"agent_message","text":"The whole message."}}"#),
        ].joined(separator: ",") + "]"))
        #expect(timeline.items.map(\.kind) == [.text("The whole message.")])
        // A replayed page changes nothing.
        timeline.apply(try decode("[" + Self.row(1, "item.delta", prp: #"{"item":{"id":"m1","type":"agent_message","text":"Half"}}"#) + "]"))
        #expect(timeline.items.count == 1)
        #expect(timeline.lastSeq == 2)
    }

    // MARK: Cursor polling

    @Test func pollingAppendsOnlyNewEventsAndStopsWhenTheRunFinishes() async throws {
        transport.on("/heartbeat-runs/r1/events",
                     .init(body: "[" + Self.row(1, "lifecycle", message: "run started") + "," + Self.row(2, "assistant", payload: #"{"content":"Reading"}"#) + "]"),
                     .init(body: "[" + Self.row(3, "assistant", payload: #"{"content":"Done"}"#) + "]"),
                     .init(body: "[]"))
        transport.on("GET /api/heartbeat-runs/r1", .init(body: Self.run("running")), .init(body: Self.run("succeeded")))
        transport.on("/heartbeat-runs", json: "[" + Self.run("running") + "]")

        let model = RunWatchModel(client: client, companyId: "c1", agentId: "ag1")
        await model.watch(every: .milliseconds(1))

        #expect(model.phase == .watching)
        #expect(model.timeline.items.map(\.kind) == [.status("Started"), .text("Reading"), .text("Done")])
        #expect(model.run?.run.status == "succeeded")
        #expect(model.isLive == false)
        #expect(model.run?.statusMessage == "Editing the plan")

        let eventQueries = transport.sent.filter { $0.url!.path().hasSuffix("/events") }.map { $0.url!.query() ?? "" }
        #expect(eventQueries == ["afterSeq=0&limit=200", "afterSeq=2&limit=200"])
        // Found the run from the agent's list once, then polled it by id.
        let list = transport.sent.filter { $0.url!.path() == "/api/companies/c1/heartbeat-runs" }
        #expect(list.count == 1)
        #expect(list[0].url!.query()?.contains("agentId=ag1") == true)
    }

    @Test func anAgentThatNeverRanHasNothingToWatch() async {
        transport.on("/heartbeat-runs", json: "[]")
        let model = RunWatchModel(client: client, companyId: "c1", agentId: "ag1")
        await model.watch(every: .milliseconds(1))
        #expect(model.phase == .noRun)
    }

    // MARK: Tool summaries

    @Test func toolSummaryShowsThePathCommandOrAddress() {
        #expect(RunWatch.toolSummary(name: "Read", input: .object(["file_path": .string("/workspace/greatstone/plans/q1/hiring.md")])) == "…/plans/q1/hiring.md")
        #expect(RunWatch.toolSummary(name: "Edit", input: .object(["path": .string("src/app.ts")])) == "src/app.ts")
        #expect(RunWatch.toolSummary(name: "Bash", input: .object(["command": .string("pnpm test\n--watch")])) == "pnpm test")
        #expect(RunWatch.toolSummary(name: "WebFetch", input: .object(["url": .string("https://www.example.com/careers/roles?x=1"), "prompt": .string("List")])) == "www.example.com/careers/roles")
        #expect(RunWatch.toolSummary(name: "Grep", input: .object(["pattern": .string("TODO")])) == "TODO")
        #expect(RunWatch.toolSummary(name: "Tool", input: nil) == nil)
        #expect(RunWatch.symbol(for: "Bash") == "terminal")
        // In plain words, whatever each agent's own tools are called.
        for (name, did) in [("Bash", "Ran a command"), ("command_execution", "Ran a command"), ("MultiEdit", "Edited a file"), ("read_file", "Read a file"),
                            ("WebFetch", "Read a web page"), ("mcp__gmail__search_threads", "Searched threads in Gmail"), ("mcp__google-calendar__create_event", "Created event in Google Calendar"),
                            ("mcp__82d601c8-750f__send_mail", "Sent mail"), ("paperclipListIssues", "Listed issues"), ("Frobnicate", "Used frobnicate"), ("", "Used a tool")] {
            #expect(ToolWords(name).did == did)
        }
        #expect(ToolWords("Bash").doing == "Running a command" && ToolWords("mcp__gsam__get_goal").doing == "Reading goal")
        #expect(RunWatch.symbol(for: "WebFetch") == "globe")
        #expect(RunWatch.symbol(for: "MultiEdit") == "pencil")
        #expect(RunWatch.truncated(String(repeating: "a", count: 2_010), limit: 2_000).hasSuffix("… 10 more characters"))
    }

    // MARK: Long text

    @Test func longTextCollapsesPastSixLines() {
        #expect(!RunWatch.needsCollapse("One short line."))
        #expect(!RunWatch.needsCollapse((1 ... 6).map { "Line \($0)" }.joined(separator: "\n")))
        #expect(RunWatch.needsCollapse((1 ... 7).map { "Line \($0)" }.joined(separator: "\n")))
        // One long paragraph wraps past six lines too.
        #expect(RunWatch.needsCollapse(String(repeating: "word ", count: 60)))
        #expect(RunWatch.duration(252) == "4m 12s")
        #expect(RunWatch.duration(9) == "9s")
        #expect(RunWatch.duration(3_780) == "1h 3m")
    }

    // MARK: Auto-scroll

    @Test func aFinishedRunAddsUpItsSteps() {
        func step(_ name: String, failed: Bool = false) -> RunItem {
            RunItem(id: UUID().uuidString, kind: .tool(.init(name: name, failed: failed, done: true)), at: .now)
        }
        let items = [step("Read"), step("Bash"), RunItem(id: "t", kind: .text("Done"), at: .now), step("shell", failed: true), step("Grep"), step("Terminal")]
        let kinds = StepTally.of(items)
        #expect(kinds.map(\.did) == ["Ran a command", "Read a file", "Searched files"])
        #expect(kinds.map(\.times) == [3, 1, 1] && kinds.map(\.failed) == [1, 0, 0])
        #expect(StepTally.of([]).isEmpty)
    }

    @Test func anOpenedStepStaysInView() {
        var follow = FollowState()
        follow.openedStep()
        // It starts to grow from the bottom of the page.
        follow.scrolled(distanceFromBottom: 20, byUser: false)
        let scrolls = follow.received(1)
        #expect(!follow.following && !scrolls && follow.unseen == 1)
        follow.scrolled(distanceFromBottom: 200, byUser: false)
        #expect(!follow.following)
        // Closed again, the newest step is back in sight.
        follow.scrolled(distanceFromBottom: 0, byUser: false)
        #expect(follow.following && follow.unseen == 0)
    }

    @Test func scrollingUpPausesFollowingUntilJumpOrBackAtTheBottom() {
        var follow = FollowState()
        let scrollsWhileFollowing = follow.received(1)
        #expect(scrollsWhileFollowing)

        // Content growing under a still finger does not pause it.
        follow.scrolled(distanceFromBottom: 400, byUser: false)
        #expect(follow.following)

        follow.scrolled(distanceFromBottom: 400, byUser: true)
        #expect(!follow.following)
        let first = follow.received(2)
        let second = follow.received(1)
        #expect(!first && !second)
        #expect(follow.unseen == 3)

        follow.jumpToLatest()
        #expect(follow.following && follow.unseen == 0)

        follow.scrolled(distanceFromBottom: 300, byUser: true)
        _ = follow.received(1)
        follow.scrolled(distanceFromBottom: 20, byUser: true)
        #expect(follow.following && follow.unseen == 0)
    }

    // MARK: Stop

    @Test func stopPostsTheWebsitesCancelForThisRun() async throws {
        transport.on("POST /api/heartbeat-runs/r1/cancel", json: Self.run("cancelled"))
        transport.on("/heartbeat-runs/r1/events", json: "[]")
        transport.on("GET /api/heartbeat-runs/r1", json: Self.run("cancelled"))
        let model = RunWatchModel(client: client, companyId: "c1", agentId: "ag1", runId: "r1")
        await model.stop()

        let cancel = try #require(transport.sent.first { $0.httpMethod == "POST" })
        #expect(cancel.url?.path() == "/api/heartbeat-runs/r1/cancel")
        #expect(cancel.value(forHTTPHeaderField: "Authorization") == "Bearer board-token")
        #expect(String(decoding: cancel.httpBody ?? Data(), as: UTF8.self) == "{}")
        #expect(model.run?.run.status == "cancelled")
        #expect(model.stopError == nil)
    }
}
