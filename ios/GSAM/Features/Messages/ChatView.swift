import SwiftUI

/// One chat, laid out like Messages on iPhone: newest at the bottom, the
/// composer above the keyboard, replies arriving on their own.
struct ChatView: View {
    @State var model: ChatModel
    var showsCompany = false
    /// Shown above the messages (a task's card when this is a task's comments).
    var header: AnyView? = nil
    var composerPrompt: String? = nil
    @FocusState private var composerFocused: Bool
    @State private var sentCount = 0

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 2) {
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
                ForEach(Array(model.messages.enumerated()), id: \.element.id) { index, message in
                    let previous = index > 0 ? model.messages[index - 1] : nil
                    let next = index + 1 < model.messages.count ? model.messages[index + 1] : nil
                    if ChatTime.startsNewDay(message, after: previous) {
                        Text(ChatTime.dayLabel(for: message.createdAt))
                            .font(GS.font(.caption, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                            .padding(.top, 16)
                            .padding(.bottom, 6)
                    }
                    MessageBubble(
                        message: message,
                        showsAuthor: model.conversation.kind != .agent && !message.fromMe
                            && (previous?.author != message.author || previous?.fromMe == true),
                        endsRun: next == nil || next?.fromMe != message.fromMe || next?.author != message.author,
                        onRetry: { Task { await model.retry(message) } }
                    )
                    .id(message.id)
                }
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
        .defaultScrollAnchor(header == nil ? .bottom : .top)
        // A comfortable column on iPad; bubbles still sit left and right within it.
        .gsReadableWidth(860)
        .scrollDismissesKeyboard(.interactively)
        .background(GS.background)
        .safeAreaInset(edge: .bottom) { composer }
        .navigationTitle(model.conversation.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if showsCompany {
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text(model.conversation.name).font(GS.font(.headline, .bold))
                        Text(model.conversation.company.name)
                            .font(GS.font(.caption2))
                            .foregroundStyle(GS.mutedForeground)
                    }
                }
            }
        }
        .toolbar(.hidden, for: .tabBar)
        .sensoryFeedback(.impact(weight: .light), trigger: sentCount)
        .task { await model.run() }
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

    private var composer: some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(composerPrompt ?? "Message \(model.conversation.name)", text: $model.draft, axis: .vertical)
                .font(GS.font(.body))
                .lineLimit(1 ... 6)
                .focused($composerFocused)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(GS.card))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(GS.border))
            Button {
                sentCount += 1
                Task { await model.send() }
            } label: {
                Image(systemName: "arrow.up")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(GS.primaryForeground)
                    .frame(width: 38, height: 38)
                    .background(Circle().fill(GS.primary))
            }
            .disabled(!model.canSend)
            .opacity(model.canSend ? 1 : 0.35)
            .accessibilityLabel("Send")
            .padding(.bottom, 2)
        }
        .padding(.horizontal, 12)
        .padding(.top, 8)
        .padding(.bottom, 8)
        .background(.bar)
    }
}

struct MessageBubble: View {
    let message: ChatModel.Message
    let showsAuthor: Bool
    let endsRun: Bool
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: message.fromMe ? .trailing : .leading, spacing: 3) {
            if showsAuthor, let author = message.author {
                Text(author)
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, 12)
                    .padding(.top, 8)
            }
            HStack {
                if message.fromMe { Spacer(minLength: 48) }
                Text(Self.render(message.body))
                    .font(GS.font(.body))
                    .foregroundStyle(message.fromMe ? GS.primaryForeground : GS.foreground)
                    .tint(message.fromMe ? GS.primaryForeground : GS.primary)
                    .textSelection(.enabled)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(
                        RoundedRectangle(cornerRadius: 18, style: .continuous)
                            .fill(message.fromMe ? GS.primary : GS.card)
                    )
                    .overlay {
                        if !message.fromMe {
                            RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border)
                        }
                    }
                    .opacity(message.status == .sending ? 0.6 : 1)
                if !message.fromMe { Spacer(minLength: 48) }
            }
            // On iPad and in landscape, a bubble stops at a readable width.
            .frame(maxWidth: Adaptive.bubbleMaxWidth)
            if case let .failed(reason) = message.status {
                Button(action: onRetry) {
                    Label("Not sent. Tap to try again.", systemImage: "exclamationmark.circle.fill")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.destructive)
                }
                .accessibilityHint(reason)
            } else if endsRun {
                Text(message.status == .sending ? "Sending…" : message.createdAt.formatted(date: .omitted, time: .shortened))
                    .font(GS.font(.caption2))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, 6)
                    .padding(.bottom, 6)
            }
        }
        .frame(maxWidth: .infinity, alignment: message.fromMe ? .trailing : .leading)
        .accessibilityElement(children: .combine)
    }

    /// Messages are Markdown: bold, links and code render; block layout stays as typed.
    static func render(_ body: String) -> AttributedString {
        (try? AttributedString(
            markdown: body,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        )) ?? AttributedString(body)
    }
}

/// Times as Messages shows them: today a clock, this week a weekday, else a date.
enum ChatTime {
    static func listLabel(for date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        if calendar.isDate(date, inSameDayAs: now) {
            return date.formatted(date: .omitted, time: .shortened)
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
