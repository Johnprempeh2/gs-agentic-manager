import CoreGraphics
import Foundation

/// One agent on the Team live map: what it is doing and whether it waits on you.
struct TeamLiveNode: Identifiable, Equatable {
    enum Activity: Equatable { case working, paused, other }

    let row: AgentRow
    let activity: Activity
    /// It waits on a decision from you.
    let needsYou: Bool
    /// What it is on right now; only while it works.
    let task: TaskRow?
    let managerName: String?
    /// Who it works with (a shared team chat), by name.
    var partners: [String] = []

    var id: String { row.id }

    /// "Mica, working on Innovation Day deck, reports to Everest, works with Prism and Slate".
    var accessibilityLabel: String {
        var parts = [row.agent.name]
        if row.isLead { parts.append("lead") }
        switch activity {
        case .working: parts.append(task.map { "working on \($0.task.listTitle)" } ?? "working")
        case .paused: parts.append("paused")
        case .other: parts.append(row.agent.statusLabel.lowercased())
        }
        if let managerName { parts.append("reports to \(managerName)") } else if !row.isLead { parts.append("no manager") }
        if !partners.isEmpty { parts.append("works with \(ListFormatter.localizedString(byJoining: partners))") }
        if needsYou { parts.append("needs you") }
        return parts.joined(separator: ", ")
    }
}

enum TeamLive {
    /// The map's agents. `waiting` holds the ids of agents with a decision waiting on you.
    static func nodes(_ rows: [AgentRow], waiting: Set<String>, links: [Link] = []) -> [TeamLiveNode] {
        let names = Dictionary(rows.map { ($0.id, $0.agent.name) }, uniquingKeysWith: { first, _ in first })
        var partners: [String: [String]] = [:]
        for link in links where link.kind == .together {
            if let name = names[link.to] { partners[link.from, default: []].append(name) }
            if let name = names[link.from] { partners[link.to, default: []].append(name) }
        }
        return rows.map { row in
            let activity: TeamLiveNode.Activity = row.agent.isWorking ? .working : row.isPaused ? .paused : .other
            return TeamLiveNode(
                row: row,
                activity: activity,
                needsYou: waiting.contains(row.id),
                task: activity == .working ? row.current : nil,
                managerName: row.agent.reportsTo.flatMap { $0 == row.id ? nil : names[$0] },
                partners: (partners[row.id] ?? []).sorted()
            )
        }
    }

    /// A line on the map.
    struct Link: Hashable {
        enum Kind: Hashable {
            /// `from` manages `to`.
            case manager
            /// They share a small team chat.
            case together
        }

        let from: String
        let to: String
        let kind: Kind
    }

    /// Who is linked: a line from each agent's manager, and a lighter one
    /// between agents who share a group team chat of at most `maxChat`
    /// agents. Bigger rooms are for announcements, not working together.
    /// Two agents get one line at most.
    static func links(_ members: [Agent], chats: [Conversation], maxChat: Int = 6) -> [Link] {
        let ids = Set(members.map(\.id))
        var links: [Link] = []
        var linked = Set<[String]>()
        for member in members {
            guard let manager = member.reportsTo, manager != member.id, ids.contains(manager),
                  linked.insert([manager, member.id].sorted()).inserted else { continue }
            links.append(Link(from: manager, to: member.id, kind: .manager))
        }
        for chat in chats where chat.kind == .group {
            let agents = chat.names.keys.filter(ids.contains).sorted()
            guard agents.count >= 2, agents.count <= maxChat else { continue }
            for (index, a) in agents.enumerated() {
                for b in agents[(index + 1)...] where linked.insert([a, b]).inserted {
                    links.append(Link(from: a, to: b, kind: .together))
                }
            }
        }
        return links
    }

    /// "4 working · 2 need you · 1 stuck · 1 paused", leaving out what is zero.
    static func summary(_ nodes: [TeamLiveNode]) -> String {
        let working = nodes.filter { $0.activity == .working }.count
        let needsYou = nodes.filter(\.needsYou).count
        let paused = nodes.filter { $0.activity == .paused }.count
        var parts: [String] = []
        if working > 0 { parts.append("\(working) working") }
        if needsYou > 0 { parts.append("\(needsYou) \(needsYou == 1 ? "needs" : "need") you") }
        let stuck = nodes.filter { $0.row.agent.status == "error" }.count
        if stuck > 0 { parts.append("\(stuck) stuck") }
        if paused > 0 { parts.append("\(paused) paused") }
        return parts.isEmpty ? "All quiet" : parts.joined(separator: " · ")
    }

    /// The kind of work a part of the team does; the map draws each as a
    /// loose cloud of agents.
    enum Crew: Int, CaseIterable, Hashable {
        case build, review, research, client, marketing, operations

        var title: String {
            switch self {
            case .build: "Builders"
            case .review: "Review and release"
            case .research: "Research"
            case .client: "Client work"
            case .marketing: "Marketing"
            case .operations: "Operations"
            }
        }

        /// From words in the agent's title first ("Release Manager"), then its role.
        static func of(_ agent: Agent) -> Crew {
            let title = (agent.title ?? "").lowercased()
            if let match = keywords.first(where: { entry in entry.1.contains { title.contains($0) } }) { return match.0 }
            switch agent.role {
            case "qa": return .review
            case "researcher": return .research
            case "designer", "cmo": return .marketing
            case "engineer", "devops", "cto": return .build
            default: return .operations
            }
        }

        /// Checked in order: "Marketing Lead and Design Reviewer" is marketing, not review.
        private static let keywords: [(Crew, [String])] = [
            (.marketing, ["marketing", "content", "visual", "story", "writer", "brand", "social", "design"]),
            (.client, ["engagement", "client", "deal", "demo", "sales", "account", "commercial", "concession"]),
            (.review, ["release", "review", "verif", "assurance", "qa", "quality"]),
            (.research, ["research", "analyst", "intelligence", "evidence", "discovery", "regulation"]),
            (.operations, ["operations", "cost", "finance", "inbox", "support", "coach", "summar", "memory"]),
            (.build, ["engineer", "architect", "developer", "integrator", "upstream", "platform", "product"]),
        ]
    }

    /// One crew on the map.
    struct Cluster: Equatable, Identifiable {
        let crew: Crew
        let members: [String]
        /// Its middle and reach, for the soft halo behind it.
        var center: CGPoint
        var radius: CGFloat
        /// Where its name sits, clear of every agent.
        var label: CGPoint

        var id: Crew { crew }
    }

    struct Layout: Equatable {
        var points: [String: CGPoint] = [:]
        /// The map's size: at least the bounds asked for, bigger when the team needs room.
        var size: CGSize = .zero
        /// The lead's place.
        var center: CGPoint = .zero
        var clusters: [Cluster] = []
    }

    /// The room an agent's gem, name and task need: two agents never share it.
    static func footprint(spacing: CGFloat) -> CGSize { CGSize(width: spacing * 1.25, height: spacing) }
    /// The room a crew's name needs.
    static func labelSize(spacing: CGFloat) -> CGSize { CGSize(width: spacing * 1.7, height: spacing * 0.3) }

    /// The ecosystem: the lead in the middle and the team around it in
    /// crews (builders, review and release, research...), each a loose
    /// cloud in its own slice of the circle, at its own distance. A
    /// manager's reports join the manager's crew, and sit beside it and
    /// beside who they work with (`links`), so lines stay short. Each agent keeps a
    /// `footprint` to itself, so any two are at least `spacing` apart and
    /// names never overlap, and crews keep a gap between them. The same
    /// team and `seed` always give the same map.
    static func layout(_ members: [Agent], leadId: String?, links: [Link] = [], in bounds: CGSize, spacing: CGFloat, margin: CGFloat, seed: UInt64 = 0) -> Layout {
        let chart = OrgChart.build(members, leadId: leadId)
        let ordered = (chart.tree + chart.unmanaged).map(\.member)
        guard let lead = ordered.first else { return Layout(size: bounds, center: CGPoint(x: bounds.width / 2, y: bounds.height / 2)) }
        let byId = Dictionary(ordered.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })

        // Each agent joins the crew of the top of its branch below the lead.
        func head(_ member: Agent) -> (top: Agent, depth: Int) {
            var current = member
            var seen: Set = [member.id]
            while let id = current.reportsTo, id != lead.id, let boss = byId[id], seen.insert(id).inserted { current = boss }
            return (current, seen.count)
        }
        var crews: [Crew: [(member: Agent, depth: Int)]] = [:]
        for member in ordered.dropFirst() {
            let (top, depth) = head(member)
            crews[Crew.of(top), default: []].append((member, depth))
        }
        // Heads first, then by id, so the server's order never moves anyone.
        for crew in crews.keys { crews[crew]?.sort { ($0.depth, $0.member.id) < ($1.depth, $1.member.id) } }
        let present = Crew.allCases.filter { crews[$0] != nil }

        let box = footprint(spacing: spacing)
        let gap = spacing * 0.3
        // Lay the crews on an ellipse near the screen's shape, and each crew's
        // cloud a little the same way: up and down on a phone, side to side
        // on an iPad held sideways.
        let stretch = pow(min(2, max(0.5, bounds.height / max(bounds.width, 1))), 0.9)
        let reach: [CGFloat] = present.map { crew in sqrt(CGFloat(crews[crew]?.count ?? 0) * box.width * box.height / CGFloat.pi) }
        let total = max(reach.reduce(0, +), 1)

        struct Placed { let id: String; let point: CGPoint; let size: CGSize; let crew: Crew? }
        var placed = [Placed(id: lead.id, point: .zero, size: CGSize(width: box.width * 1.2, height: box.height * 1.2), crew: nil)]
        func fits(_ point: CGPoint, _ size: CGSize, _ crew: Crew?) -> Bool {
            placed.allSatisfy { other in
                let extra = crew != nil && other.crew != nil && crew != other.crew ? gap : 0
                return abs(point.x - other.point.x) >= (size.width + other.size.width) / 2 + extra
                    || abs(point.y - other.point.y) >= (size.height + other.size.height) / 2 + extra
            }
        }
        // The first free spot on a sunflower spiral out from `hub`.
        func spot(near hub: CGPoint, turn: CGFloat, step: CGFloat, size: CGSize, crew: Crew?) -> CGPoint {
            let golden = CGFloat.pi * (3 - sqrt(CGFloat(5)))
            var point = hub
            for t in 0..<100_000 {
                let r = step * sqrt(CGFloat(t))
                let a = turn + CGFloat(t) * golden
                point = CGPoint(x: hub.x + r * cos(a) * 0.9 / pow(stretch, 0.25), y: hub.y + r * sin(a) * pow(stretch, 0.25))
                if fits(point, size, crew) { break }
            }
            return point
        }

        var cursor: CGFloat = -CGFloat.pi / 2 + (noise("start", seed) - 0.5) * 0.6
        var hubs: [(crew: Crew, members: [String])] = []
        for (index, crew) in present.enumerated() {
            let size = reach[index]
            let span: CGFloat = present.count > 1 ? 2 * CGFloat.pi * size / total : 2 * CGFloat.pi
            let angle = cursor + span / 2
            cursor += span
            // Far enough out that the crew fits its slice; varied a little.
            var distance: CGFloat = spacing * 1.2 + size
            if present.count > 1 {
                let half: CGFloat = max(sin(min(span / 2, CGFloat.pi / 2)), 0.3)
                distance = max(spacing * 1.1 + size * 0.75, size / half * 0.7)
            }
            distance *= 0.92 + noise(crew.title + "/far", seed) * 0.16
            let hub = CGPoint(x: distance * cos(angle) / stretch, y: distance * sin(angle) * stretch)
            let turn = noise(crew.title, seed) * 2 * .pi
            // Who each agent is tied to inside its crew: its manager, its
            // reports and who it works with.
            let entries = crews[crew] ?? []
            let inCrew = Set(entries.map(\.member.id))
            var ties: [String: Set<String>] = [:]
            func tie(_ a: String, _ b: String) {
                guard a != b, inCrew.contains(a), inCrew.contains(b) else { return }
                ties[a, default: []].insert(b)
                ties[b, default: []].insert(a)
            }
            for (member, _) in entries { if let boss = member.reportsTo { tie(boss, member.id) } }
            for link in links { tie(link.from, link.to) }
            // Each group together, breadth first from its head, out on the
            // far side; then agents tied only to the lead, on the near side,
            // where the lead's lines to them cross nothing.
            var order: [String] = []
            var seen = Set<String>()
            for (member, _) in entries where ties[member.id] != nil && seen.insert(member.id).inserted {
                var queue = [member.id]
                while !queue.isEmpty {
                    let id = queue.removeFirst()
                    order.append(id)
                    for next in (ties[id] ?? []).sorted() where seen.insert(next).inserted { queue.append(next) }
                }
            }
            order += entries.map(\.member.id).filter { ties[$0] == nil }

            var ids: [String] = []
            var spots: [String: CGPoint] = [:]
            let hubLength = max(hypot(hub.x, hub.y), 1)
            for id in order {
                let nudge = CGPoint(x: (noise(id + "/x", seed) - 0.5) * spacing * 0.2, y: (noise(id + "/y", seed) - 0.5) * spacing * 0.2)
                let shift = (ties[id] == nil ? -0.5 : 0.5) * spacing / hubLength
                var near = CGPoint(x: hub.x * (1 + shift) + nudge.x, y: hub.y * (1 + shift) + nudge.y)
                var outward = turn
                // Next to its manager, or else someone it works with, a
                // little further from the lead, so their line stays short.
                let partner = byId[id]?.reportsTo.flatMap { spots[$0] } ?? ties[id]?.sorted().lazy.compactMap { spots[$0] }.first
                if let partner {
                    let length = max(hypot(partner.x, partner.y), 1)
                    near = CGPoint(x: partner.x + partner.x / length * spacing * 0.8, y: partner.y + partner.y / length * spacing * 0.8)
                    outward = atan2(partner.y, partner.x)
                }
                let point = spot(near: near, turn: outward, step: spacing * 0.3, size: box, crew: crew)
                placed.append(Placed(id: id, point: point, size: box, crew: crew))
                spots[id] = point
                ids.append(id)
            }
            hubs.append((crew, ids))
        }

        // Round everything placed so far, pulled apart by `kx`/`ky`: agents
        // with `margin`, names with a little room.
        func frame(_ kx: CGFloat = 1, _ ky: CGFloat = 1) -> CGRect {
            var frame = CGRect.null
            for item in placed {
                let pad = item.id.hasPrefix("crew:") ? CGSize(width: item.size.width / 2 + 12, height: item.size.height / 2 + 12) : CGSize(width: margin, height: margin)
                frame = frame.union(CGRect(x: item.point.x * kx - pad.width, y: item.point.y * ky - pad.height, width: pad.width * 2, height: pad.height * 2))
            }
            return frame
        }
        // A map too big for the screen shrinks to fit its longer side, which
        // leaves the other side empty. Spread the agents along that side until
        // the map has the screen's shape, so everyone shows bigger. Only ever
        // apart, never together, so no two agents come to overlap; straight
        // lines that crossed still cross, and no new ones do.
        let raw = frame()
        let wide = raw.width / max(bounds.width, 1), high = raw.height / max(bounds.height, 1)
        if max(wide, high) > 1 {
            let target = wide > high ? bounds.height * wide : bounds.width * high
            var low: CGFloat = 1, top: CGFloat = 2.5
            for _ in 0..<30 {
                let k = (low + top) / 2
                if (wide > high ? frame(1, k).height : frame(k, 1).width) < target { low = k } else { top = k }
            }
            let (kx, ky) = wide > high ? (CGFloat(1), low) : (low, CGFloat(1))
            placed = placed.map { Placed(id: $0.id, point: CGPoint(x: $0.point.x * kx, y: $0.point.y * ky), size: $0.size, crew: $0.crew) }
        }

        let points = Dictionary(placed.map { ($0.id, $0.point) }, uniquingKeysWith: { first, _ in first })
        var clusters: [Cluster] = []
        for (crew, ids) in hubs {
            let spots = ids.compactMap { points[$0] }
            let center = CGPoint(x: spots.map(\.x).reduce(0, +) / CGFloat(spots.count), y: spots.map(\.y).reduce(0, +) / CGFloat(spots.count))
            let radius = (spots.map { hypot($0.x - center.x, $0.y - center.y) }.max() ?? 0) + spacing * 0.6
            // The name sits just outside the crew, on the side facing away
            // from the lead, at the free spot nearest one of its own agents.
            // A stretched crew is long and thin, so straight out from the lead
            // can be far from anyone.
            let away = atan2(center.y, center.x)
            let extent = spots.map { hypot($0.x - center.x, $0.y - center.y) }.max() ?? 0
            var label = CGPoint(x: center.x + extent * cos(away), y: center.y + extent * sin(away))
            var nearest = CGFloat.infinity
            for step in 0..<400 {
                let distance = extent + CGFloat(step) * spacing * 0.05
                // No ring further out can come nearer.
                if distance - extent >= nearest { break }
                for turn in -8...8 {
                    let tilt = CGFloat(turn) * 0.15
                    let point = CGPoint(x: center.x + distance * cos(away + tilt), y: center.y + distance * sin(away + tilt))
                    guard fits(point, labelSize(spacing: spacing), nil) else { continue }
                    // Ties go to the straighter line out.
                    let gap = (spots.map { hypot($0.x - point.x, $0.y - point.y) }.min() ?? 0) + abs(tilt)
                    if gap < nearest { nearest = gap; label = point }
                }
            }
            placed.append(Placed(id: "crew:\(crew.title)", point: label, size: labelSize(spacing: spacing), crew: nil))
            clusters.append(Cluster(crew: crew, members: ids, center: center, radius: radius, label: label))
        }

        // Fit the map round it all: agents with `margin`, names with a little room.
        let whole = frame()
        let size = CGSize(width: max(bounds.width, whole.width), height: max(bounds.height, whole.height))
        let dx = (size.width - whole.width) / 2 - whole.minX, dy = (size.height - whole.height) / 2 - whole.minY
        func moved(_ p: CGPoint) -> CGPoint { CGPoint(x: p.x + dx, y: p.y + dy) }
        return Layout(
            points: points.mapValues(moved),
            size: size,
            center: moved(.zero),
            clusters: clusters.map { Cluster(crew: $0.crew, members: $0.members, center: moved($0.center), radius: $0.radius, label: moved($0.label)) }
        )
    }

    /// How big a map shows when it is fitted to the screen: never above full size.
    static func fit(_ layout: Layout, in bounds: CGSize) -> CGFloat {
        min(1, bounds.width / max(layout.size.width, 1), bounds.height / max(layout.size.height, 1))
    }

    /// The layout for a screen. A small team gets the arrangement that shows
    /// it biggest, so that its names can be read without zooming in.
    static func layout(_ members: [Agent], leadId: String?, links: [Link], fitting bounds: CGSize, spacing: CGFloat) -> Layout {
        var best = Layout(), biggest: CGFloat = 0
        for seed in 0 ..< UInt64(members.count > 12 ? 1 : 24) where biggest < 1 {
            let map = layout(members, leadId: leadId, links: links, in: bounds, spacing: spacing, margin: 76, seed: seed)
            let size = fit(map, in: bounds)
            if size > biggest { (biggest, best) = (size, map) }
        }
        return best
    }

    /// The lines worth drawing: each manager's line to a report, and "works
    /// together" lines inside a crew. Lines between crews run long and
    /// tangle the middle, so they show only while one of the two is selected.
    static func shown(_ links: [Link], in layout: Layout, selected: String?) -> [Link] {
        let crews = Dictionary(layout.clusters.flatMap { cluster in cluster.members.map { ($0, cluster.crew) } }, uniquingKeysWith: { first, _ in first })
        return links.filter { link in
            link.kind == .manager || link.from == selected || link.to == selected
                || (crews[link.from] != nil && crews[link.from] == crews[link.to])
        }
    }

    // MARK: Zoom: what shows at which scale

    /// Text on the map is never smaller than this on screen, in points.
    static let readable: CGFloat = 11
    /// Base sizes of the map's text (Dynamic Type grows them, and the layout's spacing with them).
    static let nameSize: CGFloat = 12
    static let taskSize: CGFloat = 11
    /// Crew names keep their screen size whatever the zoom.
    static let crewNameSize: CGFloat = 11
    static let badgeNameSize: CGFloat = 13
    static let badgeCountSize: CGFloat = 12

    /// Agent names show once they read at `readable` on screen; below that
    /// the map is the overview, crews as labelled clusters.
    static func showsNames(at scale: CGFloat) -> Bool { nameSize * scale >= readable - 0.01 }
    static func showsTasks(at scale: CGFloat) -> Bool { taskSize * scale >= readable - 0.01 }

    /// Every kind of text the map shows at `scale`, with its size on screen.
    static func visibleTextSizes(at scale: CGFloat) -> [String: CGFloat] {
        var sizes: [String: CGFloat] = [:]
        if showsNames(at: scale) {
            sizes["name"] = nameSize * scale
            sizes["crew"] = crewNameSize
        } else {
            sizes["badge name"] = badgeNameSize
            sizes["badge count"] = badgeCountSize
        }
        if showsTasks(at: scale) { sizes["task"] = taskSize * scale }
        return sizes
    }

    /// How far in a pinch may go: 4× the fitted map, and always far enough for names.
    static func maxZoom(fit: CGFloat) -> CGFloat { max(4, 1.6 / max(fit, 0.01)) }

    /// A crew's badge in the overview, on screen: its name and counts. It grows with the text, as `spacing` does, up to the largest it is drawn at.
    static func badgeSize(_ crew: Crew, spacing: CGFloat = 104) -> CGSize {
        let text = min(max(spacing / 104, 1), 1.5)
        return CGSize(width: max(CGFloat(crew.title.count) * 8, 104) * text + 28, height: 31 * text + 15)
    }

    /// Where an agent's gem can be, with its ring and its raised hand. The name and the
    /// task hang below it, so it is drawn above its point, higher with a task than without.
    static func gem(at point: CGPoint, spacing: CGFloat) -> CGRect {
        let text = spacing / 104, reach: CGFloat = 32
        let high = 6 + 18.5 * text, low = 3 + 7.5 * text
        return CGRect(x: point.x - reach, y: point.y - high - reach, width: reach * 2, height: high - low + reach * 2)
    }

    /// Where each crew's badge sits when the whole map is on `screen`: clear of
    /// the badges placed before it and above all of every agent's gem, then
    /// near its own agents, then near its name's place. Same map, same places.
    static func badges(_ layout: Layout, on screen: CGSize, spacing: CGFloat) -> [Crew: CGPoint] {
        let scale = max(fit(layout, in: screen), 0.01)
        // Work in screen points.
        func drawn(_ point: CGPoint) -> CGRect { gem(at: point, spacing: spacing).applying(CGAffineTransform(scaleX: scale, y: scale)) }
        let gems = layout.points.values.map(drawn)
        // The map sits in the middle of the screen; the room round it is free.
        let map = CGSize(width: layout.size.width * scale, height: layout.size.height * scale)
        let limit = CGRect(origin: .zero, size: map).insetBy(dx: min(0, (map.width - screen.width) / 2), dy: min(0, (map.height - screen.height) / 2))
        let golden = CGFloat.pi * (3 - sqrt(CGFloat(5)))
        var placed: [CGRect] = []
        var spots: [Crew: CGPoint] = [:]
        for cluster in layout.clusters {
            let size = badgeSize(cluster.crew, spacing: spacing)
            let own = cluster.members.compactMap { layout.points[$0] }.map(drawn)
            let start = CGPoint(x: cluster.label.x * scale, y: cluster.label.y * scale)
            func rect(_ p: CGPoint) -> CGRect { CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height) }
            var best = start
            var least = CGFloat.infinity
            // A spiral out from its name's place.
            for t in 0..<20_000 {
                let r = 3 * sqrt(CGFloat(t)), angle = CGFloat(t) * golden
                // No spot further out can do better.
                if r / 4 >= least { break }
                let point = CGPoint(x: start.x + r * cos(angle), y: start.y + r * sin(angle))
                let box = rect(point)
                guard limit.contains(box), !placed.contains(where: { $0.insetBy(dx: -6, dy: -6).intersects(box) }) else { continue }
                let near: CGFloat = own.map { hypot($0.midX - point.x, $0.midY - point.y) }.min() ?? 0
                var cost = near + r / 4
                guard cost < least else { continue }
                // Hiding one agent is as bad as being 300 points away.
                for gem in gems {
                    let under = gem.intersection(box)
                    if !under.isNull { cost += 300 * (under.width * under.height) / (gem.width * gem.height) }
                }
                if cost < least { (least, best) = (cost, point) }
            }
            placed.append(rect(best))
            spots[cluster.crew] = CGPoint(x: best.x / scale, y: best.y / scale)
        }
        return spots
    }

    /// The map round one crew: its agents' room and its name.
    static func bounds(of cluster: Cluster, in layout: Layout, spacing: CGFloat) -> CGRect {
        let box = footprint(spacing: spacing)
        var rect = CGRect.null
        for point in cluster.members.compactMap({ layout.points[$0] }) {
            rect = rect.union(CGRect(x: point.x - box.width / 2, y: point.y - box.height / 2, width: box.width, height: box.height))
        }
        let label = labelSize(spacing: spacing)
        return rect.union(CGRect(x: cluster.label.x - label.width / 2, y: cluster.label.y - label.height / 2, width: label.width, height: label.height))
    }

    /// Where tapping a crew takes the map, as the map view draws it (a
    /// point shows at `viewport / 2 + (point - size / 2) * fit * zoom + pan`):
    /// the crew in the middle, at full size or as big as fits.
    static func focus(_ cluster: Cluster, in layout: Layout, spacing: CGFloat, viewport: CGSize, fit: CGFloat) -> (zoom: CGFloat, pan: CGSize) {
        let rect = bounds(of: cluster, in: layout, spacing: spacing)
        let fits = min(viewport.width / max(rect.width, 1), viewport.height / max(rect.height, 1))
        // Names and tasks at full size; a small crew no bigger than 1.5×.
        let target = max(min(fits, 1.5), 1)
        let zoom = min(max(target / max(fit, 0.01), 1), maxZoom(fit: fit))
        let scale = fit * zoom
        return (zoom, CGSize(width: (layout.size.width / 2 - rect.midX) * scale, height: (layout.size.height / 2 - rect.midY) * scale))
    }

    /// "Builders, 8 agents, 3 working, 1 needs you", for VoiceOver.
    static func crewSummary(_ cluster: Cluster, nodes: [TeamLiveNode]) -> String {
        let mine = nodes.filter { cluster.members.contains($0.id) }
        let summary = summary(mine)
        let count = "\(cluster.members.count) agent\(cluster.members.count == 1 ? "" : "s")"
        return [cluster.crew.title, count, summary == "All quiet" ? "all quiet" : summary.replacingOccurrences(of: " · ", with: ", ")].joined(separator: ", ")
    }

    /// A steady number in 0..<1 for a key: FNV-1a, then SplitMix64. Not
    /// `Hasher`, which changes every launch.
    static func noise(_ key: String, _ seed: UInt64) -> CGFloat {
        var hash: UInt64 = 0xCBF2_9CE4_8422_2325
        for byte in key.utf8 { hash = (hash ^ UInt64(byte)) &* 0x100_0000_01B3 }
        var z = (hash ^ seed) &+ 0x9E37_79B9_7F4A_7C15
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        z ^= z >> 31
        return CGFloat(z >> 11) / CGFloat(UInt64(1) << 53)
    }
}
