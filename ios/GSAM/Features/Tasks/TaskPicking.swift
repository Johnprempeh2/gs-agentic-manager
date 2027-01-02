import SwiftUI

/// A task's row while choosing several: a tap ticks it instead of opening it.
/// Not the list's own edit mode, which the iPad uses for the open task.
struct TaskPickRow: View {
    let isPicked: Bool
    let label: TaskRowView
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: GS.Space.m) {
                Image(systemName: isPicked ? "checkmark.circle.fill" : "circle")
                    .font(.title2)
                    .foregroundStyle(isPicked ? GS.primary : GS.mutedForeground)
                    .accessibilityHidden(true)
                label
            }
            .wsCard()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isPicked ? .isSelected : [])
        .sensoryFeedback(.selection, trigger: isPicked)
    }
}

/// What to do with the ticked tasks, by the thumb.
struct TaskPickBar: View {
    let model: TasksModel
    @Binding var picked: Set<String>?
    @State private var isChanging = false
    @Environment(\.dynamicTypeSize) private var typeSize

    /// Only what is on screen: a ticked task that a filter hides is left alone.
    private var rows: [TaskRow] { model.visible.filter { picked?.contains($0.id) == true } }

    var body: some View {
        let all = model.visible
        let rows = rows
        VStack(spacing: 0) {
            HStack {
                Button(rows.count == all.count && !all.isEmpty ? "Clear" : "Select all") {
                    picked = rows.count == all.count ? [] : Set(all.map(\.id))
                }
                Spacer()
                Text(typeSize.isAccessibilitySize ? "\(rows.count)" : isChanging ? "Changing…" : rows.isEmpty ? "Tap tasks" : "\(rows.count) selected")
                    .accessibilityLabel("\(rows.count) selected")
                    .foregroundStyle(GS.foreground)
                    .contentTransition(.numericText())
                Spacer()
                Button("Cancel") { picked = nil }
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primary)
            .buttonStyle(.gsTap(minWidth: GS.Size.control))
            HStack(spacing: GS.Space.s) {
                menu("Status", symbol: "circle.lefthalf.filled") {
                    ForEach(TaskItem.statusOrder, id: \.self) { status in
                        Button(TaskItem.statusLabel(status), systemImage: TaskItem.statusSymbol(status)) { change(.status(status)) }
                    }
                    if rows.allSatisfy(\.task.isPaused) { Button("Bring back", systemImage: "play.circle") { change(.bringBack) } }
                    Menu("Pause", systemImage: "pause.circle") {
                        ForEach(PutOff.allCases) { choice in Button(choice.title) { change(.pause(until: choice.day())) } }
                    }
                }
                menu("Assign", symbol: "person.crop.circle") {
                    Button("Me") { change(.assignee(agent: nil, userId: model.session.account.userId)) }
                    // An agent works for one company.
                    if let company = rows.first?.company, rows.allSatisfy({ $0.company.id == company.id }) {
                        ForEach(model.agents(for: company)) { agent in
                            Button(agent.name) { change(.assignee(agent: agent, userId: nil)) }
                        }
                    }
                    Button("Nobody") { change(.assignee(agent: nil, userId: nil)) }
                }
                NewDateMenu(about: rows.count == 1 ? rows[0].task.title : "\(rows.count) tasks", now: model.session.client.now(), soon: true, clear: { change(.due(nil)) }, move: { change(.due($0)) }) {
                    face("Due", symbol: "calendar")
                }
                .accessibilityLabel("Due date")
                .accessibilityInputLabels(["Due", "Due date"])
                menu("Priority", symbol: "exclamationmark.2") {
                    ForEach(TaskItem.priorityOrder, id: \.self) { priority in
                        Button(priority.capitalized, systemImage: TaskItem.prioritySymbol(priority)) { change(.priority(priority)) }
                    }
                }
            }
            .disabled(rows.isEmpty)
            .opacity(rows.isEmpty ? 0.5 : 1)
        }
        .disabled(isChanging)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, GS.Space.l)
        .padding(.vertical, GS.Space.s)
        .gsGlass(cornerRadius: 24)
        .padding(.horizontal, GS.Space.l)
        .padding(.bottom, GS.Space.s)
        .gsTransition(.move(edge: .bottom).combined(with: .opacity))
    }

    private func menu(_ title: String, symbol: String, @ViewBuilder items: () -> some View) -> some View {
        Menu(content: items) { face(title, symbol: symbol) }
            .accessibilityLabel(title)
    }

    private func face(_ title: String, symbol: String) -> some View {
        Group {
            // Four words do not fit side by side in the largest text.
            if typeSize.isAccessibilitySize { Image(systemName: symbol) } else { Label(title, systemImage: symbol).labelStyle(CompactLabelStyle()) }
        }
        .font(GS.font(.footnote, .semibold))
        .foregroundStyle(GS.foreground)
        .lineLimit(1)
        .minimumScaleFactor(0.8)
        .frame(maxWidth: .infinity, minHeight: GS.Size.control)
        .background(Capsule().fill(GS.muted))
    }

    private func change(_ change: TaskChange) {
        let rows = rows
        isChanging = true
        Task {
            await model.change(change, for: rows)
            isChanging = false
            picked = nil
        }
    }
}
