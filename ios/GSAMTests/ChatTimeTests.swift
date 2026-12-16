import Foundation
import Testing
@testable import GSAM

@Suite struct ChatTimeTests {
    @Test func clockIsTwentyFourHourWithLeadingZeros() throws {
        let utc = try #require(TimeZone(identifier: "UTC"))
        let date = try #require(ISO8601DateFormatter().date(from: "2026-12-16T00:24:00Z"))
        #expect(ChatTime.clock(date, timeZone: utc) == "00:24")
        #expect(ChatTime.clock(date.addingTimeInterval(14 * 3600), timeZone: utc) == "14:24")
    }
}
