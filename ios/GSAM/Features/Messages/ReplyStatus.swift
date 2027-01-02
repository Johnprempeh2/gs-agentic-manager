import Observation
import SwiftUI

// Why an agent's reply is slow. Every chat message wakes its agent at once,
// but the server runs only a few agent runs at a time (a shared cap), so a
// message can wait in line. Read from `GET /api/issues/:chatId/live-runs`:
// the chat's queued and running runs, each with `createdAt` and, while it
// runs, the server's `currentStatusMessage` / `currentToolName`. The server
// gives no place in line, so none is shown.

/// What the chat's agent is doing about John's last message.
enum ReplyStatus: Equatable, Sendable {
    /// Nothing seen (no run, or an older server): today's typing dots.
    case unknown
    /// In line for a free slot since `since`.
    case queued(since: Date)
    /// The run has begun but has no step yet.
    case starting
    /// The run's latest step.
    case working(String)

    /// A running run wins over a queued one; no run is `unknown`.
    static func from(_ runs: [WatchedRun]) -> ReplyStatus {
        if let running = runs.first(where: { $0.run.status == "running" }) {
            let step = running.statusMessage ?? running.toolName.map { ToolWords($0).doing }
            guard let step = step.map(RunWatch.firstLine)?.trimmingCharacters(in: .whitespaces), !step.isEmpty else { return .starting }
            return .working(step)
        }
        if let queued = runs.filter({ ["queued", "scheduled_retry"].contains($0.run.status) }).min(by: { $0.run.createdAt < $1.run.createdAt }) {
            return .queued(since: queued.run.createdAt)
        }
        return .unknown
    }

    /// The line under John's message; nil keeps the typing dots.
    func label(now: Date = Date()) -> String? {
        switch self {
        case .unknown: nil
        case let .queued(since): "Waiting for a free slot · \(Self.waited(now.timeIntervalSince(since)))"
        case .starting: "Starting…"
        case let .working(step): step
        }
    }

    /// What VoiceOver says, once per change: no ticking minutes.
    var announcement: String? {
        switch self {
        case .unknown: nil
        case .queued: "Waiting for a free slot"
        case .starting: "Starting"
        case let .working(step): step
        }
    }

    /// The kind, so a new step or minute does not count as a new status for VoiceOver.
    var kind: Int {
        switch self {
        case .unknown: 0
        case .queued: 1
        case .starting: 2
        case .working: 3
        }
    }

    static func waited(_ seconds: TimeInterval) -> String {
        if seconds < 60 { return "just now" }
        let minutes = Int(seconds / 60)
        return minutes < 60 ? "\(minutes) min" : "\(minutes / 60) h"
    }

    /// "Ask Everest instead": after two minutes in line or with no sign of a
    /// reply; never while it works, nor in the lead's own chat.
    static let leadAfter: TimeInterval = 120

    static func offersLead(_ status: ReplyStatus, waited: TimeInterval, isLeadChat: Bool) -> Bool {
        guard !isLeadChat, waited >= leadAfter else { return false }
        switch status {
        case .queued, .unknown: return true
        case .starting, .working: return false
        }
    }

    /// Every 5 s for the first minute after John's message, then every 15 s.
    static func pollInterval(waited: TimeInterval) -> Duration {
        waited < 60 ? .seconds(5) : .seconds(15)
    }

    /// John's message awaiting a reply in an agent chat: the last one, sent.
    static func awaiting(_ messages: [ChatModel.Message], conversation: Conversation) -> ChatModel.Message? {
        guard conversation.kind == .agent, !conversation.id.hasPrefix("task:"),
              let last = messages.last, last.fromMe, last.status == .sent else { return nil }
        return last
    }
}

extension GSAMClient {
    /// The chat's queued and running runs, newest first.
    func chatLiveRuns(issueId: String) async throws -> [WatchedRun] {
        try await send("GET", "/api/issues/\(issueId)/live-runs")
    }
}

/// Polls the chat's runs while a reply is pending and the chat is on screen.
@MainActor
@Observable
final class ReplyStatusModel {
    private(set) var status: ReplyStatus = .unknown

    /// One read; a failure (an older server, no connection) says nothing.
    func refresh(client: GSAMClient, issueId: String) async {
        guard let runs = try? await client.chatLiveRuns(issueId: issueId) else { return status = .unknown }
        status = ReplyStatus.from(runs)
    }

    /// Reads until cancelled (the chat closes) or `isPending` turns false (the reply came).
    func watch(
        client: GSAMClient,
        issueId: String,
        sentAt: Date,
        now: @escaping () -> Date = Date.init,
        sleep: @escaping (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        isPending: @escaping () -> Bool
    ) async {
        defer { status = .unknown }
        while !Task.isCancelled, isPending() {
            await refresh(client: client, issueId: issueId)
            do { try await sleep(ReplyStatus.pollInterval(waited: now().timeIntervalSince(sentAt))) } catch { return }
        }
    }
}

/// The status line where the reply will appear, and "Ask <lead> instead".
struct ReplyStatusRow: View {
    let status: ReplyStatus
    let sentAt: Date
    /// The lead's name when it can be offered; nil in the lead's own chat.
    let leadName: String?
    let onAskLead: () -> Void
    @State private var showsInfo = false

    var body: some View {
        // A quiet tick: the minutes and the 2-minute button, not an animation.
        TimelineView(.periodic(from: .now, by: 15)) { context in
            let label = status.label(now: context.date)
            let offersLead = leadName != nil && ReplyStatus.offersLead(status, waited: context.date.timeIntervalSince(sentAt), isLeadChat: false)
            if label != nil || offersLead {
                VStack(alignment: .leading, spacing: 8) {
                    if let label { statusLine(label) }
                    if offersLead, let leadName {
                        Button("Ask \(leadName) instead", systemImage: "arrow.uturn.right", action: onAskLead)
                            .font(GS.font(.footnote, .semibold))
                            .buttonStyle(.bordered)
                            .tint(GS.primary)
                            .accessibilityHint("Opens \(leadName)'s chat with your message ready to send")
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, ChatLayout.gapAbove(startsRun: true, startsDay: false) / 2)
                .transition(.opacity)
            }
        }
    }

    private func statusLine(_ label: String) -> some View {
        HStack(spacing: 2) {
            HStack(spacing: 8) {
                if case .queued = status {
                    Image(systemName: "hourglass")
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                } else {
                    TypingDots()
                }
                Text(label)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(2)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .frame(minHeight: 32)
            .background(Capsule().fill(GS.muted))
            .accessibilityElement(children: .combine)
            if case .queued = status { infoButton }
        }
    }

    private var infoButton: some View {
        Button { showsInfo = true } label: {
            Image(systemName: "info.circle")
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Why the wait")
        .popover(isPresented: $showsInfo) {
            Text("Your agents share a limit on how many can work at once. This message is in line and will be answered when a slot frees up.")
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.foreground)
                .fixedSize(horizontal: false, vertical: true)
                .padding()
                .frame(idealWidth: 300)
                .presentationCompactAdaptation(.popover)
        }
    }
}
