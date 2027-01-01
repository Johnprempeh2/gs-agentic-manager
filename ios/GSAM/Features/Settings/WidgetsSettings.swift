import SwiftUI
import WidgetKit

/// Every GSAM widget and control: what it shows, how to add one, and which are
/// already in place. iOS lets no app add a widget itself.
struct WidgetsSettingsView: View {
    @Environment(\.scenePhase) private var phase
    @State private var placed: [String: [WidgetFamily]] = [:]

    struct Item: Identifiable {
        /// The widget's `kind` (GSAMWidgets).
        let id: String
        let title: String
        let symbol: String
        let detail: String
    }

    static let widgets = [
        Item(id: "NeedsYou", title: "Needs you", symbol: "checklist", detail: "What waits on you, with one-tap Approve"),
        Item(id: "Approvals", title: "Approvals", symbol: "checkmark.seal", detail: "Only the approvals"),
        Item(id: "Pulse", title: "Today", symbol: "sun.max", detail: "Decisions, agents working, tasks blocked"),
        Item(id: "Projects", title: "Projects", symbol: "folder", detail: "Your pinned projects and what holds them up"),
        Item(id: "Sales", title: "Sales", symbol: "chart.bar", detail: "What you won, and what is still open"),
        Item(id: "Agent", title: "Agent", symbol: "person.crop.circle", detail: "One agent: its work and its last message"),
        Item(id: "Team", title: "Team", symbol: "person.2", detail: "Who is working now, and on what"),
        Item(id: "News", title: "News", symbol: "newspaper", detail: "The day's headline from Intelligence"),
    ]

    /// Where a widget already is, in words; nil when nowhere.
    static func places(_ families: [WidgetFamily]) -> String? {
        let lock = families.contains { [.accessoryCircular, .accessoryRectangular, .accessoryInline].contains($0) }
        let home = families.contains { ![.accessoryCircular, .accessoryRectangular, .accessoryInline].contains($0) }
        switch (home, lock) {
        case (true, true): return "On your Home and Lock Screens"
        case (true, false): return "On your Home Screen"
        case (false, true): return "On your Lock Screen"
        default: return nil
        }
    }

    private var projects: ProjectsWidgetState {
        if case let .projects(list) = ProjectsWidgetState.load(), !list.isEmpty { return .projects(list) }
        return .projects(ProjectsSnapshot.sample.projects)
    }

    var body: some View {
        SettingsScroll {
            HStack(spacing: GS.Space.m) {
                preview { ProjectsWidgetView(entry: ProjectsEntry(date: .now, state: projects), family: .systemSmall) }
                preview { NewsWidgetView(entry: .sample, family: .systemSmall) }
            }
            .frame(maxWidth: .infinity)
            .dynamicTypeSize(.large)
            .accessibilityHidden(true)

            SettingsSection {
                SettingsLabel(title: "Home Screen", symbol: "square.grid.2x2",
                              subtitle: "Touch and hold an empty space. Tap Edit, then Add Widget, and search for GSAM.")
                SettingsLabel(title: "Lock Screen", symbol: "lock",
                              subtitle: "Touch and hold the Lock Screen. Tap Customise, then the space under the clock.")
                SettingsLabel(title: "Control Centre", symbol: "switch.2",
                              subtitle: "Open it, touch and hold an empty space, then tap Add a Control. GSAM has Ask your lead agent, Play briefing and Open a page, which opens the page you choose.")
            } header: { Text("How to add one") }

            SettingsSection {
                ForEach(Self.widgets) { item in
                    HStack(spacing: GS.Space.m) {
                        SettingsLabel(title: item.title, symbol: item.symbol,
                                      subtitle: placed[item.id].flatMap(Self.places) ?? item.detail)
                        Spacer(minLength: 0)
                        if placed[item.id] != nil {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(GS.primary).accessibilityHidden(true)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            } header: { Text("Widgets") } footer: {
                Text("Touch and hold the Agent widget and tap Edit Widget to choose which agent it shows.")
            }
        }
        .settingsPage("Widgets")
        // Coming back from adding one ticks it off.
        .task(id: phase) {
            guard phase == .active, let current = try? await WidgetCenter.shared.currentConfigurations() else { return }
            placed = Dictionary(grouping: current, by: \.kind).mapValues { $0.map(\.family) }
        }
    }

    private func preview(@ViewBuilder _ widget: () -> some View) -> some View {
        widget()
            .padding(GS.Space.l)
            .frame(maxWidth: 170, maxHeight: 170)
            .aspectRatio(1, contentMode: .fit)
            .background { WidgetBackground() }
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
    }
}
