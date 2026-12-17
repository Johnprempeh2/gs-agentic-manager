import SwiftUI

/// "Ask Everest…": the lead agent one tap away on every tab, in the glass
/// strip above the tab bar (iOS 26+). Opens the lead's chat in a sheet.
struct AskLeadAccessory: View {
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var chat: Conversation?

    private var lead: (Agent, Company)? {
        for group in messages.agents {
            if let lead = group.agents.lead(preferring: group.company.defaultChatAgentId) { return (lead, group.company) }
        }
        return nil
    }

    var body: some View {
        Button {
            if let (agent, company) = lead { chat = messages.conversation(for: agent, in: company) }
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
                    Text("Ask your lead agent…")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                }
                Spacer(minLength: 0)
                Image(systemName: "arrow.up.circle.fill")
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
        .disabled(lead == nil)
        .accessibilityLabel(lead.map { "Ask \($0.0.name)" } ?? "Ask your agents")
        .accessibilityHint("Opens a chat with your lead agent")
        .sheet(item: $chat) { conversation in
            AskLeadSheet(conversation: conversation, session: session, onSessionEnded: onSessionEnded)
        }
        .task { if case .loading = messages.state { await messages.load() } }
    }
}

/// A chat with the lead in a sheet; `draft` starts the composer with words to send.
struct AskLeadSheet: View {
    @State private var model: ChatModel
    @Environment(\.dismiss) private var dismiss
    let showsCompany: Bool

    init(conversation: Conversation, session: Session, onSessionEnded: @escaping @MainActor () -> Void, draft: String = "") {
        let model = ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded)
        model.draft = draft
        _model = State(initialValue: model)
        showsCompany = session.companies.count > 1
    }

    var body: some View {
        NavigationStack {
            ChatView(model: model, showsCompany: showsCompany)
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
