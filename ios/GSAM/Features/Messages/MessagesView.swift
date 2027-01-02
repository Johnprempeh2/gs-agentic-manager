import SwiftUI

/// Messages: every chat with agents and people, newest first. Built for one
/// hand: search pulls down from the top, New message sits by the thumb.
struct MessagesView: View {
    @Bindable var model: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var path: [Conversation] = []
    @State private var showingNewMessage = false
    /// The lead picker or the hire page, from the empty screen.
    @State private var link: AppLink?
    @FocusState private var searchFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @Environment(\.horizontalSizeClass) private var sizeClass
    /// The open chat when the list and the chat sit side by side (iPad, and
    /// large iPhones in landscape). On a narrow screen the chat is pushed instead.
    @State private var selection: Conversation?

    var body: some View {
        Group {
            if sizeClass == .regular {
                NavigationSplitView {
                    decorated(list(selection: $selection))
                } detail: {
                    NavigationStack {
                        if let selection {
                            chat(selection).id(selection.id)
                        } else {
                            GSEmptyState(
                                title: "Pick a chat",
                                symbol: "bubble.left.and.bubble.right",
                                message: "Choose a chat on the left, or start a new message."
                            )
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                            .gsTopGlow(height: 320)
                        }
                    }
                }
                // Up behind the tab bar, which was left white.
                .ignoresSafeArea(.container, edges: .top)
            } else {
                NavigationStack(path: $path) {
                    decorated(list(selection: nil))
                        .navigationDestination(for: Conversation.self) { chat($0) }
                }
            }
        }
        // Keep the open chat open when a window is resized across the
        // breakpoint (Split View, Stage Manager, rotating a Pro Max).
        .onChange(of: sizeClass) { _, newValue in
            if newValue == .regular {
                if let open = path.last { selection = open }
                path = []
            } else if let open = selection {
                path = [open]
            }
        }
        .onChange(of: model.pendingAgentId) { Task { await openPendingChat() } }
        .onChange(of: model.opensNewMessage, initial: true) { _, opens in
            if opens { model.opensNewMessage = false; showingNewMessage = true }
        }
        .alert("Pin not saved", isPresented: Binding(get: { model.pinError != nil }, set: { if !$0 { model.pinError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.pinError ?? "")
        }
        .task {
            await model.loadIfStale()
            await openPendingChat()
            #if DEBUG
            if DemoMode.opensFirstChat, let first = model.visible.first {
                DemoMode.opensFirstChat = false
                open(first)
            }
            if let id = DemoMode.opensAgentChat {
                DemoMode.opensAgentChat = nil
                model.pendingAgentId = id
                await openPendingChat()
            }
            if DemoMode.opensNewMessage {
                DemoMode.opensNewMessage = false
                showingNewMessage = true
            }
            #endif
        }
    }

    private var isEmpty: Bool {
        if case let .loaded(rows) = model.state { rows.isEmpty } else { false }
    }

    /// Any agent to message, in any company.
    private var hasAgents: Bool { model.agents.contains { !$0.agents.isEmpty } }

    private func open(_ conversation: Conversation) {
        if sizeClass == .regular {
            selection = conversation
        } else {
            path.append(conversation)
        }
    }

    private func chat(_ conversation: Conversation) -> some View {
        ChatView(
            model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
            showsCompany: session.companies.count > 1
        )
        .onAppear { model.markOpened(conversation.id) }
        .onDisappear { Task { await model.load() } }
    }

    /// Title, toolbar, the New message button and its sheet: the same in both layouts.
    private func decorated(_ list: some View) -> some View {
        list
            // Search is the one control row: pinned under the title, so
            // it is a thumb away however far the list has scrolled.
            .gsScreen("Messages", subtitle: model.unreadCount > 0 ? "\(model.unreadCount) unread" : nil, controls: {
                SearchField(text: $model.search, prompt: "Search names and messages", focused: $searchFocused)
            })
            .overlay(alignment: .bottomTrailing) {
                // Out of the way while searching, so it never covers results over the keyboard.
                // An empty list has its own buttons.
                if model.search.isEmpty, !searchFocused, !isEmpty { newMessageButton }
            }
            .appLink($link, session: session, onSessionEnded: onSessionEnded)
            .sheet(isPresented: $showingNewMessage) {
                NewMessageSheet(model: model) { conversation in
                    showingNewMessage = false
                    open(conversation)
                }
            }
    }

    /// With a selection, tapping a row selects it (side by side); without,
    /// the row pushes its chat.
    @ViewBuilder
    private func list(selection: Binding<Conversation?>?) -> some View {
        if let selection {
            styled(List(selection: selection) { rows })
        } else {
            styled(List { rows })
        }
    }

    /// Opens the agent chat a widget asked for, over whatever was open.
    private func openPendingChat() async {
        guard let chat = await model.findPendingChat() else { return }
        if sizeClass == .regular { selection = chat } else { path = [chat] }
    }

    /// One List from the first frame, with loading and errors laid over it.
    /// Search is the screen's control row rather than the bar's search
    /// drawer: on iOS 27 an always-shown drawer forces the small title.
    @ViewBuilder
    private var rows: some View {
        // Pinned chats on top (the lead first), then the rest; one list while searching.
        let all = model.visible
        let pinned = model.search.isEmpty ? all.filter(\.isPinned) : []
        let others = pinned.isEmpty ? all : all.filter { !$0.isPinned }
        if !pinned.isEmpty {
            Section {
                ForEach(pinned, content: row)
            } header: {
                GSSectionHeader("Pinned", symbol: "pin.fill")
            }
            Section {
                ForEach(others, content: row)
            } header: {
                if !others.isEmpty { GSSectionHeader("All chats") }
            }
        } else {
            ForEach(others, content: row)
        }
        GSNewButton.Room()
    }

    private func styled(_ list: some View) -> some View {
        list
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .gsScrollEdgeFade()
            .animation(reduceMotion ? nil : .snappy, value: model.visible.map(\.id))
            .gsRefreshable { await model.load() }
            .overlay { stateOverlay }
    }

    private func row(_ conversation: Conversation) -> some View {
        NavigationLink(value: conversation) {
            ConversationRow(conversation: conversation, showsCompany: session.companies.count > 1)
        }
        .gsHidesDisclosure()
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if conversation.unreadCount > 0 {
                Button {
                    Task { await model.markRead(conversation) }
                } label: {
                    Label("Read", systemImage: "envelope.open")
                }
                .tint(GS.primary)
            }
            if model.canTogglePin(conversation) {
                pinButton(conversation).tint(GS.live)
            }
        }
        .contextMenu {
            pinButton(conversation).disabled(!model.canTogglePin(conversation))
        }
        .accessibilityActions {
            if model.canTogglePin(conversation) { pinButton(conversation) }
        }
        .gsTransition(.move(edge: .top).combined(with: .opacity))
        .wsCardRow(selected: sizeClass == .regular && selection?.id == conversation.id)
    }

    private func pinButton(_ conversation: Conversation) -> some View {
        Button {
            Task { await model.togglePin(conversation) }
        } label: {
            if conversation.isPinned {
                Label("Unpin", systemImage: "pin.slash")
            } else if model.canTogglePin(conversation) {
                Label("Pin", systemImage: "pin")
            } else {
                Label("Pin (up to \(ChatPins.cap))", systemImage: "pin")
            }
        }
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load messages", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.visible.isEmpty {
                if model.search.isEmpty {
                    let action = FirstRun.messagesAction(hasAgents: hasAgents)
                    GSEmptyState(
                        title: "Your agents will appear here",
                        symbol: "person.2.wave.2",
                        message: hasAgents ? "Choose the agent that leads your team, and its chat opens here." : "Chat with your lead agent and the team it hires. Start by adding your first agent."
                    ) {
                        Button(action == .hireAgent ? "Hire an agent" : "Choose a lead agent") {
                            link = action.link(prefix: session.companies.first?.issuePrefix)
                        }
                        .buttonStyle(GSPrimaryButtonStyle())
                        if model.people.contains(where: { !$0.people.isEmpty }) {
                            Button("Message a person") { showingNewMessage = true }
                                .font(GS.font(.body, .semibold))
                                .foregroundStyle(GS.primary)
                                .buttonStyle(.gsTap)
                        }
                    }
                    .task { await model.loadPeople() }
                } else {
                    GSEmptyState(
                        title: "No results for \u{201C}\(model.search)\u{201D}",
                        symbol: "magnifyingglass",
                        message: "Check the spelling or try a name."
                    )
                    .padding(.top, 60)
                    .frame(maxHeight: .infinity, alignment: .top)
                }
            }
        }
    }

    @ViewBuilder
    private var newMessageButton: some View {
        // With nothing loaded there is nobody to write to, and it hid "Try again".
        if case .failed = model.state {} else {
            GSNewButton("New message") { showingNewMessage = true }.disabled(model.agents.isEmpty)
        }
    }
}

struct ConversationRow: View {
    let conversation: Conversation
    var showsCompany = false
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        if typeSize.isAccessibilitySize {
            stacked
        } else {
            regular
        }
    }

    /// At the largest text sizes: name, then message, then time, full width.
    private var stacked: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                ChatAvatar(chat: conversation, size: 44)
                    .dynamicTypeSize(.large)
                if conversation.unreadCount > 0 {
                    CountBadge(count: conversation.unreadCount)
                }
                if conversation.muted {
                    Image(systemName: "bell.slash").foregroundStyle(GS.mutedForeground).accessibilityLabel("Muted")
                }
                OutboxClock(conversationId: conversation.id)
            }
            HStack(spacing: 6) {
                Text(conversation.name)
                    .font(GS.font(.body, .bold))
                    .foregroundStyle(GS.foreground)
                if conversation.isPinned { PinMark() }
            }
            Text(conversation.subtitle)
                .font(GS.font(.subheadline))
                .foregroundStyle(conversation.unreadCount > 0 ? GS.foreground : GS.mutedForeground)
                .lineLimit(3)
            if conversation.isWorking { WorkingCaption() }
            if let at = conversation.lastMessageAt {
                Text(ChatTime.listLabel(for: at))
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var regular: some View {
        HStack(alignment: .center, spacing: 12) {
            ChatAvatar(chat: conversation, size: 44)
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline) {
                    Text(conversation.name)
                        .font(GS.font(size: 15, conversation.unreadCount > 0 ? .bold : .semibold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(1)
                    if conversation.isPinned { PinMark() }
                    Spacer(minLength: 8)
                    if let at = conversation.lastMessageAt {
                        Text(ChatTime.listLabel(for: at))
                            .lineLimit(1)
                            .fixedSize()
                            .font(GS.font(size: 12, conversation.unreadCount > 0 ? .semibold : .regular, relativeTo: .caption))
                            .foregroundStyle(conversation.unreadCount > 0 ? GS.foreground : GS.mutedForeground)
                    }
                }
                HStack(alignment: .center, spacing: 8) {
                    Text(conversation.subtitle)
                        .font(GS.font(size: 14, relativeTo: .subheadline))
                        .foregroundStyle(conversation.unreadCount > 0 ? GS.foreground : GS.mutedForeground)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    OutboxClock(conversationId: conversation.id)
                    if conversation.muted {
                        Image(systemName: "bell.slash")
                            .font(.footnote)
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityLabel("Muted")
                    }
                    if conversation.unreadCount > 0 {
                        CountBadge(count: conversation.unreadCount)
                    }
                }
                if conversation.isWorking { WorkingCaption() }
                if showsCompany {
                    Text(conversation.company.name)
                        .font(GS.font(size: 12, relativeTo: .caption))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
        }
        .frame(minHeight: 52)
        .accessibilityElement(children: .combine)
    }
}

/// The small pin by a pinned chat's name; VoiceOver reads "Pinned".
private struct PinMark: View {
    var body: some View {
        Image(systemName: "pin.fill")
            .font(GS.font(size: 10, relativeTo: .caption2))
            .foregroundStyle(GS.mutedForeground)
            .accessibilityLabel("Pinned")
    }
}

/// "Working…" under a chat whose agent is busy right now.
private struct WorkingCaption: View {
    @Environment(\.motion) private var motion

    var body: some View {
        HStack(spacing: 3) {
            Text("Working")
            Image(systemName: "ellipsis")
                .symbolEffect(.variableColor.iterative, isActive: motion.allows(visible: true))
                .foregroundStyle(GS.live)
        }
        .accessibilityElement(children: .ignore)
        .font(GS.font(size: 12, .semibold, relativeTo: .caption))
        .foregroundStyle(GS.primary)
        .accessibilityLabel("Working now")
    }
}

/// The button by the thumb that starts something new, floating over a tab's list.
struct GSNewButton: View {
    let title: String
    let action: () -> Void

    init(_ title: String, action: @escaping () -> Void) {
        self.title = title
        self.action = action
    }

    var body: some View {
        Button(action: action) {
            Label(title, systemImage: "plus")
                .font(GS.font(.body, .semibold))
                .padding(.horizontal, 20)
                .padding(.vertical, 14)
        }
        .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
        // Grows with text size, but never into a wall over the list.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .shadow(color: .black.opacity(0.18), radius: 12, y: 4)
        .padding(.trailing, 16)
        .padding(.bottom, 12)
    }

    /// The last row of the list under it, so the row before clears the button.
    struct Room: View {
        @ScaledMetric(relativeTo: .body) private var height: CGFloat = 72

        var body: some View {
            Color.clear.frame(height: height)
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
        }
    }
}

/// The emerald (day) or lime (night) filled button the website uses for the yes.
/// Disabled, it turns muted with muted text and a hairline, rather than fading
/// the lime away, so it stays readable in dark mode (APP-15).
struct GSPrimaryButtonStyle: ButtonStyle {
    enum Kind { case rounded, capsule }
    var shape: Kind = .rounded
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.dynamicTypeSize) private var typeSize

    static func colors(enabled: Bool) -> (fill: Color, text: Color) {
        enabled ? (GS.primary, GS.primaryForeground) : (GS.muted, GS.mutedForeground)
    }

    func makeBody(configuration: Configuration) -> some View {
        let colors = Self.colors(enabled: isEnabled)
        return configuration.label
            .font(GS.font(.body, .semibold))
            .foregroundStyle(colors.text)
            .padding(.horizontal, shape == .rounded ? 16 : 0)
            // The largest text fills 44 points on its own.
            .padding(.vertical, shape == .rounded && typeSize.isAccessibilitySize ? GS.Space.s : 0)
            .frame(minHeight: shape == .rounded ? 44 : nil)
            .background {
                if shape == .capsule {
                    Capsule().fill(colors.fill)
                        .overlay { if !isEnabled { Capsule().strokeBorder(GS.border) } }
                } else {
                    RoundedRectangle(cornerRadius: 12, style: .continuous).fill(colors.fill)
                        .overlay { if !isEnabled { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border) } }
                }
            }
            // A small capsule still gets a finger's height.
            .frame(minHeight: GS.Size.control)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.8 : 1)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

extension Conversation: Hashable {
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// A search box that scrolls with the list, so the large title stays large.
struct SearchField: View {
    @Binding var text: String
    let prompt: String
    /// Owned by the screen, so it can move things out of the keyboard's way.
    var focused: FocusState<Bool>.Binding

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(GS.mutedForeground)
            TextField(prompt, text: $text)
                .font(GS.font(size: 16, relativeTo: .body))
                .focused(focused)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !text.isEmpty {
                Button {
                    text = ""
                    focused.wrappedValue = true
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .foregroundStyle(GS.mutedForeground)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 44)
        .background(Capsule().fill(GS.card))
        .overlay(Capsule().strokeBorder(GS.border))
        .contentShape(Rectangle())
        .onTapGesture { focused.wrappedValue = true }
        .accessibilityElement(children: .contain)
    }
}

/// A chat's picture: the agent, the other person, or two of a group.
struct ChatAvatar: View {
    let chat: Conversation
    let size: CGFloat
    /// What stands in when nobody is known yet.
    var symbol: String?
    var turns = false

    var body: some View {
        if chat.kind == .group, chat.faces.count > 1 {
            ZStack {
                face(0).frame(width: size, height: size, alignment: .topLeading)
                face(1)
                    .background(Circle().fill(GS.background).padding(-size * 0.04))
                    .frame(width: size, height: size, alignment: .bottomTrailing)
            }
        } else {
            Avatar(name: chat.name, who: chat.personId, symbol: symbol ?? (chat.kind == .group ? "person.2" : nil),
                   imagePath: chat.avatarPath, size: size, live: chat.isWorking, turns: turns)
        }
    }

    private func face(_ index: Int) -> Avatar {
        Avatar(name: chat.names[chat.faces[index]] ?? chat.name, who: chat.faces[index], size: size * 0.68)
    }
}
