import SwiftUI

/// What a task made from something in Intelligence starts with: a title to keep or change, and where it comes from.
struct IntelTask: Identifiable, Equatable {
    let title: String
    let details: String
    var id: String { title }

    init(_ story: IntelStory) {
        title = "Look into: \(story.title)"
        // A tool keeps its price where a story keeps its source.
        details = Self.details(from: story.isTool ? "tool" : story.source, [
            story.summary,
            story.isTool ? story.source.map { "Cost: \($0)" } : nil,
            story.rumoured ? "Reported, not confirmed." : nil,
            story.action.map { "Do this: \($0)" },
            story.url?.absoluteString,
        ])
    }

    init(_ win: IntelReport.QuickWin) {
        title = win.title
        details = Self.details(from: "quick win", [win.action, win.outcome.map { "What it gives: \($0)" }, IntelligenceModel.web(win.url)?.absoluteString])
    }

    init(_ item: IntelReport.Opportunity) {
        title = item.title
        details = Self.details(from: "opportunity", [item.triggeredBy.map { "Why now: \($0)" }, item.targetClients.map { "For: \($0)" },
                                                     item.nextStep.map { "Next step: \($0)" }])
    }

    private static func details(from: String?, _ parts: [String?]) -> String {
        ([["From: Intelligence", from].compactMap(\.self).joined(separator: ", ")] + parts.compactMap { $0.flatMap(CreateCheck.optional) })
            .joined(separator: "\n\n")
    }
}

/// The quiet actions under a story: ask the lead about it, or have it done.
struct IntelActions: View {
    let ask: AskAbout.Item
    let makeTask: () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: GS.Space.s) { buttons }
            VStack(alignment: .leading, spacing: 0) { buttons }
        }
        .padding(.leading, -GS.Space.s)
    }

    @ViewBuilder
    private var buttons: some View {
        IntelAskButton(item: ask)
        Button(action: makeTask) {
            Label("Make it a task", systemImage: "checklist")
                .padding(.horizontal, GS.Space.s)
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
        }
        .font(GS.font(.subheadline, .semibold))
        .foregroundStyle(GS.primary)
    }
}

extension View {
    /// New task, filled in from Intelligence; opened once it is made.
    func makesTask(from task: Binding<IntelTask?>, model: IntelligenceModel, companyId: String, openLink: Binding<AppLink?>) -> some View {
        sheet(item: task) { from in
            if let company = model.session.companies.first(where: { $0.id == companyId }) {
                IntelTaskSheet(from: from, company: company, model: model) { row in
                    task.wrappedValue = nil
                    openLink.wrappedValue = .task(prefix: company.issuePrefix, id: row.task.identifier ?? row.id)
                }
            }
        }
    }
}

private struct IntelTaskSheet: View {
    let from: IntelTask
    let company: Company
    let model: IntelligenceModel
    let onMade: (TaskRow) -> Void
    @State private var tasks: TasksModel
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    init(from: IntelTask, company: Company, model: IntelligenceModel, onMade: @escaping (TaskRow) -> Void) {
        (self.from, self.company, self.model, self.onMade) = (from, company, model, onMade)
        _tasks = State(initialValue: TasksModel(session: model.session, onSessionEnded: model.onSessionEnded))
    }

    var body: some View {
        let lead = askAbout?.lead(companyId: company.id).flatMap { $0.1.id == company.id ? $0.0 : nil }
        NewTaskSheet(model: tasks, session: model.session, from: TaskStart(company: company, agent: lead, title: from.title, details: from.details)) { onMade($0) }
    }
}
