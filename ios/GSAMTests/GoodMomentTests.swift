import Foundation
import Testing
@testable import GSAM

@Suite struct GoodMomentTests {
    @Test func splintersFlyOutFallAndAreGone() {
        #expect(Splinter.burst(at: 0).allSatisfy { $0.x == 0 && $0.y == 0 && $0.opacity == 1 })
        let early = Splinter.burst(at: 0.4), late = Splinter.burst(at: 1.9)
        #expect(early.count == 36)
        #expect(early.contains { $0.y < -40 } && early.contains { $0.x > 40 } && early.contains { $0.x < -40 }, "to every side")
        #expect(late.map(\.y).reduce(0, +) > early.map(\.y).reduce(0, +), "and down")
        #expect(late[0].opacity < 0.5)
        #expect(Splinter.burst(at: Splinter.seconds).isEmpty && Splinter.burst(at: -1).isEmpty)
    }
}
