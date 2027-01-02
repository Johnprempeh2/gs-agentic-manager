import ImageIO
import Intents
import UIKit
import UserNotifications

/// The agent or colleague behind a chat push, read from the payload the server
/// sends (`senderName`, `senderAgentId` or `senderUserId`, `senderPhotoUrl`,
/// `senderAvatarUrl`, `senderGroup`, `issueId`). An alert about an agent, stuck or done,
/// is drawn the same way (`agentId`, `agentPictureUrl`). Shared by GSAMNotify and the app.
struct AgentMessageSender: Equatable, Sendable {
    static let category = "GSAM_AGENT_MESSAGE"

    let name: String
    let senderId: String
    /// The chat: one conversation per chat issue, as iMessage groups them.
    let conversationId: String
    /// The group or task it was written in; nil in a chat of two.
    let group: String?
    /// Their photo, then their gem. Only the server's own paths, so the token never goes elsewhere.
    let pictures: [String]
    /// False for an alert about an agent: nobody wrote it, so iOS does not learn it as a conversation.
    let isMessage: Bool

    /// Nil for anything but a chat message with a known writer, or an alert about an agent with a picture: the push shows as sent.
    init?(userInfo: [AnyHashable: Any], category: String, title: String = "") {
        func text(_ key: String) -> String? {
            guard let value = (userInfo[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
            return value
        }
        func isPicture(_ path: String) -> Bool { path.hasPrefix("/api/agent-avatars/") || Self.isPhoto(path) }
        if category != Self.category, let id = text("agentId"), let path = text("agentPictureUrl"), isPicture(path) {
            // The name's place holds the whole title: "Ridge is stuck".
            (name, senderId, conversationId, group, pictures, isMessage) = (title, id, "agent:\(id)", nil, [path], false)
            return
        }
        guard category == Self.category, let name = text("senderName"), let senderId = text("senderAgentId") ?? text("senderUserId"), let issueId = text("issueId") else { return nil }
        self.name = name
        self.senderId = senderId
        conversationId = issueId
        group = text("senderGroup")
        pictures = ["senderPhotoUrl", "senderAvatarUrl"].compactMap(text).filter(isPicture)
        isMessage = true
    }

    static func isPhoto(_ path: String) -> Bool { path.hasPrefix("/api/assets/") }

    /// A picture's request, signed in with the app's token; 5 s, well inside the extension's ~30 s.
    static func request(_ path: String, server: URL, token: String) -> URLRequest? {
        guard let url = SameServer.url(path, server: server) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 5)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    /// A gem on a light disc, or a photo that fills it, as the app's Avatar shows them.
    static func disc(_ picture: UIImage, photo: Bool, size: CGFloat = 192) -> UIImage {
        let box = CGRect(x: 0, y: 0, width: size, height: size)
        return UIGraphicsImageRenderer(size: box.size).image { _ in
            let circle = UIBezierPath(ovalIn: box)
            UIColor.white.setFill()
            circle.fill()
            // A gem's picture has its own empty edges, and its corners stay inside the circle.
            guard photo else { return picture.draw(in: box) }
            circle.addClip()
            let scale = size / max(1, min(picture.size.width, picture.size.height))
            let filled = CGSize(width: picture.size.width * scale, height: picture.size.height * scale)
            picture.draw(in: CGRect(x: (size - filled.width) / 2, y: (size - filled.height) / 2, width: filled.width, height: filled.height))
        }
    }

    /// Read small: an alert has little memory, and a photo can be many megapixels.
    static func decoded(_ data: Data) -> UIImage? {
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 600,
        ] as CFDictionary
        return CGImageSourceCreateWithData(data as CFData, nil)
            .flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, options) }.map { UIImage(cgImage: $0) }
    }

    /// Initials on the name's tint, as the app's Avatar draws a name with no picture.
    static func initialsImage(name: String, size: CGFloat = 192) -> UIImage {
        let tint = AvatarTint.palette[AvatarTint.index(for: name)]
        return UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            color(tint.lightFill).setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: size, height: size)).fill()
            let letters = AvatarTint.initials(name) as NSString
            let attributes: [NSAttributedString.Key: Any] = [
                .font: UIFont.systemFont(ofSize: size * 0.34, weight: .bold),
                .foregroundColor: color(tint.lightInk),
            ]
            let box = letters.size(withAttributes: attributes)
            letters.draw(at: CGPoint(x: (size - box.width) / 2, y: (size - box.height) / 2), withAttributes: attributes)
        }
    }

    private static func color(_ rgb: UInt32) -> UIColor {
        UIColor(red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    }
}

extension AgentMessageSender {
    /// Their photo or gem from the server, signed in as the app; a writer with none gets initials.
    private func picture() async -> UIImage? {
        if let credential = WidgetCredential.read() {
            for path in pictures {
                guard let request = Self.request(path, server: credential.server, token: credential.token),
                      let (data, response) = try? await URLSession.shared.data(for: request),
                      (response as? HTTPURLResponse)?.statusCode == 200,
                      let picture = Self.decoded(data)
                else { continue }
                return Self.disc(picture, photo: Self.isPhoto(path))
            }
        }
        return isMessage ? Self.initialsImage(name: name) : nil
    }

    /// The alert as a message from this person; nil leaves it as sent.
    func shown(_ content: UNNotificationContent) async -> UNNotificationContent? {
        let picture = await picture()?.pngData().map { INImage(imageData: $0) }
        guard isMessage || picture != nil else { return nil }
        let person = INPerson(
            personHandle: INPersonHandle(value: senderId, type: .unknown),
            nameComponents: nil,
            displayName: name,
            image: picture,
            contactIdentifier: nil,
            customIdentifier: senderId
        )
        // iOS shows the group's name only when there is more than one reader.
        let readers = ["you", "others"].map { id in
            INPerson(personHandle: INPersonHandle(value: id, type: .unknown), nameComponents: nil, displayName: nil, image: nil, contactIdentifier: nil, customIdentifier: id)
        }
        let intent = INSendMessageIntent(
            recipients: group == nil ? nil : readers,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: group.map(INSpeakableString.init(spokenPhrase:)),
            conversationIdentifier: conversationId,
            serviceName: nil,
            sender: person,
            attachments: nil
        )
        intent.setImage(picture, forParameterNamed: \.sender)
        // A group's alert draws the group's picture, and the app's icon without one: the writer's says more.
        if group != nil { intent.setImage(picture, forParameterNamed: \.speakableGroupName) }
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        do {
            if isMessage { try await interaction.donate() }
            return try content.updating(from: intent)
        } catch {
            return nil
        }
    }
}

/// A stable tint per name, so clients and people are told apart at a glance.
/// A fixed hash (FNV-1a), not `Hasher`: that is seeded per launch.
enum AvatarTint {
    /// Disc and letters, by day and by night: pastel and deep ink, or deep and bright.
    /// emerald, lime, teal, amber, slate, clay.
    static let palette: [(lightFill: UInt32, lightInk: UInt32, darkFill: UInt32, darkInk: UInt32)] = [
        (0xD3EBDD, 0x1B5039, 0x163A2A, 0x7EE0A8),
        (0xE8F7BD, 0x3D5000, 0x2C380A, 0xC8FF00),
        (0xCDEDEA, 0x0B5E57, 0x103A37, 0x5EEAD4),
        (0xF8E6C4, 0x744600, 0x3B2C0F, 0xFBBF24),
        (0xDDE2E6, 0x33404B, 0x262D33, 0xC4CDD5),
        (0xF4DCD2, 0x7A3420, 0x3D2219, 0xF4A58A),
    ]

    static func index(for name: String) -> Int {
        var hash: UInt32 = 2_166_136_261
        for byte in name.lowercased().utf8 {
            hash = (hash ^ UInt32(byte)) &* 16_777_619
        }
        return Int(hash % UInt32(palette.count))
    }

    /// Up to two initials ("Ada Lovelace" is "AL"); "?" for no name.
    static func initials(_ name: String) -> String {
        let words = name.split(whereSeparator: { $0 == " " || $0 == "-" }).prefix(2)
        let letters = words.compactMap(\.first).map(String.init).joined()
        return letters.isEmpty ? "?" : letters.uppercased()
    }
}
