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
    @State private var height: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                // At most part of the chat: at the largest text sizes it covered all of it, and its close button.
                GSMaxHeight(limit: max(height * 0.6, 240)) {
                    ChatCatchUpCard(phase: catchUp.phase, onDismiss: catchUp.dismiss)
                }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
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
    @ScaledMetric(relativeTo: .footnote) private var icon: CGFloat = 18

    var body: some View {
        ZStack {
            if let shown = phase.card {
                card(shown.summary, done: shown.done)
            } else if case let .failed(message) = phase {
                CatchUpQuietFailure(message: message, onDone: onDismiss)
                    .padding(.top, 6)
            }
        }
        .animation(reduceMotion ? nil : .snappy, value: phase)
    }

    private func card(_ summary: ChatSummary?, done: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            CatchUpHeader(onDismiss: onDismiss)
            let bullets = summary.map(CatchUp.bullets) ?? []
            if bullets.isEmpty {
                HStack(spacing: 8) {
                    ProgressView()
                    Text("Reading the chat…")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                .transition(.identity)
            }
            // Too long for its share of the page, it scrolls.
            ViewThatFits(in: .vertical) {
                list(bullets, done: done)
                ScrollView { list(bullets, done: done) }
            }
        }
        .padding(14)
        .gsGlass(cornerRadius: 20)
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .transition(reduceMotion ? .opacity : .move(edge: .top).combined(with: .opacity))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Catch me up")
    }

    private func list(_ bullets: [(kind: CatchUp.BulletKind, text: String)], done: Bool) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(bullets.enumerated()), id: \.offset) { _, bullet in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: bullet.kind.symbol)
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(bullet.kind == .waitingOnYou ? GS.primary : GS.live)
                        .frame(width: icon)
                        .accessibilityLabel(bullet.kind.rawValue)
                    Text(bullet.text)
                        .font(GS.font(.subheadline, bullet.kind == .waitingOnYou ? .semibold : .regular))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                        .contentTransition(reduceMotion ? .identity : .opacity)
                }
                .accessibilityElement(children: .combine)
                .transition(reduceMotion ? .identity : .opacity)
            }
            CatchUpFootnote(done: done)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The card's title and its X, in a chat and in Updates.
private struct CatchUpHeader: View {
    let onDismiss: () -> Void

    var body: some View {
        HStack {
            Label("Catch me up", systemImage: "sparkles")
                .labelStyle(CompactLabelStyle())
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.primary)
            Spacer()
            Button(action: onDismiss) {
                Image(systemName: "xmark")
                    .font(GS.font(.footnote, .bold))
                    .foregroundStyle(GS.mutedForeground)
                    .gsIconButton()
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Dismiss summary")
            .padding(-12)
        }
    }
}

/// Says the words never left the device.
private struct CatchUpFootnote: View {
    let done: Bool

    var body: some View {
        Text(done ? "Summarised on your \(UIDevice.current.model)" : "Summarising on your \(UIDevice.current.model)…")
            .font(GS.font(.caption2))
            .foregroundStyle(GS.mutedForeground)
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
    let count: Int
    let unread: () -> [UpdateStack]
    let open: (UpdateStack) -> Void
    /// The cards as they were read: the summary names tasks by their place in
    /// this list, and reading or archiving one moves the rest up.
    @State private var summarised: [UpdateStack] = []
    @State private var catchUp = CatchUpModel<InboxSummary>()
    @State private var summariser = CatchUp.summariser
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if summariser != nil, CatchUp.offers(available: true, count: count) || catchUp.phase != .idle {
            Section {
                content
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            }
            .animation(reduceMotion ? nil : .snappy, value: catchUp.phase)
        }
    }

    /// Not a `.task` on the row: a list ends that when the button gives way to
    /// the card, or scrolls away, so the summary was cancelled and begun again for ever.
    private func start() {
        guard let summariser else { return }
        summarised = Array(unread().prefix(CatchUp.maxItems))
        let summary = summariser.inbox(CatchUp.inboxInput(Self.items(summarised), wordCap: summariser.wordCap))
        Task { await catchUp.run(summary) }
    }

    @ViewBuilder
    private var content: some View {
        if let shown = catchUp.phase.card {
            summaryCard(shown.summary, done: shown.done)
        } else {
            Button(action: start) {
                Label("Catch me up", systemImage: "sparkles")
                    .labelStyle(CompactLabelStyle())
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
        }
    }

    /// The chat's card, for the list: it fills in where it stands.
    private func summaryCard(_ summary: InboxSummary?, done: Bool) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            CatchUpHeader(onDismiss: catchUp.dismiss)
            if let paragraph = summary?.paragraph, !paragraph.isEmpty {
                Text(paragraph)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .fixedSize(horizontal: false, vertical: true)
                    .contentTransition(reduceMotion ? .identity : .opacity)
            } else {
                HStack(spacing: GS.Space.s) {
                    ProgressView()
                    Text("Reading your updates…").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                }
                .transition(.identity)
            }
            // Each is 44 points tall to tap, so no space between them.
            VStack(spacing: 0) {
                ForEach(CatchUp.topItems(summary?.top ?? [], from: summarised)) { stack in
                    Button { open(stack) } label: {
                        HStack(spacing: GS.Space.s) {
                            Text(stack.subject.task.listTitle)
                                .font(GS.font(.subheadline, .semibold))
                                .foregroundStyle(GS.foreground)
                                .multilineTextAlignment(.leading)
                                .gsLineLimit(2)
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.forward").font(GS.font(.caption, .bold)).foregroundStyle(GS.primary)
                        }
                        .frame(minHeight: GS.Size.control)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens this task")
                }
            }
            CatchUpFootnote(done: done)
        }
        .padding(14)
        .gsGlass(cornerRadius: 20)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Catch me up")
    }

    /// What people did and wrote, newest first. The task's own text is what was asked for: the
    /// model told it as news, so it goes in only when there is no news (an older server).
    static func items(_ stacks: [UpdateStack]) -> [CatchUp.Item] {
        stacks.map { stack in
            let row = stack.subject
            let news = stack.events.prefix(3).map { event in
                "\(event.update.who) \(event.update.did)" + (event.update.said.map { ": \($0)" } ?? "")
            }
            return CatchUp.Item(title: row.task.title, status: row.task.status.replacingOccurrences(of: "_", with: " "), who: row.assigneeName,
                                detail: news.isEmpty ? row.task.description : news.joined(separator: " / "))
        }
    }
}
