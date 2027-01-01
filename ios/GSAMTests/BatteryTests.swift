import Foundation
import Testing
import UIKit
@testable import GSAM

/// Idle battery: loops that stop when nobody sees them, agents asked for
/// once a window, and an avatar cache that lets go.
@MainActor
@Suite struct BatteryTests {
    // MARK: The motion gate

    @Test func movesOnlyWhenVisibleAndActive() {
        let state = MotionState(active: true, reduceMotion: false, lowPower: false)
        #expect(state.allows(visible: true))
        #expect(!state.allows(visible: false))
        #expect(!MotionState(active: false).allows(visible: true))
    }

    @Test func reduceMotionAndLowPowerStopEverything() {
        #expect(!MotionState(active: true, reduceMotion: true, lowPower: false).allows(visible: true))
        #expect(!MotionState(active: true, reduceMotion: false, lowPower: true).allows(visible: true))
    }

    @Test func ringsShareOneClockThatStopsWithTheLastRing() async {
        let clock = RingClock()
        clock.join()
        clock.join()
        clock.join()
        #expect(clock.riders == 3)
        #expect(clock.isTicking)
        clock.leave()
        clock.leave()
        #expect(clock.isTicking)
        clock.leave()
        #expect(!clock.isTicking)
        clock.leave()
        #expect(clock.riders == 0)
    }

    @Test func theClockGoesRoundOncePerPeriod() {
        let clock = RingClock()
        let start = Date(timeIntervalSinceReferenceDate: 24)
        clock.tick(now: start)
        #expect(abs(clock.turn) < 0.0001)
        clock.tick(now: start + RingClock.period / 4)
        #expect(abs(clock.turn - 0.25) < 0.0001)
    }

    // MARK: Agents store

    final class Clock: @unchecked Sendable {
        var now = Date(timeIntervalSinceReferenceDate: 1000)
    }

    func client(_ transport: HTTPTransport, clock: Clock) -> GSAMClient {
        GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport, agentsStore: AgentsStore(now: { clock.now }))
    }

    func agentGETs(_ fake: FakeTransport) -> Int {
        fake.sent.filter { $0.httpMethod == "GET" && $0.url?.path().hasSuffix("/agents") == true }.count
    }

    @Test func severalReadersInTheWindowFetchOnceThenAgainAfter() async throws {
        let fake = FakeTransport()
        fake.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","status":"idle"}]"#)
        let clock = Clock()
        let client = client(fake, clock: clock)
        // Agents, Messages, Inbox and Tasks, one after another.
        for _ in 0 ..< 4 { #expect(try await client.agents(companyId: "c1").map(\.id) == ["ag1"]) }
        #expect(agentGETs(fake) == 1)
        clock.now += Freshness.window - 1
        _ = try await client.agents(companyId: "c1")
        #expect(agentGETs(fake) == 1)
        clock.now += 2
        _ = try await client.agents(companyId: "c1")
        #expect(agentGETs(fake) == 2)
    }

    @Test func eachCompanyIsKeptApartAndAWriteAsksAfresh() async throws {
        let fake = FakeTransport()
        fake.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","status":"idle"}]"#)
        fake.on("GET /api/companies/c2/agents", json: #"[{"id":"ag2","name":"Mica","status":"idle"}]"#)
        fake.on("POST /api/agents/ag1/pause", json: #"{"id":"ag1","name":"Everest","status":"paused"}"#)
        let client = client(fake, clock: Clock())
        #expect(try await client.agents(companyId: "c1").map(\.id) == ["ag1"])
        #expect(try await client.agents(companyId: "c2").map(\.id) == ["ag2"])
        #expect(agentGETs(fake) == 2)
        _ = try await client.pauseAgent(id: "ag1")
        _ = try await client.agents(companyId: "c1")
        #expect(agentGETs(fake) == 3)
    }

    @Test func aFailedFetchIsNotKept() async throws {
        let fake = FakeTransport()
        fake.on("GET /api/companies/c1/agents", .init(status: 500), .init(body: "[]"))
        let client = client(fake, clock: Clock())
        await #expect(throws: GSAMError.self) { try await client.agents(companyId: "c1") }
        #expect(try await client.agents(companyId: "c1").isEmpty)
        #expect(agentGETs(fake) == 2)
    }

    // MARK: Avatar cache

    static func image(side: CGFloat) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            UIColor.green.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        }
    }

    @Test func theAvatarCacheIsBounded() async {
        let shared = AvatarCache.shared.images
        #expect(shared.countLimit == 200)
        #expect(shared.totalCostLimit == 40 * 1024 * 1024)
        #expect(AvatarCache.cost(Self.image(side: 100)) >= 100 * 100 * 4)

    }

    @Test func aMemoryWarningEmptiesTheAvatarCache() async {
        // Its own centre: the other tests' caches must keep their pictures.
        let center = NotificationCenter(), cache = AvatarCache(center: center)
        await cache.keep(Self.image(side: 8), for: "gem")
        #expect(cache.images.object(forKey: "gem") != nil)
        center.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        #expect(cache.images.object(forKey: "gem") == nil)
    }
}
