import Foundation
import Synchronization
import Testing
@testable import GSAM

/// The performance pass: shared GETs, loads that run together, and screens
/// that do not reload what they just loaded.
///
/// Every session reads `clock`, which moves only when a test moves it: on a
/// stalled CI runner more than `Freshness.window` passed between a load and
/// the next `loadIfStale()`, so a fresh load looked stale (GRE-9530, run
/// 50823277415). The waits have no deadline of their own (`waitFor`); the
/// time limit only stops a hang.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct PerfTests {
    let fake = FakeTransport()
    let clock = TestClock()

    func client(_ transport: HTTPTransport) -> GSAMClient {
        let clock = clock
        let now: @Sendable () -> Date = { clock.now }
        return GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport,
                          agentsStore: AgentsStore(now: now), taskTitles: TaskTitles(now: now), now: now)
    }

    func session(_ transport: HTTPTransport, companies: Int = 1) -> Session {
        Session(
            client: client(transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: (1 ... companies).map { Company(id: "c\($0)", name: "Company \($0)", issuePrefix: "C\($0)") }
        )
    }

    // MARK: In-flight GETs

    /// Waits until `condition` holds, however slow the runner (`waitFor`).
    func until(_ condition: () -> Bool) async {
        await waitFor { condition() }
    }

    func agentsURL(_ company: String) -> URL {
        URL(string: "\(Fixtures.baseURL.absoluteString)/api/companies/\(company)/agents")!
    }

    @Test func twoIdenticalGETsAtOnceMakeOneRequest() async throws {
        fake.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","status":"idle"}]"#)
        let gate = GatedTransport(fake)
        let client = client(gate)
        let first = Task { try await client.agents(companyId: "c1") }
        let second = Task { try await client.agents(companyId: "c1") }
        await until { client.inFlight.waiters(agentsURL("c1")) == 2 }
        gate.open()
        #expect(try await first.value.map(\.id) == ["ag1"])
        #expect(try await second.value.map(\.id) == ["ag1"])
        #expect(gate.count == 1)
        // Once answered, the next GET asks again: nothing is kept in flight.
        // (Agents themselves are kept for the window: `BatteryTests`.)
        client.agentsStore.clear()
        _ = try await client.agents(companyId: "c1")
        #expect(gate.count == 2)
    }

    /// The gap that made Today ask twice on a busy phone: the answer was no
    /// longer shared, and not saved yet. It is saved while still shared.
    @Test func anAnswerIsSavedBeforeItStopsBeingShared() async throws {
        fake.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","status":"idle"}]"#)
        let client = client(fake)
        let request = try client.makeRequest("GET", "/api/companies/c1/agents")
        let url = try #require(request.url)
        let shared = Mutex(0)
        _ = try await client.inFlight.send(request, via: fake) { _, _ in
            let waiting = client.inFlight.waiters(url)
            shared.withLock { $0 = waiting }
        }
        #expect(shared.withLock { $0 } == 1)
        #expect(client.inFlight.waiters(url) == 0)
    }

    /// The rest of that gap: a caller that looked before the answer was saved
    /// and asks after it stopped being shared does not ask the server.
    @Test func aCallerThatLookedTooEarlyUsesTheSavedAnswer() async throws {
        fake.on("GET /api/companies/c1/agents", json: "[]")
        let client = client(fake)
        let request = try client.makeRequest("GET", "/api/companies/c1/agents")
        await #expect(throws: InFlightGETs.AlreadySaved.self) {
            try await client.inFlight.send(request, via: fake, isSaved: { true })
        }
        #expect(fake.sent.isEmpty)
        #expect(client.inFlight.waiters(agentsURL("c1")) == 0)
        _ = try await client.inFlight.send(request, via: fake, isSaved: { false })
        #expect(fake.sent.count == 1)
    }

    @Test func aRefusedAgentsListIsNotSaved() async throws {
        fake.on("GET /api/companies/c1/agents", json: "{}", status: 500)
        let client = client(fake)
        await #expect(throws: GSAMError.self) { try await client.agents(companyId: "c1") }
        #expect(client.agentsStore.fresh("c1") == nil)
    }

    @Test func differentGETsAndPOSTsAreNeverShared() async throws {
        fake.on("GET /api/companies/c1/agents", json: "[]")
        fake.on("GET /api/companies/c2/agents", json: "[]")
        fake.on("POST /api/issues/i1/read", json: "{}")
        let gate = GatedTransport(fake)
        let client = client(gate)
        let one = Task { try await client.agents(companyId: "c1") }
        let two = Task { try await client.agents(companyId: "c2") }
        let read1 = Task { try await client.markRead(issueId: "i1") }
        let read2 = Task { try await client.markRead(issueId: "i1") }
        await until { gate.count == 4 }
        gate.open()
        _ = try await (one.value, two.value, read1.value, read2.value)
        #expect(fake.sent.map { "\($0.httpMethod!) \($0.url!.path())" }.sorted() == [
            "GET /api/companies/c1/agents", "GET /api/companies/c2/agents",
            "POST /api/issues/i1/read", "POST /api/issues/i1/read",
        ])
    }

    @Test func anErrorReachesEveryoneWaiting() async {
        fake.on("GET /api/companies/c1/agents", FakeTransport.Reply(error: URLError(.timedOut)))
        let gate = GatedTransport(fake)
        let client = client(gate)
        let first = Task { try await client.agents(companyId: "c1") }
        let second = Task { try await client.agents(companyId: "c1") }
        await until { client.inFlight.waiters(agentsURL("c1")) == 2 }
        gate.open()
        let (a, b) = await (first.result, second.result)
        #expect(throws: GSAMError.cannotReach) { try a.get() }
        #expect(throws: GSAMError.cannotReach) { try b.get() }
        #expect(gate.count == 1)
    }

    @Test func oneWaiterLeavingDoesNotStopTheOthersAnswer() async throws {
        fake.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","status":"idle"}]"#)
        let gate = GatedTransport(fake)
        let client = client(gate)
        let url = agentsURL("c1")
        let leaving = Task { try await client.agents(companyId: "c1") }
        await until { client.inFlight.waiters(url) == 1 }
        let staying = Task { try await client.agents(companyId: "c1") }
        await until { client.inFlight.waiters(url) == 2 }
        leaving.cancel()
        await until { client.inFlight.waiters(url) == 1 }
        gate.open()
        #expect(try await staying.value.map(\.id) == ["ag1"])
        #expect(gate.count == 1)
    }

    @Test func theLastWaiterLeavingStopsTheRequest() async throws {
        fake.on("GET /api/companies/c1/agents", json: "[]")
        let gate = GatedTransport(fake)
        let client = client(gate)
        let leaving = Task { try await client.agents(companyId: "c1") }
        await until { client.inFlight.waiters(agentsURL("c1")) == 1 }
        leaving.cancel()
        // Nobody waits: the request is cancelled and forgotten, so the next GET asks anew.
        await until { client.inFlight.waiters(agentsURL("c1")) == 0 }
        gate.open()
        _ = await leaving.result
        _ = try await client.agents(companyId: "c1")
        #expect(gate.count == 2)
    }

    // MARK: Loads that run together

    @Test func spotlightAsksEveryCompanyAtOnce() async {
        fake.on("/projects", json: "[]")
        let gate = GatedTransport(fake)
        let indexing = Task { await Spotlight.indexProjects(session(gate, companies: 3)) }
        // One after another would hold at one request until the first answers.
        await until { gate.count == 3 }
        #expect(gate.count == 3)
        gate.open()
        await indexing.value
    }

    @Test func modelsSentTogetherShareTheirCommonGETs() async {
        // Today, Messages and Inbox all need each company's agents.
        fake.on("/agents", json: "[]")
        fake.on("/chats", json: "[]")
        fake.on("/team-chats", json: "[]")
        fake.on("/issues", json: "[]")
        let gate = GatedTransport(fake)
        let session = session(gate, companies: 2)
        let client = session.client
        let messages = ConversationsModel(session: session)
        let inbox = InboxModel(session: session)
        let agents = AgentsModel(session: session)
        let loads = Task {
            async let m: Void = messages.load()
            async let i: Void = inbox.load()
            async let a: Void = agents.load()
            _ = await (m, i, a)
        }
        await until { client.inFlight.waiters(agentsURL("c1")) == 3 && client.inFlight.waiters(agentsURL("c2")) == 3 }
        gate.open()
        await loads.value
        let agentGETs = fake.sent.filter { $0.url!.path().hasSuffix("/agents") }
        #expect(agentGETs.count == 2) // one per company, not three
    }

    // MARK: Freshness

    @Test func freshnessLastsTheWindowForTheSameKey() {
        let now = clock.now
        var freshness = Freshness()
        #expect(!freshness.isFresh(now: now))
        freshness.mark(now: now)
        #expect(freshness.isFresh(now: now.addingTimeInterval(Freshness.window - 1)))
        #expect(!freshness.isFresh(now: now.addingTimeInterval(Freshness.window + 1)))
        freshness.mark("mine", now: now)
        #expect(freshness.isFresh(for: "mine", now: now))
        #expect(!freshness.isFresh(for: "unread", now: now))
    }

    @Test func comingBackSkipsAFreshLoadButNotAForcedOrStaleOne() async {
        fake.on("GET /api/companies/c1/decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        let model = DecisionsModel(session: session(fake))
        await model.loadIfStale()
        await model.loadIfStale()
        #expect(fake.sent.count == 1)
        // Pull to refresh, a decision taken, the minute's refresh: always load.
        await model.load()
        #expect(fake.sent.count == 2)
        clock.advance(.seconds(Freshness.window + 1))
        await model.loadIfStale()
        #expect(fake.sent.count == 3)
    }

    @Test func twoScreensOpeningTogetherLoadOnce() async {
        fake.on("GET /api/companies/c1/decisions-feed", json: #"{"count":0,"assignableAgents":[],"cards":[]}"#)
        let recorder = RecordingTransport(fake, latency: .milliseconds(300))
        let model = DecisionsModel(session: session(recorder))
        let first = Task { await model.loadIfStale() }
        // The second asks while the first is on its way: it waits for that one.
        await until { !recorder.entries.isEmpty }
        await model.loadIfStale()
        await first.value
        #expect(recorder.entries.count == 1)
        #expect(model.state != .loading)
    }

    @Test func aFailedLoadIsNeverFresh() async {
        fake.on("GET /api/companies/c1/decisions-feed",
                FakeTransport.Reply(body: #"{"count":0,"assignableAgents":[],"cards":[]}"#),
                FakeTransport.Reply(status: 500, body: "{}"))
        let model = DecisionsModel(session: session(fake))
        await model.load()
        await model.load()
        await model.loadIfStale()
        #expect(fake.sent.count == 3)
    }

    @Test func anotherFilterAlwaysLoads() async {
        fake.on("/agents", json: "[]")
        fake.on("/issues", json: "[]")
        let model = InboxModel(session: session(fake))
        func count(_ suffix: String) -> Int { fake.sent.filter { $0.url?.path().hasSuffix(suffix) == true }.count }
        await model.loadIfStale()
        #expect(count("/agents") == 1)
        #expect(count("/issues") == 1)
        await model.loadIfStale()
        #expect(fake.sent.count == 2)
        model.filter = .unread
        await model.loadIfStale()
        // The issues again (Unread asks for the unread ones and the rest, for
        // their main tasks); the agents are still fresh in the session's store.
        #expect(count("/issues") == 3)
        #expect(count("/agents") == 1)
        #expect(fake.sent.count == 4)
    }
}

/// Holds every request until `open()`, counting them.
final class GatedTransport: HTTPTransport, @unchecked Sendable {
    let inner: HTTPTransport
    private let lock = NSLock()
    private var isOpen = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    private var sent = 0

    init(_ inner: HTTPTransport) { self.inner = inner }

    var count: Int { lock.withLock { sent } }

    func open() {
        let resume = lock.withLock { isOpen = true; defer { waiting = [] }; return waiting }
        resume.forEach { $0.resume() }
    }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        lock.withLock { sent += 1 }
        await withCheckedContinuation { continuation in
            let now = lock.withLock {
                if isOpen { return true }
                waiting.append(continuation)
                return false
            }
            if now { continuation.resume() }
        }
        try Task.checkCancellation()
        return try await inner.send(request)
    }
}
