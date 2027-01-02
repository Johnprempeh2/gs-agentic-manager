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
    static let category = "DECISION"
    /// The server's Apple push for one decision card (`cardId`, `companyId` in the payload).
    static let remoteCategory = "GSAM_DECISION"
    static let approveAction = "APPROVE"
    static let notNowAction = "NOT_NOW"
    /// A review card's button: opens its review screen (no one-tap Approve).
    static let reviewAction = "REVIEW"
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

    /// A review card: Review opens the app on its review screen; Not now still works.
    static func reviewCategory() -> UNNotificationCategory {
        let review = UNNotificationAction(identifier: reviewAction, title: "Review", options: [.foreground])
        let notNow = UNNotificationAction(identifier: notNowAction, title: "Not now", options: [])
        return UNNotificationCategory(identifier: ReviewCard.notificationCategory, actions: [review, notNow], intentIdentifiers: [], options: [])
    }

    /// Set at launch. A server push cannot name the card's own action, so its
    /// button says Approve and the card is checked again when it is pressed;
    /// GSAMNotify switches a review card's push to the review category.
    static var allCategories: Set<UNNotificationCategory> {
        [category(for: "Approve"), category(for: "Approve", identifier: remoteCategory), reviewCategory(), RemotePush.replyCategory(), RemotePush.stuckCategory(), MeetingReminder.category()]
    }

    @MainActor
    static func register() {
        UNUserNotificationCenter.current().setNotificationCategories(allCategories)
        UNUserNotificationCenter.current().delegate = NotificationRouter.shared
        BackgroundRefresh.register()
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
        content.kind = .decision
        // Approve only where one tap can decide it; a review opens its review screen.
        if let primary = oneTapAction(card) {
            content.categoryIdentifier = "\(category):\(primary.label)"
        } else if card.opensReview {
            content.categoryIdentifier = ReviewCard.notificationCategory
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
            return await post(all, defaults: defaults)
        } catch {
            return 0
        }
    }

    /// Alerts for the phone cards not seen before, and the badge at how many
    /// wait. Answers how many were new.
    @discardableResult
    static func post(_ all: [(Company, DecisionCard)], defaults: UserDefaults = .standard) async -> Int {
        let phone = all.filter { $0.1.atDesk == nil }
        let seen = defaults.array(forKey: seenKey).map { Set($0 as? [String] ?? []) }
        let fresh = Set(newCards(phone.map(\.1), seen: seen).map(\.id))
        await ensureCategories(Set(phone.filter { fresh.contains($0.1.id) }.compactMap { oneTapAction($0.1)?.label }))
        // The server's Apple push already told the phone: only keep the badge right.
        for (company, card) in phone where fresh.contains(card.id) && !RemotePush.serverDelivers {
            let request = UNNotificationRequest(identifier: card.id, content: content(for: card, company: company), trigger: nil)
            try? await UNUserNotificationCenter.current().add(request)
        }
        defaults.set(phone.map(\.1.id), forKey: seenKey)
        try? await UNUserNotificationCenter.current().setBadgeCount(phone.count)
        return fresh.count
    }

    /// The app saw these cards on screen: no alert for them later.
    static func markSeen(_ ids: [String], defaults: UserDefaults = .standard) {
        // The sample company never puts a number on the app's icon.
        guard !SampleCompany.isOpen else { return }
        let old = Set(defaults.array(forKey: seenKey) as? [String] ?? [])
        // Only a real change: every Decisions load (each minute) calls this,
        // and a write redraws every @AppStorage view, Home included.
        if !old.isSuperset(of: ids) { defaults.set(Array(old.union(ids)), forKey: seenKey) }
        Task { try? await UNUserNotificationCenter.current().setBadgeCount(ids.count) }
    }

    /// The one action a notification button may run: a request with nothing
    /// to type, that the app would not ask "are you sure" about, and that never
    /// cancels the task. Questions, reviews and everything else open the app.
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
    /// The project a widget opened; the Projects list opens it once loaded and clears it.
    var openProjectId: String?
    /// Intelligence, asked for by the News widget; Today opens it and clears it.
    var opensIntelligence = false
    /// A focus session to open: Home switches to Projects, whose list opens its project, then it. Cleared there.
    var openSession: SessionLink?
    /// The finished meeting (`Meeting.occurrence`) whose reminder was tapped; Today opens its write-up and clears it.
    var meetingToWriteUp: String?
    /// Counts decisions taken off the Decisions list (the review screen), so its count reloads.
    var decided = 0
    /// Counts agents hired or let go, and new leads, so Today and Messages reload.
    var teamChanged = 0
    /// A link from a URL (widget, Control Center, Shortcuts) or a quick action;
    /// HomeView opens it once it shows, so one picked while signing in still lands.
    var pendingLink: DeepLink?
    /// A server address from a `gsam://connect` link; the sign-in screen fills it in.
    var offeredServer: String?

    /// A link from outside the app (a widget, Siri, search, an alert): over whatever is open.
    func openFromOutside(_ link: DeepLink) {
        OpenSheets.close { self.pendingLink = link }
    }

    /// Takes the waiting link, once. While GSAM is locked it stays waiting,
    /// so it opens after Unlock and never under the lock screen.
    func takeLink(locked: Bool) -> DeepLink? {
        guard !locked, let link = pendingLink else { return nil }
        pendingLink = nil
        return link
    }

    /// The completion-handler form, not the async one: iOS wants its answer on the
    /// main thread, and the async form gives it from another, which ends the app.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler done: @escaping () -> Void
    ) {
        nonisolated(unsafe) let response = response
        nonisolated(unsafe) let center = center
        Self.run({ await self.respond(to: response, center: center) }, then: done)
    }

    /// Does the work, then calls `done` on the main thread.
    nonisolated static func run(_ work: @escaping @Sendable () async -> Void, then done: @escaping () -> Void) {
        nonisolated(unsafe) let done = done
        Task { @MainActor in
            await work()
            done()
        }
    }

    private nonisolated func respond(to response: UNNotificationResponse, center: UNUserNotificationCenter) async {
        // One branch per response: local and server alerts share the action ids, never a handler run twice.
        let info = PushInfo(response.notification.request.content.userInfo)
        let cardId = info.cardId, companyId = info.companyId
        if response.actionIdentifier == RemotePush.replyAction {
            let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
            guard await !RemotePush.reply(text, issueId: info.issueId) else { return }
            let note = UNMutableNotificationContent()
            note.title = "Reply not sent. Tap to open the chat"
            note.body = text
            note.userInfo = ["issueId": info.issueId]
            try? await center.add(UNNotificationRequest(identifier: "reply-failed-\(info.issueId)", content: note, trigger: nil))
        } else if response.actionIdentifier == RemotePush.retryAction {
            try? await center.add(UNNotificationRequest(identifier: "retry-\(info.agentId)", content: await RemotePush.retry(info), trigger: nil))
        } else if response.actionIdentifier == MeetingReminder.writeUpAction {
            let content = response.notification.request.content
            let text = (response as? UNTextInputNotificationResponse)?.userText ?? ""
            let opening = content.userInfo["opening"] as? String ?? "", meeting = content.userInfo["meeting"] as? String ?? ""
            guard await !MeetingReminder.answer(text, opening: opening, occurrence: meeting) else { return }
            // The words wait in its write-up.
            let note = UNMutableNotificationContent()
            note.title = "Not sent. Tap to send it again"
            note.body = text
            note.userInfo = content.userInfo
            try? await center.add(UNNotificationRequest(identifier: "meeting-failed-\(meeting)", content: note, trigger: nil))
        } else if response.actionIdentifier == DecisionAlerts.notNowAction {
            let done = await DecisionAlerts.approve(cardId: cardId, companyId: companyId, notNow: true) != nil
            let note = UNMutableNotificationContent()
            note.title = done ? "Paused until you bring it back" : "Could not pause it"
            note.body = response.notification.request.content.title
            note.threadIdentifier = "decisions"
            // The Desk has the way back.
            note.userInfo = ["link": DeepLink.decisions.url.absoluteString]
            note.interruptionLevel = .passive
            try? await center.add(UNNotificationRequest(identifier: "result-\(cardId)", content: note, trigger: nil))
        } else if response.actionIdentifier == DecisionAlerts.approveAction {
            let label = await DecisionAlerts.approve(cardId: cardId, companyId: companyId)
            let note = UNMutableNotificationContent()
            note.title = label.map { "Done: \($0)" } ?? "Could not do it"
            note.body = label != nil ? response.notification.request.content.title : "Open GSAM to decide it."
            note.threadIdentifier = "decisions"
            try? await center.add(UNNotificationRequest(identifier: "result-\(cardId)", content: note, trigger: nil))
        } else {
            let content = response.notification.request.content
            let link = (content.userInfo["link"] as? String).flatMap(URL.init(string:)), meeting = content.userInfo["meeting"] as? String
            let review = response.actionIdentifier == DecisionAlerts.reviewAction
            // Not waited for: iOS wants its answer before a person decides to leave a page.
            await OpenSheets.close { self.open(info, link: review ? nil : link, meeting: meeting, review: review) }
        }
    }

    /// The screen a tapped alert is about.
    private func open(_ info: PushInfo, link: URL?, meeting: String?, review: Bool) {
        if let link {
            // A daily rhythm alert: the briefing or Today.
            pendingLink = DeepLink(url: link)
            if let meeting { meetingToWriteUp = meeting }
        } else if !review, !info.issueId.isEmpty {
            // A chat message: straight to that chat.
            pendingLink = .chat(info.issueId)
        } else if !review, let path = info.url, !path.contains("/decisions") {
            // A server push (task, chat, deal, summary): open the screen it is about.
            UIApplication.shared.open(RemotePush.deepLink(forWebPath: path))
        } else {
            openCardId = info.cardId.isEmpty ? nil : info.cardId
            openDecisions += 1
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        done([.banner, .list, .sound])
    }
}
