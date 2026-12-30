import UIKit

/// The Home Screen quick actions (long-press the app icon). Dynamic, so
/// "Ask Everest" can name the lead; "Ask your lead" until the agents load.
/// Each opens a DeepLink, through the same pending link a URL uses.
enum QuickAction: String, CaseIterable {
    case askLead = "ask-lead", briefing, decisions, newTask = "new-task"

    var link: DeepLink {
        switch self {
        case .askLead: .agent(DeepLink.lead)
        case .briefing: .briefing
        case .decisions: .decisions
        case .newTask: .newTask
        }
    }

    func title(lead: String?) -> String {
        switch self {
        case .askLead: "Ask \(lead ?? "your lead")"
        case .briefing: "Your briefing"
        case .decisions: "Desk"
        case .newTask: "New task"
        }
    }

    private var symbol: String {
        switch self {
        case .askLead: "bubble.left.and.text.bubble.right"
        case .briefing: "waveform"
        case .decisions: "tray.full"
        case .newTask: "plus.circle"
        }
    }

    static func link(forType type: String) -> DeepLink? { QuickAction(rawValue: type)?.link }

    static func items(lead: String?) -> [UIApplicationShortcutItem] {
        allCases.map {
            UIApplicationShortcutItem(type: $0.rawValue, localizedTitle: $0.title(lead: lead), localizedSubtitle: nil,
                                      icon: UIApplicationShortcutIcon(systemImageName: $0.symbol), userInfo: nil)
        }
    }

    /// Names the lead in "Ask …"; keeps the last name when it is not known.
    @MainActor static func update(lead: String?) {
        guard lead != nil || UIApplication.shared.shortcutItems?.isEmpty != false else { return }
        UIApplication.shared.shortcutItems = items(lead: lead)
    }

    /// Hands the action to Home, now or once it shows (still signing in).
    @MainActor @discardableResult static func perform(_ item: UIApplicationShortcutItem) -> Bool {
        guard let link = link(forType: item.type) else { return false }
        NotificationRouter.shared.openFromOutside(link)
        return true
    }
}

/// Here for quick actions picked while GSAM is already running. A scene
/// delegate of our own takes `gsam://` links and Spotlight results away from
/// SwiftUI's `onOpenURL` / `onContinueUserActivity`, so it hands them on too.
final class QuickActionSceneDelegate: NSObject, UIWindowSceneDelegate {
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        completionHandler(QuickAction.perform(shortcutItem))
    }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        connectionOptions.urlContexts.forEach { Self.open($0.url) }
        connectionOptions.userActivities.forEach(Self.continueActivity)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        URLContexts.forEach { Self.open($0.url) }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        Self.continueActivity(userActivity)
    }

    @MainActor static func open(_ url: URL) {
        // A sign-in's answer counts only inside the browser session that asked for it.
        let host = url.host()?.lowercased()
        guard host != "oauth" else { return }
        if host == "connect" { NotificationRouter.shared.offeredServer = ServerLink.address(in: url); return }
        if host == "look" { SharedLook(url).map(SharedLook.offer); return }
        NotificationRouter.shared.openFromOutside(DeepLink(url: url))
    }

    @MainActor static func continueActivity(_ activity: NSUserActivity) {
        if let link = Spotlight.link(from: activity) ?? PageLink.link(from: activity) { NotificationRouter.shared.openFromOutside(link) }
    }
}
