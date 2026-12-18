import SwiftUI

/// One chat, laid out like Messages on iPhone: newest at the bottom, the
/// composer above the keyboard, replies arriving on their own.
struct ChatView: View {
    @State var model: ChatModel
    var showsCompany = false
    /// Shown above the messages (a task's card when this is a task's comments).
    var header: AnyView? = nil
    var composerPrompt: String? = nil
    /// Kept for callers; every chat's mic now dictates.
    var dictates = false
    /// Starts dictating as soon as the chat shows (a long press on the Ask bar).
    var listensOnAppear = false
    /// Brings the keyboard up as the chat shows (a draft to add to).
    var focusesOnAppear = false
    @FocusState private var composerFocused: Bool
    @State private var sentCount = 0
    /// Replies written on the iPhone for the agent's last message, when it can.
    @State private var smartReplies = SmartRepliesModel()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Off for the first load, so only messages that arrive later rise in.
    @State private var animatesArrivals = false
    /// Whether the newest message is on screen; when not, a reply shows the pill.
    @State private var isAtBottom = true
    @State private var unseenReply = false
    @State private var scrollPosition = ScrollPosition(idType: String.self)
    /// A GSAM link tapped in a message, opened as the app's own screen.
    @State private var link: AppLink?
    @State private var recorder = VoiceNoteRecorder()
    @State private var dictation = Dictation()
    /// The chat's width, so a bubble never runs edge to edge.
    @State private var width: CGFloat = 0
    /// Approvals and questions from this chat's agent, shown in the thread (APP-9).
    @State private var actions: ChatActionsModel?

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if let header {
                    header.padding(.bottom, 10)
                }
                if model.isLoading {
                    ProgressView().padding(.top, 40)
                } else if let error = model.loadError, model.messages.isEmpty {
                    ContentUnavailableView {
                        Label("Could not load this chat", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(error)
                    } actions: {
                        Button("Try again") { Task { await model.loadLatest() } }
                            .buttonStyle(GSPrimaryButtonStyle())
                    }
                } else if model.messages.isEmpty {
                    if header == nil {
                        emptyChat
                    } else {
                        Text("No comments yet.")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                            .padding(.top, 12)
                    }
                }
                let latestReply = model.messages.last { !$0.fromMe }?.id
                ForEach(Array(model.messages.enumerated()), id: \.element.id) { index, message in
                    let previous = index > 0 ? model.messages[index - 1] : nil
                    let next = index + 1 < model.messages.count ? model.messages[index + 1] : nil
                    decisionCards(after: previous?.createdAt ?? .distantPast, before: message.createdAt)
                    if ChatTime.startsNewDay(message, after: previous) {
                        Text(ChatTime.dayLabel(for: message.createdAt))
                            .font(GS.font(.caption, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                            .padding(.top, index == 0 ? 12 : 28)
                            .padding(.bottom, 16)
                            .accessibilityAddTraits(.isHeader)
                    }
                    let startsRun = ChatRun.starts(message, after: previous)
                    MessageBubble(
                        message: message,
                        showsAuthor: !message.fromMe && startsRun,
                        startsRun: startsRun,
                        endsRun: ChatRun.ends(message, before: next),
                        // "Seen" joins the last bubble's time, not a line of its own.
                        seen: next == nil ? model.seenLabel : nil,
                        maxWidth: ChatLayout.bubbleMaxWidth(in: width),
                        // Copy and Share stay out under the newest reply; others on a long press.
                        showsActions: message.id == latestReply,
                        authorAvatarPath: model.conversation.kind == .agent ? model.conversation.avatarPath : nil,
                        issuePrefixes: model.issuePrefixes,
                        onRetry: { Task { await model.retry(message) } },
                        onSendNow: { Task { await model.sendNow() } },
                        onDelete: { model.deleteQueued(message) }
                    )
                    .padding(.top, ChatLayout.gapAbove(startsRun: startsRun, startsDay: ChatTime.startsNewDay(message, after: previous), fromMe: message.fromMe))
                    .id(message.id)
                    // Yours rises from the composer, replies rise and fade in.
                    .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .identity))
                    actionCards(for: message)
                }
                decisionCards(after: model.messages.last?.createdAt ?? .distantPast, before: .distantFuture)
                ChatPresenceRows(model: model)
            }
            .padding(.horizontal, ChatLayout.sideMargin)
            .padding(.bottom, 8)
            // Keyed on the count: a sent message swapping its local copy for the
            // server's keeps the count, so it does not animate twice.
            .animation(reduceMotion || !animatesArrivals ? nil : .spring(duration: 0.35, bounce: 0.2), value: model.messages.count)
        }
        .defaultScrollAnchor(header == nil ? .bottom : .top)
        // The newest message stays in view as the keyboard rises or the composer grows.
        .defaultScrollAnchor(header == nil ? .bottom : nil, for: .sizeChanges)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // A centred column on iPad: a full reply (680pt) plus the side margins.
        .gsReadableWidth(ChatLayout.columnWidth)
        .scrollDismissesKeyboard(.interactively)
        .background(GS.background)
        .onScrollGeometryChange(for: Bool.self) { geometry in
            geometry.visibleRect.maxY >= geometry.contentSize.height - 60
        } action: { _, atBottom in
            isAtBottom = atBottom
            if atBottom { unseenReply = false }
        }
        .onChange(of: model.isLoading) { _, loading in
            if !loading { animatesArrivals = true }
            #if DEBUG
            // Screenshots: -GSAMChatScrollTo m4b opens at the top of that message.
            if !loading, let id = UserDefaults.standard.string(forKey: "GSAMChatScrollTo") {
                Task { try? await Task.sleep(for: .milliseconds(400)); scrollPosition.scrollTo(id: id, anchor: .top) }
            }
            #endif
        }
        .onChange(of: model.messages.last?.id) { oldID, _ in
            // Never for the first load: that opens at the newest message.
            guard oldID != nil, animatesArrivals,
                  ChatRun.showsNewReplyPill(isAtBottom: isAtBottom, newest: model.messages.last) else { return }
            unseenReply = true
            AccessibilityNotification.Announcement("New reply").post()
        }
        .scrollPosition($scrollPosition)
        .overlay(alignment: .bottom) {
            ZStack {
                if unseenReply {
                    newReplyPill { jumpToLatest() }
                        .padding(.bottom, 8)
                        .gsTransition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
            .animation(reduceMotion ? nil : .snappy, value: unseenReply)
        }
        // The composer sits in the thread's centred column; a phone is narrower, so no change there.
        .safeAreaInset(edge: .bottom) { composer.frame(maxWidth: ChatLayout.columnWidth).frame(maxWidth: .infinity) }
        .chatCatchUp(model)
        .navigationTitle(model.conversation.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                // The agent's gem (or a person's initials) beside the name, so you always see who you are talking to.
                HStack(spacing: 8) {
                    Avatar(
                        name: model.conversation.name,
                        symbol: isTask ? (model.conversation.avatarPath == nil ? "checklist" : nil)
                            : model.conversation.kind == .group ? "person.2" : nil,
                        imagePath: model.conversation.avatarPath,
                        size: 32,
                        live: model.conversation.isWorking
                    )
                    .dynamicTypeSize(.large)
                    .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(model.conversation.name).font(GS.font(.headline, .bold)).lineLimit(1)
                        if let task = headerTask {
                            // What it is on: tap to open the task.
                            Button { link = .task(prefix: task.company.issuePrefix, id: task.task.id) } label: {
                                subtitleLine.contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(ChatHeader.subtitle(isWorking: true, task: task.task.title))
                            .accessibilityHint("Opens the task")
                        } else {
                            subtitleLine
                        }
                    }
                }
                .accessibilityElement(children: headerTask == nil ? .combine : .contain)
            }
            if model.conversation.kind == .agent, !isTask {
                ToolbarItem(placement: .topBarTrailing) {
                    VoiceCallButton(session: model.session, conversation: model.conversation)
                }
            }
        }
        .sensoryFeedback(.warning, trigger: recorder.error) { _, new in new != nil }
        .alert("Voice note", isPresented: Binding(get: { recorder.error != nil }, set: { if !$0 { recorder.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(recorder.error ?? "")
        }
        .sensoryFeedback(.warning, trigger: dictation.error) { _, new in new != nil }
        .alert("Dictation", isPresented: Binding(get: { dictation.error != nil }, set: { if !$0 { dictation.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(dictation.error ?? "")
        }
        .task {
            #if DEBUG
            if let draft = DemoMode.chatDraft { DemoMode.chatDraft = nil; model.draft = draft }
            #endif
            if listensOnAppear {
                dictate()
            } else if focusesOnAppear {
                // After the sheet settles, or the focus is dropped.
                try? await Task.sleep(for: .milliseconds(350))
                composerFocused = true
            }
        }
        .onDisappear { dictation.stop() }
        // Typing takes over from the voice.
        .onChange(of: composerFocused) { _, focused in if focused { dictation.stop() } }
        .toolbar(.hidden, for: .tabBar)
        .sensoryFeedback(.success, trigger: sentCount)
        // Links in messages (and the task card) open in the app, not Safari;
        // the presenter outside keeps the system handler for what is left.
        .environment(\.openURL, OpenURLAction { url in
            guard let target = AppLink(opening: url, server: model.session.client.baseURL) else { return .systemAction }
            link = target
            return .handled
        })
        .appLink($link, session: model.session, onSessionEnded: model.onSessionEnded)
        .chatActions(actions) { link = $0 }
        .task { await model.run() }
        .task {
            let cards = ChatActionsModel(session: model.session, conversation: model.conversation, onSessionEnded: model.onSessionEnded)
            actions = cards
            await cards.run()
        }
        // A new message often comes with a new card.
        .onChange(of: model.messages.last?.id) { Task { await actions?.refresh() } }
    }

    /// Approvals and questions raised between two messages, in time order.
    @ViewBuilder
    private func decisionCards(after: Date, before: Date) -> some View {
        if let actions {
            ForEach(actions.cards(after: after, before: before)) { decision in
                ChatDecisionCardView(decision: decision, model: actions)
                    .padding(.top, 16)
            }
        }
    }

    /// Action cards render here: an approval, decision or link card that
    /// belongs to a message sits right under it, in the thread
    /// (ChatActionCards.swift, APP-9): links to GSAM tasks, deliverables,
    /// approvals and settings open in the app.
    @ViewBuilder
    private func actionCards(for message: ChatModel.Message) -> some View {
        ForEach(ChatLinkCards.cards(for: message, server: model.session.client.baseURL, prefixes: model.issuePrefixes)) { chatLink in
            ChatLinkCardView(link: chatLink) { link = chatLink.target }
                .frame(maxWidth: ChatLayout.bubbleMaxWidth(in: width), alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 6)
        }
    }

    /// A task's conversation (opened from Tasks), not a chat.
    private var isTask: Bool { model.conversation.id.hasPrefix("task:") }

    private func newReplyPill(action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Label("New reply", systemImage: "arrow.down")
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primaryForeground)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Capsule().fill(GS.primary))
                .shadow(color: .black.opacity(0.15), radius: 8, y: 4)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Shows the newest message")
    }

    private func jumpToLatest() {
        unseenReply = false
        withAnimation(reduceMotion ? nil : .snappy) { scrollPosition.scrollTo(edge: .bottom) }
    }

    private var emptyChat: some View {
        VStack(spacing: 12) {
            Avatar(
                name: model.conversation.name,
                symbol: model.conversation.kind == .group ? "person.2" : nil,
                imagePath: model.conversation.avatarPath,
                size: 80
            )
            Text(model.conversation.name)
                .font(GS.font(.title3, .bold))
                .foregroundStyle(GS.foreground)
            Text(model.conversation.kind == .agent
                 ? "Ask \(model.conversation.name) for anything. It replies here."
                 : "No messages yet. Say hello.")
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.mutedForeground)
                .multilineTextAlignment(.center)
        }
        .padding(.top, 60)
        .padding(.horizontal, 32)
    }

    /// The task the agent is on, in an agent chat while it works.
    private var headerTask: TaskRow? { isTask || !model.conversation.isWorking ? nil : model.currentTask }

    private var subtitleLine: some View {
        HStack(spacing: 4) {
            if model.conversation.isWorking {
                Circle().fill(GS.live).frame(width: 6, height: 6)
            }
            Text(headerSubtitle).lineLimit(1).truncationMode(.tail)
        }
        .font(GS.font(.caption2))
        .foregroundStyle(model.conversation.isWorking ? GS.live : GS.mutedForeground)
    }

    private var headerSubtitle: String {
        if isTask { return model.conversation.isWorking ? "Task · being worked on" : "Task" }
        let what: String = switch model.conversation.kind {
        case .agent: ChatHeader.subtitle(isWorking: model.conversation.isWorking, task: headerTask?.task.title)
        case .direct: "Direct message"
        case .group: "Group"
        }
        return showsCompany ? "\(what) · \(model.conversation.company.name)" : what
    }

    /// One-tap answers when an agent has the last word: reply without typing.
    static let quickReplies = ["Go ahead", "Why?", "Make it shorter", "Show me first", "Thanks"]

    private var showsQuickReplies: Bool {
        model.conversation.kind == .agent && model.draft.isEmpty && model.pending.isEmpty
            && (model.messages.last.map { !$0.fromMe } ?? false)
    }

    /// The website's composer: a floating card over the page, not a system bar.
    private var composer: some View {
        VStack(spacing: 6) {
            if showsQuickReplies {
                // Generated ones fill the composer to edit; the static ones send.
                let smart = smartReplies.replies(for: model.messages.last?.id)
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(smart ?? Self.quickReplies, id: \.self) { reply in
                            Button {
                                model.draft = reply
                                if smart != nil { composerFocused = true; return }
                                sentCount += 1
                                Task { await model.send() }
                            } label: {
                                Text(reply)
                                    .font(GS.font(.subheadline, .semibold))
                                    .foregroundStyle(GS.foreground)
                                    .padding(.horizontal, 14)
                                    .frame(minHeight: 36)
                                    .gsGlass(cornerRadius: 18, interactive: true)
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint(smart != nil ? "Puts \(reply) in the message box" : "Sends \(reply) to \(model.conversation.name)")
                        }
                    }
                    .padding(.horizontal, 12)
                }
                .scrollIndicators(.hidden)
                .scrollClipDisabled()
                .gsTransition(.move(edge: .bottom).combined(with: .opacity))
            }
            if !model.pending.isEmpty, !recorder.isActive {
                PendingAttachmentsRow(model: model)
            }
            composerCard
        }
        // A solid band under the composer, so messages fade out behind it
        // instead of showing through around the card.
        .background {
            LinearGradient(stops: [.init(color: GS.background.opacity(0), location: 0), .init(color: GS.background, location: 0.3)], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea(edges: .bottom)
        }
        .animation(.snappy, value: showsQuickReplies)
        .animation(.snappy, value: model.pending.count)
        .task(id: model.messages.last?.id) {
            if model.conversation.kind == .agent { await smartReplies.update(model.messages) }
        }
    }

    private var composerCard: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if recorder.isActive {
                VoiceRecordingBar(recorder: recorder) {
                    Task {
                        guard let note = await recorder.finish() else { return }
                        sentCount += 1
                        await model.sendVoiceNote(audio: note.audio, transcript: note.transcript)
                    }
                }
            } else {
                typingRow
            }
        }
        .padding(6)
        .background(RoundedRectangle(cornerRadius: ChatLayout.composerRadius, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: ChatLayout.composerRadius, style: .continuous).strokeBorder(GS.border))
        // Black, so it lifts the card in light mode and adds no halo in dark.
        .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .animation(.snappy, value: model.canSend)
    }

    @ViewBuilder
    private var typingRow: some View {
        ChatAttachButton(model: model) {
            // A voice note is an attachment (John, 17 Dec 2026); the mic dictates.
            composerFocused = false
            dictation.stop()
            Task { await recorder.start() }
        }
        TextField(composerPrompt ?? "Message", text: $model.draft, axis: .vertical)
            .font(GS.font(size: 16, relativeTo: .body))
            // Grows to five lines, then scrolls, as in Messages.
            .lineLimit(1 ... 5)
            .focused($composerFocused)
            .padding(.horizontal, 4)
            .padding(.vertical, 11)
        // The mic dictates into the message in every chat (John, 17 Dec 2026).
        // As in Messages, an empty box shows the mic and a typed one shows Send.
        if !model.canSend || dictation.isListening {
            Button { dictation.isListening ? dictation.stop() : dictate() } label: {
                Image(systemName: dictation.isListening ? "stop.fill" : "mic.fill")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(dictation.isListening ? GS.destructive : GS.primary)
                    .symbolEffect(.pulse, isActive: dictation.isListening)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill((dictation.isListening ? GS.destructive : GS.primary).opacity(0.12)))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
        }
        if model.canSend {
            Button {
                dictation.stop()
                sentCount += 1
                Task { await model.send() }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(GS.primaryForeground)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(GS.primary))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Send")
            .transition(.scale.combined(with: .opacity))
        }
    }
}

extension ChatView {
    /// Speech lands after what is already in the composer, live.
    fileprivate func dictate() {
        composerFocused = false
        Task { await dictation.start(after: model.draft) { model.draft = $0 } }
    }
}

struct MessageBubble: View {
    let message: ChatModel.Message
    let showsAuthor: Bool
    var startsRun = true
    let endsRun: Bool
    /// "Seen 10:42" for your last message, beside its time.
    var seen: String? = nil
    /// The widest your bubble may be; the rest of the row stays empty.
    var maxWidth: CGFloat = .infinity
    /// Copy and Share under the reply (the newest one); every reply has them on a long press.
    var showsActions = false
    /// The sender's gem beside their name (agent chats).
    var authorAvatarPath: String? = nil
    /// Company prefixes whose task ids ("GRE-12") become links.
    var issuePrefixes: Set<String> = []
    let onRetry: () -> Void
    var onSendNow: () -> Void = {}
    var onDelete: () -> Void = {}
    @State private var copied = false

    /// Your bubble: 18pt corners with a 6pt tail corner.
    private var shape: UnevenRoundedRectangle {
        UnevenRoundedRectangle(cornerRadii: Self.corners(fromMe: message.fromMe, startsRun: startsRun, endsRun: endsRun), style: .continuous)
    }

    /// One tail per run, as in Messages: yours at the bottom of your last
    /// bubble, theirs at the top under their name. Where two bubbles of a
    /// run meet, the sender's side stays tight so the run reads as one.
    nonisolated static func corners(fromMe: Bool, startsRun: Bool, endsRun: Bool) -> RectangleCornerRadii {
        let round: CGFloat = 18, tight: CGFloat = 6
        return fromMe
            ? RectangleCornerRadii(topLeading: round, bottomLeading: round, bottomTrailing: tight, topTrailing: startsRun ? round : tight)
            : RectangleCornerRadii(topLeading: tight, bottomLeading: endsRun ? round : tight, bottomTrailing: round, topTrailing: round)
    }

    var body: some View {
        VStack(alignment: message.fromMe ? .trailing : .leading, spacing: 6) {
            VStack(alignment: message.fromMe ? .trailing : .leading, spacing: 8) {
                if showsAuthor, let author = message.author {
                    HStack(spacing: 8) {
                        Avatar(name: author, imagePath: authorAvatarPath, size: 26)
                        Text(author)
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                    }
                }
                if message.fromMe { bubble } else { reply }
                if endsRun, !showsActions, !message.status.isInOutbox, !message.status.isFailed {
                    timeLine
                }
            }
            .accessibilityElement(children: .combine)
            // Only a run's first message shows the name: say who wrote every one.
            .accessibilityLabel { label in
                if let sender = Self.spokenSender(message, showsAuthor: showsAuthor) { Text(sender) }
                label
            }
            .accessibilityAction(named: "Copy") { copy() }
            if message.status.isInOutbox {
                OutboxStatusLabel(status: message.status, onDelete: onDelete)
            } else if case let .failed(reason) = message.status {
                Button(action: onRetry) {
                    Label("Not sent. Tap to try again.", systemImage: "exclamationmark.circle.fill")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.destructive)
                        .frame(minHeight: 44)
                }
                .accessibilityHint(reason)
            } else if showsActions {
                actionRow
            }
        }
        .frame(maxWidth: .infinity, alignment: message.fromMe ? .trailing : .leading)
    }

    /// Yours: a lime bubble on the right, as in every chat app.
    private var bubble: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let note = message.voiceNote {
                VoiceNoteRow(attachment: note, fromMe: true)
            }
            if !message.files.isEmpty {
                MessageAttachments(files: message.files, fromMe: true)
            }
            if !message.body.isEmpty {
                Text(Self.render(message.body, issuePrefixes: issuePrefixes))
                    .font(GS.font(message.voiceNote == nil ? .body : .subheadline))
                    .lineSpacing(2)
                    .foregroundStyle(GS.bubbleOutText)
                    .tint(GS.bubbleOutText)
                    .textSelection(.enabled)
                    // Long messages and links wrap; never cut off with "…".
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(shape.fill(GS.bubbleOut))
        .opacity(message.status == .sending || message.status == .queued ? 0.6 : 1)
        .contextMenu {
            if message.status.isInOutbox {
                if message.status == .queued { Button("Send now", systemImage: "arrow.up.circle", action: onSendNow) }
                Button("Delete", systemImage: "trash", role: .destructive, action: onDelete)
            } else {
                copyButton
            }
        }
        .frame(maxWidth: maxWidth, alignment: .trailing)
    }

    /// Theirs: no bubble, full width, set like a page (Grok, ChatGPT, Claude).
    private var reply: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let note = message.voiceNote {
                VoiceNoteRow(attachment: note, fromMe: false)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.bubbleIn))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.bubbleInBorder))
                    .fixedSize(horizontal: true, vertical: false)
            }
            if !message.files.isEmpty {
                MessageAttachments(files: message.files, fromMe: false)
            }
            if message.voiceNote != nil {
                // The transcript, quieter than a written reply.
                Text(Self.render(message.body, issuePrefixes: issuePrefixes))
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            } else if !message.body.isEmpty {
                RichTextView(text: message.body, issuePrefixes: issuePrefixes)
            }
        }
        .frame(maxWidth: ChatLayout.readingWidth, alignment: .leading)
        .contentShape(Rectangle())
        .contextMenu {
            copyButton
            ShareLink(item: message.body) { Label("Share", systemImage: "square.and.arrow.up") }
        }
    }

    private var timeLine: some View {
        Text(message.status == .sending ? "Sending…" : ChatLayout.footer(time: ChatTime.clock(message.createdAt), seen: seen))
            .font(GS.font(.caption2))
            .foregroundStyle(GS.mutedForeground)
            .padding(.horizontal, message.fromMe ? 4 : 0)
    }

    /// Small and quiet, under the newest reply: Copy, Share and the time.
    private var actionRow: some View {
        HStack(spacing: 0) {
            Button(action: copy) {
                Image(systemName: copied ? "checkmark" : "doc.on.doc")
                    .contentTransition(.symbolEffect(.replace))
                    .frame(width: 36, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(copied ? "Copied" : "Copy reply")
            ShareLink(item: message.body) {
                Image(systemName: "square.and.arrow.up")
                    .frame(width: 36, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel("Share reply")
            Text(ChatTime.clock(message.createdAt))
                .font(GS.font(.caption2))
                .padding(.leading, 6)
        }
        .font(GS.font(.footnote, .medium))
        .foregroundStyle(GS.mutedForeground)
        .buttonStyle(.plain)
        .padding(.leading, -9)
        .padding(.top, -6)
        .sensoryFeedback(.success, trigger: copied) { _, new in new }
    }

    private var copyButton: some View {
        Button("Copy", systemImage: "doc.on.doc", action: copy)
    }

    private func copy() {
        UIPasteboard.general.string = message.body
        copied = true
        Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
    }

    /// Who a message is from when the screen does not say: "You", or the author.
    nonisolated static func spokenSender(_ message: ChatModel.Message, showsAuthor: Bool) -> String? {
        guard !(showsAuthor && message.author != nil) else { return nil }
        return message.fromMe ? "You" : message.author
    }

    /// Your messages are Markdown inline: bold, links and code render; block layout stays as typed.
    static func render(_ body: String, issuePrefixes: Set<String> = []) -> AttributedString {
        // Lists and headings read as text, not raw "-" and "##".
        let body = body.split(separator: "\n", omittingEmptySubsequences: false).map { line -> String in
            var text = String(line)
            if let range = text.range(of: #"^\s*[-*] "#, options: .regularExpression) { text.replaceSubrange(range, with: "• ") }
            if let range = text.range(of: #"^#{1,6} "#, options: .regularExpression) { text = "**" + text[range.upperBound...] + "**" }
            return text
        }.joined(separator: "\n")
        return RichText.inline(body, issuePrefixes: issuePrefixes)
    }
}

/// How much room a message gets, and the space between turns.
enum ChatLayout {
    /// The thread's side margins.
    static let sideMargin: CGFloat = 16

    /// A reply never runs wider than a comfortable line on a big screen.
    static let readingWidth: CGFloat = 680

    /// The thread's column on iPad: a full-width reply and its margins, centred.
    static let columnWidth: CGFloat = readingWidth + sideMargin * 2

    /// About four fifths of the chat, as in Messages, and no wider than a
    /// comfortable line on a big screen. Unknown width (first layout): no cap.
    static func bubbleMaxWidth(in width: CGFloat) -> CGFloat {
        guard width > 0 else { return .infinity }
        return min((width - sideMargin * 2) * 0.8, 520)
    }

    /// A new speaker gets clear space; one speaker's messages sit close
    /// (replies a little less so, having no bubble to separate them).
    /// The day label already spaces the first message of a day.
    static func gapAbove(startsRun: Bool, startsDay: Bool, fromMe: Bool = true) -> CGFloat {
        startsDay ? 0 : startsRun ? 24 : fromMe ? 8 : 14
    }

    /// Half of the composer's one-line height (44pt buttons in 6pt of
    /// padding), so a one-line box reads as a capsule and a taller one stays soft.
    static let composerRadius: CGFloat = 28

    /// The quiet line under a run: its time, and "Seen" when the last one was read.
    static func footer(time: String, seen: String?) -> String {
        guard let seen else { return time }
        return "\(time) · \(seen)"
    }
}

/// Runs of bubbles from one sender on one day, and when a reply needs the pill.
enum ChatRun {
    static func starts(_ message: ChatModel.Message, after previous: ChatModel.Message?) -> Bool {
        guard let previous else { return true }
        return !sameSender(message, previous) || ChatTime.startsNewDay(message, after: previous)
    }

    static func ends(_ message: ChatModel.Message, before next: ChatModel.Message?) -> Bool {
        guard let next else { return true }
        return starts(next, after: message)
    }

    /// Only a reply from someone else, while you read older messages.
    static func showsNewReplyPill(isAtBottom: Bool, newest: ChatModel.Message?) -> Bool {
        guard let newest, !isAtBottom else { return false }
        return !newest.fromMe
    }

    private static func sameSender(_ a: ChatModel.Message, _ b: ChatModel.Message) -> Bool {
        a.fromMe == b.fromMe && a.author == b.author
    }
}

/// Times as Messages shows them: today a clock, this week a weekday, else a date.
enum ChatTime {
    /// A 24-hour clock, as on the website ("00:24", "14:05").
    static func clock(_ date: Date, timeZone: TimeZone = .current) -> String {
        date.formatted(Date.VerbatimFormatStyle(
            format: "\(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)):\(minute: .twoDigits)",
            timeZone: timeZone,
            calendar: Calendar(identifier: .gregorian)
        ))
    }

    static func listLabel(for date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(date, inSameDayAs: now) {
            return clock(date, timeZone: calendar.timeZone)
        }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        if let days = calendar.dateComponents([.day], from: date, to: now).day, days < 7 {
            return date.formatted(.dateTime.weekday(.wide))
        }
        return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated))
    }

    static func dayLabel(for date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(date, inSameDayAs: now) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.weekday(.wide).day().month(.wide))
    }

    static func startsNewDay(_ message: ChatModel.Message, after previous: ChatModel.Message?) -> Bool {
        guard let previous else { return true }
        return !Calendar.current.isDate(message.createdAt, inSameDayAs: previous.createdAt)
    }
}

extension ChatModel.Message.Status {
    fileprivate var isFailed: Bool {
        if case .failed = self { return true }
        return false
    }
}

/// The agent chat header's line under the name.
enum ChatHeader {
    /// "Working on Verify the December invoices", "Working now" or "Idle". One
    /// line: a title's line breaks become spaces; the view truncates the rest.
    static func subtitle(isWorking: Bool, task: String?) -> String {
        guard isWorking else { return "Idle" }
        let title = task?.split(whereSeparator: \.isWhitespace).joined(separator: " ") ?? ""
        return title.isEmpty ? "Working now" : "Working on \(title)"
    }

    /// The agent's task right now, as Team live shows it: only while it works.
    static func currentTask(agentId: String, in rows: [AgentRow]) -> TaskRow? {
        TeamLive.nodes(rows, waiting: []).first { $0.id == agentId }?.task
    }
}
