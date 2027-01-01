import AppIntents
import SwiftUI
import WidgetKit

// MARK: Picking an agent

struct AgentEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Agent"
    static let defaultQuery = AgentQuery()

    let id: String
    let name: String
    let detail: String?

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: detail.map { "\($0)" })
    }
}

struct AgentQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [AgentEntity] {
        try await all().filter { identifiers.contains($0.id) }
    }

    func suggestedEntities() async throws -> [AgentEntity] { try await all() }

    /// The lead agent until you pick another.
    func defaultResult() async -> AgentEntity? { try? await all().first }

    private func all() async throws -> [AgentEntity] {
        guard let credential = WidgetCredential.read() else { return [] }
        return try await WidgetAPI.team(credential).map {
            AgentEntity(id: $0.agent.id, name: $0.agent.name, detail: $0.isLead ? "Lead agent" : $0.agent.title)
        }
    }
}

struct AgentWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Agent"
    static let description = IntentDescription("Pick the agent to keep an eye on.")

    @Parameter(title: "Agent") var agent: AgentEntity?
}

// MARK: Agent widget

struct AgentEntry: TimelineEntry {
    let date: Date
    let team: WTeam
    var keptAt: Date?
    var member: WMember? { team.members.first }
}

struct AgentProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> AgentEntry {
        let agent = WAgent(id: DeepLink.lead, name: "Atlas", title: nil, status: "running", reportsTo: nil, avatarUrl: nil)
        let task = WTask(id: "t", title: "Planning the week", status: "in_progress", assigneeAgentId: agent.id, executionRunId: nil)
        return AgentEntry(date: Date(), team: WTeam(members: [WMember(companyId: "", agent: agent, task: task, isLead: true)]))
    }

    func snapshot(for configuration: AgentWidgetIntent, in context: Context) async -> AgentEntry {
        context.isPreview ? placeholder(in: context) : await load(configuration.agent?.id, context.family)
    }

    func timeline(for configuration: AgentWidgetIntent, in context: Context) async -> Timeline<AgentEntry> {
        Timeline(entries: [await load(configuration.agent?.id, context.family)], policy: W.refresh)
    }

    private func load(_ agentId: String?, _ family: WidgetFamily) async -> AgentEntry {
        let (team, keptAt) = await WidgetAPI.kept(family) { await WidgetAPI.loadAgent(agentId) }
        return AgentEntry(date: Date(), team: team, keptAt: keptAt)
    }
}

struct AgentWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "Agent", intent: AgentWidgetIntent.self, provider: AgentProvider()) { entry in
            AgentView(entry: entry)
                .widgetPage()
                .widgetURL(DeepLink.agent(entry.member?.agent.id ?? DeepLink.lead).url)
        }
        .configurationDisplayName("Agent")
        .description("One agent: what it is working on and what it last said.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}

/// An agent's gem, or its initials, with the live dot while it works.
struct Face: View {
    let agent: WAgent
    let data: Data?
    var size: CGFloat = 44
    var live = true

    var body: some View {
        ZStack {
            Circle().fill(.primary.opacity(0.08))
            if let data, let image = UIImage(data: data) {
                Image(uiImage: image).resizable().widgetAccentedRenderingMode(.desaturated).scaledToFit().padding(size * 0.08)
            } else {
                Text(initials).font(.custom("Montserrat-Bold", fixedSize: size * 0.36))
            }
        }
        .frame(width: size, height: size)
        .overlay(alignment: .bottomTrailing) {
            if live, agent.isWorking {
                Circle().fill(W.accent).frame(width: size * 0.26, height: size * 0.26)
                    .overlay(Circle().stroke(.black.opacity(0.3), lineWidth: 1))
                    .widgetAccentable()
            }
        }
        .accessibilityHidden(true)
    }

    private var initials: String {
        let letters = agent.name.split(whereSeparator: { $0 == " " || $0 == "-" }).prefix(2).compactMap(\.first)
        return letters.isEmpty ? "?" : String(letters).uppercased()
    }
}

struct AgentView: View {
    let entry: AgentEntry
    @Environment(\.widgetFamily) private var family

    private let accent = W.accent

    var body: some View {
        if let member = entry.member {
            content(member)
        } else {
            empty
        }
    }

    private var emptyText: String {
        if !entry.team.signedIn { return "Open GSAM to sign in." }
        if entry.team.failed { return "Can't reach GSAM right now." }
        return "That agent is not on the team any more."
    }

    @ViewBuilder private var empty: some View {
        switch family {
        case .accessoryCircular:
            ZStack { AccessoryWidgetBackground(); Image(systemName: "person.crop.circle") }
                .accessibilityLabel(emptyText)
        default:
            Text(emptyText).font(W.font(13, "Montserrat-Medium")).foregroundStyle(.soft)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private func content(_ member: WMember) -> some View {
        let agent = member.agent
        let status = W.at(entry.keptAt) + agent.statusLine(task: member.task)
        let label = "\(agent.name). \(status)" + (member.lastMessage.map { ". Last said: \($0)" } ?? "")
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Face(agent: agent, data: member.face, size: 44)
            }
            .accessibilityElement()
            .accessibilityLabel(label)
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(agent.name).font(W.font(15)).widgetAccentable()
                Text(status).font(W.font(12, "Montserrat-Medium")).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
        case .systemMedium:
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 10) {
                        Face(agent: agent, data: member.face, size: 44)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(agent.name).font(W.font(17)).lineLimit(1)
                            Text(status).font(W.font(12, "Montserrat-Medium")).foregroundStyle(agent.isWorking ? AnyShapeStyle(accent) : AnyShapeStyle(.soft)).lineLimit(2)
                        }
                    }
                    Spacer(minLength: 0)
                    if let message = member.lastMessage {
                        Text(message).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                Link(destination: DeepLink.agent(agent.id).url) {
                    VStack(spacing: 4) {
                        Image(systemName: "arrow.up.circle.fill").font(.system(size: 28))
                        Text("Ask").font(W.font(13, "Montserrat-SemiBold"))
                    }
                    .foregroundStyle(accent)
                    .frame(width: 56)
                    .frame(maxHeight: .infinity)
                }
                .accessibilityLabel("Ask \(agent.name)")
                .accessibilityHint("Opens your chat with \(agent.name)")
            }
        default:
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .top) {
                    Face(agent: agent, data: member.face, size: 44)
                    Spacer(minLength: 0)
                    // The whole small widget opens the chat; this says so.
                    Label("Ask", systemImage: "arrow.up.circle.fill")
                        .font(W.font(11, "Montserrat-SemiBold"))
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(accent.opacity(0.15), in: Capsule())
                        .foregroundStyle(accent)
                }
                Spacer(minLength: 0)
                Text(agent.name).font(W.font(16)).lineLimit(1).minimumScaleFactor(0.8)
                Text(status).font(W.font(12, "Montserrat-Medium"))
                    .foregroundStyle(agent.isWorking ? AnyShapeStyle(accent) : AnyShapeStyle(.soft)).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(label)
            .accessibilityHint("Opens your chat with \(agent.name)")
        }
    }
}

// MARK: Control Center

/// "Ask" and the lead's name in Control Center, on the Lock Screen or the Action button:
/// opens the lead agent's chat.
struct AskLeadControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "AskLead", provider: LeadName()) { name in
            ControlWidgetButton(action: OpenLinkIntent(.agent(DeepLink.lead))) {
                Label("Ask \(name)", systemImage: "bubble.left.and.text.bubble.right")
            }
        }
        .displayName("Ask your lead agent")
        .description("Opens a chat with your lead agent.")
    }
}

/// "Play briefing" in Control Center: opens GSAM on Today and plays
/// "Your briefing", as Siri's "Brief me" does (gsam://briefing).
struct PlayBriefingControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "PlayBriefing") {
            ControlWidgetButton(action: OpenLinkIntent(.briefing)) {
                Label("Play briefing", systemImage: "waveform")
            }
        }
        .displayName("Play briefing")
        .description("Opens GSAM and plays your one-minute briefing.")
    }
}

struct LeadName: ControlValueProvider {
    var previewValue: String { "your lead" }

    func currentValue() async throws -> String {
        guard let credential = WidgetCredential.read(),
              let lead = try? await WidgetAPI.team(credential).first(where: \.isLead)
        else { return "your lead" }
        return lead.agent.name
    }
}
