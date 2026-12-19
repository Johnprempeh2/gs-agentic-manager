import SwiftUI

/// One place in the chart: who, and how far below the top.
struct OrgNode<Member: OrgMember>: Identifiable {
    let member: Member
    let depth: Int
    var id: String { member.id }
}

/// The team as a tree, from the top of the lead's chain down, in list order.
enum OrgChart {
    /// `tree` holds the lead's chain and everyone under it. `unmanaged` holds
    /// the rest: other agents with no manager, agents whose manager is
    /// missing or terminated, and anyone caught in a reporting loop.
    static func build<M: OrgMember>(_ members: [M], leadId: String?) -> (tree: [OrgNode<M>], unmanaged: [OrgNode<M>]) {
        let byId = Dictionary(members.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        func manager(_ member: M) -> M? {
            member.reportsTo.flatMap { $0 == member.id ? nil : byId[$0] }
        }
        let reports = Dictionary(grouping: members.filter { manager($0) != nil }, by: { $0.reportsTo! })
        var seen = Set<String>()
        func walk(_ member: M, _ depth: Int, into nodes: inout [OrgNode<M>]) {
            // `seen` stops loops: everyone is placed once.
            guard seen.insert(member.id).inserted else { return }
            nodes.append(OrgNode(member: member, depth: depth))
            for report in reports[member.id] ?? [] { walk(report, depth + 1, into: &nodes) }
        }

        var top = leadId.flatMap { byId[$0] }
        var climbed = Set<String>()
        while let current = top, let boss = manager(current), climbed.insert(current.id).inserted { top = boss }
        var tree: [OrgNode<M>] = []
        if let top { walk(top, 0, into: &tree) }

        var unmanaged: [OrgNode<M>] = []
        for member in members where manager(member) == nil { walk(member, 0, into: &unmanaged) }
        // Left over: a loop with no way in. Start it at its first member.
        for member in members { walk(member, 0, into: &unmanaged) }
        return (tree, unmanaged)
    }
}

/// The Agents tab's chart: each company's team from the lead down, with a
/// picker for who the lead is.
struct OrgChartView: View {
    let rows: [AgentRow]
    let model: AgentsModel
    let messages: ConversationsModel
    let showsCompany: Bool
    @State private var changing: String?
    @State private var leadError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var companies: [(company: Company, rows: [AgentRow])] {
        var order: [Company] = []
        var byCompany: [String: [AgentRow]] = [:]
        for row in rows {
            if byCompany[row.company.id] == nil { order.append(row.company) }
            byCompany[row.company.id, default: []].append(row)
        }
        return order.map { ($0, byCompany[$0.id] ?? []) }
    }

    var body: some View {
        List {
            ForEach(companies, id: \.company.id) { group in
                let chart = OrgChart.build(group.rows.map(\.agent), leadId: group.rows.first(where: \.isLead)?.id)
                let names = Dictionary(group.rows.map { ($0.id, $0.agent.name) }, uniquingKeysWith: { first, _ in first })
                Section {
                    leadPicker(group.rows)
                    nodes(chart.tree, group.rows, names)
                } header: {
                    if showsCompany { header(group.company.name) }
                }
                if !chart.unmanaged.isEmpty {
                    Section {
                        nodes(chart.unmanaged, group.rows, names)
                    } header: {
                        header(showsCompany ? "No manager, \(group.company.name)" : "No manager")
                    }
                }
            }
        }
        .sensoryFeedback(.warning, trigger: leadError) { _, new in new != nil }
        .alert("Lead not changed", isPresented: Binding(get: { leadError != nil }, set: { if !$0 { leadError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(leadError ?? "")
        }
    }

    private func header(_ text: String) -> some View {
        Text(text)
            .font(GS.font(.footnote, .bold))
            .foregroundStyle(GS.mutedForeground)
            .textCase(nil)
    }

    private func nodes(_ nodes: [OrgNode<Agent>], _ rows: [AgentRow], _ names: [String: String]) -> some View {
        ForEach(nodes) { node in
            if let row = rows.first(where: { $0.id == node.id }) {
                NavigationLink(value: row) {
                    OrgChartRow(row: row, depth: node.depth, manager: row.agent.reportsTo.flatMap { names[$0] })
                }
                .gsHidesDisclosure()
                .listRowBackground(GS.background)
                .listRowSeparatorTint(GS.border)
                .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))
            }
        }
    }

    /// "Lead agent: Everest", a menu of the agents that can chat.
    private func leadPicker(_ rows: [AgentRow]) -> some View {
        let lead = rows.first(where: \.isLead)
        let choices = rows.filter { !["paused", "pending_approval"].contains($0.agent.status ?? "") }
        return Menu {
            ForEach(choices) { row in
                Button {
                    Task { await makeLead(row) }
                } label: {
                    if row.isLead { Label(row.agent.name, systemImage: "checkmark") } else { Text(row.agent.name) }
                }
                .disabled(row.isLead)
            }
        } label: {
            // Stacked at the largest sizes so "Lead agent" is not broken mid-word.
            let layout = typeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(spacing: 8))
            layout {
                Label("Lead agent", systemImage: "star.circle")
                    .foregroundStyle(GS.foreground)
                if !typeSize.isAccessibilitySize { Spacer(minLength: 8) }
                HStack(spacing: 8) {
                    if changing != nil { ProgressView() }
                    Text(lead?.agent.name ?? "None")
                        .foregroundStyle(GS.mutedForeground)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.caption)
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                }
            }
            .font(GS.font(.subheadline, .semibold))
            .contentShape(Rectangle())
        }
        .disabled(changing != nil)
        .listRowBackground(GS.background)
        .listRowSeparatorTint(GS.border)
        .accessibilityLabel("Lead agent, \(lead?.agent.name ?? "none")")
        .accessibilityHint("New chats, Ask, the widget and Siri go to the lead")
    }

    private func makeLead(_ row: AgentRow) async {
        changing = row.id
        defer { changing = nil }
        do {
            let company = try await model.makeLead(row)
            await messages.apply(company)
        } catch {
            leadError = error.localizedDescription
        }
    }
}

private struct OrgChartRow: View {
    let row: AgentRow
    let depth: Int
    let manager: String?
    @ScaledMetric(relativeTo: .body) private var step: CGFloat = 18
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // Deep trees stop indenting so names keep their room.
        let levels = min(depth, typeSize.isAccessibilitySize ? 2 : 4)
        HStack(spacing: 10) {
            if depth > 0 {
                Image(systemName: "arrow.turn.down.right")
                    .font(.caption)
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
            if !typeSize.isAccessibilitySize {
                Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 36, live: row.agent.isWorking)
            }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(row.agent.name)
                        .font(GS.font(size: 15, .bold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                    if row.isLead {
                        Text("Lead")
                            .font(GS.font(.caption2, .bold))
                            .foregroundStyle(GS.primaryForeground)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Capsule().fill(GS.primary))
                    }
                }
                if let role {
                    Text(role)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                }
                // At the largest sizes the pill sits under the name so
                // names are not broken mid-word.
                if typeSize.isAccessibilitySize { AgentStatusPill(agent: row.agent) }
            }
            Spacer(minLength: 4)
            if !typeSize.isAccessibilitySize { AgentStatusPill(agent: row.agent) }
        }
        .padding(.leading, CGFloat(levels) * step)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    private var role: String? { row.agent.title ?? row.agent.role }

    /// "Mica, Designer, reports to Everest, Working".
    private var label: String {
        var parts = [row.agent.name]
        if let role { parts.append(role) }
        if row.isLead { parts.append("lead") }
        parts.append(manager.map { "reports to \($0)" } ?? "no manager")
        parts.append(row.agent.statusLabel)
        return parts.joined(separator: ", ")
    }
}
