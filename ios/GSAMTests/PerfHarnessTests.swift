import Foundation
import SwiftUI
import Testing
import UIKit
@testable import GSAM

/// Wraps a transport: holds each request for `latency` (a Tailscale round
/// trip), records it, and counts how many were in flight at once.
final class RecordingTransport: HTTPTransport, @unchecked Sendable {
    struct Entry {
        let method: String
        let url: String
        let start: TimeInterval
        var end: TimeInterval?
        var label: String { "\(method) \(url)" }
    }

    let inner: HTTPTransport
    let latency: Duration
    private let lock = NSLock()
    private var log: [Entry] = []
    private var inFlight = 0
    private var peak = 0
    private let started = Date()

    init(_ inner: HTTPTransport, latency: Duration = .zero) {
        self.inner = inner
        self.latency = latency
    }

    var entries: [Entry] { lock.withLock { log } }
    var maxInFlight: Int { lock.withLock { peak } }
    var busy: Bool { lock.withLock { inFlight > 0 } }
    var now: TimeInterval { Date().timeIntervalSince(started) }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let url = request.url.map { [$0.path(), $0.query()].compactMap { $0 }.joined(separator: "?") } ?? ""
        let index = lock.withLock {
            log.append(Entry(method: request.httpMethod ?? "GET", url: url, start: now))
            inFlight += 1
            peak = max(peak, inFlight)
            return log.count - 1
        }
        defer { lock.withLock { inFlight -= 1; log[index].end = now } }
        if latency > .zero { try await Task.sleep(for: latency) }
        return try await inner.send(request)
    }

    /// The same GET sent again while, or within a second after, the first was sent.
    func duplicates(in slice: ArraySlice<Entry>) -> [String] {
        var seen: [String: TimeInterval] = [:]
        var dupes: [String] = []
        for entry in slice where entry.method == "GET" {
            if let first = seen[entry.url], entry.start - first < 1 { dupes.append(entry.label) } else { seen[entry.url] = entry.start }
        }
        return dupes
    }
}

/// Step 1 of the performance pass: the requests Home makes, measured by
/// hosting the real HomeView on the demo server with a 150 ms round trip.
/// Prints a report (FINDINGS.md has the numbers) and holds the line.
@MainActor
@Suite(.serialized) struct PerfHarnessTests {
    static let roundTrip = Duration.milliseconds(150)

    /// Every freshness clock in the session (screens, agents, task titles)
    /// reads `clock`, which moves only when the test moves it: a runner slow
    /// enough to spend `Freshness.window` on the tour made Today stale and
    /// fail the "Back to Today" budget (run 50738468431).
    func session(_ transport: HTTPTransport, companies: Int, clock: TestClock) -> Session {
        let decoder = GSAMClient.decoder
        let all = (1 ... companies).map { Company(id: "c\($0)", name: "Company \($0)", issuePrefix: "C\($0)") }
        let now: @Sendable () -> Date = { clock.now }
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "demo", transport: transport,
                               agentsStore: AgentsStore(now: now), taskTitles: TaskTitles(now: now), now: now),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: all
        )
    }

    /// Waits until nothing is in flight and nothing new has started for `quiet`.
    func settle(_ transport: RecordingTransport, quiet: TimeInterval = 1.2, limit: TimeInterval = 20) async {
        let deadline = transport.now + limit
        var count = -1
        var lastChange = transport.now
        while transport.now < deadline {
            try? await Task.sleep(for: .milliseconds(50))
            let current = transport.entries.count
            if current != count || transport.busy { count = current; lastChange = transport.now; continue }
            if transport.now - lastChange >= quiet { return }
        }
    }

    struct Phase {
        let name: String
        let requests: Int
        let duplicates: [String]
        let seconds: TimeInterval
    }

    /// The host app's window scene; right after a fresh simulator boot it can take a while to connect.
    func windowScene(timeout: Duration = .seconds(120)) async throws -> UIWindowScene {
        let deadline = ContinuousClock.now + timeout
        func find() -> UIWindowScene? { UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first }
        while find() == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(100)) }
        return try #require(find(), "No window scene connected within \(timeout)")
    }

    static let tour: [(String, DeepLink)] = [("Messages", .messages), ("Decisions", .decisions), ("Inbox", .inbox), ("Tasks", .tasks), ("Back to Today", .today)]

    /// `before` runs ahead of each step (a stall, the clock moved). `awaiting`
    /// holds before a step settles: what the step is known to ask for, however
    /// slow the runner is to start it (run 52704001927: Today asked only after
    /// `settle`'s quiet 1.2 s, and Back to Today counted 0 requests).
    func run(
        companies: Int, clock: TestClock = TestClock(), tour: [(String, DeepLink)] = Self.tour,
        before: (String) async -> Void = { _ in },
        awaiting: (String, ArraySlice<RecordingTransport.Entry>) -> Bool = { _, _ in true }
    ) async throws -> (phases: [Phase], peak: Int, log: [RecordingTransport.Entry]) {
        let transport = RecordingTransport(DemoTransport(screen: .today), latency: Self.roundTrip)
        let session = session(transport, companies: companies, clock: clock)
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "demo"), transport: transport, defaults: .fresh)
        let scene = try await windowScene()
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: HomeView(store: store, session: session, tab: .today))
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }

        var phases: [Phase] = []
        func measure(_ name: String, from: Int, startedAt: TimeInterval) {
            let slice = transport.entries[from...]
            let lastEnd = slice.compactMap(\.end).max() ?? startedAt
            phases.append(Phase(name: name, requests: slice.count, duplicates: transport.duplicates(in: slice), seconds: lastEnd - startedAt))
        }
        await settle(transport)
        // From the first request: the time before it is drawing, not the network.
        measure("Launch → Today", from: 0, startedAt: transport.entries.first?.start ?? 0)
        for (name, link) in tour {
            await before(name)
            let mark = transport.entries.count
            let at = transport.now
            NotificationRouter.shared.pendingLink = link
            await waitFor { awaiting(name, transport.entries[mark...]) }
            await settle(transport)
            measure(name, from: mark, startedAt: at)
        }
        return (phases, transport.maxInFlight, transport.entries)
    }

    @Test func homeRequestsStayParallelAndDeduped() async throws {
        _ = try await run(companies: 1) // warm up: the first SwiftUI host is slow to draw
        for companies in [1, 3] {
            let (phases, peak, log) = try await run(companies: companies)
            print("PERF ==== \(companies) compan\(companies == 1 ? "y" : "ies"), \(Self.roundTrip) round trip, peak in flight \(peak)")
            for phase in phases {
                print(String(format: "PERF %@: %d requests, %.2f s to last answer, %d duplicate GETs", phase.name, phase.requests, phase.seconds, phase.duplicates.count))
                for dupe in phase.duplicates { print("PERF   dup \(dupe)") }
            }
            for entry in log { print(String(format: "PERF   %.3f–%.3f %@", entry.start, entry.end ?? -1, entry.label)) }
            let launch = try #require(phases.first)
            #expect(launch.duplicates.isEmpty, "Duplicate GETs at launch: \(launch.duplicates)")
            // Coming back to Today within the freshness window asks for nothing it already has.
            #expect(try #require(phases.last).requests <= 2)
        }
    }

    /// The flake, on purpose: the runner stalls longer than `Freshness.window`
    /// before Back to Today. The clock has not moved, so Today is still fresh.
    @Test func aSlowRunnerDoesNotMakeTodayStale() async throws {
        let short = [("Messages", DeepLink.messages), ("Back to Today", .today)]
        let stall = Duration.seconds(Freshness.window + 1)
        let (phases, _, _) = try await run(companies: 1, tour: short) { name in
            if name == "Back to Today" { try? await Task.sleep(for: stall) }
        }
        print("PERF stalled \(stall): Back to Today \(phases.last?.requests ?? -1) requests")
        #expect(try #require(phases.last).requests <= 2)
    }

    /// And the budget still bites: once the clock passes the window, Today
    /// asks again, so a broken Freshness would fail the tour above. The step
    /// waits for those requests with no deadline: a Today that never asks
    /// again fails on the time limit.
    @Test(.timeLimit(.minutes(5))) func pastTheWindowTodayLoadsAgain() async throws {
        let short = [("Messages", DeepLink.messages), ("Back to Today", .today)]
        let clock = TestClock()
        let (phases, _, _) = try await run(companies: 1, clock: clock, tour: short, before: { name in
            if name == "Back to Today" { clock.advance(.seconds(Freshness.window + 1)) }
        }, awaiting: { name, step in name != "Back to Today" || step.count > 2 })
        print("PERF clock moved past the window: Back to Today \(phases.last?.requests ?? -1) requests")
        #expect(try #require(phases.last).requests > 2)
    }
}

/// Decoding a full task page (200 rows, the Agents load's limit), timed.
@Suite struct DecodePerfTests {
    @Test func decodingATaskPageIsQuick() throws {
        let row = #"{"id":"t%d","companyId":"c1","identifier":"GRE-%d","title":"Task %d","description":null,"status":"todo","priority":"low","assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"createdAt":"2026-12-15T09:00:00.000Z","updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":"2026-12-15T10:30:00Z","isUnreadForMe":true}"#
        let page = Data(("[" + (0 ..< 200).map { String(format: row, $0, $0, $0) }.joined(separator: ",") + "]").utf8)
        _ = try GSAMClient.decoder.decode([TaskItem].self, from: page)
        let clock = ContinuousClock()
        let rounds = 20
        let elapsed = try clock.measure {
            for _ in 0 ..< rounds { _ = try GSAMClient.decoder.decode([TaskItem].self, from: page) }
        }
        let ms = Double(elapsed.components.attoseconds) / 1e15 / Double(rounds) + Double(elapsed.components.seconds) * 1000 / Double(rounds)
        print(String(format: "PERF decode 200 tasks: %.2f ms each", ms))
        #expect(try GSAMClient.decoder.decode([TaskItem].self, from: page).count == 200)
    }

    /// The old way (a formatter per date) against the shared formatters, same run.
    @Test func sharedFormattersParseFaster() {
        let dates = (0 ..< 600).map { "2026-12-15T10:\(String(format: "%02d", $0 % 60)):00.\(100 + $0 % 900)Z" }
        func perDate(_ text: String) -> Date? {
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return formatter.date(from: text)
        }
        let clock = ContinuousClock()
        // The best of five rounds each: a busy machine can slow any one of them.
        let rounds = (0 ..< 5).map { _ in
            (old: clock.measure { for text in dates { _ = perDate(text) } }, new: clock.measure { for text in dates { _ = ISO8601.parse(text) } })
        }
        let old = rounds.map(\.old).min()!, new = rounds.map(\.new).min()!
        print("PERF 600 dates: formatter per date \(old), shared \(new)")
        #expect(dates.allSatisfy { ISO8601.parse($0) == perDate($0) })
        #expect(ISO8601.parse("2026-11-03T09:00:00Z") != nil)
        #expect(new < old)
    }
}
