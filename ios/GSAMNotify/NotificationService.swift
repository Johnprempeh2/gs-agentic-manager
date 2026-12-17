import Intents
import UIKit
import UserNotifications

/// Shows an agent's chat message like iMessage: the agent's face and name,
/// grouped by chat. Anything else, or any failure, is delivered as sent.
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
