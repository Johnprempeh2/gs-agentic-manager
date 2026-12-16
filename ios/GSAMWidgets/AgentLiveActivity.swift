import ActivityKit
import SwiftUI
import WidgetKit

/// Agents at work, on the Lock Screen and in the Dynamic Island.
struct AgentLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentActivityAttributes.self) { context in
            LockScreenActivity(state: context.state)
                .padding(16)
                .activityBackgroundTint(Color(red: 0.07, green: 0.09, blue: 0.08).opacity(0.92))
                .activitySystemActionForegroundColor(W.lime)
                .widgetURL(URL(string: "gsam://today"))
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label("\(context.state.workers.count) working", systemImage: "sparkles")
                        .font(W.font(14))
                        .foregroundStyle(W.lime)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    if context.state.decisions > 0 {
                        Label("\(context.state.decisions)", systemImage: "checklist")
                            .font(W.font(14))
                            .foregroundStyle(.white)
                    }
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(context.state.workers, id: \.self) { WorkerLine(worker: $0) }
                    }
                    .padding(.top, 4)
                }
            } compactLeading: {
                Image(systemName: "sparkles").foregroundStyle(W.lime)
            } compactTrailing: {
                Text(context.state.decisions > 0 ? "\(context.state.decisions)" : "\(context.state.workers.count)")
                    .font(W.font(14))
                    .foregroundStyle(context.state.decisions > 0 ? W.lime : .white)
            } minimal: {
                Image(systemName: "sparkles").foregroundStyle(W.lime)
            }
            .widgetURL(URL(string: context.state.decisions > 0 ? "gsam://decisions" : "gsam://today"))
            .keylineTint(W.lime)
        }
    }
}

struct LockScreenActivity: View {
    let state: AgentActivityAttributes.ContentState

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                    .frame(height: 16).foregroundStyle(W.lime)
                Text("\(state.workers.count) agent\(state.workers.count == 1 ? "" : "s") at work")
                    .font(W.font(15))
                    .foregroundStyle(.white)
                Spacer()
                if state.decisions > 0 {
                    Text("\(state.decisions) need\(state.decisions == 1 ? "s" : "") you")
                        .font(W.font(12, "Montserrat-SemiBold"))
                        .foregroundStyle(.black)
                        .padding(.horizontal, 8).padding(.vertical, 3)
                        .background(Capsule().fill(W.lime))
                }
            }
            ForEach(state.workers, id: \.self) { WorkerLine(worker: $0) }
        }
    }
}

struct WorkerLine: View {
    let worker: AgentActivityAttributes.Worker

    var body: some View {
        HStack(spacing: 8) {
            Circle().fill(Color(red: 0.18, green: 0.83, blue: 0.75)).frame(width: 7, height: 7)
            Text(worker.name).font(W.font(13)).foregroundStyle(.white)
            Text(worker.task).font(W.font(13, "Montserrat-Medium")).foregroundStyle(.white.opacity(0.7)).lineLimit(1)
            Spacer(minLength: 4)
            Text(worker.since, style: .timer)
                .font(.system(size: 12, weight: .medium).monospacedDigit())
                .foregroundStyle(.white.opacity(0.6))
                .frame(maxWidth: 56, alignment: .trailing)
        }
        .accessibilityElement(children: .combine)
    }
}
