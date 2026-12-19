import SwiftUI
import WidgetKit

// MARK: Pulse: Today at a glance

struct PulseEntry: TimelineEntry {
    let date: Date
    let needsYou: NeedsYou
    let working: Int
    let blocked: Int
}

struct PulseProvider: TimelineProvider {
    func placeholder(in context: Context) -> PulseEntry {
        PulseEntry(date: Date(), needsYou: .preview, working: 3, blocked: 1)
    }

    func getSnapshot(in context: Context, completion: @escaping (PulseEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        Task { completion(await load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PulseEntry>) -> Void) {
        Task { completion(Timeline(entries: [await load()], policy: W.refresh)) }
    }

    private func load() async -> PulseEntry {
        let pulse = await WidgetAPI.loadPulse()
        return PulseEntry(date: Date(), needsYou: pulse.needsYou, working: pulse.working, blocked: pulse.blocked)
    }
}

struct PulseWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Pulse", provider: PulseProvider()) { entry in
            PulseView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
                .widgetURL(DeepLink.today.url)
        }
        .configurationDisplayName("Today")
        .description("Decisions waiting, agents working and tasks blocked.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

struct PulseView: View {
    let entry: PulseEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var accent: Color { scheme == .dark ? W.lime : W.emerald }
    private var data: NeedsYou { entry.needsYou }
    private var summary: String {
        "\(data.count) to decide, \(entry.working) agents working, \(entry.blocked) tasks blocked"
    }
    private var problem: String? {
        if !data.signedIn { return "Open GSAM to sign in." }
        if data.failed { return "Can't reach GSAM. Is Tailscale on?" }
        return nil
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(problem ?? LockText.inline(decisions: data.count, working: entry.working), systemImage: "checklist")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("Today").font(W.font(15)).widgetAccentable()
                Text(problem ?? "\(data.count) decide · \(entry.working) working · \(entry.blocked) blocked")
                    .font(W.font(12, "Montserrat-Medium")).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(problem ?? summary)
        case .systemMedium:
            VStack(alignment: .leading, spacing: 8) {
                header
                HStack(spacing: 8) { tiles }
                Spacer(minLength: 0)
                Text(problem ?? data.top.map { "Next: \($0.title)" } ?? "All clear. No agent is waiting.")
                    .font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(problem ?? summary + (data.top.map { ". Next: \($0.title)" } ?? ""))
        default:
            VStack(alignment: .leading, spacing: 6) {
                header
                Spacer(minLength: 0)
                if let problem {
                    Text(problem).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary)
                } else {
                    tiles
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(problem ?? summary)
        }
    }

    private var header: some View {
        HStack(spacing: 6) {
            Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                .frame(height: 14).foregroundStyle(accent)
            Text("TODAY").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
    }

    @ViewBuilder private var tiles: some View {
        let medium = family == .systemMedium
        stat(data.count, "Decide", "checklist", hot: data.count > 0, wide: medium)
        stat(entry.working, "Working", "sparkles", hot: false, wide: medium)
        stat(entry.blocked, "Blocked", "hand.raised", hot: entry.blocked > 0, wide: medium)
    }

    /// A number and its label: a row on small, a tile on medium.
    @ViewBuilder private func stat(_ value: Int, _ label: String, _ symbol: String, hot: Bool, wide: Bool) -> some View {
        if wide {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(value)").font(W.font(28)).foregroundStyle(hot ? accent : .primary).minimumScaleFactor(0.6)
                Label(label, systemImage: symbol).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(spacing: 6) {
                Text("\(value)").font(W.font(22)).foregroundStyle(hot ? accent : .primary).minimumScaleFactor(0.6)
                Text(label).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1)
                Spacer(minLength: 0)
            }
        }
    }
}

// MARK: Team: who is working now

struct TeamEntry: TimelineEntry {
    let date: Date
    let team: WTeam
}

struct TeamProvider: TimelineProvider {
    func placeholder(in context: Context) -> TeamEntry {
        let names = ["Everest", "Ridge", "Summit"]
        let members = names.enumerated().map { index, name in
            WMember(companyId: "", agent: WAgent(id: name, name: name, title: nil, status: "running", reportsTo: nil, avatarUrl: nil),
                    task: WTask(id: name, title: ["Planning the week", "Fixing the build", "Writing the release notes"][index],
                                status: "in_progress", assigneeAgentId: name, executionRunId: nil),
                    isLead: index == 0)
        }
        return TeamEntry(date: Date(), team: WTeam(members: members))
    }

    func getSnapshot(in context: Context, completion: @escaping (TeamEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        let faces = Self.faces(context.family)
        Task { completion(TeamEntry(date: Date(), team: await WidgetAPI.loadTeam(faces: faces))) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TeamEntry>) -> Void) {
        let faces = Self.faces(context.family)
        Task {
            let entry = TeamEntry(date: Date(), team: await WidgetAPI.loadTeam(faces: faces))
            completion(Timeline(entries: [entry], policy: W.refresh))
        }
    }

    static func faces(_ family: WidgetFamily) -> Int { family == .systemLarge ? 6 : 3 }
}

struct TeamWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Team", provider: TeamProvider()) { entry in
            TeamView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
                .widgetURL(DeepLink.today.url)
        }
        .configurationDisplayName("Team")
        .description("Who is working now, and on what.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct TeamView: View {
    let entry: TeamEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var accent: Color { scheme == .dark ? W.lime : W.emerald }
    private var working: [WMember] { entry.team.working }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(height: 14).foregroundStyle(accent)
                Text("WORKING NOW").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                if !working.isEmpty {
                    Text("\(working.count)").font(W.font(13)).foregroundStyle(accent)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(working.count) agents working now")
            if let message {
                Spacer(minLength: 0)
                Text(message).font(W.font(13, "Montserrat-Medium")).foregroundStyle(.secondary)
                Spacer(minLength: 0)
            } else {
                ForEach(working.prefix(TeamProvider.faces(family)), id: \.agent.id) { member in
                    HStack(spacing: 10) {
                        Face(agent: member.agent, data: member.face, size: 30)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(member.agent.name).font(W.font(13)).lineLimit(1)
                            Text(member.task?.title ?? "Working").font(W.font(11, "Montserrat-Medium"))
                                .foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(member.agent.name), \(member.agent.statusLine(task: member.task))")
                }
                if working.count > TeamProvider.faces(family) {
                    Text("and \(working.count - TeamProvider.faces(family)) more").font(W.font(11, "Montserrat-Medium")).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var message: String? {
        if !entry.team.signedIn { return "Open GSAM to sign in." }
        if entry.team.failed { return "Can't reach GSAM. Is Tailscale on?" }
        if working.isEmpty { return entry.team.members.isEmpty ? "No agents yet." : "Nobody is working right now." }
        return nil
    }
}
