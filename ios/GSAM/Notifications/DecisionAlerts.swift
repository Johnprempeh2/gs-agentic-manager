import BackgroundTasks
import Foundation
import UIKit
import UserNotifications

/// Decision alerts without a push server: the phone checks the Decisions
/// feed in the background (and whenever the app is open), posts a
/// notification for each new card with Approve on it, and keeps the app
/// badge at the number waiting.
/// ponytail: background refresh runs when iOS allows (often 15-60 min);
/// APNs from the server's push `deliver()` would make it instant.
enum DecisionAlerts {
    static let refreshTask = "com.greatstone.gsam.refresh"
    static let category = "DECISION"
    /// The server's Apple push for one decision card (`cardId`, `companyId` in the payload).
    static let remoteCategory = "GSAM_DECISION"
    static let approveAction = "APPROVE"
    static let notNowAction = "NOT_NOW"
    static let seenKey = "gsam.alerts.seenCards"

    // MARK: Setup (at launch)

    /// One category per action wording, so the button says what it does
    /// ("Release to live"), not a bare "Approve".
    static func category(for label: String, identifier: String? = nil) -> UNNotificationCategory {
        let approve = UNNotificationAction(identifier: approveAction, title: label, options: [.authenticationRequired])
        let notNow = UNNotificationAction(identifier: notNowAction, title: "Not now", options: [])
        let open = UNNotificationAction(identifier: "OPEN", title: "Open GSAM", options: [.foreground])
        return UNNotificationCategory(identifier: identifier ?? "\(category):\(label)", actions: [approve, notNow, open], intentIdentifiers: [], options: [])
    }

    static func ensureCategories(_ labels: Set<String>) async {
        let center = UNUserNotificationCenter.current()
        var categories = await center.notificationCategories()
        let known = Set(categories.map(\.identifier))
        let missing = labels.filter { !known.contains("\(category):\($0)") }
        guard !missing.isEmpty else { return }
        categories.formUnion(missing.map { category(for: $0) })
        center.setNotificationCategories(categories)
    }

    /// Set at launch. A server push cannot name the card's own action, so its
    /// button says Approve and the card is checked again when it is pressed.
    static var allCategories: Set<UNNotificationCategory> {
        [category(for: "Approve"), category(for: "Approve", identifier: remoteCategory), RemotePush.replyCategory()]
    }

    @MainActor
    static func register() {
        UNUserNotificationCenter.current().setNotificationCategories(allCategories)
        UNUserNotificationCenter.current().delegate = NotificationRouter.shared
        BGTaskScheduler.shared.register(forTaskWithIdentifier: refreshTask, using: nil) { task in
            guard let task = task as? BGAppRefreshTask else { return }
            schedule()
            let work = Task { await check(); task.setTaskCompleted(success: true) }
            task.expirationHandler = { work.cancel() }
        }
        schedule()
    }

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: refreshTask)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    static func requestPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])) ?? false
    }

    static func permission() async -> UNAuthorizationStatus {
        await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
    }

    // MARK: The check

    /// Cards that are new since the last check. The first check ever only
    /// remembers, so turning alerts on does not flood the phone.
    static func newCards(_ cards: [DecisionCard], seen: Set<String>?, now: Date = Date()) -> [DecisionCard] {
        guard let seen else { return [] }
        return cards.filter { !seen.contains($0.id) && $0.atDesk == nil }
    }

    static func content(for card: DecisionCard, company: Company?) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = card.title
        content.subtitle = [card.waiting?.name, card.kindLabel, company?.name].compactMap { $0 }.joined(separator: " · ")
        // What deciding does, then the agent's advice.
        let advice = card.recommendation.map { "\($0.by?.name ?? "Agent"): \($0.text)" }
        content.body = [card.decision, advice].compactMap { $0 }.joined(separator: "\n")
        content.sound = .default
        content.threadIdentifier = "decisions"
        content.interruptionLevel = card.severity == .critical || card.severity == .high ? .timeSensitive : .active
        content.relevanceScore = card.severity == .critical ? 1 : card.severity == .high ? 0.8 : 0.4
        content.userInfo = ["cardId": card.id, "companyId": company?.id ?? ""]
        // Approve only where one tap can decide it.
        if let primary = oneTapAction(card) {
            content.categoryIdentifier = "\(category):\(primary.label)"
        }
        return content
    }

    /// Fetches every company's feed, posts what is new and sets the badge.
    @discardableResult
    static func check(defaults: UserDefaults = .standard) async -> Int {
        guard let client = try? SiriCommands.live().client else { return 0 }
        do {
            let companies = try await client.companies()
            var all: [(Company, DecisionCard)] = []
            for company in companies {
                let feed = try await client.decisionsFeed(companyId: company.id)
                all += feed.cards.map { (company, $0) }
            }
            let phone = all.filter { $0.1.atDesk == nil }
            let seen = defaults.array(forKey: seenKey).map { Set($0 as? [String] ?? []) }
            let fresh = Set(newCards(phone.map(\.1), seen: seen).map(\.id))
            await ensureCategories(Set(phone.filter { fresh.contains($0.1.id) }.compactMap { $0.1.primaryAction?.label }))
            // The server's Apple push already told the phone: only keep the badge right.
            for (company, card) in phone where fresh.contains(card.id) && !RemotePush.serverDelivers {
                let request = UNNotificationRequest(identifier: card.id, content: content(for: card, company: company), trigger: nil)
                try? await UNUserNotificationCenter.current().add(request)
            }
            defaults.set(phone.map(\.1.id), forKey: seenKey)
            try? await UNUserNotificationCenter.current().setBadgeCount(phone.count)
            return fresh.count
        } catch {
            return 0
        }
    }

    /// The app saw these cards on screen: no alert for them later.
    static func markSeen(_ ids: [String], defaults: UserDefaults = .standard) {
        let old = Set(defaults.array(forKey: seenKey) as? [String] ?? [])
        defaults.set(Array(old.union(ids)), forKey: seenKey)
        Task { try? await UNUserNotificationCenter.current().setBadgeCount(ids.count) }
    }

    /// The one action a notification button may run: a request with nothing
    /// to type, that the app would not ask "are you sure" about, and that never
    /// cancels the task. Questions and everything else open the app.
    static func oneTapAction(_ card: DecisionCard) -> DecisionCardAction? {
        guard let action = card.primaryAction, action.type == "request", action.input == nil,
              !action.requests.isEmpty, !card.needsConfirmation(action),
              !DecisionCard.taskEndingActionIds.contains(action.id)
        else { return nil }
        return action
    }

    /// Approve (or Not now) from the notification: reads the card again and
    /// runs that action if one tap may. Answers the action's label, or nil.
    static func approve(
        cardId: String, companyId: String, notNow: Bool = false,
        client: GSAMClient? = try? SiriCommands.live().client
    ) async -> String? {
        guard let client, !cardId.isEmpty, !companyId.isEmpty,
              let feed = try? await client.decisionsFeed(companyId: companyId),
              let card = feed.cards.first(where: { $0.id == cardId }),
              let action = notNow ? card.notNowAction : oneTapAction(card),
              action.type == "request", action.input == nil
        else { return nil }
        let requestId = UUID().uuidString.lowercased()
        do {
            for request in action.requests {
                var body = request.body
                if request.clientRequestId == true { body["clientRequestId"] = .string(requestId) }
                try await client.perform(request, body: body)
            }
            return action.label
        } catch {
            return nil
        }
    }
}

/// Where a tapped notification sends the app.
@MainActor
@Observable
final class NotificationRouter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationRouter()
    /// Set when a notification asks to open Decisions; HomeView clears it.
    var openDecisions = 0
    /// The card a tapped notification is about; Decisions opens it (a question in its Answer sheet) and clears it.
    var openCardId: String?
    /// A link from a URL (widget, Control Center, Shortcuts) or a quick action;
    /// HomeView opens it once it shows, so one picked while signing in still lands.
    var pendingLink: DeepLink?

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        // One branch per response: local and server alerts share the action ids, never a handler run twice.
        let info = PushInfo(response.notification.request.content.userInfo)
        let cardId = info.cardId, companyId = info.companyId
        if response.actionIdentifier == RemotePush.replyAction {
            let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
            guard await !RemotePush.reply(text, issueId: info.issueId) else { return }
            let note = UNMutableNotificationContent()
            note.title = "Reply not sent"
            note.body = "Could not send your reply. Open GSAM to try again."
            note.userInfo = info.url.map { ["url": $0] } ?? [:]
            try? await center.add(UNNotificationRequest(identifier: "reply-failed-\(info.issueId)", content: note, trigger: nil))
        } else if response.actionIdentifier == DecisionAlerts.notNowAction {
            let done = await DecisionAlerts.approve(cardId: cardId, companyId: companyId, notNow: true) != nil
            let note = UNMutableNotificationContent()
            note.title = done ? "Hidden for a day" : "Could not snooze it"
            note.body = response.notification.request.content.title
            note.threadIdentifier = "decisions"
            note.interruptionLevel = .passive
            try? await center.add(UNNotificationRequest(identifier: "result-\(cardId)", content: note, trigger: nil))
        } else if response.actionIdentifier == DecisionAlerts.approveAction {
            let label = await DecisionAlerts.approve(cardId: cardId, companyId: companyId)
            let note = UNMutableNotificationContent()
            note.title = label.map { "Done: \($0)" } ?? "Could not do it"
            note.body = label != nil ? response.notification.request.content.title : "Open GSAM to decide it."
            note.threadIdentifier = "decisions"
            try? await center.add(UNNotificationRequest(identifier: "result-\(cardId)", content: note, trigger: nil))
        } else if let path = info.url, !path.contains("/decisions") {
            // A server push (task, chat, deal, summary): open the screen it is about.
            await UIApplication.shared.open(RemotePush.deepLink(forWebPath: path))
        } else {
            await MainActor.run {
                openCardId = cardId.isEmpty ? nil : cardId
                openDecisions += 1
            }
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}
