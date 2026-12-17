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
        #expect(sender.agentId == "agent-1")
        #expect(sender.conversationId == "issue-9")
        let request = try #require(sender.avatarRequest(server: URL(string: "https://gsam.example:3100")!, token: "t0k"))
        #expect(request.url?.absoluteString == "https://gsam.example:3100/api/agent-avatars/gem-v1/deep-tide/refined.brilliant.rest.png?size=96&scale=2")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer t0k")
        #expect(request.timeoutInterval == 5)
    }

    @Test func leavesEverythingElseAsSent() {
        // Another category, or a person's message with no sender.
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
        #expect(noAvatar.avatarPath == nil)
        #expect(noAvatar.avatarRequest(server: URL(string: "https://gsam.example")!, token: "t") == nil)
        // The token never goes to another host.
        bare["senderAvatarUrl"] = "https://evil.example/api/agent-avatars/x.png"
        #expect(AgentMessageSender(userInfo: bare, category: "GSAM_AGENT_MESSAGE")?.avatarPath == nil)
    }

    @Test func drawsInitialsAtTheAskedSize() {
        let image = AgentMessageSender.initialsImage(name: "Ada Lovelace", size: 120)
        #expect(image.size == CGSize(width: 120, height: 120))
        #expect(AgentMessageSender.initialsImage(name: "").size == CGSize(width: 192, height: 192))
        #expect(AvatarTint.initials("Ada Lovelace") == "AL")
        #expect(AvatarTint.initials("") == "?")
        let gem = AgentMessageSender.avatarImage(gem: image, size: 64)
        #expect(gem.size == CGSize(width: 64, height: 64))
    }
}
