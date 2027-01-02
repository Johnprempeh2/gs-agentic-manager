import SwiftUI

/// The board's columns: which statuses, in which order, and how cards sort.
enum TaskBoard {
    static let statuses = ["todo", "in_progress", "in_review", "blocked", "done"]
    /// Done shows the recent ones only, as the list's Done filter does.
    static let recentDone = 20

    struct Column: Identifiable, Equatable {
        let status: String
        let rows: [TaskRow]
        var id: String { status }
    }

    /// One column per board status. Urgent first, then the newest activity;
    /// Done is newest finished first.
    static func columns(_ rows: [TaskRow]) -> [Column] {
        let byStatus = Dictionary(grouping: rows, by: \.task.status)
        return statuses.map { status in
            let rows = byStatus[status] ?? []
            if status == "done" {
                let sorted = rows.sorted { ($0.task.completedAt ?? $0.task.activityAt) > ($1.task.completedAt ?? $1.task.activityAt) }
                return Column(status: status, rows: Array(sorted.prefix(recentDone)))
            }
            return Column(status: status, rows: rows.sorted {
                let (a, b) = (rank($0.task.priority), rank($1.task.priority))
                return a != b ? a < b : $0.task.activityAt > $1.task.activityAt
            })
        }
    }

    private static func rank(_ priority: String?) -> Int {
        TaskItem.priorityOrder.firstIndex(of: priority ?? "medium") ?? 2
    }
}

/// Tasks as a board: a column per status. Drag a card to another column, or
/// long-press it for Move to…. One column with a peek of the next on iPhone;
/// all side by side on iPad.
struct TaskBoardView: View {
    @Bindable var model: TasksModel
    var showsCompany = false
    var search: FocusState<Bool>.Binding
    let onMove: (TaskRow, String) -> Void
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        let columns = TaskBoard.columns(model.visible)
        let regular = sizeClass == .regular
        VStack(spacing: 10) {
            SearchField(text: $model.search, prompt: "Search tasks", focused: search)
                .padding(.horizontal, 16)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(columns) { column in
                        BoardColumn(column: column, showsCompany: showsCompany, model: model, onMove: onMove)
                            // iPhone: one column and a peek of the next; iPad: all five.
                            .containerRelativeFrame(.horizontal, count: regular ? 5 : 10, span: regular ? 1 : 9, spacing: 12)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned)
            .scrollIndicators(.hidden)
            .contentMargins(.horizontal, 16, for: .scrollContent)
            .animation(.snappy, value: columns)
        }
        .padding(.top, 4)
        .reloadsWhenBack { await model.load() } // here, not once for each column
        .overlay {
            switch model.state {
            case .loading:
                ProgressView()
            case let .failed(message):
                GSEmptyState(title: "Could not load tasks", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(GSPrimaryButtonStyle())
                }
                .background(GS.background)
            case .loaded:
                EmptyView()
            }
        }
    }
}

private struct BoardColumn: View {
    let column: TaskBoard.Column
    let showsCompany: Bool
    let model: TasksModel
    let onMove: (TaskRow, String) -> Void
    @State private var targeted = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Counted for the light taps when a card is picked up and dropped.
    @State private var pickups = 0
    @State private var drops = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            ScrollView {
                LazyVStack(spacing: 10) {
                    ForEach(column.rows) { row in
                        card(row)
                    }
                    if column.rows.isEmpty { dropHint }
                }
                .padding(.horizontal, 10)
                .padding(.top, 2)
                // Room for New task and Undo.
                .padding(.bottom, 96)
            }
            .scrollIndicators(.hidden)
            .refreshable { await model.load() }
        }
        .background(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .fill(targeted ? GS.status(column.status).opacity(0.10) : GS.muted.opacity(0.55))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(targeted ? GS.status(column.status).opacity(0.7) : GS.border, lineWidth: targeted ? 1.5 : 1)
        )
        .animation(.snappy(duration: 0.2), value: targeted)
        .dropDestination(for: String.self) { ids, _ in
            let rows = ids.compactMap { model.row(id: $0) }.filter { $0.task.status != column.status }
            rows.forEach { onMove($0, column.status) }
            if !rows.isEmpty { drops += 1 }
            return !rows.isEmpty
        } isTargeted: { targeted = $0 }
        .sensoryFeedback(.impact(weight: .light), trigger: pickups)
        .sensoryFeedback(.impact(weight: .light), trigger: drops)
    }

    private var header: some View {
        HStack(spacing: 8) {
            Image(systemName: TaskItem.statusSymbol(column.status))
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(GS.status(column.status))
            Text(TaskItem.statusLabel(column.status))
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.foreground)
                // iPad fits five narrow columns: one line, a touch smaller, never split mid-word.
                .lineLimit(sizeClass == .regular ? 1 : nil)
                .minimumScaleFactor(sizeClass == .regular ? 0.7 : 1)
            Text("\(column.rows.count)")
                .font(GS.font(.caption, .bold))
                .monospacedDigit()
                .foregroundStyle(GS.status(column.status))
                .padding(.horizontal, 7)
                .frame(minHeight: 20)
                .background(Capsule().fill(GS.status(column.status).opacity(0.14)))
            Spacer(minLength: 0)
        }
        .padding(.horizontal, sizeClass == .regular ? 10 : 14)
        .padding(.top, 14)
        .padding(.bottom, 10)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(TaskItem.statusLabel(column.status)), \(column.rows.count) task\(column.rows.count == 1 ? "" : "s")")
        .accessibilityAddTraits(.isHeader)
    }

    private var dropHint: some View {
        VStack(spacing: 6) {
            Image(systemName: "tray.and.arrow.down")
                .font(.system(size: 18, weight: .medium))
            Text("Drop a task here")
                .font(GS.font(.footnote, .medium))
        }
        .foregroundStyle(GS.mutedForeground.opacity(0.8))
        .frame(maxWidth: .infinity, minHeight: 110)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(GS.mutedForeground.opacity(0.3), style: StrokeStyle(lineWidth: 1.2, dash: [5, 5]))
        )
        .accessibilityHidden(true)
    }

    private func card(_ row: TaskRow) -> some View {
        let others = TaskBoard.statuses.filter { $0 != row.task.status }
        return NavigationLink(value: row) {
            BoardCard(row: row, showsCompany: showsCompany)
        }
        .buttonStyle(.plain)
        // onDrag, not draggable: its item closure runs at pickup, for the tap.
        .onDrag {
            pickups += 1
            return NSItemProvider(object: row.id as NSString)
        } preview: {
            BoardCard(row: row, showsCompany: showsCompany)
                .frame(width: 260)
        }
        .contextMenu {
            AskAboutButton(AskAbout.task(row))
            Menu("Move to…") {
                ForEach(others, id: \.self) { status in
                    Button {
                        onMove(row, status)
                    } label: {
                        Label(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status))
                    }
                }
            }
        }
        .accessibilityActions {
            ForEach(others, id: \.self) { status in
                Button("Move to \(TaskItem.statusLabel(status))") { onMove(row, status) }
            }
        }
    }
}

/// A card: id and priority, the title, then who has it and when.
private struct BoardCard: View {
    let row: TaskRow
    let showsCompany: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                if let identifier = row.task.identifier {
                    Text(identifier)
                        .font(GS.font(.caption, .medium).monospacedDigit())
                        .foregroundStyle(GS.mutedForeground)
                }
                if showsCompany {
                    Text(row.company.name)
                        .font(GS.font(size: 11, relativeTo: .caption2))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                // Only the urgent ones, as the list shows them.
                if let priority = row.task.priority, ["high", "critical"].contains(priority) {
                    Image(systemName: TaskItem.prioritySymbol(priority))
                        .font(.system(size: 11, weight: .heavy))
                        .foregroundStyle(priority == "critical" ? GS.destructive : GS.severity(.high))
                        .padding(.horizontal, 6)
                        .frame(minHeight: 18)
                        .background(Capsule().fill((priority == "critical" ? GS.destructive : GS.severity(.high)).opacity(0.12)))
                        .accessibilityLabel("\(priority.capitalized) priority")
                }
            }
            Text(row.task.listTitle)
                .font(GS.font(size: 15, row.task.isUnreadForMe == true ? .bold : .semibold, relativeTo: .subheadline))
                .foregroundStyle(GS.foreground)
                .multilineTextAlignment(.leading)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                .frame(maxWidth: .infinity, alignment: .leading)
            DueLine(task: row.task)
            HStack(spacing: 8) {
                if let name = row.assigneeName {
                    Avatar(name: name, who: row.task.assigneeUserId, imagePath: row.agent?.avatarPath, size: 24, live: row.isWorking)
                    Text(row.isWorking ? "\(name) working" : name)
                        .font(GS.font(size: 12, .medium, relativeTo: .caption))
                        .foregroundStyle(row.isWorking ? GS.foreground : GS.mutedForeground)
                        .lineLimit(1)
                } else {
                    Image(systemName: "person.crop.circle.badge.questionmark")
                        .foregroundStyle(GS.mutedForeground)
                    Text("Nobody")
                        .font(GS.font(size: 12, relativeTo: .caption))
                        .foregroundStyle(GS.mutedForeground)
                }
                Spacer(minLength: 4)
                Text(row.task.activityAt, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                    .font(GS.font(size: 11, relativeTo: .caption2))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(1)
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.card))
        .overlay(alignment: .leading) {
            // The column's hue as a thin edge, so a dragged card keeps its place.
            Capsule()
                .fill(GS.status(row.task.status))
                .frame(width: 3)
                .padding(.vertical, 14)
        }
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(row.isWorking ? GS.live.opacity(0.55) : GS.border, lineWidth: row.isWorking ? 1.2 : 1)
        )
        .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
        .contentShape(.dragPreview, RoundedRectangle(cornerRadius: 16, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
