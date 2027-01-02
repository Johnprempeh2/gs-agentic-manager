import UIKit
import UserNotifications

/// Instant alerts through Apple push. The app registers its device token with
/// every company it can see; the server then sends each notification it
/// would send a phone browser. Until the server has its APNs key
/// (`delivering == false`) the app keeps its own background checks.
enum RemotePush {
    static let tokenKey = "gsam.apns.token"
    static let deliveringKey = "gsam.apns.delivering"

    #if DEBUG
    static let environment = "sandbox"
    #else
    static let environment = "production"
    #endif

    /// True when the server is sending this phone's alerts, so local alerts would repeat them.
    static var serverDelivers: Bool { UserDefaults.standard.bool(forKey: deliveringKey) }

    /// Ask iOS for a token once alerts are allowed (cheap; iOS reuses it).
    @MainActor
    static func start() async {
        guard await DecisionAlerts.permission() == .authorized else { return }
        UIApplication.shared.registerForRemoteNotifications()
    }

    static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }

    private struct Registered: Decodable { let delivering: Bool? }

    /// Saves the token with every company. `delivering` is true only if every company's server sends.
    static func upload(token: String) async {
        UserDefaults.standard.set(token, forKey: tokenKey)
        guard let client = try? SiriCommands.live().client, let companies = try? await client.companies() else { return }
        var delivering = !companies.isEmpty
        for company in companies {
            let reply = try? await client.send(
                "POST", "/api/companies/\(company.id)/push/apns",
                body: ["deviceToken": token, "environment": environment]
            ) as Registered
            delivering = delivering && (reply?.delivering ?? false)
        }
        UserDefaults.standard.set(delivering, forKey: deliveringKey)
    }

    /// At sign out: stop the server sending to a phone nobody is signed in on.
    static func unregister(client: GSAMClient) async {
        guard let token = UserDefaults.standard.string(forKey: tokenKey),
              let companies = try? await client.companies() else { return }
        for company in companies {
            _ = try? await client.send(
                "DELETE", "/api/companies/\(company.id)/push/apns",
                body: ["deviceToken": token, "environment": environment]
            ) as GSAMClient.Ignored
        }
        UserDefaults.standard.set(false, forKey: deliveringKey)
    }

    // MARK: Reply from the notification

    /// The server's Apple push for a chat message (`issueId` in the payload).
    static let replyCategoryId = "GSAM_AGENT_MESSAGE"
    static let replyAction = "REPLY"

    static func replyCategory() -> UNNotificationCategory {
        let reply = UNTextInputNotificationAction(
            identifier: replyAction, title: "Reply", options: [.authenticationRequired],
            textInputButtonTitle: "Send", textInputPlaceholder: "Reply…"
        )
        let open = UNNotificationAction(identifier: "OPEN", title: "Open", options: [.foreground])
        return UNNotificationCategory(identifier: replyCategoryId, actions: [reply, open], intentIdentifiers: [], options: [])
    }

    /// Posts the reply as a chat message, the same request the chat screen
    /// sends, inside a background task so it finishes with the app closed.
    /// An empty reply sends nothing and counts as done.
    @MainActor
    static func reply(
        _ text: String, issueId: String,
        client: GSAMClient? = try? SiriCommands.live().client,
        requestId: String = UUID().uuidString.lowercased()
    ) async -> Bool {
        let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !body.isEmpty else { return true }
        guard let client, !issueId.isEmpty else { return false }
        let background = UIApplication.shared.beginBackgroundTask(withName: "reply")
        defer { UIApplication.shared.endBackgroundTask(background) }
        return (try? await client.postComment(issueId: issueId, body: body, clientRequestId: requestId)) != nil
    }

    // MARK: Try again from the notification

    /// The server's alert for one agent that stopped (`agentId` and `agentName` in the payload).
    static let stuckCategoryId = "GSAM_AGENT_STUCK"
    static let retryAction = "TRY_AGAIN"

    static func stuckCategory() -> UNNotificationCategory {
        let retry = UNNotificationAction(identifier: retryAction, title: "Try again", options: [.authenticationRequired])
        let open = UNNotificationAction(identifier: "OPEN", title: "Open", options: [.foreground])
        return UNNotificationCategory(identifier: stuckCategoryId, actions: [retry, open], intentIdentifiers: [], options: [])
    }

    /// Starts the agent's failed work again, as "Try again" on its page does, and says how that went.
    /// An agent that is no longer stuck is left alone: the alert can be hours old.
    @MainActor
    static func retry(_ info: PushInfo, client: GSAMClient? = try? SiriCommands.live().client) async -> UNMutableNotificationContent {
        let background = UIApplication.shared.beginBackgroundTask(withName: "retry")
        defer { UIApplication.shared.endBackgroundTask(background) }
        let note = UNMutableNotificationContent()
        // A tap opens the agent, as the alert itself does.
        note.userInfo = ["url": info.url ?? "", "companyId": info.companyId]
        let name = info.agentName.isEmpty ? "Your agent" : info.agentName
        do {
            guard let client, !info.agentId.isEmpty else { throw GSAMError.signedOut }
            let last = try await client.agentRuns(companyId: info.companyId, agentId: info.agentId, limit: 1).first
            guard let last, last.failed else {
                note.title = "\(name) is not stuck any more"
                note.body = "Nothing was started. Tap to see what it is doing."
                return note
            }
            try await client.retryRun(last.id, agentId: info.agentId)
            note.title = "\(name) is trying again"
            note.body = "Tap to see how it goes."
        } catch {
            note.title = "\(name) did not start again"
            note.body = settingsReason(error)
        }
        return note
    }

    /// Where a push's web link opens in the app, as any link in GSAM does.
    /// Today when the app has no screen for it.
    static func deepLink(forWebPath path: String) -> URL {
        let link = AppLink(href: path)
        if case .web = link { return DeepLink.today.url }
        return link.tabURL ?? DeepLink.open(path).url
    }
}

/// The ids a notification carries: the server's Apple push puts them next to
/// `aps`, a local decision alert in its `userInfo`. Missing ones are empty.
struct PushInfo: Equatable {
    var url: String?
    var companyId = ""
    var cardId = ""
    var issueId = ""
    var agentId = ""
    var agentName = ""

    init(_ info: [AnyHashable: Any]) {
        url = info["url"] as? String
        companyId = info["companyId"] as? String ?? ""
        cardId = info["cardId"] as? String ?? ""
        issueId = info["issueId"] as? String ?? ""
        agentId = info["agentId"] as? String ?? ""
        agentName = info["agentName"] as? String ?? ""
    }
}

/// Receives the device token from iOS.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        QuickAction.update(lead: nil)
        OpenLinkIntent.open = { NotificationRouter.shared.openFromOutside($0) }
        return true
    }

    /// A quick action that launched the app, and a scene delegate for the ones picked later.
    func application(_ application: UIApplication, configurationForConnecting session: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let item = options.shortcutItem { QuickAction.perform(item) }
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = QuickActionSceneDelegate.self
        return configuration
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = RemotePush.hex(deviceToken)
        Task { await RemotePush.upload(token: token) }
    }

    /// A silent push (`content-available`) runs the background refresh.
    /// The completion-handler form, so iOS gets its answer on the main thread (see NotificationRouter).
    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler done: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        guard (userInfo["aps"] as? [String: Any])?["content-available"] as? Int == 1 else { return done(.noData) }
        Task {
            switch await BackgroundRefresh.run() {
            case .refreshed, .signedOut: done(.newData)
            case .offline: done(.failed)
            case nil: done(.noData)
            }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // No push entitlement or no network: background checks still run.
        UserDefaults.standard.set(false, forKey: RemotePush.deliveringKey)
    }
}
