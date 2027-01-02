import ActivityKit
import SwiftUI
import WidgetKit

/// Agents at work, on the Lock Screen and in the Dynamic Island.
struct AgentLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentActivityAttributes.self) { context in
            let _ = ThemeChoice.readShared()
            LockScreenActivity(state: context.state, isStale: context.isStale)
                .padding(16)
                .activityBackgroundTint(Color(red: 0.07, green: 0.09, blue: 0.08).opacity(0.92))
                .activitySystemActionForegroundColor(W.night)
                .widgetURL(DeepLink.today.url)
        } dynamicIsland: { context in
            ThemeChoice.readShared()
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    ActivityHeadline(state: state, short: true).padding(.leading, 4)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    NeedsYouBadge(count: state.decisions).padding(.trailing, 4)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        if let plan = state.plan { PlanLine(plan: plan) }
                        ForEach(state.workers, id: \.id) { WorkerLine(worker: $0) }
                        if context.isStale { UpdatedLine(date: state.updatedAt) }
                    }
                    .padding(.top, 4)
                }
            } compactLeading: {
                if let face = ActivityFace(WorkerFaces.lead) {
                    face.frame(width: 22, height: 22)
                } else if let lead = state.lead {
                    Text(lead).font(W.font(13)).foregroundStyle(W.night)
                } else {
                    Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                        .frame(height: 14).foregroundStyle(W.night)
                }
            } compactTrailing: {
                HStack(spacing: 4) {
                    PulseDot(working: state.working > 0)
                    Text("\(state.working)").font(W.font(14)).foregroundStyle(.white)
                }
            } minimal: {
                Text("\(state.working)").font(W.font(14)).foregroundStyle(W.night)
            }
            .widgetURL(state.decisions > 0 ? AgentActivityAttributes.decisionsLink : DeepLink.today.url)
            .keylineTint(W.night)
        }
    }
}

struct LockScreenActivity: View {
    let state: AgentActivityAttributes.ContentState
    var isStale = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(height: 16).foregroundStyle(W.night)
                ActivityHeadline(state: state)
                Spacer(minLength: 4)
                NeedsYouBadge(count: state.decisions)
            }
            if let plan = state.plan { PlanLine(plan: plan) }
            ForEach(state.workers, id: \.id) { WorkerLine(worker: $0) }
            if state.working > state.workers.count {
                Text("+\(state.working - state.workers.count) more")
                    .font(W.font(12, "Montserrat-Medium")).foregroundStyle(.white.opacity(0.6))
            }
            if isStale { UpdatedLine(date: state.updatedAt) }
        }
    }
}

struct ActivityHeadline: View {
    let state: AgentActivityAttributes.ContentState
    /// The expanded island's narrow corner: "4 at work".
    var short = false

    var body: some View {
        Text(state.isDone ? "All done" : state.working == 0 ? "Nobody working"
             : short ? "\(state.working) at work" : "\(state.working) agent\(state.working == 1 ? "" : "s") at work")
            .font(W.font(15))
            .foregroundStyle(.white)
            .lineLimit(1)
    }
}

/// "2 need you" in a lime capsule, opening Decisions.
struct NeedsYouBadge: View {
    let count: Int

    var body: some View {
        if count > 0 {
            Link(destination: AgentActivityAttributes.decisionsLink) {
                Text("\(count) need\(count == 1 ? "s" : "") you")
                    .font(W.font(12, "Montserrat-SemiBold"))
                    .foregroundStyle(.black)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(Capsule().fill(W.night))
            }
        }
    }
}

/// The followed plan and how far it is; opens its session.
struct PlanLine: View {
    let plan: AgentActivityAttributes.Plan

    var body: some View {
        Link(destination: plan.link) {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                    Text(plan.title).font(W.font(13)).foregroundStyle(.white).lineLimit(1)
                    Spacer(minLength: 4)
                    Text(plan.count).font(W.font(12, "Montserrat-SemiBold")).monospacedDigit()
                        .foregroundStyle(W.night).lineLimit(1).fixedSize()
                }
                ProgressView(value: Double(plan.done), total: Double(max(plan.total, 1)))
                    .progressViewStyle(.linear).tint(W.night)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(plan.title), \(plan.count)")
    }
}

/// A picture the app left for the activity; nil when there is none.
struct ActivityFace: View {
    private let image: UIImage

    init?(_ id: String) {
        guard let image = WorkerFaces.read()[id].flatMap(UIImage.init) else { return nil }
        self.image = image
    }

    var body: some View {
        Image(uiImage: image).resizable().scaledToFit()
    }
}

/// Its picture or initial, name, task and a live timer; opens the agent's chat.
struct WorkerLine: View {
    let worker: AgentActivityAttributes.Worker

    var body: some View {
        Link(destination: worker.link) {
            HStack(spacing: 8) {
                if let face = ActivityFace(worker.id) {
                    face.frame(width: 26, height: 26).accessibilityHidden(true)
                } else {
                    Text(worker.initial)
                        .font(W.font(11))
                        .foregroundStyle(Color(hex: worker.ink))
                        .frame(width: 22, height: 22)
                        .background(Circle().fill(Color(hex: worker.fill)))
                }
                Text(worker.name).font(W.font(13)).foregroundStyle(.white).lineLimit(1).layoutPriority(1)
                Text(worker.task).font(W.font(13, "Montserrat-Medium")).foregroundStyle(.white.opacity(0.7))
                    .lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 4)
                Text(timerInterval: worker.since...Date.distantFuture, countsDown: false)
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(.white.opacity(0.6))
                    .multilineTextAlignment(.trailing)
                    .frame(maxWidth: 56, alignment: .trailing)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct UpdatedLine: View {
    let date: Date

    var body: some View {
        Text("Updated \(date.formatted(date: .omitted, time: .shortened))")
            .font(W.font(11, "Montserrat-Medium"))
            .foregroundStyle(.white.opacity(0.5))
    }
}

/// The live dot beside the count; still under Reduce Motion.
struct PulseDot: View {
    let working: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let dot = Image(systemName: "circle.fill").font(.system(size: 6)).foregroundStyle(working ? W.night : .white.opacity(0.4))
        if working, !reduceMotion {
            dot.symbolEffect(.pulse, options: .repeating)
        } else {
            dot
        }
    }
}

private extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}
