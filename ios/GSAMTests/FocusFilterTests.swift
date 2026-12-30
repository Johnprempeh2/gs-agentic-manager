import Testing
import UserNotifications
@testable import GSAM

@Suite struct FocusFilterTests {
    private func reaches(_ kind: String, messages: Bool = false, decisions: Bool = false, updates: Bool = false) -> Bool? {
        let filter = GSAMFocusFilter()
        filter.messages = messages
        filter.decisions = decisions
        filter.updates = updates
        return filter.appContext.notificationFilterPredicate?.evaluate(with: kind)
    }

    /// The words are the server's (`filter-criteria` in apns.ts).
    @Test func onlyTheChosenAlertsReachYou() {
        #expect(reaches("message", messages: true) == true)
        #expect(reaches("decision", messages: true) == false)
        #expect(reaches("decision", decisions: true, updates: true) == true)
        #expect(reaches("update", decisions: true, updates: true) == true)
        #expect(reaches("message") == false)
    }

    @Test func theAppsOwnAlertsSayWhatTheyAreAbout() {
        let content = UNMutableNotificationContent()
        content.kind = .decision
        #expect(content.filterCriteria == "decision")
        #expect(content.kind == .decision)
    }
}
