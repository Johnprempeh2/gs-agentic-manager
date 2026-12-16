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
    static let approveAction = "APPROVE"
    static let notNowAction = "NOT_NOW"
    static let seenKey = "gsam.alerts.seenCards"

    // MARK: Setup (at launch)

    @MainActor
    static func register() {
        let approve = UNNotificationAction(identifier: approveAction, title: "Approve", options: [.authenticationRequired])
        let notNow = UNNotificationAction(identifier: notNowAction, title: "Not now", options: [])
        let open = UNNotificationAction(identifier: "OPEN", title: "Open", options: [.foreground])
        UNUserNotificationCenter.current().setNotificationCategories([
            UNNotificationCategory(identifier: category, actions: [approve, notNow, open], intentIdentifiers: [], options: []),
        ])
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
        content.subtitle = [card.waiting?.name, card.kindLabel].compactMap { $0 }.joined(separator: " · ")
        content.body = card.recommendation.map { "\($0.text)" } ?? card.decision
        content.sound = .default
        content.threadIdentifier = "decisions"
        content.interruptionLevel = card.severity == .critical || card.severity == .high ? .timeSensitive : .active
        content.relevanceScore = card.severity == .critical ? 1 : card.severity == .high ? 0.8 : 0.4
        content.userInfo = ["cardId": card.id, "companyId": company?.id ?? ""]
        // Approve only where one tap can decide it.
        if let primary = card.primaryAction, primary.input == nil, primary.type == "request" {
            content.categoryIdentifier = category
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
            for (company, card) in phone where fresh.contains(card.id) {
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

    /// Approve (or Not now) from the notification: runs that card action.
    static func approve(cardId: String, companyId: String, notNow: Bool = false) async -> Bool {
        guard let client = try? SiriCommands.live().client,
              let feed = try? await client.decisionsFeed(companyId: companyId),
              let card = feed.cards.first(where: { $0.id == cardId }),
              let action = notNow ? card.notNowAction : card.primaryAction, action.input == nil
        else { return false }
        let requestId = UUID().uuidString.lowercased()
        do {
            for request in action.requests {
                var body = request.body
                if request.clientRequestId == true { body["clientRequestId"] = .string(requestId) }
                try await client.perform(request, body: body)
            }
            return true
        } catch {
            return false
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

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let info = response.notification.request.content.userInfo
        let cardId = info["cardId"] as? String ?? ""
        let companyId = info["companyId"] as? String ?? ""
        if response.actionIdentifier == DecisionAlerts.notNowAction {
            _ = await DecisionAlerts.approve(cardId: cardId, companyId: companyId, notNow: true)
        } else if response.actionIdentifier == DecisionAlerts.approveAction {
            let done = await DecisionAlerts.approve(cardId: cardId, companyId: companyId)
            let note = UNMutableNotificationContent()
            note.title = done ? "Approved" : "Could not approve"
            note.body = done ? response.notification.request.content.title : "Open GSAM to decide it."
            note.threadIdentifier = "decisions"
            try? await center.add(UNNotificationRequest(identifier: "result-\(cardId)", content: note, trigger: nil))
        } else {
            await MainActor.run { openDecisions += 1 }
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}
