import UIKit

/// The agent behind a chat push, read from the payload the server sends
/// (`senderName`, `senderAgentId`, `senderAvatarUrl`, `issueId`). Shared by
/// GSAMNotify and the app (for tests).
struct AgentMessageSender: Equatable, Sendable {
    static let category = "GSAM_AGENT_MESSAGE"

    let name: String
    let agentId: String
    /// The chat: one conversation per chat issue, as iMessage groups them.
    let conversationId: String
    /// Only the server's own avatar path, so the token never goes elsewhere.
    let avatarPath: String?

    /// Nil for anything but an agent's chat message: the push shows as sent.
    init?(userInfo: [AnyHashable: Any], category: String) {
        func text(_ key: String) -> String? {
            guard let value = (userInfo[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
            return value
        }
        guard category == Self.category, let name = text("senderName"), let agentId = text("senderAgentId"), let issueId = text("issueId") else { return nil }
        self.name = name
        self.agentId = agentId
        conversationId = issueId
        avatarPath = text("senderAvatarUrl").flatMap { $0.hasPrefix("/api/agent-avatars/") ? $0 : nil }
    }

    /// The avatar request, signed in with the app's token; 5 s, well inside the extension's ~30 s.
    func avatarRequest(server: URL, token: String) -> URLRequest? {
        guard let avatarPath, let url = URL(string: avatarPath, relativeTo: server)?.absoluteURL else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 5)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return request
    }

    /// The gem on a light disc, as the app's Avatar shows an agent.
    static func avatarImage(gem: UIImage, size: CGFloat = 192) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
            UIColor(white: 1, alpha: 1).setFill()
            UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: size, height: size)).fill()
            gem.draw(in: CGRect(x: 0, y: 0, width: size, height: size).insetBy(dx: size * 0.1, dy: size * 0.1))
        }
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
