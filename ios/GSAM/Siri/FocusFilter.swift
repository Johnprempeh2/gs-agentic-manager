import AppIntents
import UserNotifications

/// What an alert is about, for a Focus to sort by. The server puts the same
/// words on its pushes (`filter-criteria`).
enum AlertKind: String, CaseIterable, Sendable {
    case message, decision, update
}

extension UNMutableNotificationContent {
    var kind: AlertKind? {
        get { filterCriteria.flatMap(AlertKind.init) }
        set { filterCriteria = newValue?.rawValue }
    }
}

/// Settings, Focus, Focus Filters, GSAM: which alerts come through in Work,
/// Sleep or any other Focus. iOS does the filtering; the rest wait in
/// Notification Centre.
struct GSAMFocusFilter: SetFocusFilterIntent {
    static let title: LocalizedStringResource = "Choose GSAM alerts"
    static let description: IntentDescription? = "Pick which GSAM alerts reach you while this Focus is on. The others wait quietly in Notification Centre."

    @Parameter(title: "Messages from agents", default: true) var messages: Bool
    @Parameter(title: "Decisions that need you", default: true) var decisions: Bool
    @Parameter(title: "Finished work and summaries", default: false) var updates: Bool

    var allowed: [AlertKind] {
        [messages ? .message : nil, decisions ? .decision : nil, updates ? .update : nil].compactMap { $0 }
    }

    var displayRepresentation: DisplayRepresentation {
        let names = [messages ? "messages" : nil, decisions ? "decisions" : nil, updates ? "updates" : nil].compactMap { $0 }
        return DisplayRepresentation(title: "GSAM alerts", subtitle: "\(names.isEmpty ? "None" : names.formatted(.list(type: .and)).capitalizedFirst)")
    }

    var appContext: FocusFilterAppContext {
        FocusFilterAppContext(notificationFilterPredicate: NSPredicate(format: "SELF IN %@", allowed.map(\.rawValue)))
    }

    func perform() async throws -> some IntentResult { .result() }
}
