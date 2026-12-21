import SwiftUI

/// The Projects tab: one picker under the title, Projects | Tasks | Updates
/// (Updates was the Inbox tab). Each view keeps its own NavigationStack, and
/// the picker sits on the stack's root only, so a pushed task or project
/// shows its own bar and nothing of the tab's.
struct ProjectsHome: View {
    /// Which stack shows; links still route by it (`HomeView.Route`).
    enum Segment: String, CaseIterable, Identifiable, Sendable {
        case projects, myTasks
        var id: String { rawValue }
    }

    /// The picker's three segments, over the two older states: the segment
    /// and Tasks' section. Projects leaves the section as it was, so coming
    /// back finds Tasks or Updates where it was left.
    enum Pick: String, CaseIterable, Identifiable, Sendable {
        case projects, tasks, updates
        var id: String { rawValue }

        init(segment: Segment, section: TasksSection) {
            self = switch (segment, section) {
            case (.projects, _): .projects
            case (.myTasks, .tasks): .tasks
            case (.myTasks, .updates): .updates
            }
        }

        var segment: Segment { self == .projects ? .projects : .myTasks }

        /// Tasks' section; nil for Projects, which keeps the last one.
        var section: TasksSection? {
            switch self {
            case .projects: nil
            case .tasks: .tasks
            case .updates: .updates
            }
        }

        /// The two states after picking this: Projects keeps the section.
        func applied(segment: Segment, section: TasksSection) -> (Segment, TasksSection) {
            (self.segment, self.section ?? section)
        }

        var label: String {
            switch self {
            case .projects: "Projects"
            case .tasks: "Tasks"
            case .updates: "Updates"
            }
        }
    }

    @Binding var segment: Segment
    /// Tasks' section; a new `tasksToken` reopens Tasks on it (a link).
    @Binding var tasksSection: TasksSection
    let tasksToken: Int
    let tasks: TasksModel
    let inbox: InboxModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void

    var body: some View {
        switch segment {
        case .projects:
            NavigationStack {
                ProjectsListView(session: session, onSessionEnded: onSessionEnded)
                    .gsScreen("Projects", controls: {
                        ProjectsPicker(segment: $segment, section: $tasksSection)
                    })
            }
        case .myTasks:
            TasksView(model: tasks, session: session, onSessionEnded: onSessionEnded, inbox: inbox,
                      section: $tasksSection, segment: $segment)
                .id(tasksToken)
        }
    }
}

/// Projects | Tasks | Updates, under the Projects tab's title.
struct ProjectsPicker: View {
    @Binding var segment: ProjectsHome.Segment
    @Binding var section: TasksSection

    var body: some View {
        GSPicker("Show", selection: Binding(
            get: { ProjectsHome.Pick(segment: segment, section: section) },
            set: { pick in
                (segment, section) = pick.applied(segment: segment, section: section)
            }
        ), options: ProjectsHome.Pick.allCases.map { .init($0, $0.label) })
    }
}
