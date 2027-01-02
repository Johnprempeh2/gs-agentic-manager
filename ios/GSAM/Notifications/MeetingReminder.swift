import SwiftUI
import UserNotifications

/// "What was agreed?": an alert on this device the moment a meeting with other
/// people ends. The answer can be typed or dictated in the alert itself, and
/// goes to the lead agent with a request for follow-up tasks. Off until asked for.
enum MeetingReminder {
    static let key = "meetings.remind"
    static let categoryId = "MEETING_ENDED"
    static let writeUpAction = "MEETING_WRITE_UP"
    static let prefix = "gsam.meeting."
    /// Seven days ahead, so a quiet week without opening GSAM is still covered.
    static let ahead: TimeInterval = 7 * 86_400
    /// iOS keeps 64 waiting alerts an app at most, and GSAM has others.
    static let most = 30

    static func category() -> UNNotificationCategory {
        let write = UNTextInputNotificationAction(
            identifier: writeUpAction, title: "Write it up", options: [.authenticationRequired],
            textInputButtonTitle: "Send", textInputPlaceholder: "What was agreed?"
        )
        return UNNotificationCategory(identifier: categoryId, actions: [write], intentIdentifiers: [], options: [])
    }

    static func requests(_ events: [Meeting], now: Date, calendar: Calendar = .current) -> [UNNotificationRequest] {
        events
            .filter { $0.canWriteUp && $0.end > now && $0.end < now.addingTimeInterval(ahead) }
            .sorted { $0.end < $1.end }
            .prefix(most)
            .map { meeting in
                let content = UNMutableNotificationContent()
                content.title = "\(meeting.title) has finished"
                content.body = "What was agreed? Your lead agent can make the follow-up tasks."
                content.sound = .default
                content.categoryIdentifier = categoryId
                content.threadIdentifier = "meetings"
                content.kind = .update
                content.userInfo = ["link": DeepLink.today.url.absoluteString, "meeting": meeting.occurrence, "opening": meeting.writeUpMessage]
                return UNNotificationRequest(identifier: prefix + meeting.occurrence, content: content, trigger: UNCalendarNotificationTrigger(
                    dateMatching: calendar.dateComponents([.year, .month, .day, .hour, .minute], from: meeting.end), repeats: false))
            }
    }

    /// Follows the calendar: a moved or cancelled meeting takes its alert with it.
    static func sync(source: CalendarSource = Meeting.source, now: Date = .now, defaults: UserDefaults = .standard) async {
        let center = UNUserNotificationCenter.current()
        let old = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: old)
        guard defaults.bool(forKey: key), source.access == .granted else { return }
        for request in requests(source.events(from: now, to: now.addingTimeInterval(ahead)), now: now) {
            try? await center.add(request)
        }
    }

    /// False when iOS does not let GSAM see the calendar or show alerts.
    static func turnOn(source: CalendarSource = Meeting.source) async -> Bool {
        if source.access == .notAsked { _ = await source.requestAccess() }
        guard source.access == .granted, await DecisionAlerts.requestPermission() else { return false }
        UserDefaults.standard.set(true, forKey: key)
        await sync(source: source)
        return true
    }

    /// The answer typed in the alert. True when it was sent, or there was nothing to send.
    @MainActor
    static func answer(_ text: String, opening: String, occurrence: String, client: GSAMClient? = try? SiriCommands.live().client) async -> Bool {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return true }
        // Kept until it is sent, so nothing said is lost.
        UserDefaults.standard.set([occurrence, words], forKey: MeetingsModel.unsentKey)
        guard let client else { return false }
        let background = UIApplication.shared.beginBackgroundTask(withName: "meeting")
        defer { UIApplication.shared.endBackgroundTask(background) }
        guard (try? await MeetingsModel.sendPrep(opening + words, client: client)) != nil else { return false }
        MeetingsModel.done(occurrence)
        return true
    }
}

/// The switch, in Settings and on the write-up sheet.
struct MeetingReminderToggle: View {
    @AppStorage(MeetingReminder.key) private var isOn = false
    @State private var refused = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        Toggle(isOn: Binding(get: { isOn }, set: { set($0) })) {
            SettingsLabel(title: "Remind me when a meeting ends", symbol: "bell")
        }
        .alert("GSAM needs your calendar and alerts", isPresented: $refused) {
            Button("Open Settings") { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            Button("Not now", role: .cancel) {}
        } message: {
            Text("Allow both for GSAM in iOS Settings, then turn this on.")
        }
    }

    private func set(_ on: Bool) {
        Task {
            if on {
                refused = await !MeetingReminder.turnOn()
            } else {
                isOn = false
                await MeetingReminder.sync()
            }
        }
    }
}
