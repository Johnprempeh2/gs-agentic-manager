#if DEBUG
import Foundation
import UserNotifications

/// `-GSAMAlert /path/to/push.json`: posts that push as the alert extension would
/// show it, six seconds later. `simctl push` never runs the extension.
enum DemoAlert {
    static func post() async {
        guard let file = UserDefaults.standard.string(forKey: "GSAMAlert"), let data = FileManager.default.contents(atPath: file),
              let push = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let aps = push["aps"] as? [String: Any],
              let alert = aps["alert"] as? [String: String]
        else { return }
        let content = UNMutableNotificationContent()
        content.title = alert["title"] ?? ""
        content.body = alert["body"] ?? ""
        content.categoryIdentifier = aps["category"] as? String ?? ""
        content.userInfo = push
        let shown = await AgentMessageSender(userInfo: push, category: content.categoryIdentifier, title: content.title)?.shown(content)
        print("GSAMAlert", shown == nil ? "as sent" : "with a picture")
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(
            identifier: UUID().uuidString, content: shown ?? content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 6, repeats: false)
        ))
    }
}
#endif
