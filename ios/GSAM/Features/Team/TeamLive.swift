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

    var id: String { row.id }

    /// "Mica, working on Innovation Day deck, reports to Everest".
    var accessibilityLabel: String {
        var parts = [row.agent.name]
        if row.isLead { parts.append("lead") }
        switch activity {
        case .working: parts.append(task.map { "working on \($0.task.title)" } ?? "working")
        case .paused: parts.append("paused")
        case .other: parts.append(row.agent.statusLabel.lowercased())
        }
        if let managerName { parts.append("reports to \(managerName)") } else if !row.isLead { parts.append("no manager") }
        if needsYou { parts.append("needs you") }
        return parts.joined(separator: ", ")
    }
}

enum TeamLive {
    /// The map's agents. `waiting` holds the ids of agents with a decision waiting on you.
    static func nodes(_ rows: [AgentRow], waiting: Set<String>) -> [TeamLiveNode] {
        let names = Dictionary(rows.map { ($0.id, $0.agent.name) }, uniquingKeysWith: { first, _ in first })
        return rows.map { row in
            let activity: TeamLiveNode.Activity = row.agent.isWorking ? .working : row.isPaused ? .paused : .other
            return TeamLiveNode(
                row: row,
                activity: activity,
                needsYou: waiting.contains(row.id),
                task: activity == .working ? row.current : nil,
                managerName: row.agent.reportsTo.flatMap { $0 == row.id ? nil : names[$0] }
            )
        }
    }

    /// "4 working · 2 need you · 1 paused", leaving out what is zero.
    static func summary(_ nodes: [TeamLiveNode]) -> String {
        let working = nodes.filter { $0.activity == .working }.count
        let needsYou = nodes.filter(\.needsYou).count
        let paused = nodes.filter { $0.activity == .paused }.count
        var parts: [String] = []
        if working > 0 { parts.append("\(working) working") }
        if needsYou > 0 { parts.append("\(needsYou) \(needsYou == 1 ? "needs" : "need") you") }
        if paused > 0 { parts.append("\(paused) paused") }
        return parts.isEmpty ? "All quiet" : parts.joined(separator: " · ")
    }

    struct Layout: Equatable {
        var points: [String: CGPoint] = [:]
        /// The map's size: at least the bounds asked for, bigger when the team needs room.
        var size: CGSize = .zero
        /// Orbit radii, for the faint rings behind the agents.
        var rings: [CGFloat] = []
        var center: CGPoint = .zero
        /// Vertical stretch of the rings (portrait screens are tall).
        var stretch: CGFloat = 1
    }

    /// The constellation: the lead in the middle, each report on the next
    /// ring out, inside its manager's slice of the circle. Agents with no
    /// manager start on the first ring, unlinked. Any two agents are at least
    /// `spacing` apart: each slice is at least 1/leaves of the circle, so the
    /// first ring's radius is set from the leaf count.
    static func layout<M: OrgMember>(_ members: [M], leadId: String?, in bounds: CGSize, spacing: CGFloat, margin: CGFloat) -> Layout {
        let chart = OrgChart.build(members, leadId: leadId)
        // Split the unmanaged into their own little trees (each starts at depth 0).
        var groups: [[OrgNode<M>]] = []
        for node in chart.unmanaged {
            if node.depth == 0 { groups.append([node]) } else { groups[groups.count - 1].append(node) }
        }
        var tree = chart.tree
        if tree.isEmpty, !groups.isEmpty { tree = groups.removeFirst() }
        guard let center = tree.first else { return Layout(size: bounds, center: CGPoint(x: bounds.width / 2, y: bounds.height / 2)) }

        // Parents from list order (a node's parent is the last one a level up),
        // and each node's ring.
        var children: [String: [String]] = [:]
        var ring: [String: Int] = [:]
        func attach(_ nodes: [OrgNode<M>], under root: String?, offset: Int) {
            var stack: [String] = []
            for node in nodes {
                stack.removeLast(max(0, stack.count - node.depth))
                if let parent = stack.last ?? root { children[parent, default: []].append(node.id) }
                ring[node.id] = node.depth + offset
                stack.append(node.id)
            }
        }
        attach(tree, under: nil, offset: 0)
        // Orphans orbit the lead like reports, in their own slice, with no line in.
        for group in groups { attach(group, under: center.id, offset: 1) }

        var leaves: [String: Int] = [:]
        func count(_ id: String) -> Int {
            let n = max(1, (children[id] ?? []).reduce(0) { $0 + count($1) })
            leaves[id] = n
            return n
        }
        let total = count(center.id)

        var angle: [String: Double] = [:]
        func spread(_ id: String, from start: Double, span: Double) {
            angle[id] = start + span / 2
            var cursor = start
            for child in children[id] ?? [] {
                let share = span * Double(leaves[child] ?? 1) / Double(leaves[id] ?? 1)
                spread(child, from: cursor, span: share)
                cursor += share
            }
        }
        spread(center.id, from: -Double.pi / 2 - Double.pi / Double(total), span: 2 * .pi)

        let firstRing = total >= 2 ? max(spacing, spacing / (2 * sin(.pi / CGFloat(total)))) : spacing
        let rings = (0..<(ring.values.max() ?? 0)).map { firstRing + CGFloat($0) * spacing }
        let outer = rings.last ?? 0
        // Stretch tall on a portrait screen: stretching only moves agents apart.
        let stretch = min(1.35, max(1, bounds.height / max(bounds.width, 1)))
        let size = CGSize(width: max(bounds.width, 2 * (outer + margin)), height: max(bounds.height, 2 * (outer * stretch + margin)))
        let mid = CGPoint(x: size.width / 2, y: size.height / 2)
        var points: [String: CGPoint] = [:]
        for (id, r) in ring {
            let radius = r == 0 ? 0 : rings[r - 1]
            let a = angle[id] ?? 0
            points[id] = CGPoint(x: mid.x + radius * cos(a), y: mid.y + radius * sin(a) * stretch)
        }
        return Layout(points: points, size: size, rings: rings, center: mid, stretch: stretch)
    }
}
