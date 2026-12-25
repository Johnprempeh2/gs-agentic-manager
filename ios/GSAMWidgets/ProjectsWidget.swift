import SwiftUI
import WidgetKit

// MARK: Projects: pinned projects, their progress and what holds them up

/// Reads the snapshot the app writes when Projects loads (WidgetBridge). No
/// network: the app reloads this widget each time it writes.
struct ProjectsProvider: TimelineProvider {
    func placeholder(in context: Context) -> ProjectsEntry {
        ProjectsEntry(date: Date(), state: .projects(ProjectsSnapshot.sample.projects))
    }

    func getSnapshot(in context: Context, completion: @escaping (ProjectsEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : ProjectsEntry(date: Date(), state: .load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<ProjectsEntry>) -> Void) {
        var state = ProjectsWidgetState.load()
        #if DEBUG && targetEnvironment(simulator)
        // As NeedsYouProvider: a simulator shows the sample.
        if case .signedOut = state { state = .projects(ProjectsSnapshot.sample.projects) }
        #endif
        completion(Timeline(entries: [ProjectsEntry(date: Date(), state: state)], policy: .never))
    }
}

struct ProjectsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Projects", provider: ProjectsProvider()) { entry in
            ProjectsWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("Projects")
        .description("Your pinned projects: how far along they are, and what is holding them up.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular])
    }
}

#Preview(as: .systemSmall) { ProjectsWidget() } timeline: {
    ProjectsEntry(date: .now, state: .projects(ProjectsSnapshot.sample.projects))
    ProjectsEntry(date: .now, state: .empty)
    ProjectsEntry(date: .now, state: .signedOut)
}

#Preview(as: .systemMedium) { ProjectsWidget() } timeline: {
    ProjectsEntry(date: .now, state: .projects(ProjectsSnapshot.sample.projects))
    ProjectsEntry(date: .now, state: .projects(Array(ProjectsSnapshot.sample.projects.prefix(1))))
}

#Preview(as: .systemLarge) { ProjectsWidget() } timeline: {
    ProjectsEntry(date: .now, state: .projects(ProjectsSnapshot.sample.projects))
}

#Preview(as: .accessoryRectangular) { ProjectsWidget() } timeline: {
    ProjectsEntry(date: .now, state: .projects(ProjectsSnapshot.sample.projects))
}

#Preview(as: .accessoryCircular) { ProjectsWidget() } timeline: {
    ProjectsEntry(date: .now, state: .projects(ProjectsSnapshot.sample.projects))
}
