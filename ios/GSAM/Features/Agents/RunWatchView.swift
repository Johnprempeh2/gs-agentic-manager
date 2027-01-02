import SwiftUI

/// Pushes "Watch it work" for an agent, from stacks that open it by value (Team live).
struct RunWatchRoute: Hashable {
    let row: AgentRow
}

/// "Watch it work": an agent's current run as a live timeline, newest at the
/// bottom. Read-only, apart from Stop. Polls every 2 seconds while visible.
struct RunWatchView: View {
    let row: AgentRow
    let messages: ConversationsModel
    @State private var model: RunWatchModel
    @State private var follow = FollowState()
    @State private var position = ScrollPosition(edge: .bottom)
    @State private var userScrolling = false
    @State private var shownCount = 0
    @State private var confirmingStop = false
    @Environment(\.scenePhase) private var scenePhase

    init(row: AgentRow, messages: ConversationsModel, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.row = row
        self.messages = messages
        _model = State(initialValue: RunWatchModel(client: session.client, companyId: row.company.id, agentId: row.id, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                RunWatchHeader(row: row, run: model.run, task: task)
                    .padding(.bottom, 8)
                content
                Color.clear.frame(height: 1).id("bottom")
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
        .scrollPosition($position)
        .defaultScrollAnchor(.bottom)
        .gsReadableWidth()
        // A short run sits under the header, not at the foot of the screen.
        .defaultScrollAnchor(.top, for: .alignment)
        // An opened step grows downwards, from where it was tapped.
        .defaultScrollAnchor(follow.following ? .bottom : .top, for: .sizeChanges)
        .gsScrollEdgeFade()
        .onScrollPhaseChange { _, phase in
            userScrolling = phase == .interacting || phase == .decelerating
        }
        .onScrollGeometryChange(for: CGFloat.self) { geo in
            geo.contentSize.height - geo.visibleRect.maxY
        } action: { _, distance in
            follow.scrolled(distanceFromBottom: distance, byUser: userScrolling)
        }
        .onChange(of: model.timeline.revision) {
            let count = model.timeline.items.count
            if follow.received(max(0, count - shownCount)) {
                withAnimation(.smooth(duration: 0.35)) { position.scrollTo(edge: .bottom) }
            }
            shownCount = count
        }
        .overlay(alignment: .bottom) {
            if !follow.following {
                Button {
                    follow.jumpToLatest()
                    withAnimation(.smooth) { position.scrollTo(edge: .bottom) }
                } label: {
                    Label(follow.unseen > 0 ? "\(follow.unseen) new · Jump to latest" : "Jump to latest", systemImage: "arrow.down")
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.foreground)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 40)
                        .gsGlass(cornerRadius: 20, interactive: true)
                }
                .buttonStyle(.plain)
                .padding(.bottom, 10)
                .gsTransition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.smooth(duration: 0.3), value: follow.following)
        .gsBottomBar { footer }
        .gsTopGlow(height: 400)
        .navigationTitle("Watch it work")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        // Polls only while this screen is on show and the app is in front.
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            await model.watch()
        }
        .sensoryFeedback(.success, trigger: model.run?.run.status) { old, new in
            old == "running" && new == "succeeded"
        }
        .alert("Not stopped", isPresented: Binding(get: { model.stopError != nil }, set: { if !$0 { model.stopError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.stopError ?? "")
        }
    }

    /// The task the run is on: the run's own task when the row holds it, else what the agent is on.
    private var task: TaskRow? {
        if let id = model.run?.run.issueId, let match = row.tasks.first(where: { $0.id == id }) { return match }
        return model.run == nil || model.isLive ? row.current : nil
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            HStack(spacing: 10) {
                ProgressView()
                Text("Joining \(row.agent.name)'s run…")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
        case .noRun:
            GSEmptyState(title: "Nothing to watch yet", symbol: "moon.zzz", message: "\(row.agent.name) has not run yet. Its next run shows here.")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 40)
        case let .failed(message):
            GSEmptyState(title: "Could not load the run", symbol: "wifi.exclamationmark", message: message) {
                TryAgainButton { await model.retry() }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
        case .watching:
            if model.timeline.items.isEmpty, model.isLive {
                Text(model.run?.statusMessage ?? "Starting up. Steps show here as they happen.")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            }
            ForEach(model.timeline.items) { item in
                RunItemView(item: item) { follow.openedStep() }
                    .gsTransition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .opacity))
            }
            if let run = model.run {
                if run.isLive {
                    WorkingIndicator(text: run.statusMessage ?? run.toolName.map { ToolWords($0).doing } ?? "Working")
                } else {
                    FinishedBanner(run: run.run, agent: row.agent)
                    StepTallyCard(kinds: StepTally.of(model.timeline.items))
                }
            }
        }
    }

    private var footer: some View {
        GSAdaptiveStack(spacing: 10) {
            NavigationLink(value: messages.conversation(for: row.agent, in: row.company)) {
                // At the largest text the name does not fit; the page already shows whose it is.
                ViewThatFits(in: .horizontal) {
                    Label("Message \(row.agent.name)", systemImage: "bubble.left.fill")
                    Label("Message", systemImage: "bubble.left.fill")
                        .accessibilityLabel("Message \(row.agent.name)")
                }
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .accessibilityHint("Opens your chat with \(row.agent.name)")
            if model.isLive, model.phase == .watching {
                Button {
                    confirmingStop = true
                } label: {
                    Group {
                        if model.stopping { ProgressView() } else { Label("Stop", systemImage: "stop.fill") }
                    }
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(GS.destructive)
                    .padding(.horizontal, 16)
                    .frame(minHeight: 44)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.destructive.opacity(0.5)))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.stopping)
                .accessibilityLabel("Stop run")
                // The website's wording for the same action (AgentDetail.tsx).
                .confirmationDialog("Stop this piece of work?", isPresented: $confirmingStop, titleVisibility: .visible) {
                    Button("Stop work", role: .destructive) { Task { await model.stop() } }
                    Button("Keep working", role: .cancel) {}
                } message: {
                    Text("The agent stops straight away. Anything it has not saved yet will be lost.")
                }
            }
        }
        .padding(10)
        .gsGlass(cornerRadius: 22)
        // Lines up with the timeline's readable column on a wide screen.
        .frame(maxWidth: Adaptive.readableWidth)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 12)
        .padding(.bottom, 6)
    }
}

// MARK: - Header

private struct RunWatchHeader: View {
    let row: AgentRow
    let run: WatchedRun?
    let task: TaskRow?
    @Environment(\.dynamicTypeSize.isAccessibilitySize) private var large

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 14) {
                Avatar(name: row.agent.name, imagePath: row.agent.picture(run?.run.status ?? row.agent.status), size: 60, live: run?.isLive ?? row.agent.isWorking)
                    .shadow(color: GS.primary.opacity(0.25), radius: 16, y: 6)
                VStack(alignment: .leading, spacing: 5) {
                    Text(row.agent.name)
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                    GSAdaptiveStack(spacing: 8) {
                        statusPill
                        if let started = run?.run.startedAt {
                            TimelineView(.periodic(from: .now, by: 1)) { context in
                                let end = run?.run.finishedAt ?? (run?.isLive == true ? context.date : started)
                                Label(RunWatch.duration(end.timeIntervalSince(started)), systemImage: "timer")
                                    .font(GS.font(.footnote, .medium))
                                    .monospacedDigit()
                                    .foregroundStyle(GS.mutedForeground)
                                    .contentTransition(.numericText())
                                    // The label alone hid the time; it goes in the value.
                                    .accessibilityLabel("Elapsed")
                                    .accessibilityValue(Spoken.clock(end.timeIntervalSince(started)))
                            }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            if let task {
                NavigationLink(value: task) {
                    GSAdaptiveStack(spacing: 10) {
                        Image(systemName: "square.stack.3d.up.fill")
                            .font(.footnote.weight(.bold))
                            .foregroundStyle(GS.primary)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            if let identifier = task.task.identifier {
                                Text(identifier)
                                    .font(GS.font(.caption, .bold))
                                    .foregroundStyle(GS.mutedForeground)
                            }
                            Text(task.task.listTitle)
                                .font(GS.font(.subheadline, .semibold))
                                .foregroundStyle(GS.foreground)
                                .gsLineLimit(2)
                                .multilineTextAlignment(.leading)
                        }
                        if !large {
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.right")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(GS.mutedForeground)
                                .accessibilityHidden(true)
                        }
                    }
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.muted.opacity(0.55)))
                    .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Task: \(task.task.title)")
                .accessibilityHint("Opens the task")
            }
        }
        .padding(16)
        .gsGlass(cornerRadius: 26)
    }

    private var statusPill: some View {
        let live = run?.isLive ?? true
        let text = run.map { $0.isLive ? ($0.run.status == "running" ? "Working" : "Starting") : $0.run.outcome } ?? "Working"
        let tint = live ? GS.live : run?.run.status == "succeeded" ? GS.primary : GS.destructive
        return HStack(spacing: 5) {
            Circle().fill(tint).frame(width: 7, height: 7)
                .shadow(color: tint, radius: live ? 4 : 0)
            Text(text).lineLimit(1).minimumScaleFactor(0.7)
        }
        .font(GS.font(.caption, .bold))
        .foregroundStyle(live ? GS.live : GS.foreground)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        .background(Capsule().fill(tint.opacity(0.14)))
        .animation(.smooth, value: text)
    }
}

// MARK: - Rows

private struct RunItemView: View {
    let item: RunItem
    let opened: () -> Void

    var body: some View {
        switch item.kind {
        case let .text(text): AssistantTextRow(text: text)
        case let .tool(tool): ToolRow(tool: tool, opened: opened)
        case let .error(message): ErrorRow(message: message)
        case let .status(text): StatusRow(text: text, at: item.at)
        case let .other(type, message): OtherRow(type: type, message: message)
        }
    }
}

private struct AssistantTextRow: View {
    let text: String
    @State private var expanded = false

    var body: some View {
        let long = RunWatch.needsCollapse(text)
        VStack(alignment: .leading, spacing: 8) {
            Text(markdown)
                .font(GS.font(.body))
                .foregroundStyle(GS.foreground)
                .lineLimit(long && !expanded ? 6 : nil)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
            if long {
                Button(expanded ? "Show less" : "Show more") {
                    withAnimation(.smooth) { expanded.toggle() }
                }
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
    }

    private var markdown: AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}

private struct ToolRow: View {
    let tool: RunItem.Tool
    let opened: () -> Void
    @State private var expanded = false

    var body: some View {
        let summary = RunWatch.toolSummary(name: tool.name, input: tool.input), words = ToolWords(tool.name)
        let title = tool.failed ? "\(words.doing) failed" : tool.done ? words.did : words.doing
        VStack(alignment: .leading, spacing: 10) {
            Button {
                if !expanded { opened() }
                withAnimation(.smooth(duration: 0.25)) { expanded.toggle() }
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: RunWatch.symbol(for: tool.name))
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(tool.failed ? GS.destructive : GS.primary)
                        .frame(width: 30, height: 30)
                        .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill((tool.failed ? GS.destructive : GS.primary).opacity(0.12)))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(title)
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                            .multilineTextAlignment(.leading)
                        if let summary {
                            Text(summary)
                                .font(.system(.caption, design: .monospaced))
                                .foregroundStyle(GS.mutedForeground)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                    }
                    Spacer(minLength: 4)
                    state
                    Image(systemName: "chevron.down")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(GS.mutedForeground)
                        .rotationEffect(.degrees(expanded ? 180 : 0))
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(title)\(summary.map { ", \($0)" } ?? "")")
            .accessibilityHint(expanded ? "Hides the details" : "Shows the input and output")
            if expanded {
                // For those who know the tools by their own names.
                detail("Tool", tool.name)
                if let input = tool.input { detail("Input", input.string ?? input.compactJSON) }
                if let output = tool.output, !output.isEmpty { detail("Output", output) }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.card.opacity(0.7)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(tool.failed ? GS.destructive.opacity(0.4) : GS.border))
    }

    @ViewBuilder
    private var state: some View {
        if tool.failed {
            Image(systemName: "xmark.circle.fill").foregroundStyle(GS.destructive).accessibilityHidden(true)
        } else if tool.done {
            Image(systemName: "checkmark.circle.fill").foregroundStyle(GS.primary.opacity(0.8)).accessibilityHidden(true)
        } else {
            ProgressView().controlSize(.small)
        }
    }

    private func detail(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title.uppercased())
                .font(GS.font(.caption2, .bold))
                .foregroundStyle(GS.mutedForeground)
            ScrollView(.horizontal, showsIndicators: false) {
                Text(RunWatch.truncated(text))
                    .font(.system(.caption, design: .monospaced))
                    .foregroundStyle(GS.foreground)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: true, vertical: false)
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(GS.muted.opacity(0.6)))
        }
    }
}

private struct ErrorRow: View {
    let message: String

    var body: some View {
        Label {
            Text(message)
                .font(GS.font(.subheadline, .medium))
                .foregroundStyle(GS.destructive)
                .frame(maxWidth: .infinity, alignment: .leading)
        } icon: {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(GS.destructive)
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.destructive.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.destructive.opacity(0.35)))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Error: \(message)")
    }
}

private struct StatusRow: View {
    let text: String
    let at: Date

    var body: some View {
        GSAdaptiveStack(vertical: .center, spacing: 8) {
            Text(text)
                .font(GS.font(.caption, .semibold))
                .foregroundStyle(GS.mutedForeground)
                .multilineTextAlignment(.center)
                .layoutPriority(1)
            Text(at, format: .dateTime.hour().minute())
                .font(GS.font(.caption2))
                .foregroundStyle(GS.mutedForeground.opacity(0.8))
                // Beside a long line it was squeezed to one digit a row.
                .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(CardGround(shape: RoundedRectangle(cornerRadius: 16, style: .continuous)))
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .combine)
    }
}

private struct OtherRow: View {
    let type: String
    let message: String?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "circle.dotted")
                .font(.caption.weight(.bold))
                .foregroundStyle(GS.mutedForeground)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(type)
                    .font(.system(.caption, design: .monospaced).weight(.semibold))
                    .foregroundStyle(GS.mutedForeground)
                if let message {
                    Text(message)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(3)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CardGround(shape: RoundedRectangle(cornerRadius: 16, style: .continuous)))
        .accessibilityElement(children: .combine)
    }
}

/// Three soft dots and what the agent is doing now, while the run goes on.
private struct WorkingIndicator: View {
    let text: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 10) {
            MotionTimeline(fps: 15) { date in
                let t = date.timeIntervalSinceReferenceDate
                HStack(spacing: 4) {
                    ForEach(0 ..< 3) { index in
                        Circle()
                            .fill(GS.live)
                            .frame(width: 6, height: 6)
                            .opacity(reduceMotion ? 0.8 : 0.35 + 0.65 * max(0, sin(t * 4 - Double(index) * 0.7)))
                    }
                }
            }
            .accessibilityHidden(true)
            Text(text)
                .font(GS.font(.footnote, .medium))
                .foregroundStyle(GS.foreground)
                .lineLimit(2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(CardGround(shape: RoundedRectangle(cornerRadius: 18, style: .continuous)))
        .accessibilityElement(children: .combine)
    }
}

/// "Finished · 4m 12s", with the outcome, and the agent's face to match.
/// What a finished run adds up to. One step alone is on the page already.
private struct StepTallyCard: View {
    let kinds: [StepTally]
    @State private var all = false
    @ScaledMetric(relativeTo: .footnote) private var icon = 20
    private static let first = 5

    var body: some View {
        let steps = kinds.reduce(0) { $0 + $1.times }
        if steps > 1 {
            // One more row takes no more room than a button for it.
            let shown = all || kinds.count <= Self.first + 1 ? kinds : Array(kinds.prefix(Self.first))
            VStack(alignment: .leading, spacing: 12) {
                Text("What it did · \(steps) steps")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                ForEach(shown) { kind in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: kind.symbol)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(GS.primary)
                            .frame(width: icon)
                        GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: 4) {
                            Text(kind.did)
                                .foregroundStyle(GS.foreground)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            HStack(spacing: 10) {
                                if kind.failed > 0 { Text("\(kind.failed) failed").foregroundStyle(GS.destructive) }
                                if kind.times > 1 { Text("\(kind.times)×").foregroundStyle(GS.mutedForeground) }
                            }
                        }
                    }
                    .font(GS.font(.footnote, .medium))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(kind.did), \(kind.times == 1 ? "once" : "\(kind.times) times")\(kind.failed > 0 ? ", \(kind.failed) failed" : "")")
                }
                if shown.count < kinds.count {
                    Button("Show \(kinds.count - shown.count) more") { withAnimation(.smooth) { all = true } }
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.primary)
                        .buttonStyle(.plain)
                }
            }
            .padding(14)
            .background(CardGround(shape: RoundedRectangle(cornerRadius: 18, style: .continuous)))
        }
    }
}

private struct FinishedBanner: View {
    let run: AgentRun
    let agent: Agent
    @Environment(\.dynamicTypeSize.isAccessibilitySize) private var large

    var body: some View {
        let good = run.status == "succeeded"
        let tint = good ? GS.primary : GS.destructive
        HStack(spacing: 12) {
            // The page follows the log down, so the face at the top is out of sight by now.
            Avatar(name: agent.name, imagePath: agent.picture(run.status), size: 48)
                .overlay(alignment: .bottomTrailing) {
                    Image(systemName: run.outcomeSymbol)
                        .font(.system(size: 9, weight: .heavy))
                        .foregroundStyle(good ? GS.primaryForeground : .white)
                        .frame(width: 20, height: 20)
                        .background(Circle().fill(tint))
                }
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(GS.font(.headline, .bold))
                    .foregroundStyle(GS.foreground)
                // Plain words where there are any, as on the agent's page.
                if let why = run.reason ?? run.error, !good {
                    Text(why)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(large ? nil : 3)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(14)
        .gsGlass(cornerRadius: 20, tint: tint.opacity(0.12))
        .padding(.top, 6)
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        guard let started = run.startedAt else { return run.outcome }
        return "\(run.outcome) · \(RunWatch.duration((run.finishedAt ?? .now).timeIntervalSince(started)))"
    }
}
