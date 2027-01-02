import CoreSpotlight
import Foundation
import Testing
import UIKit
@testable import GSAM

/// GSAM in iPhone search: what is indexed, and where a tapped result opens.
@MainActor
@Suite struct SpotlightTests {
    let gre = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")
    var everest: Agent { Agent(id: "ag1", name: "Everest", title: "CEO", role: "ceo", status: "running", reportsTo: nil) }

    var task: TaskItem {
        TaskItem(id: "i1", companyId: "c1", identifier: "GRE-12", title: "Innovation Day deck", description: nil, status: "in_progress",
                 priority: nil, assigneeAgentId: "ag1", assigneeUserId: nil, executionRunId: nil, updatedAt: Date(), lastActivityAt: nil,
                 isUnreadForMe: nil)
    }

    func entries() throws -> [Spotlight.Entry] {
        let row = TaskRow(company: gre, task: task, agent: everest, names: [:])
        let project = try GSAMClient.decoder.decode(WSProject.self, from: Data(#"{"id":"p1","urlKey":"innovation-day","name":"Innovation Day"}"#.utf8))
        let chat = { (id: String, kind: Conversation.Kind, agentId: String?, issueId: String?) in
            Conversation(id: id, kind: kind, company: self.gre, name: "Ops room", agentId: agentId, issueId: issueId, lastMessageAt: nil,
                         lastMessagePreview: "Deploy after six", lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:])
        }
        return Spotlight.agents([AgentRow(company: gre, agent: everest, tasks: [row], isLead: true)])
            + Spotlight.tasks([row])
            + Spotlight.projects([(gre, project)])
            + Spotlight.chats([chat("agent:ag1", .agent, "ag1", nil), chat("chat:tc1", .group, nil, "tc1"), chat("chat:new", .direct, nil, nil)])
    }

    @Test func itemsAreTheLinksThatOpenThemWithShortTextAndTheAgentAsKeyword() throws {
        let all = try entries()
        #expect(all.map(\.link) == [
            .open("/GRE/agents/ag1"), .open("/GRE/issues/GRE-12"), .open("/GRE/projects/innovation-day"), .agent("ag1"), .chat("tc1"),
        ], "a chat with no task yet is not indexed")
        for entry in all {
            #expect(DeepLink(url: try #require(URL(string: entry.id))) == entry.link, "round trip \(entry.id)")
        }
        #expect(Set(all.map(\.id)).count == all.count)

        let agent = all[0]
        #expect(agent.title == "Everest")
        #expect(agent.detail == "Lead agent · Working on Innovation Day deck")
        #expect(all[1].title == "Innovation Day deck")
        #expect(all[1].keywords.contains("Everest"))
        #expect(all[3].title == "Chat with Ops room")

        let item = Spotlight.item(all[1], domain: .tasks)
        #expect(item.uniqueIdentifier == "gsam://open?href=/GRE/issues/GRE-12")
        #expect(item.domainIdentifier == "tasks")
        #expect(item.attributeSet.title == "Innovation Day deck")
        #expect(item.attributeSet.keywords?.contains("Everest") == true)
        #expect(item.attributeSet.thumbnailData == nil)
    }

    @Test func anAgentAndItsChatCarryItsGem() async throws {
        let look = "/api/agent-avatars/gem-v2/gs-tide/refined.heart.smile.rest.png"
        var agent = everest
        agent.avatarUrl = look
        let entry = try #require(Spotlight.agents([AgentRow(company: gre, agent: agent, tasks: [], isLead: false)]).first)
        #expect(entry.picture == agent.avatarPath)
        let png = try #require(await Spotlight.thumbnail(entry.picture, client: nil))
        #expect(UIImage(data: png) != nil)
        #expect(Spotlight.item(entry, domain: .agents, thumbnail: png).attributeSet.thumbnailData == png)
        // A photo needs the sign-in; without one there is no picture, not a wrong one.
        #expect(await Spotlight.thumbnail("/api/assets/p1/content", client: nil) == nil)
    }

    @Test func clientsAreFoundByNameAndByTheirPeopleAndPagesByTheirOwnLinks() throws {
        let client = try GSAMClient.decoder.decode(WSOrganisation.self, from: Data(#"{"id":"o1","name":"Lumen Events","status":"prospect","keyContacts":[{"id":"k1","name":"Dana Ellis","role":"Head of Events"},{"id":"k2","name":"Marc Webb"}]}"#.utf8))
        let all = Spotlight.clients([(gre, client)]), entry = all[0]
        #expect(entry.id == "gsam://open?href=/GRE/clients/o1")
        #expect(entry.title == "Lumen Events" && entry.detail == "Prospect · Dana Ellis")
        #expect(entry.keywords == ["Dana Ellis", "Marc Webb", "Greatstone International"])
        // Their people are found by their own name, and open the client.
        #expect(all.map(\.title) == ["Lumen Events", "Dana Ellis", "Marc Webb"])
        #expect(all.map(\.detail) == ["Prospect · Dana Ellis", "Head of Events · Lumen Events", "Lumen Events"])
        #expect(Set(all.map(\.id)).count == 3)
        for entry in all { #expect(URL(string: entry.id).map(DeepLink.init(url:)) == .open("/GRE/clients/o1")) }

        for (entry, page) in zip(Spotlight.pages, AppPage.allCases) {
            let link = DeepLink(url: try #require(URL(string: entry.id)))
            #expect(link == entry.link)
            guard case let .open(href) = link else { Issue.record("\(entry.id)"); continue }
            #expect(AppLink(href: href) == .page(page))
            #expect(String(localized: try #require(AppPage.caseDisplayRepresentations[page]).title) == page.title)
        }
    }

    @Test func onlyWhatHasGoneIsTakenOut() {
        #expect(Spotlight.gone(was: ["a", "b", "c"], now: ["b", "d"]) == ["a", "c"])
        #expect(Spotlight.gone(was: nil, now: ["b"]).isEmpty)
        #expect(Spotlight.gone(was: ["a"], now: []) == ["a"])
    }

    @Test func aTappedResultOpensTheSameScreenItsLinkWould() throws {
        func activity(_ id: String?, type: String = CSSearchableItemActionType) -> NSUserActivity {
            let activity = NSUserActivity(activityType: type)
            if let id { activity.userInfo = [CSSearchableItemActivityIdentifier: id] }
            return activity
        }
        let all = try entries()
        for entry in all {
            #expect(Spotlight.link(from: activity(entry.id)) == entry.link)
        }
        // The app's screens for the web paths.
        func screen(_ link: DeepLink?) -> AppLink? {
            if case let .open(href)? = link { AppLink(href: href, server: Fixtures.baseURL) } else { nil }
        }
        #expect(screen(Spotlight.link(from: activity(all[0].id))) == .agent(prefix: "GRE", id: "ag1"))
        #expect(screen(Spotlight.link(from: activity(all[1].id))) == .task(prefix: "GRE", id: "GRE-12"))
        #expect(screen(Spotlight.link(from: activity(all[2].id))) == .project(prefix: "GRE", id: "innovation-day"))

        #expect(Spotlight.link(from: activity(all[0].id, type: "com.example.other")) == nil)
        #expect(Spotlight.link(from: activity(nil)) == nil)
        #expect(Spotlight.link(from: activity("https://example.com/x")) == nil)
    }

    @Test func aTeamChatFromSearchOpensThatChat() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: MessagesTests.teamChats)
        let decoder = GSAMClient.decoder
        let session = Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [gre]
        )
        let model = ConversationsModel(session: session)
        await model.load()
        model.pendingAgentId = "chat:tc1"
        #expect(model.takePendingChat()?.name == "Ops room")
    }
}
