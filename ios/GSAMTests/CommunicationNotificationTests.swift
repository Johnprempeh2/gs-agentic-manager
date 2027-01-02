import Foundation
import Testing
import UIKit
@testable import GSAM

/// GSAMNotify's pure part: an agent's chat push as a person and a conversation.
struct CommunicationNotificationTests {
    private let payload: [AnyHashable: Any] = [
        "aps": ["category": "GSAM_AGENT_MESSAGE", "mutable-content": 1],
        "issueId": "issue-9",
        "senderName": "Everest",
        "senderAgentId": "agent-1",
        "senderAvatarUrl": "/api/agent-avatars/gem-v1/deep-tide/refined.brilliant.rest.png?size=96&scale=2",
    ]

    @Test func readsTheAgentAndTheChat() throws {
        let sender = try #require(AgentMessageSender(userInfo: payload, category: "GSAM_AGENT_MESSAGE"))
        #expect(sender.name == "Everest")
        #expect(sender.senderId == "agent-1")
        #expect(sender.group == nil)
        #expect(sender.conversationId == "issue-9")
        let gem = try #require(sender.pictures.first)
        let request = try #require(AgentMessageSender.request(gem, server: URL(string: "https://gsam.example:3100")!, token: "t0k"))
        #expect(request.url?.absoluteString == "https://gsam.example:3100/api/agent-avatars/gem-v1/deep-tide/refined.brilliant.rest.png?size=96&scale=2")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t0k")
        #expect(request.timeoutInterval == 5)
    }

    @Test func leavesEverythingElseAsSent() {
        // Another category, or a message with no known writer.
        #expect(AgentMessageSender(userInfo: payload, category: "GSAM_DECISION") == nil)
        for key in ["senderName", "senderAgentId", "issueId"] {
            var missing = payload
            missing[key] = nil
            #expect(AgentMessageSender(userInfo: missing, category: "GSAM_AGENT_MESSAGE") == nil)
        }
        var blank = payload
        blank["senderName"] = "  "
        #expect(AgentMessageSender(userInfo: blank, category: "GSAM_AGENT_MESSAGE") == nil)
    }

    @Test func fallsBackToInitialsWithoutASafeAvatar() throws {
        var bare = payload
        bare["senderAvatarUrl"] = nil
        let noAvatar = try #require(AgentMessageSender(userInfo: bare, category: "GSAM_AGENT_MESSAGE"))
        #expect(noAvatar.pictures.isEmpty)
        // The token never goes to another host.
        bare["senderAvatarUrl"] = "https://evil.example/api/agent-avatars/x.png"
        #expect(AgentMessageSender(userInfo: bare, category: "GSAM_AGENT_MESSAGE")?.pictures == [])
        #expect(AgentMessageSender.request("https://evil.example/api/assets/x/content", server: URL(string: "https://gsam.example")!, token: "t") == nil)
    }

    @Test func anAlertAboutAnAgentKeepsItsTitleAndShowsItsPicture() throws {
        let path = "/api/agent-avatars/gem-v2/gs-tide/refined.hexagon.face.confused.png?size=512&scale=1"
        func read(_ info: [AnyHashable: Any], category: String = "GSAM_AGENT_STUCK") -> AgentMessageSender? {
            AgentMessageSender(userInfo: info, category: category, title: "Ridge is stuck")
        }
        let ridge = try #require(read(["agentId": "a3", "agentPictureUrl": path]))
        #expect(ridge.name == "Ridge is stuck")
        #expect(ridge.pictures == [path])
        #expect(!ridge.isMessage)
        // A finished task has no buttons, so no category.
        #expect(read(["agentId": "a3", "agentPictureUrl": path], category: "") == ridge)
        // As sent without a picture, and never from another host.
        #expect(read(["agentId": "a3"]) == nil)
        #expect(read(["agentId": "a3", "agentPictureUrl": "https://evil.example/api/assets/p1/content"]) == nil)
    }

    @Test func aColleagueAndAPhotoCountToo() throws {
        var push = payload
        push["senderPhotoUrl"] = "/api/assets/p1/content"
        #expect(AgentMessageSender(userInfo: push, category: "GSAM_AGENT_MESSAGE")?.pictures.first == "/api/assets/p1/content", "the photo before the gem")
        push["senderAgentId"] = nil
        push["senderAvatarUrl"] = nil
        push["senderUserId"] = "user-7"
        push["senderGroup"] = "Spring launch"
        let colleague = try #require(AgentMessageSender(userInfo: push, category: "GSAM_AGENT_MESSAGE"))
        #expect(colleague.senderId == "user-7")
        #expect(colleague.group == "Spring launch")
    }

    @Test func aPhotoFillsItsDiscAndABigOneIsReadSmall() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let wide = UIGraphicsImageRenderer(size: CGSize(width: 1600, height: 800), format: format).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 1600, height: 800))
        }
        let file = try #require(wide.pngData())
        let small = try #require(AgentMessageSender.decoded(file))
        #expect(small.size == CGSize(width: 600, height: 300))
        // A gem's picture is empty at its edges.
        let stone = UIGraphicsImageRenderer(size: CGSize(width: 100, height: 100), format: format).image { context in
            UIColor.red.setFill()
            context.fill(CGRect(x: 12, y: 12, width: 76, height: 76))
        }
        func top(_ picture: UIImage, photo: Bool) throws -> UInt8 {
            let disc = try #require(AgentMessageSender.disc(picture, photo: photo, size: 40).cgImage)
            var pixel: [UInt8] = [0, 0, 0, 0]
            let context = try #require(CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            // One point just inside the top edge, in the middle.
            let side = CGFloat(disc.width), inset = side / 20
            context.draw(disc, in: CGRect(x: -side / 2, y: -(side - inset), width: side, height: side))
            return pixel[1]
        }
        #expect(try top(small, photo: true) < 40, "red to the edge")
        #expect(try top(stone, photo: false) > 200, "a gem keeps its light disc")
    }

    @Test func drawsInitialsAtTheAskedSize() {
        let image = AgentMessageSender.initialsImage(name: "Ada Lovelace", size: 120)
        #expect(image.size == CGSize(width: 120, height: 120))
        #expect(AgentMessageSender.initialsImage(name: "").size == CGSize(width: 192, height: 192))
        #expect(AvatarTint.initials("Ada Lovelace") == "AL")
        #expect(AvatarTint.initials("") == "?")
        let gem = AgentMessageSender.disc(image, photo: false, size: 64)
        #expect(gem.size == CGSize(width: 64, height: 64))
    }
}
