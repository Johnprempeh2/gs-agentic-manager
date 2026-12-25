import SwiftUI

/// "Ask Everest…": the lead agent one tap away on every tab, in the glass
/// strip above the tab bar (iOS 26+). Opens the lead's chat in a sheet.
struct AskLeadAccessory: View {
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var chat: Conversation?
    /// Opened by a long press: the sheet starts listening.
    @State private var listens = false

    private var lead: (Agent, Company)? {
        for group in messages.agents {
            if let lead = group.agents.lead(preferring: group.company.defaultChatAgentId) { return (lead, group.company) }
        }
        return nil
    }

    private var hasAgents: Bool { messages.agents.contains { !$0.agents.isEmpty } }
    /// The chats are in and nobody leads: the bar is the way to get a lead.
    private var needsLead: Bool {
        if case .loaded = messages.state { lead == nil } else { false }
    }
    private var leadStep: String { hasAgents ? "Choose your lead agent" : "Hire your first agent" }

    var body: some View {
        Button {
            if needsLead { return FirstRun.openLeadStep(hasAgents: hasAgents) }
            // A long press already opened it; its release is no second tap.
            if chat == nil { open(listening: false) }
        } label: {
            HStack(spacing: 10) {
                if let (agent, _) = lead {
                    Avatar(name: agent.name, imagePath: agent.avatarPath, size: 26, live: agent.isWorking)
                    Text("Ask \(agent.name)…")
                        .font(GS.font(.subheadline, .semibold))
                        .lineLimit(2)
                        .foregroundStyle(GS.foreground)
                } else {
                    Avatar(name: "?", symbol: "sparkles", size: 26)
                    Text(needsLead ? leadStep : "Ask your lead agent…")
                        .font(GS.font(.subheadline, .semibold))
                        .lineLimit(2)
                        .foregroundStyle(needsLead ? GS.foreground : GS.mutedForeground)
                }
                Spacer(minLength: 0)
                Image(systemName: needsLead ? "arrow.right.circle.fill" : "arrow.up.circle.fill")
                    .font(.title3)
                    .foregroundStyle(GS.primary)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(lead == nil && !needsLead)
        .accessibilityLabel(lead.map { "Ask \($0.0.name)" } ?? (needsLead ? leadStep : "Ask your agents"))
        .accessibilityHint(needsLead ? "Opens Settings" : "Opens a chat with your lead agent. Touch and hold to speak.")
        .simultaneousGesture(LongPressGesture(minimumDuration: 0.4).onEnded { _ in open(listening: true) })
        .accessibilityAction(named: "Speak") { open(listening: true) }
        .sensoryFeedback(.impact(weight: .medium), trigger: listens) { _, new in new }
        .sheet(item: $chat, onDismiss: { listens = false }) { conversation in
            AskLeadSheet(conversation: conversation, session: session, onSessionEnded: onSessionEnded, listening: listens)
        }
        .task { if case .loading = messages.state { await messages.loadIfStale() } }
    }

    private func open(listening: Bool) {
        guard let (agent, company) = lead else { return }
        listens = listening
        chat = messages.conversation(for: agent, in: company)
    }
}

/// A chat with the lead in a sheet; `draft` starts the composer with words to send.
struct AskLeadSheet: View {
    @State private var model: ChatModel
    @Environment(\.dismiss) private var dismiss
    let showsCompany: Bool
    let listening: Bool
    /// The keyboard comes up with the draft, ready to add to it.
    let focused: Bool

    init(conversation: Conversation, session: Session, onSessionEnded: @escaping @MainActor () -> Void, draft: String = "", listening: Bool = false, focused: Bool = false) {
        _model = State(initialValue: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded, draft: draft))
        showsCompany = session.companies.count > 1
        self.listening = listening
        self.focused = focused
    }

    var body: some View {
        NavigationStack {
            ChatView(model: model, showsCompany: showsCompany, dictates: true, listensOnAppear: listening, focusesOnAppear: focused)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") { dismiss() }
                    }
                }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackgroundInteraction(.enabled(upThrough: .medium))
    }
}

extension View {
    /// The glass strip above the tab bar, on iOS 26 and later.
    @ViewBuilder
    func gsBottomAccessory<Accessory: View>(@ViewBuilder _ accessory: () -> Accessory) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            tabViewBottomAccessory { accessory() }
        } else {
            self
        }
        #else
        self
        #endif
    }

    /// Masks what scrolls under the top buttons, for a page whose bar has no title.
    @ViewBuilder
    func gsHardTopEdge() -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) { scrollEdgeEffectStyle(.hard, for: .top) } else { self }
        #else
        self
        #endif
    }

    /// A bar pinned to the bottom of a scroll view. It insets the content by
    /// its height, and on iOS 26 also masks what scrolls under it.
    @ViewBuilder
    func gsBottomBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            // A hard edge: what scrolls under the bar is masked, not seen through the glass.
            safeAreaBar(edge: .bottom) { bar() }
                .scrollEdgeEffectStyle(.hard, for: .bottom)
        } else {
            safeAreaInset(edge: .bottom) { bar() }
        }
        #else
        safeAreaInset(edge: .bottom) { bar() }
        #endif
    }
}
