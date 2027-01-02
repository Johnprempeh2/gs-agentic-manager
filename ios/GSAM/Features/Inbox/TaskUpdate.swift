import SwiftUI

/// One thing someone else did on one of this person's tasks: a line in Updates.
struct TaskUpdate: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let issueId: String
    let action: String
    var actorType: String? = nil
    let actorId: String
    var actorName: String? = nil
    var status: String? = nil
    var previousStatus: String? = nil
    var givenToMe: Bool? = nil
    var interactionKind: String? = nil
    /// The first words of a comment, or what a question is about.
    var words: String? = nil
    /// A deliverable's, document's or question's title, or a file's name.
    var name: String? = nil
    let createdAt: Date
    /// How often in a row it happened, once `merged` has folded the same news into one line.
    var times: Int? = nil

    /// The chips above the list.
    enum Group: String, CaseIterable, Identifiable, Sendable {
        case messages, finished, files
        var id: String { rawValue }
        var label: String { rawValue.capitalized }
    }

    enum Kind: Equatable, Sendable {
        case finished, review, blocked, started, reopened, moved, given, made
        case message, question, deliverable, document, file

        var group: Group? {
            switch self {
            case .message, .question: .messages
            case .finished: .finished
            case .deliverable, .document, .file: .files
            default: nil
            }
        }

        var symbol: String {
            switch self {
            case .finished: "checkmark"
            case .review: "eye.fill"
            case .blocked: "exclamationmark"
            case .started: "play.fill"
            case .reopened: "arrow.uturn.backward"
            case .moved: "arrow.right"
            case .given: "person.fill"
            case .made: "plus"
            case .message: "text.bubble.fill"
            case .question: "questionmark"
            case .deliverable: "shippingbox.fill"
            case .document: "doc.text.fill"
            case .file: "paperclip"
            }
        }

        /// The status hues the rest of the app uses; the accent for everything else.
        var colour: Color {
            switch self {
            case .finished: GS.status("done")
            case .review, .question: GS.status("in_review")
            case .blocked: GS.status("blocked")
            case .started, .reopened: GS.status("in_progress")
            case .moved: GS.status("todo")
            default: GS.primary
            }
        }
    }

    var kind: Kind {
        if givenToMe == true { return .given }
        switch action {
        case "issue.updated":
            switch status {
            case "done": return .finished
            case "in_review": return .review
            case "blocked": return .blocked
            default:
                if previousStatus == "done" || previousStatus == "cancelled" { return .reopened }
                return status == "in_progress" ? .started : .moved
            }
        case "issue.comment_added": return .message
        case "issue.thread_interaction_created": return .question
        case "issue.work_product_created": return .deliverable
        case "issue.document_created", "issue.document_updated": return .document
        case "issue.attachment_added": return .file
        default: return .made
        }
    }

    var who: String { actorName ?? (actorType == "agent" ? "An agent" : "Someone") }

    /// What follows the name: "Mica" + "finished this".
    var did: String {
        switch kind {
        case .finished: "finished this"
        case .review: "wants this checked"
        case .blocked: "is blocked"
        case .started: "started this"
        case .reopened: "opened this again"
        case .moved: status == "cancelled" ? "cancelled this" : "moved this to \(TaskItem.statusLabel(status ?? ""))"
        case .given: "gave you this"
        case .made: "made this task"
        case .message: "wrote"
        case .question:
            switch interactionKind {
            case "suggest_tasks": "suggests tasks"
            case "ask_user_questions": "asked a question"
            case "ask_agent": "asked another agent"
            case "connection_intent": "wants to connect an app"
            case "request_draft_review": "wants a draft checked"
            default: "needs a decision"
            }
        case .deliverable: "delivered \(name ?? "something")"
        case .document: (action == "issue.document_created" ? "wrote " : "changed ") + (name ?? "a document") + (times.map { " \($0) times" } ?? "")
        case .file: "added \(name ?? "a file")"
        }
    }

    /// The words under the headline. A question leads with its title.
    var said: String? {
        let parts = kind == .question ? [name, words] : [words]
        let text = parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        return text.isEmpty ? nil : text
    }

    /// The words without their Markdown, and without what only a machine needs.
    var readable: TaskUpdate {
        var copy = self
        copy.words = words.map(CatchUp.gist)
        return copy
    }

    /// Newest first. "Finished" and the comment that came with it are one
    /// piece of news: the change keeps the comment's words. A document saved
    /// four times in a row, or a question asked again, is one line too.
    static func merged(_ updates: [TaskUpdate]) -> [TaskUpdate] {
        var result: [TaskUpdate] = []
        for update in updates.sorted(by: { $0.createdAt > $1.createdAt }) {
            if let last = result.last, last.actorId == update.actorId, last.createdAt.timeIntervalSince(update.createdAt) <= 120 {
                if last.takesWords, update.kind == .message {
                    result[result.count - 1].words = update.words
                    continue
                }
                if last.kind == .message, update.takesWords {
                    var both = update
                    both.words = last.words
                    result[result.count - 1] = both
                    continue
                }
            }
            if let last = result.last, last.repeats(update) {
                result[result.count - 1].times = (last.times ?? 1) + 1
                continue
            }
            result.append(update)
        }
        return result
    }

    private func repeats(_ earlier: TaskUpdate) -> Bool {
        name != nil && name == earlier.name && action == earlier.action && actorId == earlier.actorId && issueId == earlier.issueId
            && createdAt.timeIntervalSince(earlier.createdAt) < 86_400
    }

    private var takesWords: Bool { action == "issue.updated" && words == nil }
}

extension GSAMClient {
    /// What others did on my tasks in the last two weeks. An older server answers 404.
    func taskUpdates(companyId: String) async throws -> [TaskUpdate] {
        try await send("GET", "/api/companies/\(companyId)/activity/mine", query: ["limit": "200"])
    }
}

/// A card in Updates: a task, and what happened on it, newest first.
struct UpdateStack: Identifiable {
    struct Event: Identifiable {
        let update: TaskUpdate
        /// The task it happened on: the card's own, or a sub-task folded into it.
        let row: TaskRow
        var id: String { update.id }
    }

    let row: TaskRow
    let events: [Event]
    var subtasks = 0

    var id: String { row.id }
    /// The task the newest news is about, which the card names: its own, or a sub-task's.
    var subject: TaskRow { events.first?.row ?? row }
    var isUnread: Bool { row.task.isUnreadForMe == true }
    var date: Date { events.first?.update.createdAt ?? row.task.activityAt }

    /// What is new first, then by day.
    static func sections(_ stacks: [UpdateStack], now: Date = Date(), calendar: Calendar = .current) -> [(title: String, rows: [UpdateStack])] {
        let new = stacks.filter(\.isUnread)
        let days = InboxModel.grouped(stacks.filter { !$0.isUnread }, date: \.date, now: now, calendar: calendar)
        return (new.isEmpty ? [] : [("New", new)]) + days
    }
}

/// The card itself, read like a notification: who did what, their words, and
/// the task it is about. "2 more" opens the earlier ones in place.
struct UpdateCard: View {
    let stack: UpdateStack
    let agents: [String: Agent]
    var showsCompany = false
    let open: (TaskRow) -> Void
    @State private var expanded = false
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { open(stack.subject) } label: {
                if let event = stack.events.first { news(event) } else { standing }
            }
            .buttonStyle(.plain)
            if stack.events.count > 1 {
                if expanded {
                    ForEach(stack.events.dropFirst()) { event in
                        Divider().overlay(GS.border).padding(.leading, 68).padding(.top, event.id == stack.events[1].id ? 10 : 0)
                        Button { open(event.row) } label: { news(event, small: true) }
                            .buttonStyle(.plain)
                    }
                }
                more
            }
        }
        .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.card))
        .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.background))
        .overlay {
            RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous)
                .strokeBorder(stack.isUnread ? GS.primary.opacity(0.55) : GS.border)
                .allowsHitTesting(false)
        }
    }

    private func news(_ event: UpdateStack.Event, small: Bool = false) -> some View {
        let update = event.update
        return HStack(alignment: .top, spacing: GS.Space.m) {
            Avatar(name: update.who, who: update.actorId, imagePath: agents[update.actorId]?.avatarPath, size: small ? 28 : 40)
                .overlay(alignment: .bottomTrailing) { if !small { badge(update.kind.symbol, update.kind.colour) } }
                .frame(width: 40)
            VStack(alignment: .leading, spacing: 6) {
                headline(Text(update.who).font(GS.font(.subheadline, .bold)) + Text(" \(update.did)").font(GS.font(.subheadline)),
                         date: update.createdAt, dot: stack.isUnread && !small)
                if let said = update.said {
                    Text(said)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.foreground.opacity(0.85))
                        .lineLimit(typeSize.isAccessibilitySize ? 6 : small ? 2 : 3)
                }
                // An earlier line names its task only when it is another one.
                if !small || event.row.id != stack.events.first?.row.id { about(event.row).padding(.top, GS.Space.xs) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, GS.Space.l)
        .padding(.top, small ? GS.Space.m : 14)
        // "2 more" brings its own room.
        .padding(.bottom, small ? GS.Space.m : stack.events.count > 1 ? 0 : 14)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(stack.isUnread && !small ? "New" : "")
    }

    /// No updates to show (an older server, or older than two weeks): where the task stands.
    private var standing: some View {
        let task = stack.row.task
        let label = TaskItem.statusLabel(task.status)
        return HStack(alignment: .top, spacing: GS.Space.m) {
            Avatar(name: stack.row.assigneeName ?? stack.row.company.name, imagePath: stack.row.agent?.avatarPath, size: 40, live: stack.row.isWorking)
                .overlay(alignment: .bottomTrailing) {
                    if !stack.row.isWorking { badge(TaskItem.statusSymbol(task.status), GS.status(task.status)) }
                }
            VStack(alignment: .leading, spacing: 6) {
                headline(Text(label).font(GS.font(.subheadline, .bold)) + Text(stack.row.assigneeName.map { " with \($0)" } ?? "").font(GS.font(.subheadline)),
                         date: task.activityAt, dot: stack.isUnread)
                about(stack.row)
                if stack.subtasks > 0 { Text(InboxModel.summary(stack.subtasks)).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, GS.Space.l)
        .padding(.vertical, 14)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityValue(stack.isUnread ? "New" : "")
    }

    private func headline(_ text: Text, date: Date, dot: Bool) -> some View {
        GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: GS.Space.s) {
            text.foregroundStyle(GS.foreground)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 6) {
                Text(date, format: .relative(presentation: .numeric, unitsStyle: .narrow))
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                if dot { Circle().fill(GS.primary).frame(width: 8, height: 8).accessibilityHidden(true) }
            }
            .fixedSize()
        }
    }

    private func about(_ row: TaskRow) -> some View {
        Text([row.task.listTitle, showsCompany ? row.company.name : nil].compactMap { $0 }.joined(separator: " · "))
            .font(GS.font(.caption, .semibold))
            .foregroundStyle(GS.mutedForeground)
            .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
    }

    private func badge(_ symbol: String, _ colour: Color) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 9, weight: .heavy))
            .dynamicTypeSize(.large)
            .foregroundStyle(GS.background)
            .frame(width: 18, height: 18)
            .background(Circle().fill(colour))
            .overlay(Circle().strokeBorder(GS.background, lineWidth: 1.5).padding(-1.5))
            .offset(x: 4, y: 4)
            .accessibilityHidden(true)
    }

    private var more: some View {
        Button {
            withAnimation(reduceMotion ? nil : .snappy) { expanded.toggle() }
        } label: {
            Text("\(expanded ? "Show less" : "\(stack.events.count - 1) more") \(Image(systemName: expanded ? "chevron.up" : "chevron.down"))")
                .font(GS.font(.caption, .bold))
                .foregroundStyle(GS.primary)
                .padding(.leading, 68)
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(expanded ? "Show less" : "\(stack.events.count - 1) more on \(stack.row.task.title)")
        .sensoryFeedback(.selection, trigger: expanded)
    }
}
