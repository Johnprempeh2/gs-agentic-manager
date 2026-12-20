import Foundation
import Testing
@testable import GSAM

/// "Watch it work" on the current runtime (the acpx engine): steps come from
/// the run's output log (`GET /heartbeat-runs/:id/log`), not the event stream.
@MainActor
@Suite struct RunWatchLiveTests {
    let transport = FakeTransport()

    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    /// One stored log row, as run-log-store writes it: `{"ts","stream","chunk"}` and a newline.
    static func row(_ chunk: String, stream: String = "stdout", ts: String = "2026-12-18T10:00:05.000Z") -> String {
        let data = try! JSONSerialization.data(withJSONObject: ["ts": ts, "stream": stream, "chunk": chunk])
        return String(decoding: data, as: UTF8.self) + "\n"
    }

    /// An acpx.* line as the engine emits it (emitAcpxLog: JSON and a newline).
    static func acpx(_ fields: [String: Any]) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: .sortedKeys), as: UTF8.self) + "\n"
    }

    static func page(_ content: String, next: Int? = nil) -> String {
        var body: [String: Any] = ["runId": "r1", "store": "local_file", "logRef": "r1.ndjson", "content": content]
        if let next { body["nextOffset"] = next }
        return String(decoding: try! JSONSerialization.data(withJSONObject: body), as: UTF8.self)
    }

    func apply(_ content: String, to timeline: inout RunTimeline) {
        timeline.applyLog(RunLogPage(content: content), from: timeline.logOffset ?? 0)
    }

    // MARK: Decoding

    @Test func decodesTheLogPageAndTheRunsRuntime() throws {
        let page = try GSAMClient.decoder.decode(RunLogPage.self, from: Data(Self.page("abc", next: 64).utf8))
        #expect(page == RunLogPage(content: "abc", nextOffset: 64))
        let end = try GSAMClient.decoder.decode(RunLogPage.self, from: Data(Self.page("").utf8))
        #expect(end.nextOffset == nil)

        let legacy = try GSAMClient.decoder.decode(WatchedRun.self, from: Data(RunWatchTests.run("running", runtimeMode: "legacy").utf8))
        #expect(legacy.runtimeMode == "legacy" && legacy.readsLog)
        let native = try GSAMClient.decoder.decode(WatchedRun.self, from: Data(RunWatchTests.run("running").utf8))
        #expect(!native.readsLog)
        // An older server sends no runtimeMode: read the log, as the website's default does.
        #expect(WatchedRun(run: AgentRun(id: "r1", status: "running", createdAt: .now)).readsLog)
        #expect(!WatchedRun(run: AgentRun(id: "r1", status: "queued", createdAt: .now)).readsLog)
    }

    // MARK: Mapping acpx lines to steps

    @Test func mapsAcpxLinesToMessagesToolsAndStatus() {
        var timeline = RunTimeline()
        let lines = [
            Self.acpx(["type": "acpx.session", "agent": "claude", "acpSessionId": "s1"]),
            Self.acpx(["type": "acpx.text_delta", "text": "Let me ", "channel": "output"]),
            Self.acpx(["type": "acpx.text_delta", "text": "weighing it", "channel": "thought"]),
            Self.acpx(["type": "acpx.text_delta", "text": "look.", "channel": "output"]),
            // The website's own fixture (RunTranscriptView.test.tsx): one card once completed.
            Self.acpx(["type": "acpx.tool_call", "name": "read", "toolCallId": "tool-1", "status": "pending", "text": "read README.md"]),
            Self.acpx(["type": "acpx.tool_call", "name": "tool call", "toolCallId": "tool-1", "status": "in_progress", "text": "read README.md"]),
            Self.acpx(["type": "acpx.tool_call", "name": "read", "toolCallId": "tool-1", "status": "completed", "text": "ok"]),
            Self.acpx(["type": "acpx.tool_call", "name": "Terminal", "toolCallId": "tool-2", "status": "in_progress", "input": ["command": "pnpm test"]]),
            Self.acpx(["type": "acpx.tool_result", "toolCallId": "tool-2", "name": "Terminal", "content": "1 failed", "isError": true]),
            Self.acpx(["type": "acpx.status", "tag": "usage_update", "used": 41_000, "size": 200_000]),
            Self.acpx(["type": "acpx.status", "text": "Compacting context"]),
            Self.acpx(["type": "acpx.text_delta", "text": "Fixed it.", "channel": "output"]),
            "not json, a stray print\n",
            Self.acpx(["type": "acpx.error", "message": "Model overloaded", "code": "overloaded"]),
            Self.acpx(["type": "acpx.result", "summary": "end_turn", "stopReason": "end_turn"]),
        ]
        apply(lines.map { Self.row($0) }.joined() + Self.row("[gsam] ACPX child stderr tail:\nTOKEN=abc\n", stream: "stderr"), to: &timeline)

        #expect(timeline.items.map(\.kind) == [
            .status("Session started"),
            .text("Let me look."),
            .tool(.init(name: "read", input: .string("read README.md"), output: "ok", done: true)),
            .tool(.init(name: "Terminal", input: .object(["command": .string("pnpm test")]), output: "1 failed", failed: true, done: true)),
            .status("Compacting context"),
            .text("Fixed it."),
            .error("Model overloaded"),
            .status("Finished its turn"),
        ])
        #expect(timeline.items[2].at == ISO8601.parse("2026-12-18T10:00:05.000Z"))
    }

    @Test func rowsAndLinesSplitAcrossPagesJoinUp() {
        var timeline = RunTimeline()
        let line = Self.acpx(["type": "acpx.text_delta", "text": "Hello John", "channel": "output"])
        // The engine's line arrives in two chunks, and the second row in two pages.
        let first = Self.row(String(line.prefix(20)))
        let second = Self.row(String(line.dropFirst(20)))
        let content = first + second
        let cut = content.utf8.count - 15
        apply(String(decoding: Data(content.utf8).prefix(cut), as: UTF8.self), to: &timeline)
        #expect(timeline.items.isEmpty)
        #expect(timeline.logOffset == cut)
        apply(String(decoding: Data(content.utf8).dropFirst(cut), as: UTF8.self), to: &timeline)
        #expect(timeline.items.map(\.kind) == [.text("Hello John")])
        #expect(timeline.logOffset == content.utf8.count)
        #expect(timeline.revision == 1)
    }

    // MARK: Redaction and truncation

    @Test func hidesTokensAndSecretValues() {
        let cases: [(String, String)] = [
            ("Authorization: Bearer abcdefghijklmnop123", "Authorization: [hidden] [hidden]"),
            ("export ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuv", "export ANTHROPIC_API_KEY=[hidden]"),
            ("key sk-proj-abcdefghijklmnopqrstuvwx in a sentence", "key [hidden] in a sentence"),
            ("push with ghp_abcdefghijklmnopqrstuvwxyz0123", "push with [hidden]"),
            (#"{"password": "hunter22", "user": "john"}"#, #"{"password": "[hidden]", "user": "john"}"#),
            ("jwt eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4f", "jwt [hidden]"),
            ("aws AKIAIOSFODNN7EXAMPLE done", "aws [hidden] done"),
            // Built in pieces so secret scanners do not read this fake key as a real one.
            ("-----BEGIN RSA " + "PRIVATE KEY-----\nMIIEpAIB\n-----END RSA " + "PRIVATE KEY-----", "[private key hidden]"),
            ("pnpm test --filter ui", "pnpm test --filter ui"),
        ]
        for (input, expected) in cases {
            #expect(RunWatch.redacted(input) == expected, "\(input)")
        }
        let input = RunWatch.cleaned(JSONValue.object([
            "command": .string("curl -H 'Authorization: Bearer abcdefghijklmnop'"),
            "env": .object(["PATH": .string("/usr/bin")]),
            "apiKey": .string("anything"),
        ]))
        #expect(input == .object([
            "command": .string("curl -H 'Authorization: [hidden] [hidden]'"),
            "env": .string("[hidden]"),
            "apiKey": .string("[hidden]"),
        ]))
    }

    @Test func toolOutputIsCutAndRedactedBeforeItShows() {
        var timeline = RunTimeline()
        let output = "GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123\n" + String(repeating: "x", count: 30_000)
        apply(Self.row(Self.acpx(["type": "acpx.tool_call", "name": "Terminal", "toolCallId": "t", "status": "completed", "text": output])), to: &timeline)
        guard case let .tool(tool) = timeline.items.first?.kind, let shown = tool.output else {
            Issue.record("No tool row")
            return
        }
        #expect(shown.hasPrefix("GITHUB_TOKEN=[hidden]\n"))
        #expect(!shown.contains("ghp_"))
        #expect(shown.count < 2_100)
        // Counted from what was kept in memory (20,000 characters), not the 30,000 sent.
        #expect(shown.hasSuffix("more characters"))

        var long = RunTimeline()
        apply(Self.row(Self.acpx(["type": "acpx.text_delta", "text": String(repeating: "word ", count: 3_000), "channel": "output"])), to: &long)
        guard case let .text(text) = long.items.first?.kind else { Issue.record("No text row"); return }
        #expect(text.hasSuffix("… 7000 more characters"))
    }

    // MARK: Polling

    @Test func pollsTheLogFromItsOffsetAndStopsWhenTheRunEnds() async throws {
        let one = Self.row(Self.acpx(["type": "acpx.text_delta", "text": "Reading the plan.", "channel": "output"]))
        let two = Self.row(Self.acpx(["type": "acpx.tool_call", "name": "Read", "toolCallId": "t1", "status": "completed", "text": "ok"]))
        let three = Self.row(Self.acpx(["type": "acpx.result", "summary": "end_turn"]))
        let total = (one + two + three).utf8.count
        // Generic routes last: matching is by "contains".
        transport.on("/heartbeat-runs/r1/log",
                     .init(body: Self.page(one, next: one.utf8.count)),
                     .init(body: Self.page(two)),
                     .init(body: Self.page(three)),
                     .init(body: Self.page("")))
        transport.on("/heartbeat-runs/r1/events", json: "[]")
        transport.on("GET /api/heartbeat-runs/r1",
                     .init(body: RunWatchTests.run("running", runtimeMode: "legacy")),
                     .init(body: RunWatchTests.run("succeeded", runtimeMode: "legacy")))

        let model = RunWatchModel(client: client, companyId: "c1", agentId: "ag1", runId: "r1")
        await model.watch(every: .milliseconds(1))

        #expect(model.phase == .watching)
        #expect(!model.isLive)
        #expect(model.timeline.items.map(\.kind) == [
            .text("Reading the plan."),
            .tool(.init(name: "Read", output: "ok", done: true)),
            .status("Finished its turn"),
        ])
        let offsets = transport.sent.filter { $0.url!.path().hasSuffix("/log") }.map { $0.url!.query() ?? "" }
        // Poll 1 reads two pages; poll 2 (the run has ended) reads the rest, then polling stops.
        #expect(offsets == [
            "limitBytes=256000&offset=0",
            "limitBytes=256000&offset=\(one.utf8.count)",
            "limitBytes=256000&offset=\((one + two).utf8.count)",
        ])
        #expect(model.timeline.logOffset == total)
        #expect(transport.sent.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == "Bearer board-token" })
    }

    @Test func nativeRunsNeverReadTheLogAndAMissingLogIsNotAnError() async {
        transport.on("/heartbeat-runs/r1/events", json: "[]")
        transport.on("GET /api/heartbeat-runs/r1", json: RunWatchTests.run("succeeded"))
        let native = RunWatchModel(client: client, companyId: "c1", agentId: "ag1", runId: "r1")
        await native.watch(every: .milliseconds(1))
        #expect(!transport.sent.contains { $0.url!.path().hasSuffix("/log") })

        let other = FakeTransport()
        other.on("/heartbeat-runs/r1/log", json: #"{"error":"Run log not found"}"#, status: 404)
        other.on("/heartbeat-runs/r1/events", json: "[]")
        other.on("GET /api/heartbeat-runs/r1", json: RunWatchTests.run("succeeded", runtimeMode: "legacy"))
        let legacy = RunWatchModel(client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: other), companyId: "c1", agentId: "ag1", runId: "r1")
        await legacy.watch(every: .milliseconds(1))
        #expect(legacy.phase == .watching)
        #expect(legacy.timeline.items.isEmpty)
    }
}
