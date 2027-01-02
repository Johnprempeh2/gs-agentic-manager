import CoreGraphics
import Foundation
import Testing
@testable import GSAM

@Suite struct TeamLiveTests {
    let company = Company(id: "c1", name: "G", issuePrefix: "GRE")

    func agent(_ id: String, _ reportsTo: String?, status: String = "idle", role: String? = nil, title: String? = nil) -> Agent {
        Agent(id: id, name: id.capitalized, title: title, role: role, status: status, reportsTo: reportsTo)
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

    /// Greatstone as it is: most agents report straight to the lead, a few
    /// lead small teams, two have no manager.
    func greatstone() -> [Agent] {
        let team: [(String, String, String, String?)] = [
            ("everest", "Lead agent", "ceo", nil), ("mica", "UI Engineer", "engineer", "everest"),
            ("ridge", "Reliability Engineer", "engineer", "everest"), ("summit", "QA / Verification Engineer", "qa", "everest"),
            ("keystone", "Release Manager", "engineer", "everest"), ("flint", "Release Verifier", "qa", "keystone"),
            ("mason", "Product Engineer", "engineer", "everest"), ("quartz", "iOS Engineer", "engineer", "everest"),
            ("lintel", "Website Engineer", "engineer", "everest"), ("facet", "UI Engineer (Codex)", "engineer", "everest"),
            ("bedrock", "Instance Engineer", "engineer", "everest"), ("trestle", "Mobility Platform Architect", "engineer", "everest"),
            ("beacon", "Lead: Beta and Upstream", "pm", "everest"), ("delta", "Upstream Integrator", "engineer", "beacon"),
            ("touchstone", "Method Assurance Reviewer", "qa", "everest"), ("cornerstone", "Engagement Lead", "pm", "everest"),
            ("assay", "Evidence Analyst", "researcher", "cornerstone"), ("quarry", "Discovery Analyst", "researcher", "cornerstone"),
            ("chisel", "Demo Builder", "designer", "cornerstone"), ("whetstone", "Deal Challenger", "general", "everest"),
            ("tally", "Concession and Commercial Analyst", "researcher", "everest"),
            ("mikey", "Marketing Lead and Design Reviewer", "general", "everest"), ("slate", "Content Producer", "general", "mikey"),
            ("prism", "Visual Storyteller", "designer", "mikey"), ("lodestone", "Intelligence Analyst", "researcher", "everest"),
            ("bastion", "Ghana Regulation and Risk Analyst", "researcher", "everest"), ("scout", "Market Intelligence Analyst", "researcher", "everest"),
            ("meter", "Cost Controller", "general", "everest"), ("hermes", "On-demand agent", "general", nil),
            ("coach", "Reflection Coach", "general", nil),
        ]
        return team.map { agent($0.0, $0.3, role: $0.2, title: $0.1) }
    }

    @discardableResult
    func checkLayout(_ members: [Agent], lead: String = "a0", links: [TeamLive.Link] = [], seed: UInt64 = 0) -> TeamLive.Layout {
        let bounds = CGSize(width: 390, height: 700)
        let spacing: CGFloat = 104, margin: CGFloat = 76
        let layout = TeamLive.layout(members, leadId: lead, links: links, in: bounds, spacing: spacing, margin: margin, seed: seed)
        #expect(layout.points.count == members.count, "everyone placed, orphans too")
        #expect(layout.size.width >= bounds.width && layout.size.height >= bounds.height)
        for point in layout.points.values {
            #expect(point.x >= margin - 0.5 && point.x <= layout.size.width - margin + 0.5)
            #expect(point.y >= margin - 0.5 && point.y <= layout.size.height - margin + 0.5)
        }
        // No two agents closer than the spacing, and no two names overlap:
        // each agent's box (gem, name and task) is its own.
        let box = TeamLive.footprint(spacing: spacing)
        let points = Array(layout.points.values)
        for i in points.indices {
            for j in points.indices where j > i {
                let a = points[i], b = points[j]
                #expect(hypot(a.x - b.x, a.y - b.y) >= spacing - 0.5)
                #expect(abs(a.x - b.x) >= box.width - 0.5 || abs(a.y - b.y) >= box.height - 0.5)
            }
        }
        // Crew names clear every agent and each other.
        let label = TeamLive.labelSize(spacing: spacing)
        for cluster in layout.clusters {
            for point in points {
                #expect(abs(cluster.label.x - point.x) >= (label.width + box.width) / 2 - 0.5 || abs(cluster.label.y - point.y) >= (label.height + box.height) / 2 - 0.5)
            }
            for other in layout.clusters where other.crew != cluster.crew {
                #expect(abs(cluster.label.x - other.label.x) >= label.width - 0.5 || abs(cluster.label.y - other.label.y) >= label.height - 0.5)
            }
        }
        return layout
    }

    @Test func layoutFitsOneFiveAndThirtyWithRoomBetween() {
        checkLayout(team(1))
        checkLayout(team(5))
        checkLayout(team(30))
        // The lead is in the middle.
        let layout = TeamLive.layout(team(5), leadId: "a0", in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        #expect(layout.points["a0"] == layout.center)
    }

    @Test func greatstoneSpreadsIntoCrewsNotOneRing() {
        let members = greatstone()
        #expect(members.count == 30)
        let layout = checkLayout(members, lead: "everest")
        #expect(layout.clusters.count > 1)
        // Everyone but the lead is in exactly one crew.
        let crewed = layout.clusters.flatMap(\.members)
        #expect(crewed.count == members.count - 1 && Set(crewed) == Set(members.map(\.id)).subtracting(["everest"]))
        // Not one ring: distances from the lead vary.
        let distances = layout.points.filter { $0.key != "everest" }.values.map { hypot($0.x - layout.center.x, $0.y - layout.center.y) }
        #expect((distances.max() ?? 0) - (distances.min() ?? 0) > 104)

        func crew(_ id: String) -> TeamLive.Crew? { layout.clusters.first { $0.members.contains(id) }?.crew }
        #expect(crew("quartz") == .build && crew("mason") == .build)
        #expect(crew("keystone") == .review && crew("summit") == .review)
        // Reports join their manager's crew.
        #expect(crew("flint") == .review)
        #expect(crew("cornerstone") == .client && crew("assay") == .client && crew("chisel") == .client)
        #expect(crew("mikey") == .marketing && crew("prism") == .marketing)
        #expect(crew("bastion") == .research && crew("delta") == .build)
        // No manager: still in a crew, by its own work.
        #expect(crew("hermes") == .operations && crew("coach") == .operations)
    }

    @Test func sameSeedSameMap() {
        let members = greatstone()
        let bounds = CGSize(width: 390, height: 700)
        let a = TeamLive.layout(members, leadId: "everest", in: bounds, spacing: 104, margin: 76, seed: 7)
        let b = TeamLive.layout(members, leadId: "everest", in: bounds, spacing: 104, margin: 76, seed: 7)
        #expect(a == b)
        // Order from the server does not move anyone.
        #expect(TeamLive.layout(Array(members.reversed()), leadId: "everest", in: bounds, spacing: 104, margin: 76, seed: 7).points == a.points)
        #expect(TeamLive.layout(members, leadId: "everest", in: bounds, spacing: 104, margin: 76, seed: 8).points != a.points)
        checkLayout(members, lead: "everest", seed: 8)
    }

    @Test func layoutPlacesOrphansAndTeamsWithNoLead() {
        let members = [agent("a0", nil), agent("a1", "a0"), agent("lost", "gone"), agent("loop1", "loop2"), agent("loop2", "loop1")]
        let layout = checkLayout(members)
        #expect(Set(layout.points.keys) == Set(members.map(\.id)))
        #expect(layout.points["a0"] == layout.center)

        let noLead = TeamLive.layout([agent("x", nil), agent("y", nil)], leadId: nil, in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        #expect(noLead.points.count == 2)
        #expect(TeamLive.layout([Agent](), leadId: nil, in: CGSize(width: 390, height: 700), spacing: 104, margin: 76).points.isEmpty)
    }

    func chat(_ id: String, _ kind: Conversation.Kind, _ members: [String]) -> Conversation {
        Conversation(
            id: "chat:\(id)", kind: kind, company: company, name: id, agentId: nil, issueId: id,
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false,
            names: Dictionary(uniqueKeysWithValues: members.map { ($0, $0.capitalized) })
        )
    }

    @Test func linksOnlyBetweenAgentsWithARealRelation() {
        let members = greatstone()
        let chats = [
            // A working room: Keystone already manages Flint, so they keep the one manager line.
            chat("release", .group, ["u1", "keystone", "flint", "quartz"]),
            // Too big to mean working together.
            chat("everyone", .group, members.map(\.id)),
            // Not group chats, or only one agent.
            chat("dm", .direct, ["u1", "u2"]),
            chat("solo", .group, ["u1", "mica"]),
            // An agent who left the team.
            chat("old", .group, ["mica", "gone"]),
        ]
        let links = TeamLive.links(members, chats: chats)
        let managers = Set(links.filter { $0.kind == .manager }.map { "\($0.from)>\($0.to)" })
        let expected = Set(members.compactMap { member in member.reportsTo.map { "\($0)>\(member.id)" } })
        #expect(managers == expected)
        let together = Set(links.filter { $0.kind == .together }.map { [$0.from, $0.to].sorted() })
        #expect(together == [["flint", "quartz"], ["keystone", "quartz"]])
        // One line per pair.
        #expect(Set(links.map { [$0.from, $0.to].sorted() }).count == links.count)
    }

    /// The demo company: its agents and its team chats, as the app gets them.
    func demo() throws -> (agents: [Agent], chats: [Conversation]) {
        let agents = try GSAMClient.decoder.decode([Agent].self, from: Data(#require(DemoTeam.body(path: "/agents")).utf8))
        let summaries = try GSAMClient.decoder.decode([TeamChatSummary].self, from: Data(#require(DemoTeam.body(path: "/team-chats")).utf8))
        return (agents, summaries.map { chat($0.title, .group, $0.members.map(\.id)) })
    }

    /// Pairs of straight lines that cross, leaving out pairs that share an agent.
    func crossings(_ links: [TeamLive.Link], _ points: [String: CGPoint]) -> Int {
        func side(_ a: CGPoint, _ b: CGPoint, _ c: CGPoint) -> CGFloat { (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) }
        let segments = links.compactMap { link in points[link.from].flatMap { a in points[link.to].map { (link, a, $0) } } }
        var count = 0
        for i in segments.indices {
            for j in segments.indices where j > i {
                let (l, a, b) = segments[i], (m, c, d) = segments[j]
                guard Set([l.from, l.to]).isDisjoint(with: [m.from, m.to]) else { continue }
                if side(a, b, c) * side(a, b, d) < 0, side(c, d, a) * side(c, d, b) < 0 { count += 1 }
            }
        }
        return count
    }

    @Test func demoMapHasFewCrossingLines() throws {
        let (agents, chats) = try demo()
        let links = TeamLive.links(agents, chats: chats)
        let layout = checkLayout(agents, lead: "ag1", links: links)
        let shown = TeamLive.shown(links, in: layout, selected: nil)
        let drawn = crossings(shown, layout.points)
        print("TEAMLIVE crossings shown=\(drawn) all=\(crossings(links, layout.points)) links=\(shown.count)/\(links.count)")
        // Before lines between crews waited for a tap and agents sat by who
        // they work with: 167 crossings. Now 5.
        #expect(drawn <= 8)
        // Every manager line stays; lines between crews wait for a tap.
        #expect(shown.filter { $0.kind == .manager }.count == links.filter { $0.kind == .manager }.count)
        #expect(shown.count < links.count)
        // Selecting an agent brings back all of its lines.
        let mine = TeamLive.shown(links, in: layout, selected: "ag8").filter { $0.from == "ag8" || $0.to == "ag8" }
        #expect(mine.count == links.filter { $0.from == "ag8" || $0.to == "ag8" }.count)
    }

    @Test func bigTeamFillsATallScreen() throws {
        let (agents, chats) = try demo()
        let bounds = CGSize(width: 400, height: 800)
        let layout = TeamLive.layout(agents, leadId: "ag1", links: TeamLive.links(agents, chats: chats), in: bounds, spacing: 104, margin: 76)
        // As the map view fits it: the whole map in view, never bigger.
        let fit = min(1, bounds.width / layout.size.width, bounds.height / layout.size.height)
        let ys = layout.points.values.map(\.y)
        let used = ((ys.max() ?? 0) - (ys.min() ?? 0) + 2 * 76) * fit
        print("TEAMLIVE tall fill=\(used / bounds.height) fit=\(fit) size=\(layout.size)")
        #expect(used >= bounds.height * 0.75 && used <= bounds.height + 0.5)
        #expect(layout.size.width * fit <= bounds.width + 0.5)
        // A small team is left as it is: no stretch when it already fits.
        let small = TeamLive.layout(team(5), leadId: "a0", in: bounds, spacing: 104, margin: 76)
        #expect(small.size == bounds)
    }

    @Test func crewNamesSitOutsideTheirCrew() throws {
        let (agents, chats) = try demo()
        for (members, links) in [(agents, TeamLive.links(agents, chats: chats)), (greatstone(), []), (team(30), [])] {
            let layout = checkLayout(members, lead: members[0].id, links: links)
            for cluster in layout.clusters {
                let spots = cluster.members.compactMap { layout.points[$0] }
                let center = CGPoint(x: spots.map(\.x).reduce(0, +) / CGFloat(spots.count), y: spots.map(\.y).reduce(0, +) / CGFloat(spots.count))
                let reach = spots.map { hypot($0.x - center.x, $0.y - center.y) }.max() ?? 0
                #expect(hypot(cluster.label.x - center.x, cluster.label.y - center.y) >= reach - 0.5, "\(cluster.crew.title) name outside its crew")
                // On the side facing away from the lead.
                let out = (center.x - layout.center.x) * (cluster.label.x - center.x) + (center.y - layout.center.y) * (cluster.label.y - center.y)
                #expect(out > 0, "\(cluster.crew.title) name faces out")
            }
        }
    }

    @Test func demoMapIsTheSameEveryTime() throws {
        let (agents, chats) = try demo()
        let bounds = CGSize(width: 390, height: 700)
        let links = TeamLive.links(agents, chats: chats)
        let a = TeamLive.layout(agents, leadId: "ag1", links: links, in: bounds, spacing: 104, margin: 76)
        #expect(a == TeamLive.layout(agents, leadId: "ag1", links: links, in: bounds, spacing: 104, margin: 76))
        // Nor the order the server sends agents and chats in.
        let shuffled = TeamLive.links(agents.reversed(), chats: chats.reversed())
        #expect(a == TeamLive.layout(agents.reversed(), leadId: "ag1", links: shuffled, in: bounds, spacing: 104, margin: 76))
        #expect(TeamLive.shown(links, in: a, selected: nil) == TeamLive.shown(links, in: a, selected: nil))
    }

    @Test func partnersInTheLabel() {
        let rows = [row(agent("everest", nil), lead: true), row(agent("keystone", "everest")), row(agent("flint", "keystone")), row(agent("quartz", "everest"))]
        let links = TeamLive.links(rows.map(\.agent), chats: [chat("release", .group, ["keystone", "flint", "quartz"])])
        let labels = Dictionary(uniqueKeysWithValues: TeamLive.nodes(rows, waiting: [], links: links).map { ($0.id, $0.accessibilityLabel) })
        #expect(labels["quartz"] == "Quartz, idle, reports to Everest, works with Flint and Keystone")
        #expect(labels["flint"] == "Flint, idle, reports to Keystone, works with Quartz")
        #expect(labels["everest"] == "Everest, lead, idle")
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
        #expect(TeamLive.summary(TeamLive.nodes([row(agent("f", nil, status: "error"))], waiting: [])) == "1 stuck")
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

    /// The demo fitted as the map view fits it.
    /// `extra` more agents on top of the demo's 33, so 4 makes 37.
    func fittedDemo(_ viewport: CGSize = CGSize(width: 390, height: 700), extra: Int = 4) throws -> (layout: TeamLive.Layout, fit: CGFloat) {
        var (agents, chats) = try demo()
        let titles = ["Market Analyst", "Content Writer", "Platform Engineer", "Account Lead"]
        for i in 0..<extra { agents.append(agent("extra\(i)", "ag1", role: "general", title: titles[i % titles.count])) }
        let layout = TeamLive.layout(agents, leadId: "ag1", links: TeamLive.links(agents, chats: chats), in: viewport, spacing: 104, margin: 76)
        return (layout, min(1, viewport.width / layout.size.width, viewport.height / layout.size.height))
    }

    @Test func fittedBigTeamTextIsReadable() throws {
        #expect(try demo().agents.count == 33)
        // The ticket's canvas, then the map's room on iPhone Air and 17e.
        for viewport in [CGSize(width: 390, height: 700), CGSize(width: 420, height: 740), CGSize(width: 390, height: 640), CGSize(width: 402, height: 720)] {
            for extra in [4, 0] { try readable(fittedDemo(viewport, extra: extra), on: viewport) }
        }
    }

    func readable(_ fitted: (layout: TeamLive.Layout, fit: CGFloat), on screen: CGSize) {
        let (layout, fit) = fitted
        #expect(layout.points.count >= 33)
        print("TEAMLIVE fit=\(fit) text=\(TeamLive.visibleTextSizes(at: fit))")
        // Fitted, the big team is small: names wait for a zoom.
        #expect(fit < 0.9)
        #expect(!TeamLive.showsNames(at: fit) && !TeamLive.showsTasks(at: fit))
        for scale in [fit, fit * 1.5, fit * 2, 1, TeamLive.maxZoom(fit: fit) * fit] {
            for (kind, size) in TeamLive.visibleTextSizes(at: scale) {
                #expect(size >= TeamLive.readable - 0.01, "\(kind) at \(size)pt, scale \(scale)")
            }
        }
        // A pinch can always reach the names.
        #expect(TeamLive.showsNames(at: TeamLive.maxZoom(fit: fit) * fit))
        // The overview's crew badges never overlap on screen, and stay on the screen.
        let badges = TeamLive.badges(layout, on: screen, spacing: 104)
        #expect(badges.count == layout.clusters.count)
        let rects = layout.clusters.map { cluster -> CGRect in
            let size = TeamLive.badgeSize(cluster.crew), p = badges[cluster.crew]!
            return CGRect(x: p.x * fit - size.width / 2, y: p.y * fit - size.height / 2, width: size.width, height: size.height)
        }
        for i in rects.indices {
            #expect(abs(rects[i].midX - layout.size.width * fit / 2) + rects[i].width / 2 <= screen.width / 2 + 0.5)
            #expect(abs(rects[i].midY - layout.size.height * fit / 2) + rects[i].height / 2 <= screen.height / 2 + 0.5)
            for j in rects.indices where j > i { #expect(!rects[i].insetBy(dx: 0.5, dy: 0.5).intersects(rects[j]), "badges \(i) and \(j) overlap") }
        }
        #expect(badges == TeamLive.badges(layout, on: screen, spacing: 104))
        // With larger text the badges are wider, and still on the screen.
        let big = TeamLive.badges(layout, on: screen, spacing: 156)
        for cluster in layout.clusters {
            let half = TeamLive.badgeSize(cluster.crew, spacing: 156).width / 2, x = big[cluster.crew]!.x * fit
            #expect(half > TeamLive.badgeSize(cluster.crew).width / 2)
            #expect(abs(x - layout.size.width * fit / 2) + half <= screen.width / 2 + 0.5)
        }
        // A small team opens with names already showing.
        #expect(TeamLive.showsNames(at: 1) && TeamLive.showsTasks(at: 1))
    }

    /// How much of the gems the overview's labels hide, as a share of one gem.
    func hidden(_ layout: TeamLive.Layout, on screen: CGSize) -> CGFloat {
        let fit = TeamLive.fit(layout, in: screen), badges = TeamLive.badges(layout, on: screen, spacing: 104)
        let boxes = layout.clusters.map { cluster -> CGRect in
            let size = TeamLive.badgeSize(cluster.crew), p = badges[cluster.crew]!
            return CGRect(x: p.x * fit - size.width / 2, y: p.y * fit - size.height / 2, width: size.width, height: size.height)
        }
        var area: CGFloat = 0, one: CGFloat = 1
        for point in layout.points.values {
            let gem = TeamLive.gem(at: point, spacing: 104).applying(.init(scaleX: fit, y: fit))
            one = gem.width * gem.height
            for under in boxes.map({ $0.intersection(gem) }) where !under.isNull { area += under.width * under.height }
        }
        return area / one
    }

    /// Five agents opened without their names, and two of them under a label.
    @Test func aSmallTeamShowsItsNamesAndLabelsKeepOffTheGems() throws {
        let jobs = ["Lead", "Bookings", "Sales", "Website", "Reports", "QA", "Content Writer", "Platform Engineer", "Market Analyst", "Designer", "Support", "Account Lead"]
        let team = jobs.enumerated().map { agent("m\($0)", $0 == 0 ? nil : $0 > 8 ? "m3" : "m0", role: $0 == 0 ? "ceo" : nil, title: $1) }
        for screen in [CGSize(width: 402, height: 740), CGSize(width: 390, height: 640)] {
            for count in 1 ... team.count {
                let some = Array(team.prefix(count))
                let layout = TeamLive.layout(some, leadId: "m0", links: [], fitting: screen, spacing: 104)
                let fit = TeamLive.fit(layout, in: screen)
                if count <= 8 { #expect(TeamLive.showsNames(at: fit), "\(count) agents at \(fit)") }
                // With names showing there is no badge to hide anybody.
                else { #expect(hidden(layout, on: screen) < 0.3, "\(count) agents") }
                #expect(layout == TeamLive.layout(some.reversed(), leadId: "m0", links: [], fitting: screen, spacing: 104))
            }
        }
        for screen in [CGSize(width: 402, height: 740), CGSize(width: 390, height: 640)] {
            // All six labels together hide less than half a gem in a team of over thirty.
            for extra in [4, 0] { #expect(hidden(try fittedDemo(screen, extra: extra).layout, on: screen) < 0.5) }
        }
    }

    @Test func tappingACrewZoomsToIt() throws {
        let viewport = CGSize(width: 390, height: 700)
        let (layout, fit) = try fittedDemo(viewport)
        for cluster in layout.clusters {
            let (zoom, pan) = TeamLive.focus(cluster, in: layout, spacing: 104, viewport: viewport, fit: fit)
            let scale = fit * zoom
            #expect(zoom >= 1 && zoom <= TeamLive.maxZoom(fit: fit))
            // Names and tasks at full size.
            #expect(scale >= 1 - 0.001 && TeamLive.showsNames(at: scale) && TeamLive.showsTasks(at: scale))
            func screen(_ p: CGPoint) -> CGPoint {
                CGPoint(x: viewport.width / 2 + (p.x - layout.size.width / 2) * scale + pan.width,
                        y: viewport.height / 2 + (p.y - layout.size.height / 2) * scale + pan.height)
            }
            // The crew's bounds sit in the middle of the screen.
            let bounds = TeamLive.bounds(of: cluster, in: layout, spacing: 104)
            let middle = screen(CGPoint(x: bounds.midX, y: bounds.midY))
            #expect(abs(middle.x - viewport.width / 2) < 0.5 && abs(middle.y - viewport.height / 2) < 0.5)
            // It covers its agents and name.
            for id in cluster.members { #expect(bounds.contains(layout.points[id]!)) }
            #expect(bounds.contains(cluster.label))
            // A crew that fits at full size shows whole.
            if bounds.width <= viewport.width, bounds.height <= viewport.height {
                for id in cluster.members {
                    let p = screen(layout.points[id]!)
                    #expect(p.x >= 0 && p.x <= viewport.width && p.y >= 0 && p.y <= viewport.height, "\(id) on screen")
                }
            }
        }
        // A one-agent crew does not zoom past 1.5×.
        let small = TeamLive.layout(team(3), leadId: "a0", in: viewport, spacing: 104, margin: 76)
        let target = TeamLive.focus(small.clusters[0], in: small, spacing: 104, viewport: viewport, fit: 1)
        #expect(target.zoom >= 1 && target.zoom <= 1.5)
    }

    @Test func crewSummaryForVoiceOver() throws {
        let rows = [
            row(agent("everest", nil, role: "ceo"), lead: true),
            row(agent("mica", "everest", status: "running", role: "engineer")),
            row(agent("ridge", "everest", role: "engineer")),
            row(agent("scout", "everest", role: "researcher")),
        ]
        let nodes = TeamLive.nodes(rows, waiting: ["ridge"])
        let layout = TeamLive.layout(rows.map(\.agent), leadId: "everest", in: CGSize(width: 390, height: 700), spacing: 104, margin: 76)
        let summaries = Dictionary(uniqueKeysWithValues: layout.clusters.map { ($0.crew, TeamLive.crewSummary($0, nodes: nodes)) })
        #expect(summaries[.build] == "Builders, 2 agents, 1 working, 1 needs you")
        #expect(summaries[.research] == "Research, 1 agent, all quiet")
    }
}
