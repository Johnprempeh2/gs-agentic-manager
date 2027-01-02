import SwiftUI
import Translation
import TipKit

/// One chat, laid out like Messages on iPhone: newest at the bottom, the
/// composer above the keyboard, replies arriving on their own.
struct ChatView: View {
    @State var model: ChatModel
    var showsCompany = false
    /// Shown above the messages (a task's card when this is a task's comments).
    var header: AnyView? = nil
    var composerPrompt: String? = nil
    /// In the bar instead of the name, when the header already says it (a task's number).
    var barTitle: String? = nil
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
    /// Why the reply is slow: queued, starting or the latest step.
    @State private var replyStatus = ReplyStatusModel()
    /// Opens the lead's chat with a draft ("Ask Everest instead").
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?
    /// Find in chat, made when the search button is first tapped.
    @State private var find: ChatFindModel?
    @State private var findOpen = false
    @FocusState private var findFocused: Bool
    /// The composer had the keyboard when Find opened, so Done gives it back.
    @State private var composerHadFocus = false
    /// Members, mute and leaving, for a chat with people.
    @State private var showsDetails = false
    /// Its reactions, pins and polls.
    @State private var social: ChatSocial?
    @State private var startsPoll = false
    @Environment(\.dismiss) private var dismiss

    // In three parts: as one expression it is too long for a slower Mac to type-check.
    var body: some View {
        screen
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
            #if DEBUG
            if let text = DemoMode.chatSteerSend {
                DemoMode.chatSteerSend = nil
                for _ in 0 ..< 100 where !replyIsLive { try? await Task.sleep(for: .milliseconds(200)) }
                try? await Task.sleep(for: .seconds(1))
                model.draft = text
                send(asNewMessage: false)
            }
            if let term = DemoMode.chatFind {
                DemoMode.chatFind = nil
                while model.isLoading { try? await Task.sleep(for: .milliseconds(100)) }
                // The thread's cards land first, so the scroll is not pushed.
                try? await Task.sleep(for: .seconds(2))
                openFind()
                find?.search(term)
                for _ in 0 ..< DemoChatFind.steps(DemoMode.fromLaunchArguments()?.screen) { find?.next() }
                findFocused = false
            }
            #endif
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
            guard hasDetails, let id = model.conversation.issueId else { return }
            let fresh = ChatSocial(client: model.session.client, chatId: id)
            social = fresh
            await fresh.run()
        }
        .task {
            let cards = ChatActionsModel(session: model.session, conversation: model.conversation, onSessionEnded: model.onSessionEnded)
            actions = cards
            await cards.run()
        }
        // Only while John's message waits for a reply; a reply or closing the chat stops it.
        .task(id: awaitingReply?.id) {
            guard let pending = awaitingReply, let issueId = model.conversation.issueId else { return }
            await replyStatus.watch(client: model.session.client, issueId: issueId, sentAt: pending.createdAt) {
                awaitingReply?.id == pending.id
            }
        }
        // Once per change of status, not on every step or minute.
        .onChange(of: replyStatus.status.kind) {
            if let text = replyStatus.status.announcement { AccessibilityNotification.Announcement(text).post() }
        }
        // A new message often comes with a new card.
        .onChange(of: model.messages.last?.id) { Task { await actions?.refresh() } }
        .onChange(of: model.conversation.scopeTaskIds) { actions?.conversation.scopeTaskIds = model.conversation.scopeTaskIds }
    }

    /// The thread with its bars, sheets and alerts.
    private var screen: some View {
        thread
        .safeAreaInset(edge: .top, spacing: 0) {
            if findOpen, let find {
                ChatFindBar(find: find, focused: $findFocused) { closeFind() }
                    .gsTransition(.move(edge: .top).combined(with: .opacity))
            } else if let social {
                ChatPinBar(pins: social.pins) { show($0) }
            }
        }
        .sheet(isPresented: $startsPoll) {
            NewPollView { question, options, multiple in
                try await social?.startPoll(question: question, options: options, multiple: multiple)
                await model.loadNewer()
            }
        }
        .alert("That did not work", isPresented: Binding(get: { social?.error != nil }, set: { if !$0 { social?.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(social?.error ?? "")
        }
        .onChange(of: model.messages.count) { find?.refresh() }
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
        .pageLink(model.conversation.name, page, company: model.conversation.company, shares: false)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                // The agent's gem (or a person's initials) beside the name, so you always see who you are talking to.
                // On a narrow phone, with Find, Call and Catch me up beside it, a short name that
                // would truncate drops the gem instead; a long name truncates either way.
                if hasDetails {
                    Button { showsDetails = true } label: { headerBar.contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .accessibilityHint("Shows who is here, and mute")
                } else {
                    headerBar
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { openFind() } label: {
                    Image(systemName: "magnifyingglass").frame(minWidth: 44, minHeight: 44)
                }
                .accessibilityLabel("Find in chat")
                .keyboardShortcut("f")
            }
            if model.conversation.kind == .agent, !isTask, !model.conversation.isFocus {
                ToolbarItem(placement: .topBarTrailing) {
                    VoiceCallButton(session: model.session, conversation: model.conversation)
                }
            }
        }
        .sheet(isPresented: $showsDetails) {
            if let id = model.conversation.issueId {
                ChatDetailsView(
                    model: ChatDetailsModel(client: model.session.client, chatId: id, companyId: model.conversation.company.id, me: model.session.account.userId),
                    title: model.conversation.name, onChange: { model.membersChanged($0) }, onLeft: { dismiss() }
                )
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
    }

    private var thread: some View {
        ScrollViewReader { proxy in
        ScrollView {
            LazyVStack(spacing: 0) {
                if let header {
                    header.padding(.bottom, 10)
                }
                if model.isLoading, model.messages.isEmpty {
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
                ForEach(Array(model.messages.enumerated()), id: \.element.id) { index, message in
                    row(index, message, proxy)
                }
                decisionCards(after: model.messages.last?.createdAt ?? .distantPast, before: .distantFuture)
                // What the server says about the reply replaces the bare dots; with nothing to say, the dots stay.
                if replyStatus.status == .unknown { ChatPresenceRows(model: model) }
                if let pending = awaitingReply {
                    ReplyStatusRow(status: replyStatus.status, sentAt: pending.createdAt, leadName: leadOffer?.name) {
                        askAbout?.askLeadInstead(pending.body, from: model.conversation)
                    }
                }
            }
            .padding(.horizontal, ChatLayout.sideMargin)
            .padding(.bottom, 8)
            // Keyed on the count: a sent message swapping its local copy for the
            // server's keeps the count, so it does not animate twice.
            .animation(reduceMotion || !animatesArrivals ? nil : .spring(duration: 0.35, bounce: 0.2), value: model.messages.count)
        }
        // A new list when none of the last visit's messages are left: the old one could keep its
        // rows' old places and draw nothing. Not under a header, which would lose what is open in it.
        .id(header == nil ? model.replacements : 0)
        .defaultScrollAnchor(header == nil ? .bottom : .top)
        // The newest message stays in view as the keyboard rises or the composer grows.
        .defaultScrollAnchor(header == nil ? .bottom : nil, for: .sizeChanges)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        // A centred column on iPad: a full reply (680pt) plus the side margins.
        .gsReadableWidth(ChatLayout.columnWidth)
        .scrollDismissesKeyboard(.interactively)
        .background { GS.background.overlay { Backdrop(strength: 0.35, isHeld: true) }.ignoresSafeArea() }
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
        // Messages fade into the background above the composer, not stop at its edge.
        .gsScrollEdgeFade()
        .onChange(of: findOpen ? find?.currentId : nil) { _, id in
            guard let id else { return }
            withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(id, anchor: .center) }
            // Then to the words themselves, once an unfolded reply has its full height.
            Task {
                try? await Task.sleep(for: .milliseconds(350))
                guard find?.currentId == id else { return }
                // The message first, so a lazy row is built and its words have a place.
                proxy.scrollTo(id, anchor: .center)
                withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(ChatFind.anchor(id), anchor: .center) }
            }
        }
        }
    }

    /// Approvals and questions raised between two messages, in time order.
    @ViewBuilder
    private func decisionCards(after: Date, before: Date) -> some View {
        if let actions {
            ForEach(actions.cards(after: after, before: before)) { decision in
                ChatDecisionCardView(decision: decision, model: actions)
                    .padding(.top, 20)
            }
        }
    }

    /// Action cards render here: an approval, decision or link card that
    /// belongs to a message sits right under it, in the thread
    /// (ChatActionCards.swift, APP-9): links to GSAM tasks, deliverables,
    /// approvals and settings open in the app.
    @ViewBuilder
    private func actionCards(for message: ChatModel.Message) -> some View {
        ForEach(ChatLinkCards.cards(for: message, server: model.session.client.baseURL)) { chatLink in
            ChatLinkCardView(link: chatLink) { link = chatLink.target }
                .frame(maxWidth: ChatLayout.bubbleMaxWidth(in: width), alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 8)
        }
    }

    /// One message with its day pill above and its cards under it.
    @ViewBuilder
    private func row(_ index: Int, _ message: ChatModel.Message, _ proxy: ScrollViewProxy) -> some View {
        let previous = index > 0 ? model.messages[index - 1] : nil
        let next = index + 1 < model.messages.count ? model.messages[index + 1] : nil
        decisionCards(after: previous?.createdAt ?? .distantPast, before: message.createdAt)
        if ChatTime.startsNewDay(message, after: previous) {
            // A small centred pill, as in WhatsApp.
            Text(ChatTime.dayLabel(for: message.createdAt))
                .font(GS.font(.caption2, .semibold))
                .foregroundStyle(GS.mutedForeground)
                .padding(.horizontal, 10)
                .padding(.vertical, 4)
                .background(Capsule().fill(GS.card))
                .overlay(Capsule().strokeBorder(GS.border))
                .padding(.top, index == 0 ? 8 : 24)
                .padding(.bottom, 12)
                .accessibilityAddTraits(.isHeader)
        }
        let startsRun = ChatRun.starts(message, after: previous)
        MessageBubble(
            message: pollQuestion(message),
            showsAuthor: !message.fromMe && startsRun,
            startsRun: startsRun,
            endsRun: ChatRun.ends(message, before: next),
            // "Seen" joins the last bubble's time, not a line of its own.
            seen: next == nil ? model.seenLabel : nil,
            maxWidth: ChatLayout.bubbleMaxWidth(in: width),
            authorAvatarPath: model.conversation.kind == .agent ? model.conversation.avatarPath : nil,
            issuePrefixes: model.issuePrefixes,
            highlight: highlight(for: message),
            opensFold: findOpen && find?.unfolded.contains(message.id) == true,
            steerNote: message.steer.map { (ChatSteer.label($0, agent: agentName), ChatSteer.symbol($0)) },
            onRetry: { Task { await model.retry(message) } },
            onSendNow: { Task { await model.sendNow() } },
            onDelete: { model.deleteQueued(message) },
            // No anchor: only as far as it takes.
            onExplain: { id in withAnimation(reduceMotion ? nil : .snappy) { proxy.scrollTo(id) } },
            companyId: model.conversation.company.id,
            menu: message.status == .sent ? social.map { AnyView(ChatSocialMenu(social: $0, messageId: message.id)) } : nil
        )
        .padding(.top, ChatLayout.gapAbove(startsRun: startsRun, startsDay: ChatTime.startsNewDay(message, after: previous)))
        .id(message.id)
        // Yours rises from the composer, replies rise and fade in.
        .transition(.asymmetric(insertion: .move(edge: .bottom).combined(with: .opacity), removal: .identity))
        if let social {
            ChatSocialRow(social: social, messageId: message.id, fromMe: message.fromMe, maxWidth: ChatLayout.bubbleMaxWidth(in: width))
        }
        actionCards(for: message)
    }

    /// A poll's options are buttons under it, so its bubble keeps only the question.
    private func pollQuestion(_ message: ChatModel.Message) -> ChatModel.Message {
        guard let poll = social?.polls[message.id] else { return message }
        return ChatModel.Message(id: message.id, body: "**Poll:** \(poll.question)", createdAt: message.createdAt, fromMe: message.fromMe,
                                 author: message.author, authorId: message.authorId, status: message.status)
    }

    /// Goes to a pinned message, reading older ones first when it is further back.
    private func show(_ pin: ChatPin) {
        Task {
            var pages = 0
            while !model.messages.contains(where: { $0.id == pin.id }), model.mayHaveOlder, pages < 10 {
                pages += 1
                guard let count = try? await model.loadOlder(), count > 0 else { break }
            }
            guard model.messages.contains(where: { $0.id == pin.id }) else {
                social?.error = "That message is too far back to show here."
                return
            }
            withAnimation(reduceMotion ? nil : .snappy) { scrollPosition.scrollTo(id: pin.id, anchor: .center) }
        }
    }

    /// How a bubble marks Find's words: nil when Find is closed or it holds none.
    private func highlight(for message: ChatModel.Message) -> ChatFind.Highlight? {
        guard findOpen, let find, !find.term.isEmpty, find.matches.contains(message.id) else { return nil }
        let current = find.currentId == message.id
        return ChatFind.Highlight(term: find.term, current: current, onLime: message.fromMe, anchor: current ? ChatFind.anchor(message.id) : nil)
    }

    /// The find bar takes the keyboard from the composer.
    private func openFind() {
        if find == nil { find = ChatFindModel(chat: model) }
        composerHadFocus = composerFocused
        composerFocused = false
        dictation.stop()
        withAnimation(reduceMotion ? nil : .snappy) { findOpen = true }
        findFocused = true
    }

    /// Done: the bar goes and the composer gets the keyboard back if it had it.
    private func closeFind() {
        findFocused = false
        withAnimation(reduceMotion ? nil : .snappy) { findOpen = false }
        find = nil
        if composerHadFocus { composerFocused = true }
    }

    /// John's last message, while the agent has not answered it.
    private var awaitingReply: ChatModel.Message? { ReplyStatus.awaiting(model.messages, conversation: model.conversation) }

    /// A chat with people. An agent's chat and a task's comments have pages of their own.
    private var hasDetails: Bool { model.conversation.kind != .agent && model.conversation.id.hasPrefix("chat:") }

    private var headerBar: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { headerAvatar; headerTitle }
            headerTitle
            HStack(spacing: 8) { headerAvatar; headerTitle }
        }
        .accessibilityElement(children: headerTask == nil ? .combine : .contain)
    }

    /// The agent this chat is with: its face and name open its page.
    @ViewBuilder
    private func opensAgent(_ label: some View) -> some View {
        if model.conversation.kind == .agent, !isTask, !model.conversation.isFocus, let id = model.conversation.agentId {
            Button { link = .agent(prefix: model.conversation.company.issuePrefix, id: id) } label: { label.contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens \(model.conversation.name)'s page")
        } else {
            label
        }
    }

    private var headerAvatar: some View {
        opensAgent(ChatAvatar(chat: model.conversation, size: 32, symbol: isTask ? "checklist" : nil)
            .dynamicTypeSize(.large))
        .accessibilityHidden(true)
    }

    private var headerTitle: some View {
        VStack(alignment: .leading, spacing: 1) {
            opensAgent(Text(barTitle ?? model.conversation.name).font(GS.font(.headline, .bold)).lineLimit(1))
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

    private var leadOffer: Agent? { askAbout?.leadOffer(for: model.conversation) }

    /// A task's conversation (opened from Tasks), not a chat.
    private var isTask: Bool { model.conversation.id.hasPrefix("task:") }

    /// This chat's page on the website; a task's page says its own.
    private var page: String? {
        let chat = model.conversation
        if isTask { return nil }
        if chat.isFocus { return chat.issueId.map { "issues/\($0)" } }
        return chat.kind == .agent ? chat.agentId.map { "chats/\($0)" } : chat.issueId.map { "messages/\($0)" }
    }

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
            ChatAvatar(chat: model.conversation, size: 104, turns: true)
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
        if model.conversation.isFocus {
            let lead = model.conversation.agentId.flatMap { model.conversation.names[$0] } ?? "the lead"
            return model.conversation.isWorking ? "\(lead) is working…" : "Focus session with \(lead)"
        }
        let what: String = switch model.conversation.kind {
        case .agent: ChatHeader.subtitle(isWorking: model.conversation.isWorking, task: headerTask?.task.title, status: model.conversation.status)
        case .direct: "Direct message"
        case .group: "Group"
        }
        return showsCompany ? "\(what) · \(model.conversation.company.name)" : what
    }

    /// One-tap answers when an agent has the last word: reply without typing.
    static let quickReplies = ["Go ahead", "Why?", "Make it shorter", "Show me first", "Thanks"]

    private var showsQuickReplies: Bool {
        model.conversation.kind == .agent && model.draft.isEmpty && model.pending.isEmpty
            && (model.messages.last.map { !$0.fromMe && actions?.answers(messageAt: $0.createdAt) != true } ?? false)
    }

    /// The website's composer: a floating card over the page, not a system bar.
    private var composer: some View {
        VStack(spacing: 6) {
            if model.messages.contains(where: { !$0.fromMe }) {
                TipView(GSTips.HoldMessage()).gsTip().padding(.horizontal, 12)
            }
            if showsQuickReplies {
                // Generated ones fill the composer to edit; the static ones send.
                // The sample company's agents know three answers, so those are its chips.
                let smart = SampleCompany.isOpen ? nil : smartReplies.replies(for: model.messages.last?.id)
                let fixed = SampleCompany.isOpen ? LookAround.questions.map(\.ask) : Self.quickReplies
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(smart ?? fixed, id: \.self) { reply in
                            Button {
                                model.draft = reply
                                if smart != nil { composerFocused = true; return }
                                sentCount += 1
                                Task { await model.send(steer: replyIsLive) }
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
                // Some of these send and some only fill the box, and they swap when suggestions are ready.
                .settles(on: [model.messages.last?.id ?? ""] + (smart ?? fixed))
                .gsTransition(.move(edge: .bottom).combined(with: .opacity))
            }
            if !model.pending.isEmpty, !recorder.isActive {
                PendingAttachmentsRow(model: model)
            }
            if replyIsLive, model.canSend {
                steerHint.gsTransition(.opacity)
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
        .animation(.snappy, value: replyIsLive && model.canSend)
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
                        await model.sendVoiceNote(audio: note.audio, transcript: note.transcript, steer: replyIsLive)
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
        ChatAttachButton(model: model, onVoiceNote: {
            // A voice note is an attachment (John, 17 Dec 2026); the mic dictates.
            composerFocused = false
            dictation.stop()
            Task { await recorder.start() }
        }, onPoll: social == nil ? nil : { startsPoll = true })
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
            // It takes the place of Send: a double tap there must not start listening.
            .settles(on: true)
        }
        if model.canSend {
            Button {
                send(asNewMessage: false)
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
            .keyboardShortcut(.return)
            .accessibilityHint(replyIsLive ? (ChatSteer.batches(model.conversation) ? "\(agentName) answers it with the current reply" : "Adds it to \(agentName)'s current reply") : "")
            // The website's choice: hold Send to keep it for a reply of its own.
            .contextMenu {
                if replyIsLive {
                    if ChatSteer.batches(model.conversation) {
                        Button("Answer with the current reply", systemImage: "text.bubble") { send(asNewMessage: false) }
                        // The server still batches chat follow-ups sent during a turn (GRE-9244).
                        Button { send(asNewMessage: true) } label: {
                            Label("Send as a new message", systemImage: "arrow.up.circle")
                            Text("\(agentName) may still answer it with the others")
                        }
                    } else {
                        Button("Add to the current reply", systemImage: "arrow.turn.down.right") { send(asNewMessage: false) }
                        Button("Send as a new message", systemImage: "arrow.up.circle") { send(asNewMessage: true) }
                    }
                }
            }
            .accessibilityAction(named: "Send as a new message") { send(asNewMessage: true) }
            .transition(.scale.combined(with: .opacity))
        }
    }

    private func send(asNewMessage: Bool) {
        dictation.stop()
        sentCount += 1
        let steer = ChatSteer.steers(replyStatus.status, asNewMessage: asNewMessage)
        Task { await model.send(steer: steer) }
    }

    /// The agent is writing a reply now (from the chat's live run).
    private var replyIsLive: Bool { ChatSteer.steers(replyStatus.status, asNewMessage: false) }

    /// Who is replying: the agent, or a focus session's lead.
    private var agentName: String {
        model.conversation.isFocus ? model.conversation.agentId.flatMap { model.conversation.names[$0] } ?? model.conversation.name
            : model.conversation.name
    }

    /// Above the composer while the agent replies: what Send will do.
    private var steerHint: some View {
        Label(ChatSteer.hint(batches: ChatSteer.batches(model.conversation), agent: agentName), systemImage: "arrow.turn.down.right")
            .font(GS.font(.caption))
            .foregroundStyle(GS.mutedForeground)
            .lineLimit(2)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 20)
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
    /// The widest a bubble may be; the rest of the row stays empty.
    var maxWidth: CGFloat = .infinity
    /// The sender's gem beside their name (agent chats).
    var authorAvatarPath: String? = nil
    /// Company prefixes whose task ids ("GRE-12") become links.
    var issuePrefixes: Set<String> = []
    /// Find in chat's words in this bubble; set only when it is a match.
    var highlight: ChatFind.Highlight? = nil
    /// Find's current match is in this folded reply: it opens.
    var opensFold = false
    /// Sent during a reply: what became of it, and its symbol.
    var steerNote: (text: String, symbol: String)? = nil
    let onRetry: () -> Void
    var onSendNow: () -> Void = {}
    var onDelete: () -> Void = {}
    /// Scrolls to "In short", by its id.
    var onExplain: (String) -> Void = { _ in }
    /// The chat's company, for reading a voice note's words aloud.
    var companyId: String? = nil
    /// More for the long-press menu (reactions and pin).
    var menu: AnyView? = nil
    /// Plays the voice note, when there is one; here so a failure shows under the bubble.
    @State var voice = VoiceNotePlayer()
    @Environment(\.gsamClient) private var client
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var pulses = false
    /// Apple's own sheet, with the person's own Translate settings.
    @State private var translating = false
    /// A reply's full height, so a long one folds (ChatLayout.folds).
    @State private var fullHeight: CGFloat = 0
    @State private var expanded = false
    /// "In short" is open under the bubble.
    @State private var explaining = false
    /// One line of a reply at the reading size; grows with Dynamic Type.
    @ScaledMetric(relativeTo: .body) private var lineHeight: CGFloat = 24
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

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
        VStack(alignment: message.fromMe ? .trailing : .leading, spacing: 4) {
            VStack(alignment: .leading, spacing: 4) {
                if showsAuthor, let author = message.author {
                    // Once per run, and quiet: the bubble is what matters.
                    HStack(spacing: 6) {
                        Avatar(name: author, who: message.authorId, imagePath: authorAvatarPath, size: 24)
                        Text(author)
                            .font(GS.font(.caption, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    .padding(.leading, 2)
                }
                bubble
            }
            .accessibilityElement(children: .combine)
            // Only a run's first message shows the name: say who wrote every one.
            .accessibilityLabel { label in
                if let highlight { Text(highlight.current ? "Current match" : "Match") }
                if let sender = Self.spokenSender(message, showsAuthor: showsAuthor) { Text(sender) }
                label
            }
            .accessibilityAction(named: "Copy") { copy() }
            .accessibilityActions {
                if !message.body.isEmpty { Button("Translate") { translating = true } }
                if canExplain { Button("In short") { explaining = true } }
            }
            if explaining {
                DecisionExplainBox(subject: .message(message.body, from: message.author),
                                   input: { ExplainDecision.input(message: message.body, wordCap: $0) },
                                   onClose: { explaining = false },
                                   onShown: { Task { try? await Task.sleep(for: .milliseconds(100)); onExplain("\(message.id)#short") } })
                    .frame(maxWidth: maxWidth, alignment: .leading)
                    .id("\(message.id)#short")
            }
            if message.status.isInOutbox {
                OutboxStatusLabel(status: message.status, onDelete: onDelete)
            } else if let steerNote, !message.status.isFailed {
                Label(steerNote.text, systemImage: steerNote.symbol)
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.trailing, 4)
                    .accessibilityAddTraits(.updatesFrequently)
            } else if case let .failed(reason) = message.status {
                Button(action: onRetry) {
                    Label("Not sent. Tap to try again.", systemImage: "exclamationmark.circle.fill")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.destructive)
                        .frame(minHeight: 44)
                }
                .accessibilityHint(reason)
            }
            if message.voiceNote != nil, voice.failed {
                voiceFailure
            }
        }
        .frame(maxWidth: .infinity, alignment: message.fromMe ? .trailing : .leading)
        .onChange(of: opensFold, initial: true) { _, opens in if opens { expanded = true } }
        // The current match pulses once as Find lands on it; Reduce Motion keeps it still.
        .onChange(of: highlight?.current == true, initial: true) { _, current in
            guard current, !reduceMotion else { return }
            withAnimation(.snappy(duration: 0.2)) { pulses = true }
            Task {
                try? await Task.sleep(for: .milliseconds(220))
                withAnimation(.snappy(duration: 0.3)) { pulses = false }
            }
        }
    }

    /// Under the bubble, in its own row: the words above stay clear.
    private var voiceFailure: some View {
        Button {
            guard let client else { return }
            Task { await voice.retry(client: client) }
        } label: {
            HStack(spacing: 4) {
                Image(systemName: "exclamationmark.circle")
                Text("Couldn't play")
                Text("·")
                Text("Retry").fontWeight(.semibold).foregroundStyle(GS.primary)
            }
            .font(GS.font(.caption))
            .foregroundStyle(GS.mutedForeground)
            .frame(minHeight: 44)
            .padding(.horizontal, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Couldn't play the voice note")
        .accessibilityHint("Tries again")
        .accessibilityAddTraits(.isButton)
    }

    /// A long reply can be put in one sentence, on the phone.
    private var canExplain: Bool {
        !message.fromMe && message.voiceNote == nil && message.body.count >= 400 && !explaining && CatchUp.summariser != nil
    }

    /// The time (and "Seen") inside the bubble, as in WhatsApp; none while
    /// the message waits in the outbox or failed, which say so underneath.
    private var footer: String? {
        if message.status.isInOutbox || message.status.isFailed { return nil }
        return message.status == .sending ? "Sending…" : ChatLayout.footer(time: ChatTime.clock(message.createdAt), seen: seen)
    }

    /// WhatsApp's bubble for both sides: yours lime on the right, theirs a
    /// card on the left, each hugging its words up to four fifths of the chat.
    private var bubble: some View {
        let fromMe = message.fromMe
        // Replies are Markdown; yours and voice transcripts are one Text.
        let blocks = fromMe || message.voiceNote != nil || message.body.isEmpty ? [] : RichText.blocks(message.body)
        let endsInText = !message.body.isEmpty && (blocks.isEmpty || RichText.endsInText(blocks))
        let folds = !fromMe && message.voiceNote == nil && ChatLayout.folds(height: fullHeight, lineHeight: lineHeight)
        // The time sits on the last line when there is room (the text keeps
        // a clear copy of it at its end), else on a line of its own.
        let reserve = endsInText ? footer : nil
        let timeOnLastLine = reserve != nil && !folds

        return VStack(alignment: .trailing, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                if let note = message.voiceNote {
                    VoiceNoteRow(attachment: note, fromMe: fromMe, player: voice, text: message.body, companyId: companyId)
                        .padding(.horizontal, 6)
                        .padding(.top, 4)
                }
                if !message.files.isEmpty {
                    // A photo fills the bubble, with a thin rim as in WhatsApp.
                    MessageAttachments(files: message.files, fromMe: fromMe)
                        .padding(4)
                }
                if !message.body.isEmpty {
                    words(blocks: blocks, reserve: reserve, folds: folds)
                        .padding(.horizontal, 12)
                        .padding(.top, message.voiceNote == nil && message.files.isEmpty ? 7 : 2)
                        .padding(.bottom, timeOnLastLine ? 7 : 2)
                        .overlay(alignment: .bottomTrailing) {
                            if timeOnLastLine, let footer {
                                // VoiceOver reads the clear copy in the text.
                                time(footer).padding(.trailing, 10).padding(.bottom, 6).accessibilityHidden(true)
                            }
                        }
                }
            }
            if folds {
                foldRow(time: footer, timeSpoken: reserve == nil)
            } else if !timeOnLastLine, let footer {
                time(footer).padding(.horizontal, 10).padding(.top, 2).padding(.bottom, 6)
            }
        }
        .background(shape.fill(fromMe ? GS.bubbleOut : GS.bubbleIn))
        .overlay { if !fromMe { shape.strokeBorder(GS.bubbleInBorder) } }
        // Find's current match: a firm rim (ink on your lime, the brand colour on theirs).
        .overlay { if highlight?.current == true { shape.strokeBorder(fromMe ? GS.bubbleOutText : GS.primary, lineWidth: 2) } }
        .scaleEffect(pulses ? 1.04 : 1, anchor: fromMe ? .trailing : .leading)
        .opacity(message.status == .sending || message.status == .queued ? 0.6 : 1)
        .contentShape(.contextMenuPreview, shape)
        .contextMenu {
            if message.status.isInOutbox {
                if message.status == .queued { Button("Send now", systemImage: "arrow.up.circle", action: onSendNow) }
                Button("Delete", systemImage: "trash", role: .destructive, action: onDelete)
            } else {
                menu
                // Copy and Share live here, not under the reply (APP-16).
                Button("Copy", systemImage: "doc.on.doc", action: copy)
                ShareLink(item: message.body) { Label("Share", systemImage: "square.and.arrow.up") }
                if !message.body.isEmpty { Button("Translate", systemImage: "translate") { translating = true } }
                if canExplain { Button("In short", systemImage: "sparkles") { explaining = true } }
            }
        }
        .translationPresentation(isPresented: $translating, text: translating ? String(Self.render(message.body, issuePrefixes: []).characters) : "")
        .frame(maxWidth: maxWidth, alignment: fromMe ? .trailing : .leading)
    }

    /// The message's words; a long reply shows its first lines over a fade.
    @ViewBuilder
    private func words(blocks: [RichText.Block], reserve: String?, folds: Bool) -> some View {
        let trailer = reserve.map { Text("  " + $0).font(GS.font(.caption2)).foregroundStyle(.clear) }
        if message.fromMe || message.voiceNote != nil {
            let fromMe = message.fromMe
            (Text(ChatFind.highlighted(Self.render(message.body, issuePrefixes: issuePrefixes), highlight)) + (trailer ?? Text("")))
                .font(GS.font(message.voiceNote == nil ? .body : .subheadline))
                .lineSpacing(2)
                // A voice note's transcript is quieter than a written reply.
                .foregroundStyle(fromMe ? GS.bubbleOutText : GS.mutedForeground)
                .tint(fromMe ? GS.bubbleOutText : GS.primary)
                .textSelection(.enabled)
                // Long messages and links wrap; never cut off with "…".
                .fixedSize(horizontal: false, vertical: true)
                // Find scrolls to the words of the current match.
                .id(highlight?.anchor ?? "\(message.id)#text")
        } else {
            RichTextView(blocks: blocks, issuePrefixes: issuePrefixes, trailer: trailer, highlight: highlight)
                .fixedSize(horizontal: false, vertical: true)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fullHeight = $0 }
                .folded(folds && !expanded, height: ChatLayout.foldedHeight(lineHeight: lineHeight))
        }
    }

    /// "Read more" (or "Show less"), "In short" and the time, under a long reply.
    /// VoiceOver already reads the whole reply, so the link is for the eye.
    private func foldRow(time footer: String?, timeSpoken: Bool) -> some View {
        GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: 12) {
            Group {
                Button(expanded ? "Show less" : "Read more") {
                    withAnimation(reduceMotion ? nil : .snappy) { expanded.toggle() }
                }
                if canExplain {
                    Button("In short", systemImage: "sparkles") { explaining = true }
                }
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primary)
            .buttonStyle(.plain)
            .lineLimit(1)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
            .padding(.vertical, typeSize.isAccessibilitySize ? 0 : -10)
            .accessibilityHidden(true)
            Spacer(minLength: 0)
            if let footer { time(footer).accessibilityHidden(!timeSpoken) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.leading, 12)
        .padding(.trailing, 10)
        .padding(.top, 4)
        .padding(.bottom, 6)
    }

    private func time(_ text: String) -> some View {
        Text(text)
            .font(GS.font(.caption2))
            .foregroundStyle(message.fromMe ? GS.bubbleOutText.opacity(0.65) : GS.mutedForeground)
            .lineLimit(1)
    }

    private func copy() {
        UIPasteboard.general.string = message.body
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

    /// Every message stands clear of the one before, by more than two paragraphs inside one do,
    /// and a new speaker by more again. The day pill already spaces a day's first message.
    static func gapAbove(startsRun: Bool, startsDay: Bool) -> CGFloat {
        startsDay ? 0 : startsRun ? 22 : 12
    }

    /// A reply folds to its first `foldedLines` lines with "Read more" once
    /// it runs past `foldsPastLines`, so the fold never hides a line or two.
    static let foldedLines: CGFloat = 12
    static let foldsPastLines: CGFloat = 14

    static func folds(height: CGFloat, lineHeight: CGFloat) -> Bool {
        lineHeight > 0 && height > lineHeight * foldsPastLines
    }

    static func foldedHeight(lineHeight: CGFloat) -> CGFloat {
        lineHeight * foldedLines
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
    /// "Working on Verify the December invoices", "Working now", or how it is ("Paused", "Needs help").
    /// One line: a title's line breaks become spaces; the view truncates the rest.
    static func subtitle(isWorking: Bool, task: String?, status: String? = nil) -> String {
        guard isWorking else { return status ?? "Idle" }
        let title = task?.split(whereSeparator: \.isWhitespace).joined(separator: " ") ?? ""
        return title.isEmpty ? "Working now" : "Working on \(title)"
    }

    /// The agent's task right now, as Team live shows it: only while it works.
    static func currentTask(agentId: String, in rows: [AgentRow]) -> TaskRow? {
        TeamLive.nodes(rows, waiting: []).first { $0.id == agentId }?.task
    }
}
