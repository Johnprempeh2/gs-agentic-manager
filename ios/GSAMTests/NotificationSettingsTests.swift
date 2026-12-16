import Foundation
import Testing
@testable import GSAM

@Suite struct NotificationSettingsTests {
    @Test func readsThePreferencesAndAPause() async throws {
        let json = #"{"decisions":true,"teamChat":false,"quietHoursStart":22,"quietHoursEnd":7,"pausedUntil":"2099-01-01T08:00:00.000Z"}"#
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/notification-preferences", FakeTransport.Reply(body: json))
        let client = GSAMClient(baseURL: URL(string: "https://gsam.test")!, token: "t", transport: transport)
        let prefs = try await client.notificationPrefs(companyId: "c1")
        #expect(prefs.decisions == true)
        #expect(prefs.teamChat == false)
        #expect(prefs.quietHoursStart == 22)
        #expect(prefs.isPaused)
    }
}
