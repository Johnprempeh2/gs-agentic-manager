import SwiftUI

/// The Projects tab: projects, and the Tasks screen (with Updates, which was
/// the Inbox tab) under "My tasks". A thin shell: the Projects segment reuses
/// the workspace projects list for now.
struct ProjectsHome: View {
    enum Segment: String, CaseIterable, Identifiable, Sendable {
        case projects, myTasks
        var id: String { rawValue }
        var label: String {
            switch self {
            case .projects: "Projects"
            case .myTasks: "My tasks"
            }
        }
    }

    @Binding var segment: Segment
    /// The Tasks segment to open on; a new `tasksToken` reopens Tasks on it (a link).
    let tasksSection: TasksSection
    let tasksToken: Int
    let tasks: TasksModel
    let inbox: InboxModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void

    var body: some View {
        VStack(spacing: 0) {
            Picker("Show", selection: $segment) {
                ForEach(Segment.allCases) { Text($0.label).tag($0) }
            }
            .pickerStyle(.segmented)
            .controlSize(.large)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .sensoryFeedback(.selection, trigger: segment)

            switch segment {
            case .projects:
                NavigationStack {
                    WorkspaceDestinationView(destination: .projects, session: session, onSessionEnded: onSessionEnded)
                }
            case .myTasks:
                TasksView(model: tasks, session: session, onSessionEnded: onSessionEnded, inbox: inbox, section: tasksSection)
                    .id(tasksToken)
            }
        }
        .background(GS.background)
    }
}
