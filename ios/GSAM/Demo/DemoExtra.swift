#if DEBUG
import Foundation

/// Sample answers for the newer screens, kept apart from DemoMode so each
/// feature owns its own sample data. Nil means "not mine".
enum DemoExtra {
    static func body(path: String, query: String, method: String, empty: Bool) -> String? {
        if path.hasSuffix("/notification-preferences") {
            return #"{"decisions":true,"assignedTasks":true,"teamChat":false,"finishedWork":true,"dealsClosed":true,"morningSummary":true,"morningSummaryHour":8,"eveningSummary":false,"eveningSummaryHour":18,"weeklyReport":true,"quietHoursStart":22,"quietHoursEnd":7,"quietWeekends":false,"pausedUntil":null}"#
        }
        if path.hasPrefix("/api/cases/"), path.hasSuffix("/events") {
            return #"[{"id":"e2","kind":"stage_changed","createdAt":"\#(ago(3 * 86_400))","actorAgentName":"Everest"},{"id":"e1","kind":"created","createdAt":"\#(ago(20 * 86_400))","actorAgentName":null}]"#
        }
        if path.hasSuffix("/push/test") { return #"{"targets":1,"delivered":1}"# }
        return DemoInbox.body(path: path, query: query, method: method, empty: empty)
            ?? DemoWorkspace.body(path: path, method: method, empty: empty)
    }

    static func ago(_ seconds: TimeInterval) -> String {
        Date().addingTimeInterval(-seconds).formatted(.iso8601)
    }
}

#endif
