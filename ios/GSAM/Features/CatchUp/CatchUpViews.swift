import SwiftUI

extension View {
    /// Catch me up for a chat: the sparkles button, and the summary pinned on top.
    func chatCatchUp(_ chat: ChatModel) -> some View {
        modifier(ChatCatchUp(chat: chat))
    }
}

/// Opens with the summary when more than about 15 messages came in since
/// John last read the chat; the sparkles button asks for one any time.
struct ChatCatchUp: ViewModifier {
    let chat: ChatModel
    @State private var catchUp = CatchUpModel<ChatSummary>()
    @State private var summariser = CatchUp.summariser
    /// Bumped to (re)start a summary; the task stops when the chat closes.
    @State private var runs = 0

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                ChatCatchUpCard(phase: catchUp.phase, onDismiss: catchUp.dismiss)
            }
            .toolbar {
                if CatchUp.offers(available: summariser != nil, count: chat.messages.count) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { runs += 1 } label: {
                            Label("Catch me up", systemImage: "sparkles")
                        }
                        .disabled(catchUp.isBusy)
                        .accessibilityHint("Summarises this chat on your \(UIDevice.current.model)")
                    }
                }
            }
            .onChange(of: chat.isLoading) { _, loading in
                guard !loading, runs == 0,
                      CatchUp.autoSummarises(unreadCount: chat.conversation.unreadCount, available: summariser != nil) else { return }
                runs += 1
            }
            .task(id: runs) {
                guard runs > 0, let summariser else { return }
                let lines = chat.messages.map {
                    CatchUp.Line(author: $0.fromMe ? "You" : $0.author ?? "Them", date: $0.createdAt, body: $0.body)
                }
                await catchUp.run(summariser.chat(CatchUp.chatInput(lines, wordCap: summariser.wordCap)))
            }
    }
}

/// The glass card at the top of the chat, filling in as the model writes.
struct ChatCatchUpCard: View {
    let phase: CatchUpModel<ChatSummary>.Phase
    let onDismiss: () -> Void
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            switch phase {
            case let .working(summary):
                card(summary, done: false)
            case let .ready(summary):
                card(summary, done: true)
            case let .failed(message):
                CatchUpQuietFailure(message: message, onDone: onDismiss)
                    .padding(.top, 6)
            case .idle, .dismissed:
                EmptyView()
            }
        }
        .animation(reduceMotion ? nil : .snappy, value: phase)
    }

    private func card(_ summary: ChatSummary?, done: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Label("Catch me up", systemImage: "sparkles")
                    .font(GS.font(.subheadline, .bold))
                    .foregroundStyle(GS.primary)
                Spacer()
                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(GS.font(.footnote, .bold))
                        .foregroundStyle(GS.mutedForeground)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss summary")
                .padding(-12)
            }
            let bullets = summary.map(CatchUp.bullets) ?? []
            if bullets.isEmpty {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Reading the chat…")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            ForEach(Array(bullets.enumerated()), id: \.offset) { _, bullet in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: bullet.kind.symbol)
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(bullet.kind == .waitingOnYou ? GS.primary : GS.live)
                        .frame(width: 18)
                        .accessibilityLabel(bullet.kind.rawValue)
                    Text(bullet.text)
                        .font(GS.font(.subheadline, bullet.kind == .waitingOnYou ? .semibold : .regular))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                        .contentTransition(reduceMotion ? .identity : .opacity)
                }
                .accessibilityElement(children: .combine)
                .transition(reduceMotion ? .identity : .opacity.combined(with: .move(edge: .top)))
            }
            Text(done ? "Summarised on your \(UIDevice.current.model)" : "Summarising on your \(UIDevice.current.model)…")
                .font(GS.font(.caption2))
                .foregroundStyle(GS.mutedForeground)
        }
        .padding(14)
        .gsGlass(cornerRadius: 20)
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Catch me up")
    }
}

/// "Couldn't summarise this one", small, then gone.
struct CatchUpQuietFailure: View {
    let message: String
    let onDone: () -> Void

    var body: some View {
        Text(message)
            .font(GS.font(.caption))
            .foregroundStyle(GS.mutedForeground)
            .frame(maxWidth: .infinity)
            .task {
                try? await Task.sleep(for: .seconds(4))
                guard !Task.isCancelled else { return }
                onDone()
            }
    }
}

/// Catch me up at the top of the Inbox: one paragraph over the unread items,
/// and the three to look at first, each opening its task.
struct InboxCatchUp: View {
    let rows: [TaskRow]
    @State private var catchUp = CatchUpModel<InboxSummary>()
    @State private var summariser = CatchUp.summariser
    @State private var runs = 0
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if summariser != nil, CatchUp.offers(available: true, count: rows.count) || catchUp.phase != .idle {
            Section {
                content
                    .listRowSeparator(.hidden)
                    .listRowBackground(GS.background)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            }
            .animation(reduceMotion ? nil : .snappy, value: catchUp.phase)
            .task(id: runs) {
                guard runs > 0, let summariser else { return }
                await catchUp.run(summariser.inbox(CatchUp.inboxInput(Self.items(rows), wordCap: summariser.wordCap)))
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        switch catchUp.phase {
        case .idle, .dismissed, .failed:
            Button { runs += 1 } label: {
                Label("Catch me up", systemImage: "sparkles")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .padding(.horizontal, 16)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .gsGlass(cornerRadius: 22, interactive: true)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Summarises your unread items on your \(UIDevice.current.model)")
            if case let .failed(message) = catchUp.phase {
                CatchUpQuietFailure(message: message, onDone: catchUp.dismiss)
            }
        case let .working(summary):
            summaryRows(summary, done: false)
        case let .ready(summary):
            summaryRows(summary, done: true)
        }
    }

    @ViewBuilder
    private func summaryRows(_ summary: InboxSummary?, done: Bool) -> some View {
        HStack(alignment: .top) {
            if let paragraph = summary?.paragraph, !paragraph.isEmpty {
                Text(paragraph)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .contentTransition(reduceMotion ? .identity : .opacity)
            } else {
                ProgressView()
                Text("Reading your inbox…").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            Spacer(minLength: 0)
            Button(action: catchUp.dismiss) {
                Image(systemName: "xmark")
                    .font(GS.font(.footnote, .bold))
                    .foregroundStyle(GS.mutedForeground)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Dismiss summary")
        }
        ForEach(CatchUp.topItems(summary?.top ?? [], from: Array(rows.prefix(CatchUp.maxItems)))) { row in
            NavigationLink(value: row) {
                Label {
                    Text(row.task.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).lineLimit(2)
                } icon: {
                    Image(systemName: "arrow.forward.circle").foregroundStyle(GS.primary)
                }
            }
            .accessibilityHint("Opens this task")
        }
        Text(done ? "Summarised on your \(UIDevice.current.model)" : "Summarising on your \(UIDevice.current.model)…")
            .font(GS.font(.caption2))
            .foregroundStyle(GS.mutedForeground)
    }

    static func items(_ rows: [TaskRow]) -> [CatchUp.Item] {
        rows.map {
            CatchUp.Item(title: $0.task.title, status: $0.task.status.replacingOccurrences(of: "_", with: " "), who: $0.assigneeName, detail: $0.task.description)
        }
    }
}
