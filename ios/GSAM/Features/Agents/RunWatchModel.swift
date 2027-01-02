import CoreGraphics
import Foundation
import Observation

// "Watch it work": an agent's run as a live timeline. Reads exactly what the
// website's run page reads (ui/src/pages/AgentDetail.tsx and
// ui/src/components/transcript/useNativeRunTranscripts.ts):
//   GET  /api/companies/:id/heartbeat-runs?agentId=   the agent's latest runs
//   GET  /api/heartbeat-runs/:runId                   status, and what it is doing now
//   GET  /api/heartbeat-runs/:runId/events?afterSeq=&limit=   the run log, polled every 2 s
//   GET  /api/heartbeat-runs/:runId/log?offset=&limitBytes=  the run's output log, for
//        runs that are not native (the acpx engine writes its acpx.* lines here;
//        useLiveRunTranscripts.ts and acpx-engine/ui.ts on the website)
//   POST /api/heartbeat-runs/:runId/cancel            the website's "Stop work" (board only)
// The server redacts both before it answers (redactEventPayload, the current-user
// redaction and the run's redaction rules). The app also cuts long text and hides
// anything shaped like a token or a secret's value before it shows a row.

/// One row of the run log (`heartbeat_run_events`, shared type HeartbeatRunEvent).
struct RunEvent: Decodable, Equatable, Sendable {
    let seq: Int
    let eventType: String
    var level: String? = nil
    var message: String? = nil
    var payload: JSONValue? = nil
    let createdAt: Date
}

/// A run as `GET /heartbeat-runs/:id` sends it: the run, plus what the live
/// run is doing right now (from the server's runtime status).
struct WatchedRun: Decodable, Equatable, Sendable {
    let run: AgentRun
    var statusMessage: String? = nil
    var toolName: String? = nil
    /// "native" runs log PRP events; others (the acpx engine) write their steps to the output log.
    var runtimeMode: String? = nil
    /// How big the output log is, so a long run's first read starts near its end.
    var logBytes: Int? = nil

    private enum Keys: String, CodingKey { case currentStatusMessage, currentToolName, runtimeMode, logBytes }

    init(run: AgentRun, statusMessage: String? = nil, toolName: String? = nil, runtimeMode: String? = nil) {
        self.run = run
        self.statusMessage = statusMessage
        self.toolName = toolName
        self.runtimeMode = runtimeMode
    }

    init(from decoder: Decoder) throws {
        run = try AgentRun(from: decoder)
        let keys = try decoder.container(keyedBy: Keys.self)
        statusMessage = try keys.decodeIfPresent(String.self, forKey: .currentStatusMessage)
        toolName = try keys.decodeIfPresent(String.self, forKey: .currentToolName)
        runtimeMode = try keys.decodeIfPresent(String.self, forKey: .runtimeMode)
        logBytes = try? keys.decodeIfPresent(Int.self, forKey: .logBytes)
    }

    var isLive: Bool { ["queued", "running", "scheduled_retry"].contains(run.status) }
    /// Whether its steps are in the output log: every run that is not native, once it has started.
    var readsLog: Bool { runtimeMode != "native" && !["queued", "scheduled_retry"].contains(run.status) }
}

/// A page of a run's output log (`GET /heartbeat-runs/:id/log`): NDJSON rows
/// `{"ts","stream","chunk"}`, the store's bytes from the offset asked for.
struct RunLogPage: Decodable, Equatable, Sendable {
    let content: String
    /// Set when more bytes follow this page.
    var nextOffset: Int? = nil
}

/// One line of the timeline.
struct RunItem: Identifiable, Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        /// What the agent wrote, as Markdown.
        case text(String)
        case tool(Tool)
        case error(String)
        case status(String)
        /// An event type the app does not know: its name and message.
        case other(type: String, message: String?)
    }

    struct Tool: Equatable, Sendable {
        var name: String
        var input: JSONValue?
        var output: String?
        var failed = false
        var done = false
    }

    let id: String
    var kind: Kind
    let at: Date
}

/// One kind of step in a finished run, and how often the agent took it.
struct StepTally: Identifiable, Equatable {
    let did: String
    let symbol: String
    var times = 0
    var failed = 0

    var id: String { did }

    /// The most frequent first; those taken as often stay in the order they came.
    static func of(_ items: [RunItem]) -> [StepTally] {
        var kinds: [StepTally] = []
        for case let .tool(tool) in items.map(\.kind) {
            let did = ToolWords(tool.name).did
            let at = kinds.firstIndex { $0.did == did } ?? kinds.endIndex
            if at == kinds.endIndex { kinds.append(StepTally(did: did, symbol: RunWatch.symbol(for: tool.name))) }
            kinds[at].times += 1
            if tool.failed { kinds[at].failed += 1 }
        }
        return kinds.enumerated().sorted { ($1.element.times, $0.offset) < ($0.element.times, $1.offset) }.map(\.element)
    }
}

/// Builds the timeline from run-log events, a page at a time. Native runs
/// carry provider-neutral PRP events (`payload.prpEvent`), projected the way
/// the website's native-run-events.ts does; older runs carry plain rows.
struct RunTimeline: Equatable, Sendable {
    /// What shows: each row cut to length and with secrets hidden.
    private(set) var items: [RunItem] = []
    private(set) var lastSeq = 0
    /// Goes up on every change, from either source; the view follows it.
    private(set) var revision = 0
    /// The rows as they came, so streamed text is cleaned whole, not delta by delta.
    private var raw: [RunItem] = []
    private var index: [String: Int] = [:]
    /// Where the next output-log read starts; nil until the first.
    private(set) var logOffset: Int?
    private var logRowTail = ""
    private var logLineTail = ""
    private var logCount = 0
    /// The acpx message that text deltas extend, until another row comes between.
    private var openMessage: String?

    mutating func apply(_ events: [RunEvent]) {
        for event in events.sorted(by: { $0.seq < $1.seq }) where event.seq > lastSeq {
            lastSeq = event.seq
            apply(event)
        }
    }

    private mutating func upsert(_ id: String, at: Date, _ change: (inout RunItem.Kind?) -> Void) {
        if let position = index[id] {
            var kind: RunItem.Kind? = raw[position].kind
            change(&kind)
            guard let kind else { return }
            raw[position].kind = kind
            items[position].kind = kind.cleaned
        } else {
            var kind: RunItem.Kind?
            change(&kind)
            guard let kind else { return }
            index[id] = raw.count
            raw.append(RunItem(id: id, kind: kind, at: at))
            items.append(RunItem(id: id, kind: kind.cleaned, at: at))
        }
        revision += 1
    }

    private mutating func add(_ kind: RunItem.Kind, _ event: RunEvent) {
        // The agent's side and the server's both write that a run ended.
        if case .status = kind, raw.last?.kind == kind { return }
        upsert("seq:\(event.seq)", at: event.createdAt) { $0 = kind }
    }

    private mutating func apply(_ event: RunEvent) {
        if let envelope = event.payload?["prpEvent"], envelope["schema"]?.string == "paperclip.prp.event.v1",
           envelope["eventType"]?.string == event.eventType {
            native(event, envelope: envelope, payload: envelope["payload"] ?? .object([:]))
            return
        }
        let type = event.eventType
        let message = event.message?.nonEmpty
        if type == "error" || event.level == "error" {
            add(.error(message ?? "Something went wrong"), event)
        } else if type == "assistant" {
            if let text = message ?? event.payload?["content"]?.string { add(.text(text), event) }
        } else if type == "tool_call" {
            let name = event.payload?["toolName"]?.string ?? message ?? "Tool"
            add(.tool(.init(name: name, input: event.payload?["input"], done: true)), event)
        } else if type == "lifecycle" || type == "adapter.invoke" {
            if let note = message.flatMap(RunWords.note) { add(.status(note), event) }
        } else if Self.quiet(type) {
            return
        } else {
            add(.other(type: type, message: message), event)
        }
    }

    private mutating func native(_ event: RunEvent, envelope: JSONValue, payload: JSONValue) {
        let type = event.eventType
        let at = event.createdAt
        if type.hasPrefix("item.") {
            let item = payload["item"] ?? payload
            let kind = (payload["kind"]?.string ?? item["kind"]?.string ?? item["type"]?.string ?? "")
                .replacingOccurrences(of: "_", with: "").lowercased()
            let itemId = envelope["itemId"]?.string ?? payload["itemId"]?.string ?? item["id"]?.string
            let text = payload["text"]?.string ?? item["text"]?.string
            switch kind {
            case "agentmessage", "assistantmessage":
                guard let text, !text.isEmpty else { return }
                // Deltas stream the message in; the completion carries all of it.
                upsert("msg:\(itemId ?? "seq\(event.seq)")", at: at) { current in
                    if type == "item.delta", case let .text(sofar)? = current { current = .text(sofar + text) } else { current = .text(text) }
                }
            case "tooluse", "toolresult":
                let id = (kind == "toolresult" ? item["tool_use_id"]?.string : nil) ?? item["id"]?.string ?? itemId ?? "seq\(event.seq)"
                upsert("tool:\(id)", at: at) { current in
                    var tool: RunItem.Tool
                    if case let .tool(existing)? = current { tool = existing } else { tool = .init(name: "Tool") }
                    if let name = item["name"]?.string { tool.name = name }
                    if let input = item["input"] { tool.input = input }
                    if let result = item["result"] { tool.output = result.string ?? result.compactJSON; tool.done = true }
                    if kind == "toolresult" { tool.done = true }
                    if item["isError"]?.bool == true || item["is_error"]?.bool == true { tool.failed = true }
                    if type == "item.failed" { tool.failed = true; tool.done = true }
                    current = .tool(tool)
                }
            default:
                return // Reasoning and other item kinds stay out of the timeline, as on the website.
            }
            return
        }
        if type.hasPrefix("tool.execution."), payload["schema"]?.string == "paperclip.tool.execution.v1",
           let id = payload["executionId"]?.string {
            upsert("tool:\(id)", at: at) { current in
                var tool: RunItem.Tool
                if case let .tool(existing)? = current { tool = existing } else {
                    let name = payload["name"]?.string
                    if payload["transport"]?.string == "process" {
                        tool = .init(name: "Bash", input: .object(["command": .string(name ?? "")]))
                    } else {
                        var input: [String: JSONValue] = [:]
                        if let target = payload["target"]?.string { input["target"] = .string(target) }
                        tool = .init(name: name ?? payload["operation"]?.string ?? "Tool", input: input.isEmpty ? nil : .object(input))
                    }
                }
                if type == "tool.execution.completed" {
                    tool.done = true
                    tool.output = payload["output"]?.string ?? tool.output
                    tool.failed = payload["status"]?.string == "failed"
                }
                current = .tool(tool)
            }
            return
        }
        if let activity = Self.activities[type], payload["schema"]?.string == activity.schema,
           let id = payload[activity.idKey]?.string {
            let summary = activity.summaryKeys.lazy.compactMap { payload[$0]?.string?.nonEmpty }.first ?? type
            let failed = ["failed", "denied"].contains(payload["status"]?.string ?? "") || payload["severity"]?.string == "error"
            upsert("\(type.split(separator: ".")[0]):\(id)", at: at) { current in
                var tool: RunItem.Tool
                if case let .tool(existing)? = current { tool = existing } else { tool = .init(name: activity.name) }
                tool.input = .object(["summary": .string(summary)])
                tool.failed = failed
                tool.done = failed || type.hasSuffix(".completed") || !(type.hasSuffix(".started") || type.hasSuffix(".progressed"))
                current = .tool(tool)
            }
            return
        }
        let summary = payload["summary"]?.string?.nonEmpty ?? payload["message"]?.string?.nonEmpty ?? event.message?.nonEmpty
        switch type {
        case "provider.notice.recorded":
            add(payload["severity"]?.string == "error" ? .error(summary ?? "The AI service reported a problem") : .status(summary ?? "A note from the AI service"), event)
        case "turn.failed", "session.failed":
            add(.error(payload["error"]?["message"]?.string ?? summary ?? "Something went wrong"), event)
        case "turn.interrupted", "turn.cancelled":
            add(.status(type == "turn.cancelled" ? "Stopped" : "Interrupted"), event)
        case "run.result.accepted":
            add(.status(summary ?? "Reported its result"), event)
        case "runtime_request.created":
            add(.status("Waiting for approval" + ((payload["request"] ?? payload)["prompt"]?.string.map { ": \($0)" } ?? "")), event)
        case "run.terminal":
            add(.status(RunWords.note("run " + (payload["runTerminalState"]?.string ?? "ended")) ?? "Ended"), event)
        default:
            if !Self.quiet(type) { add(.other(type: type, message: summary), event) }
        }
    }

    // MARK: Output log (acpx engine)

    /// Reads one page of the output log that was asked for at `offset`.
    mutating func applyLog(_ page: RunLogPage, from offset: Int) {
        logOffset = page.nextOffset ?? offset + page.content.utf8.count
        let rows = (logRowTail + page.content).split(separator: "\n", omittingEmptySubsequences: false)
        logRowTail = String(rows.last ?? "")
        for row in rows.dropLast() {
            // stderr stays out: it carries the engine's own diagnostics, not the agent's steps.
            guard let record = try? JSONDecoder().decode(JSONValue.self, from: Data(row.utf8)),
                  (record["stream"]?.string ?? "stdout") == "stdout", let chunk = record["chunk"]?.string else { continue }
            let at = record["ts"]?.string.flatMap(ISO8601.parse) ?? .now
            let lines = (logLineTail + chunk).split(separator: "\n", omittingEmptySubsequences: false)
            let tail = String(lines.last ?? "")
            logLineTail = tail.utf8.count > Self.maxLineTail ? "" : tail
            for line in lines.dropLast() { acpx(String(line), at: at) }
        }
    }

    /// A partial line longer than this is not an acpx event worth waiting for.
    private static let maxLineTail = 1_000_000

    /// One acpx.* line, read the way the website's parseAcpxStdoutLine does.
    private mutating func acpx(_ line: String, at: Date) {
        guard line.hasPrefix("{"), let event = try? JSONDecoder().decode(JSONValue.self, from: Data(line.utf8)),
              let type = event["type"]?.string, type.hasPrefix("acpx.") else { return }
        logCount += 1
        let id = "log:\(logCount)"
        switch type {
        case "acpx.text_delta":
            // Thinking stays out, as native reasoning does.
            guard !["thought", "thinking"].contains(event["channel"]?.string ?? ""),
                  let text = event["text"]?.string, !text.isEmpty else { return }
            let key = openMessage ?? id
            openMessage = key
            upsert(key, at: at) { current in
                if case let .text(sofar)? = current { current = .text(sofar + text) } else { current = .text(text) }
            }
        case "acpx.tool_call", "acpx.tool_result":
            openMessage = nil
            let callId = event["toolCallId"]?.string ?? event["toolUseId"]?.string ?? event["id"]?.string
            upsert(callId.map { "acpx:\($0)" } ?? id, at: at) { current in
                var tool: RunItem.Tool
                if case let .tool(existing)? = current { tool = existing } else { tool = .init(name: "Tool") }
                // The first real title names the call; ACP's later retitles and placeholders do not.
                if tool.name == "Tool", let name = event["name"]?.string?.nonEmpty, !["tool call", "acp_tool"].contains(name) { tool.name = name }
                if let input = event["input"], input != .null { tool.input = input }
                if type == "acpx.tool_result" {
                    let output = event["content"] ?? event["output"] ?? event["error"]
                    tool.output = output.map { String(($0.string ?? $0.compactJSON).prefix(Self.maxRaw)) }
                    tool.failed = event["isError"]?.bool == true || event["error"] != nil
                    tool.done = true
                } else if let status = event["status"]?.string, ["completed", "failed", "cancelled"].contains(status) {
                    if let text = event["text"]?.string?.nonEmpty { tool.output = String(text.prefix(Self.maxRaw)) }
                    tool.failed = status != "completed"
                    tool.done = true
                } else if tool.input == nil, let text = event["text"]?.string?.nonEmpty {
                    tool.input = .string(String(text.prefix(Self.maxRaw))) // "read README.md": what it is doing
                }
                current = .tool(tool)
            }
        case "acpx.session":
            break // The run's own "Started" says it.
        case "acpx.status":
            // Bare context counters and tags are plumbing; a status with words shows.
            if let text = event["text"]?.string?.nonEmpty { logRow(.status(text), id, at) }
        case "acpx.result":
            logRow(.status("Finished its turn"), id, at)
        case "acpx.error":
            logRow(.error(event["message"]?.string?.nonEmpty ?? event["stopReason"]?.string?.nonEmpty ?? "Something went wrong"), id, at)
        default:
            return
        }
    }

    private mutating func logRow(_ kind: RunItem.Kind, _ id: String, _ at: Date) {
        openMessage = nil
        upsert(id, at: at) { $0 = kind }
    }

    /// The most of one tool output kept in memory; the row shows far less.
    private static let maxRaw = 20_000

    /// Plumbing the website never shows: startup timing, runner and session
    /// housekeeping, usage counters and internal recovery evidence.
    static func quiet(_ type: String) -> Bool {
        let prefixes = [
            "runner.", "harness.", "sandbox.", "runtime.phase", "workspace.", "session.", "turn.", "usage.",
            "mcp_app.", "semantic_tool.", "interaction.", "attention.", "work.assessment", "issue.status",
            "run.attached", "run.detached", "run.result.", "run.startup.", "run.phase.", "run.presentation", "native.",
            "runtime_request.",
        ]
        return prefixes.contains { type.hasPrefix($0) }
    }

    private struct Activity { let schema: String; let idKey: String; let name: String; let summaryKeys: [String] }

    /// The provider activities the website shows as tool rows (PROVIDER_ACTIVITY_PRESENTATIONS).
    private static let activities: [String: Activity] = {
        func entry(_ types: [String], _ schema: String, _ idKey: String, _ name: String, _ keys: [String]) -> [(String, Activity)] {
            types.map { ($0, Activity(schema: "paperclip.\(schema).v1", idKey: idKey, name: name, summaryKeys: keys)) }
        }
        let all = entry(["plan.updated"], "plan.updated", "planId", "Plan", ["explanation"])
            + entry(["research.started", "research.progressed", "research.completed"], "research", "researchId", "Research", ["query", "pattern", "url"])
            + entry(["delegation.started", "delegation.updated", "delegation.completed"], "delegation", "delegationId", "Delegate", ["action"])
            + entry(["model.route.changed"], "model.route_changed", "routeId", "Model", ["reason", "effectiveModel"])
            + entry(["model.verification.updated"], "model.verification", "verificationId", "Model", ["summary"])
            + entry(["context.compacted"], "context.compacted", "compactionId", "Context", ["reason"])
            + entry(["artifact.viewed"], "artifact.viewed", "artifactId", "Artifact", ["title", "reference"])
            + entry(["artifact.generated"], "artifact.generated", "artifactId", "Artifact", ["failure", "reference"])
            + entry(["review.mode.changed"], "review.mode_changed", "reviewId", "Review", ["scope", "state"])
            + entry(["hook.started", "hook.completed"], "hook", "hookId", "Hook", ["summary", "event"])
            + entry(["memory.citation.referenced"], "memory.citation", "citationId", "Memory", ["label"])
            + entry(["safety.review.started", "safety.review.completed"], "safety.review", "reviewId", "Safety", ["summary", "decision"])
            + entry(["terminal.input.sent"], "terminal.input_sent", "executionId", "Terminal", ["inputClass"])
            + entry(["wait.started", "wait.completed"], "wait", "waitId", "Wait", ["reason"])
        return Dictionary(all, uniquingKeysWith: { first, _ in first })
    }()
}

// MARK: - Presentation helpers

enum RunWatch {
    /// The one line under a tool's name: the file, command, address or query it used.
    static func toolSummary(name: String, input: JSONValue?) -> String? {
        guard let input else { return nil }
        if let text = input.string { return firstLine(text) }
        for key in ["command", "cmd"] { if let command = input[key]?.string?.nonEmpty { return firstLine(command) } }
        for key in ["file_path", "filePath", "path", "notebook_path"] {
            if let path = input[key]?.string?.nonEmpty { return shortPath(path) }
        }
        for key in ["url", "uri"] {
            if let raw = input[key]?.string, let url = URL(string: raw), let host = url.host() {
                let path = url.path() == "/" ? "" : url.path()
                return host + path
            }
        }
        for key in ["query", "pattern", "description", "prompt", "summary", "target"] {
            if let value = input[key]?.string?.nonEmpty { return firstLine(value) }
        }
        if case let .object(fields) = input {
            return fields.sorted { $0.key < $1.key }.lazy.compactMap { $0.value.string?.nonEmpty }.first.map(firstLine)
        }
        return nil
    }

    /// The last three parts of a path, so the file name always shows.
    static func shortPath(_ path: String) -> String {
        let parts = path.split(separator: "/")
        return parts.count > 3 ? "…/" + parts.suffix(3).joined(separator: "/") : path
    }

    static func firstLine(_ text: String) -> String {
        let line = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", maxSplits: 1).first.map(String.init) ?? ""
        return line.count > 120 ? String(line.prefix(119)) + "…" : line
    }

    /// An SF Symbol for a tool.
    static func symbol(for name: String) -> String {
        let name = name.lowercased()
        if ["bash", "shell", "terminal", "exec"].contains(where: name.contains) { return "terminal" }
        if ["edit", "write", "patch"].contains(where: name.contains) { return "pencil" }
        if name.contains("read") || name.contains("artifact") { return "doc.text" }
        if ["grep", "glob", "search", "research", "find"].contains(where: name.contains) { return "magnifyingglass" }
        if ["web", "fetch", "url", "browser"].contains(where: name.contains) { return "globe" }
        if ["task", "agent", "delegat"].contains(where: name.contains) { return "person.2" }
        if name.contains("plan") || name.contains("todo") { return "checklist" }
        return "wrench.and.screwdriver"
    }

    /// Long text keeps its first `limit` characters and says how much was cut.
    static func truncated(_ text: String, limit: Int = 2_000) -> String {
        text.count > limit ? String(text.prefix(limit)) + "\n… \(text.count - limit) more characters" : text
    }

    /// True when Markdown text would run past `maxLines` lines at about
    /// `charsPerLine` characters a line: it shows collapsed with "Show more".
    static func needsCollapse(_ text: String, maxLines: Int = 6, charsPerLine: Int = 44) -> Bool {
        var lines = 0
        for line in text.split(separator: "\n", omittingEmptySubsequences: false) {
            lines += max(1, Int((Double(line.count) / Double(charsPerLine)).rounded(.up)))
            if lines > maxLines { return true }
        }
        return false
    }

    /// Text ready to show: secrets hidden, then cut to `limit` characters.
    static func cleaned(_ text: String, limit: Int) -> String {
        // Redact a little past the cut, so a token on the boundary is still caught whole.
        let head = text.count > limit + 512 ? String(text.prefix(limit + 512)) : text
        let safe = redacted(head)
        guard text.count > limit else { return safe }
        return String(safe.prefix(limit)) + "\n… \(text.count - limit) more characters"
    }

    /// Hides anything shaped like a credential: bearer tokens, provider keys,
    /// JWTs, private keys, and the value after a key named like a secret.
    static func redacted(_ text: String) -> String {
        var text = text
        for (pattern, template) in secretPatterns {
            let range = NSRange(text.startIndex..., in: text)
            text = pattern.stringByReplacingMatches(in: text, range: range, withTemplate: template)
        }
        return text
    }

    private static let secretPatterns: [(NSRegularExpression, String)] = ([
        (#"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)"#, "[private key hidden]"),
        (#"(?i)\b(bearer|basic|token)(\s+)[A-Za-z0-9._~+/=-]{8,}"#, "$1$2[hidden]"),
        (#"(?i)([A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|api[_-]?key|private[_-]?key|access[_-]?key|authorization|credential|cookie)[A-Za-z0-9_.-]*)("?\s*[=:]\s*"?)(?!\[hidden\])[^\s"',;}&]{4,}"#, "$1$2[hidden]"),
        (#"\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}"#, "[hidden]"),
        (#"\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,})"#, "[hidden]"),
        (#"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"#, "[hidden]"),
        (#"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"#, "[hidden]"),
    ] as [(String, String)]).map { (try! NSRegularExpression(pattern: $0.0), $0.1) }

    /// Key names whose whole value never shows: secrets and raw environments.
    static func isSecretKey(_ key: String) -> Bool {
        let key = key.lowercased()
        return ["env", "environment", "headers"].contains(key)
            || ["token", "secret", "password", "passwd", "apikey", "api_key", "privatekey", "private_key", "authorization", "credential", "cookie"].contains { key.contains($0) }
    }

    /// A tool's input with secrets hidden and long strings cut.
    static func cleaned(_ value: JSONValue, depth: Int = 0) -> JSONValue {
        switch value {
        case let .string(text): return .string(cleaned(text, limit: 1_000))
        case let .array(values): return .array(values.prefix(50).map { cleaned($0, depth: depth + 1) })
        case let .object(fields):
            guard depth < 6 else { return .string("…") }
            return .object(Dictionary(uniqueKeysWithValues: fields.map { key, field -> (String, JSONValue) in
                (key, isSecretKey(key) ? .string("[hidden]") : cleaned(field, depth: depth + 1))
            }))
        default: return value
        }
    }

    /// "12s", "4m 12s", "1h 3m".
    static func duration(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds))
        if total < 60 { return "\(total)s" }
        if total < 3_600 { return "\(total / 60)m \(total % 60)s" }
        return "\(total / 3_600)h \((total % 3_600) / 60)m"
    }
}

extension RunItem.Kind {
    /// The row as it shows: secrets hidden and long text cut.
    var cleaned: Self {
        switch self {
        case let .text(text): return .text(RunWatch.cleaned(text, limit: 8_000))
        case let .error(text): return .error(RunWatch.cleaned(text, limit: 2_000))
        case let .status(text): return .status(RunWatch.cleaned(text, limit: 500))
        case let .other(type, message): return .other(type: type, message: message.map { RunWatch.cleaned($0, limit: 500) })
        case var .tool(tool):
            tool.input = tool.input.map { RunWatch.cleaned($0) }
            tool.output = tool.output.map { RunWatch.cleaned($0, limit: 2_000) }
            return .tool(tool)
        }
    }
}

/// Whether the timeline follows new events. Scrolling up pauses it; new
/// events then count up on the "Jump to latest" pill until John goes back down.
struct FollowState: Equatable {
    private(set) var following = true
    private(set) var unseen = 0
    /// A step was opened at the bottom and has not grown past it yet.
    private var opening = false
    /// How near the bottom counts as "at the bottom".
    static let slack: CGFloat = 60

    /// The scroll position changed. Only the person's own scrolling pauses;
    /// new rows growing the content must not.
    mutating func scrolled(distanceFromBottom: CGFloat, byUser: Bool) {
        if byUser || distanceFromBottom > Self.slack { opening = false }
        if distanceFromBottom <= Self.slack {
            guard !opening else { return }
            following = true
            unseen = 0
        } else if byUser {
            following = false
        }
    }

    /// The timeline grew by `count` rows (0 when a message only streamed
    /// further); true when the view should scroll to the bottom.
    mutating func received(_ count: Int) -> Bool {
        if following { return true }
        unseen += count
        return false
    }

    mutating func jumpToLatest() {
        following = true
        unseen = 0
        opening = false
    }

    /// Someone opened a step to read it: new ones must not push it away.
    mutating func openedStep() {
        following = false
        opening = true
    }
}

// MARK: - Model

extension GSAMClient {
    func heartbeatRun(id: String) async throws -> WatchedRun {
        try await send("GET", "/api/heartbeat-runs/\(id)")
    }

    func heartbeatRunEvents(runId: String, afterSeq: Int, limit: Int) async throws -> [RunEvent] {
        try await send("GET", "/api/heartbeat-runs/\(runId)/events", query: ["afterSeq": String(afterSeq), "limit": String(limit)])
    }

    func heartbeatRunLog(runId: String, offset: Int, limitBytes: Int) async throws -> RunLogPage {
        try await send("GET", "/api/heartbeat-runs/\(runId)/log", query: ["offset": String(offset), "limitBytes": String(limitBytes)])
    }

    /// The website's "Stop work" on a run (board only).
    func cancelHeartbeatRun(id: String) async throws {
        let _: Ignored = try await send("POST", "/api/heartbeat-runs/\(id)/cancel")
    }
}

@MainActor
@Observable
final class RunWatchModel {
    enum Phase: Equatable { case loading, noRun, watching, failed(String) }

    private(set) var phase: Phase = .loading
    private(set) var run: WatchedRun?
    private(set) var timeline = RunTimeline()
    private(set) var stopping = false
    var stopError: String?

    @ObservationIgnored let client: GSAMClient
    @ObservationIgnored let companyId: String
    @ObservationIgnored let agentId: String
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    static let pageSize = 200
    /// The website's log read size (RUN_LOG_READ_LIMIT_BYTES).
    static let logPageBytes = 256_000

    init(client: GSAMClient, companyId: String, agentId: String, runId: String? = nil, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.client = client
        self.companyId = companyId
        self.agentId = agentId
        self.onSessionEnded = onSessionEnded
        if let runId { run = WatchedRun(run: AgentRun(id: runId, status: "running", createdAt: .now)) }
    }

    var isLive: Bool { run?.isLive ?? false }

    /// One poll: the run's status, then the events after the cursor. Status
    /// first, so the poll that sees the run end also reads its last events.
    func refresh() async throws {
        let id: String
        if let known = run?.run.id {
            id = known
        } else {
            // The agent's newest run, preferring one still going.
            let runs = try await client.agentRuns(companyId: companyId, agentId: agentId, limit: 5)
            guard let pick = runs.first(where: { ["running", "queued"].contains($0.status) }) ?? runs.first else {
                phase = .noRun
                return
            }
            id = pick.id
        }
        let status = try await client.heartbeatRun(id: id)
        var fresh: [RunEvent] = []
        while true {
            let page = try await client.heartbeatRunEvents(runId: id, afterSeq: max(timeline.lastSeq, fresh.last?.seq ?? 0), limit: Self.pageSize)
            fresh += page
            if page.count < Self.pageSize { break }
        }
        if !fresh.isEmpty { timeline.apply(fresh) }
        if status.readsLog { try await readLog(id, status) }
        run = status
        phase = .watching
    }

    /// The output log since the last read; the first read of a long run starts near its end.
    private func readLog(_ id: String, _ status: WatchedRun) async throws {
        var offset = timeline.logOffset ?? max(0, (status.logBytes ?? 0) - Self.logPageBytes)
        while true {
            let page: RunLogPage
            do {
                page = try await client.heartbeatRunLog(runId: id, offset: offset, limitBytes: Self.logPageBytes)
            } catch GSAMError.server(404, _) {
                return // No log yet; the next poll looks again.
            }
            timeline.applyLog(page, from: offset)
            guard let next = page.nextOffset, next > offset else { return }
            offset = next
        }
    }

    /// Polls every `interval` while the run is live and the task runs (the
    /// screen is visible); stops when it finishes.
    func watch(every interval: Duration = .seconds(2)) async {
        while !Task.isCancelled {
            do {
                try await refresh()
            } catch is CancellationError {
                return
            } catch GSAMError.signedOut {
                onSessionEnded()
                return
            } catch {
                // A missed poll keeps what is shown and tries again, as the website does.
                if phase != .watching { phase = .failed(error.localizedDescription) }
            }
            if phase == .noRun || (phase == .watching && !isLive) { return }
            try? await Task.sleep(for: interval)
        }
    }

    func retry() async {
        phase = .loading
        await watch()
    }

    /// Stops the run, as the website's "Stop work" does; the next poll shows it stopped.
    func stop() async {
        guard let id = run?.run.id, !stopping else { return }
        stopping = true
        defer { stopping = false }
        do {
            try await client.cancelHeartbeatRun(id: id)
            try? await refresh()
        } catch {
            stopError = error.localizedDescription
        }
    }
}

// MARK: - JSON helpers

extension JSONValue {
    subscript(key: String) -> JSONValue? {
        if case let .object(fields) = self { return fields[key] }
        return nil
    }

    var string: String? {
        if case let .string(value) = self { return value }
        return nil
    }

    var bool: Bool? {
        if case let .bool(value) = self { return value }
        return nil
    }

    /// Pretty JSON for showing a tool's input or output.
    var compactJSON: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }
}

private extension String {
    var nonEmpty: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : self
    }
}

#if DEBUG
// MARK: - Demo (`-GSAMDemo watch`)

/// Everest's live run on "Plan the Q1 hiring", one step every second or two,
/// in the run log's native (PRP) shape. The clock starts at the first read.
/// With `acpx` (`-GSAMDemo watchlive`) the run is on the acpx engine instead:
/// its steps come as acpx.* lines in the output log, as the current runtime writes them.
enum DemoWatch {
    nonisolated(unsafe) static var acpx = false
    nonisolated(unsafe) private static var started: Date?
    nonisolated(unsafe) private static var stopped: Date?
    private static let finishesAfter: TimeInterval = 44

    private static var elapsed: TimeInterval {
        let start = started ?? .now
        if started == nil { started = start }
        return Date.now.timeIntervalSince(start)
    }

    static func body(path: String, query: String, method: String) -> String? {
        guard path.hasPrefix("/api/heartbeat-runs/r10") else { return nil }
        if method == "POST", path.hasSuffix("/cancel") {
            stopped = .now
            return "{}"
        }
        if path.hasSuffix("/events") {
            let after = query.split(separator: "&").first { $0.hasPrefix("afterSeq=") }.flatMap { Int($0.dropFirst(9)) } ?? 0
            let now = elapsed
            let steps = acpx ? script.filter(\.legacy) : script
            let shown = steps.enumerated().filter { $0.offset + 1 > after && $0.element.at <= now }
            return "[" + shown.map { event($0.offset + 1, $0.element) }.joined(separator: ",") + "]"
        }
        if path.hasSuffix("/log") {
            guard acpx else { return nil }
            let offset = query.split(separator: "&").first { $0.hasPrefix("offset=") }.flatMap { Int($0.dropFirst(7)) } ?? 0
            let now = elapsed
            let rows = acpxScript.filter { $0.at <= now }.map { step -> String in
                let line = (try? JSONSerialization.data(withJSONObject: step.line)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
                let row: [String: Any] = ["ts": (started ?? .now).addingTimeInterval(step.at).formatted(.iso8601), "stream": "stdout", "chunk": line + "\n"]
                return (try? JSONSerialization.data(withJSONObject: row)).map { String(decoding: $0, as: UTF8.self) + "\n" } ?? ""
            }
            let all = Data(rows.joined().utf8)
            let content = offset < all.count ? String(decoding: all[offset...], as: UTF8.self) : ""
            let body: [String: Any] = ["runId": "r10", "store": "local_file", "logRef": "r10.ndjson", "content": content]
            return (try? JSONSerialization.data(withJSONObject: body)).map { String(decoding: $0, as: UTF8.self) }
        }
        let now = elapsed
        let ended = stopped.map { _ in "cancelled" } ?? (now >= finishesAfter ? "succeeded" : nil)
        let startedAt = DemoExtra.ago(300)
        let finished = ended == nil ? "null" : "\"\(Date.now.formatted(.iso8601))\""
        let doing = now < 8 ? "Reading the team review" : now < 17 ? "Researching hiring benchmarks" : now < 26 ? "Writing the hiring plan" : "Posting the plan"
        let statusMessage = ended == nil ? "\"\(doing)\"" : "null"
        return #"{"id":"r10","companyId":"c1","agentId":"ag1","status":"\#(ended ?? "running")","startedAt":"\#(startedAt)","finishedAt":\#(finished),"createdAt":"\#(startedAt)","error":null,"contextSnapshot":{"issueId":"pr1"},"currentStatusMessage":\#(statusMessage),"currentToolName":null,"runtimeMode":"\#(acpx ? "legacy" : "native")"}"#
    }

    private struct Step { let at: TimeInterval; let type: String; let payload: [String: Any]; var legacy = false; var level: String? = nil; var message: String? = nil }

    private static func message(_ at: TimeInterval, _ id: String, _ text: String, delta: Bool = false) -> Step {
        Step(at: at, type: delta ? "item.delta" : "item.completed", payload: ["item": ["id": id, "type": "agent_message", "text": text]])
    }

    private static func tool(_ at: TimeInterval, _ id: String, _ name: String, _ input: [String: Any]) -> Step {
        Step(at: at, type: "item.started", payload: ["item": ["id": id, "type": "tool_use", "name": name, "input": input]])
    }

    private static func result(_ at: TimeInterval, _ id: String, _ text: String) -> Step {
        Step(at: at, type: "item.completed", payload: ["item": ["id": id, "type": "tool_result", "tool_use_id": id, "result": text]])
    }

    private static func exec(_ at: TimeInterval, _ id: String, _ command: String, output: String? = nil, failed: Bool = false) -> Step {
        var payload: [String: Any] = ["schema": "paperclip.tool.execution.v1", "executionId": id, "transport": "process", "operation": "execute", "name": command]
        if let output { payload["output"] = output; payload["status"] = failed ? "failed" : "completed" }
        return Step(at: at, type: output == nil ? "tool.execution.started" : "tool.execution.completed", payload: payload)
    }

    private static let plan = """
    Three gaps stand out for Q1:

    1. **Finance**: Summit is at 92% of its budget closing December. A second finance agent for invoicing and payouts frees Summit for forecasting.
    2. **Client delivery**: Meridian phase 2 and Northwind start in January. One delivery lead agent keeps both on track.
    3. **Support**: Harbor is paused. A support agent with the help centre and Intercom covers the weekend queue.

    Cost: about **$1,450 a month** in model spend, inside the $2,000 you set for new agents. I would hire Finance first.
    """

    nonisolated(unsafe) private static let script: [Step] = {
        let parts = plan.split(separator: "\n\n", maxSplits: 2).map(String.init)
        return [
            Step(at: 0, type: "lifecycle", payload: [:], legacy: true, message: "run started"),
            message(0.6, "m1", "I'll start with the team review from December and the open roles, then draft the Q1 plan."),
            exec(2, "e1", "gsam issues list --assignee everest --status in_progress"),
            exec(3.4, "e1", "gsam issues list --assignee everest --status in_progress", output: "GRE-4240  Plan the Q1 hiring for the agent team\nGRE-4241  Review the new board header with Mica"),
            tool(4.8, "t1", "Read", ["file_path": "/workspace/greatstone/plans/2026-q4-team-review.md"]),
            result(6, "t1", "# Q4 team review\n\n- Summit: 92% of budget, invoicing backlog of 31\n- Harbor: paused since 3 Dec\n- Mica: on track"),
            Step(at: 7.5, type: "research.started", payload: ["schema": "paperclip.research.v1", "researchId": "rs1", "query": "AI agent team sizing for a 10-person consultancy", "status": "running"]),
            Step(at: 9.5, type: "research.completed", payload: ["schema": "paperclip.research.v1", "researchId": "rs1", "query": "AI agent team sizing for a 10-person consultancy", "status": "completed"]),
            tool(10.5, "t2", "WebFetch", ["url": "https://www.greatstone.example/careers/agent-roles", "prompt": "List the open agent roles"]),
            result(11.8, "t2", "Open roles: Finance agent, Delivery lead agent, Support agent"),
            message(13, "m2", parts[0] + "\n\n", delta: true),
            message(14, "m2", parts[1] + "\n\n", delta: true),
            message(15, "m2", parts[2], delta: true),
            message(15.6, "m2", plan),
            tool(16.5, "t3", "Edit", ["file_path": "/workspace/greatstone/plans/2027-q1-hiring.md", "old_string": "## Roles\n", "new_string": "## Roles\n- Finance agent (January)\n- Delivery lead agent (January)\n- Support agent (February)\n"]),
            result(17.6, "t3", "Updated plans/2027-q1-hiring.md (+3 lines)"),
            exec(18.6, "e2", "pnpm gsam:check plans/2027-q1-hiring.md"),
            exec(20, "e2", "pnpm gsam:check plans/2027-q1-hiring.md", output: "✗ budget: the Support line has no monthly cap", failed: true),
            Step(at: 20.6, type: "error", payload: [:], legacy: true, level: "error", message: "Plan check failed: the Support line has no monthly cap."),
            message(22, "m3", "Added a **$400 monthly cap** to the Support line. Checking again."),
            exec(23, "e3", "pnpm gsam:check plans/2027-q1-hiring.md"),
            exec(24.4, "e3", "pnpm gsam:check plans/2027-q1-hiring.md", output: "✓ 3 roles, $1,450 a month, all lines capped"),
            exec(26, "e4", "gsam comment GRE-4240 --file plans/2027-q1-hiring.md"),
            exec(27.2, "e4", "gsam comment GRE-4240 --file plans/2027-q1-hiring.md", output: "Posted comment c-8812 on GRE-4240"),
            message(29, "m4", "The plan is on GRE-4240 for your review. I'll start hiring the finance agent once you approve."),
            Step(at: 31, type: "run.result.accepted", payload: ["schema": "paperclip.run_result.v1", "summary": "Q1 hiring plan drafted: 3 roles, $1,450 a month, waiting for your review."]),
        ]
    }()

    private static func say(_ text: String) -> [String: Any] { ["type": "acpx.text_delta", "text": text, "channel": "output"] }

    private static func call(_ id: String, _ name: String, _ status: String, input: [String: Any]? = nil, text: String? = nil) -> [String: Any] {
        var line: [String: Any] = ["type": "acpx.tool_call", "toolCallId": id, "name": name, "status": status]
        if let input { line["input"] = input }
        if let text { line["text"] = text }
        return line
    }

    /// The same run as the acpx engine logs it.
    nonisolated(unsafe) private static let acpxScript: [(at: TimeInterval, line: [String: Any])] = {
        let parts = plan.split(separator: "\n\n", maxSplits: 2).map(String.init)
        let check = "pnpm gsam:check plans/2027-q1-hiring.md"
        return [
            (0.4, ["type": "acpx.session", "agent": "claude", "acpSessionId": "s-1"]),
            (0.6, say("I'll start with the team review from December and the open roles, ")),
            (1.0, say("then draft the Q1 plan.")),
            (2, call("c1", "Terminal", "pending", input: ["command": "gsam issues list --assignee everest --status in_progress"])),
            (3.4, call("c1", "Terminal", "completed", text: "GRE-4240  Plan the Q1 hiring for the agent team\nGRE-4241  Review the new board header with Mica")),
            (4.8, call("c2", "Read", "in_progress", input: ["file_path": "/workspace/greatstone/plans/2026-q4-team-review.md"])),
            (6, ["type": "acpx.tool_result", "toolCallId": "c2", "name": "Read", "content": "# Q4 team review\n\n- Summit: 92% of budget, invoicing backlog of 31\n- Harbor: paused since 3 Dec\n- Mica: on track"]),
            (6.8, ["type": "acpx.status", "tag": "usage_update", "used": 41_000, "size": 200_000]),
            (7.5, call("c3", "WebFetch", "in_progress", input: ["url": "https://www.greatstone.example/careers/agent-roles", "prompt": "List the open agent roles"])),
            (9, call("c3", "WebFetch", "completed", text: "Open roles: Finance agent, Delivery lead agent, Support agent")),
            (10, say(parts[0] + "\n\n")),
            (11, say(parts[1] + "\n\n")),
            (12, say(parts[2])),
            (13, call("c4", "Edit", "in_progress", input: ["file_path": "/workspace/greatstone/plans/2027-q1-hiring.md", "old_string": "## Roles\n", "new_string": "## Roles\n- Finance agent (January)\n"])),
            (14, call("c4", "Edit", "completed", text: "Updated plans/2027-q1-hiring.md (+3 lines)")),
            (14.8, call("c5", "Terminal", "in_progress", input: ["command": check])),
            (15.8, call("c5", "Terminal", "failed", text: "✗ budget: the Support line has no monthly cap")),
            (17, say("Added a **$400 monthly cap** to the Support line. Checking again.")),
            (18, call("c6", "Terminal", "in_progress", input: ["command": check])),
            (19.4, call("c6", "Terminal", "completed", text: "✓ 3 roles, $1,450 a month, all lines capped")),
            (21, call("c7", "Terminal", "in_progress", input: ["command": "gsam comment GRE-4240 --file plans/2027-q1-hiring.md"])),
            (22.2, call("c7", "Terminal", "completed", text: "Posted comment c-8812 on GRE-4240")),
            (24, say("The plan is on GRE-4240 for your review. I'll start hiring the finance agent once you approve.")),
            (26, ["type": "acpx.result", "summary": "end_turn", "stopReason": "end_turn"]),
        ]
    }()

    private static func event(_ seq: Int, _ step: Step) -> String {
        let at = (started ?? .now).addingTimeInterval(step.at).formatted(.iso8601)
        var row: [String: Any] = ["id": seq, "companyId": "c1", "runId": "r10", "agentId": "ag1", "seq": seq, "eventType": step.type, "createdAt": at]
        row["level"] = step.level ?? "info"
        if let message = step.message { row["message"] = message }
        if !step.legacy {
            row["payload"] = ["prpEvent": ["schema": "paperclip.prp.event.v1", "schemaVersion": 1, "runId": "r10", "eventType": step.type, "emittedAt": at, "payload": step.payload]]
        }
        return (try? JSONSerialization.data(withJSONObject: row)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }
}
#endif
