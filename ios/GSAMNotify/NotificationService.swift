import Intents
import UIKit
import UserNotifications

/// Shows an agent's chat message like iMessage: the agent's face and name,
/// grouped by chat. A decision push for a review card loses its one-tap
/// Approve (Review opens the app). Anything else, or any failure, is delivered as sent.
final class NotificationService: UNNotificationServiceExtension, @unchecked Sendable {
    private let lock = NSLock()
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var original: UNNotificationContent?
    private var work: Task<Void, Never>?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        let content = request.content
        lock.withLock {
            self.contentHandler = contentHandler
            original = content
        }
        if content.categoryIdentifier == Self.decisionCategory {
            work = Task { [weak self] in
                guard let self, let content = lock.withLock({ self.original }) else { return }
                finish(await Self.reviewChecked(content))
            }
            return
        }
        guard let sender = AgentMessageSender(userInfo: content.userInfo, category: content.categoryIdentifier) else {
            return finish(content)
        }
        work = Task { [weak self] in
            guard let self, let content = lock.withLock({ self.original }) else { return }
            let image = await Self.avatar(for: sender)
            let updated = await Self.communication(content, sender: sender, image: image)
            finish(updated ?? content)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        work?.cancel()
        finish(lock.withLock { original })
    }

    /// Calls the handler once, whichever of the work and the time limit is first.
    private func finish(_ content: UNNotificationContent?) {
        let handler = lock.withLock {
            defer { contentHandler = nil }
            return contentHandler
        }
        if let handler, let content { handler(content) }
    }

    /// The server's decision push (DecisionAlerts.remoteCategory).
    static let decisionCategory = "GSAM_DECISION"

    /// The card read fresh (5 s): a review card gets the review category, so no Approve.
    private static func reviewChecked(_ content: UNNotificationContent) async -> UNNotificationContent {
        let info = content.userInfo
        guard let cardId = info["cardId"] as? String, let companyId = info["companyId"] as? String,
              let credential = WidgetCredential.read(),
              let card = await WidgetActionRunner.card(
                  cardId: cardId, companyId: companyId, server: credential.server, token: credential.token,
                  send: { var request = $0; request.timeoutInterval = 5; return try await URLSession.shared.data(for: request) }
              ),
              card.opensReview,
              let updated = content.mutableCopy() as? UNMutableNotificationContent
        else { return content }
        updated.categoryIdentifier = ReviewCard.notificationCategory
        return updated
    }

    /// The gem from the server, signed in as the app; initials when there is none.
    private static func avatar(for sender: AgentMessageSender) async -> UIImage {
        if let credential = WidgetCredential.read(),
           let request = sender.avatarRequest(server: credential.server, token: credential.token),
           let (data, response) = try? await URLSession.shared.data(for: request),
           (response as? HTTPURLResponse)?.statusCode == 200,
           let gem = UIImage(data: data) {
            return AgentMessageSender.avatarImage(gem: gem)
        }
        return AgentMessageSender.initialsImage(name: sender.name)
    }

    private static func communication(_ content: UNNotificationContent, sender: AgentMessageSender, image: UIImage) async -> UNNotificationContent? {
        let picture = image.pngData().map { INImage(imageData: $0) }
        let person = INPerson(
            personHandle: INPersonHandle(value: sender.agentId, type: .unknown),
            nameComponents: nil,
            displayName: sender.name,
            image: picture,
            contactIdentifier: nil,
            customIdentifier: sender.agentId
        )
        let intent = INSendMessageIntent(
            recipients: nil,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: nil,
            conversationIdentifier: sender.conversationId,
            serviceName: nil,
            sender: person,
            attachments: nil
        )
        intent.setImage(picture, forParameterNamed: \.sender)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        do {
            try await interaction.donate()
            return try content.updating(from: intent)
        } catch {
            return nil
        }
    }
}
