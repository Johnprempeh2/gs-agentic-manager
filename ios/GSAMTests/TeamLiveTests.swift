import CoreGraphics
import Foundation
import Testing
@testable import GSAM

@Suite struct TeamLiveTests {
    let company = Company(id: "c1", name: "G", issuePrefix: "GRE")

    func agent(_ id: String, _ reportsTo: String?, status: String = "idle", role: String? = nil) -> Agent {
        Agent(id: id, name: id.capitalized, title: nil, role: role, status: status, reportsTo: reportsTo)
    }

    func task(_ id: String, _ title: String, _ status: String, minutesAgo: Double) throws -> TaskItem {
        let when = Date(timeIntervalSince1970: 1_800_000_000 - minutesAgo * 60).formatted(.iso8601)
        return try GSAMClient.decoder.decode(TaskItem.self, from: Data("""
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title)","description":null,"status":"\(status)","priority":"medium",
         "assigneeAgentId":"x","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(when)","lastActivityAt":null,"isUnreadForMe":false}
        """.utf8))
    }

    func row(_ agent: Agent, tasks: [TaskItem] = [], lead: Bool = false) -> AgentRow {
        AgentRow(
            company: company, agent: agent,
            tasks: tasks.sorted { $0.activityAt > $1.activityAt }.map { TaskRow(company: company, task: $0, agent: agent, names: [:]) },
            isLead: lead
        )
    }

    /// A lead, `n - 1` others in a few levels, and two with a missing manager.
    func team(_ n: Int) -> [Agent] {
        guard n > 0 else { return [] }
        var agents = [agent("a0", nil, role: "ceo")]
        for i in 1..<n {
            let manager = i <= 5 ? "a0" : "a\((i - 1) % 5 + 1)"
            agents.append(agent("a\(i)", i >= n - 2 && n > 4 ? "gone" : manager))
        }
        return agents
    }

    func checkLayout(_ members: [Agent]) {
        let bounds = CGSize(width: 390, height: 700)
        let spacing: CGFloat = 104, margin: CGFloat = 76
        let layout = TeamLive.layout(members, leadId: "a0", in: bounds, spacing: spacing, margin: margin)
        #expect(layout.points.count == members.count, "everyone placed, orphans too")
        #expect(layout.size.width >= bounds.width && layout.size.height >= bounds.height)
        for point in layout.points.values {
            #expect(point.x >= margin - 0.5 && point.x <= layout.size.width - margin + 0.5)
            #expect(point.y >= margin - 0.5 && point.y <= layout.size.height - margin + 0.5)
        }
        let points = Array(layout.points.values)
        for i in points.indices {
            for j in points.indices where j > i {
                #expect(hypot(points[i].x - points[j].x, points[i].y - points[j].y) >= spacing - 0.5)
            }
        }
    }

    @Test func layoutFitsOneFiveAndThirtyWithRoomBetween() {
        checkLayout(team(1))
        checkLayout(team(5))
        checkLayout(team(30))
        // The lead is in the middle.
        let layout = TeamLive.layout(team(5), leadId: "a0", in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        #expect(layout.points["a0"] == layout.center)
    }

    @Test func layoutPlacesOrphansAndTeamsWithNoLead() {
        let members = [agent("a0", nil), agent("a1", "a0"), agent("lost", "gone"), agent("loop1", "loop2"), agent("loop2", "loop1")]
        let layout = TeamLive.layout(members, leadId: "a0", in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        #expect(Set(layout.points.keys) == Set(members.map(\.id)))
        // Orphans start on the first ring; the loop's second member sits one further out.
        #expect(layout.rings.count == 2)
        let lost = layout.points["lost"]!
        #expect(hypot(lost.x - layout.center.x, lost.y - layout.center.y) >= layout.rings[0] - 0.5)

        let noLead = TeamLive.layout([agent("x", nil), agent("y", nil)], leadId: nil, in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        #expect(noLead.points.count == 2)
        #expect(TeamLive.layout([Agent](), leadId: nil, in: CGSize(width: 390, height: 700), spacing: 104, margin: 76).points.isEmpty)
    }

    @Test func perAgentStateAndCurrentTask() throws {
        let rows = [
            row(agent("everest", nil), lead: true),
            row(agent("mica", "everest", status: "running"), tasks: [
                try task("2", "Later", "todo", minutesAgo: 1),
                try task("1", "Innovation Day deck", "in_progress", minutesAgo: 30),
            ]),
            row(agent("harbor", "everest", status: "paused"), tasks: [try task("3", "Inbox", "in_progress", minutesAgo: 5)]),
            row(agent("ridge", "everest"), tasks: [try task("4", "Backups", "in_progress", minutesAgo: 5)]),
        ]
        let nodes = TeamLive.nodes(rows, waiting: ["everest", "mica"])
        let byId = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        #expect(byId["mica"]?.activity == .working)
        // In progress beats a newer to-do.
        #expect(byId["mica"]?.task?.task.title == "Innovation Day deck")
        #expect(byId["harbor"]?.activity == .paused)
        // Only working agents show a task.
        #expect(byId["harbor"]?.task == nil)
        #expect(byId["ridge"]?.task == nil)
        #expect(byId["ridge"]?.activity == .other)
        #expect(byId["everest"]?.needsYou == true)
        #expect(byId["ridge"]?.needsYou == false)
        #expect(byId["mica"]?.managerName == "Everest")
    }

    @Test func summaryLine() {
        let rows = [
            row(agent("a", nil, status: "running")), row(agent("b", nil, status: "running")),
            row(agent("c", nil, status: "running")), row(agent("d", nil, status: "running")),
            row(agent("e", nil, status: "paused")), row(agent("f", nil)),
        ]
        #expect(TeamLive.summary(TeamLive.nodes(rows, waiting: ["a", "f"])) == "4 working · 2 need you · 1 paused")
        #expect(TeamLive.summary(TeamLive.nodes(Array(rows.prefix(1)), waiting: ["a"])) == "1 working · 1 needs you")
        #expect(TeamLive.summary(TeamLive.nodes([row(agent("f", nil))], waiting: [])) == "All quiet")
    }

    @Test func accessibilityLabels() throws {
        let rows = [
            row(agent("everest", nil), lead: true),
            row(agent("mica", "everest", status: "running"), tasks: [try task("1", "Innovation Day deck", "in_progress", minutesAgo: 1)]),
            row(agent("harbor", "everest", status: "paused")),
            row(agent("sable", "gone")),
        ]
        let labels = Dictionary(uniqueKeysWithValues: TeamLive.nodes(rows, waiting: ["everest"]).map { ($0.id, $0.accessibilityLabel) })
        #expect(labels["mica"] == "Mica, working on Innovation Day deck, reports to Everest")
        #expect(labels["everest"] == "Everest, lead, idle, needs you")
        #expect(labels["harbor"] == "Harbor, paused, reports to Everest")
        #expect(labels["sable"] == "Sable, idle, no manager")
    }
}
