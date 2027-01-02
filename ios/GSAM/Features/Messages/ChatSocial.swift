import Observation
import SwiftUI

// Reactions, pins and polls in a chat with people. The server answers each
// change with the whole new state, so nothing is counted here.
// Shapes follow packages/shared/src/team-chat.ts.

struct ChatReaction: Decodable, Equatable, Sendable {
    struct Person: Decodable, Equatable, Sendable { let name: String }
    let emoji: String
    let by: [Person]
    let mine: Bool

    /// The ones the server takes (`TEAM_CHAT_REACTIONS`), with words for VoiceOver.
    static let offered: [(emoji: String, name: String)] = [
        ("👍", "Thumbs up"), ("❤️", "Heart"), ("😂", "Laugh"), ("🎉", "Celebrate"), ("👀", "Looking"), ("✅", "Done"),
    ]
}

struct ChatPin: Decodable, Equatable, Identifiable, Sendable {
    let commentId: String
    let text: String
    let author: String
    var id: String { commentId }
}

struct ChatPoll: Decodable, Equatable, Sendable {
    struct Option: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let label: String
        let voters: [ChatReaction.Person]
    }
    let commentId: String
    let question: String
    let multiple: Bool
    let options: [Option]
    let mine: [String]
    let voted: Int
    let people: Int

    /// The whole vote after tapping one option: again takes it back, and a one-choice poll swaps.
    func choosing(_ id: String) -> [String] {
        if mine.contains(id) { return mine.filter { $0 != id } }
        return multiple ? mine + [id] : [id]
    }
}

extension GSAMClient {
    private struct Reactions: Decodable { let commentId: String; let reactions: [ChatReaction] }
    private struct OpenItems: Decodable { var pinned: [ChatPin]? = nil }

    func chatReactions(chatId: String) async throws -> [String: [ChatReaction]] {
        Self.byMessage(try await send("GET", "/api/team-chats/\(chatId)/reactions"))
    }

    func react(chatId: String, messageId: String, emoji: String, on: Bool) async throws -> [String: [ChatReaction]] {
        let body: [String: JSONValue] = ["emoji": .string(emoji), "on": .bool(on)]
        return Self.byMessage(try await send("PUT", "/api/team-chats/\(chatId)/messages/\(messageId)/reactions", rawBody: JSONEncoder().encode(body)))
    }

    private static func byMessage(_ rows: [Reactions]) -> [String: [ChatReaction]] {
        Dictionary(rows.map { ($0.commentId, $0.reactions) }, uniquingKeysWith: { $1 })
    }

    /// Newest pin first.
    func chatPins(chatId: String) async throws -> [ChatPin] {
        let items: OpenItems = try await send("GET", "/api/team-chats/\(chatId)/open-items")
        return items.pinned ?? []
    }

    func pinMessage(chatId: String, messageId: String, pinned: Bool) async throws -> [ChatPin] {
        let items: OpenItems = try await send("PUT", "/api/team-chats/\(chatId)/messages/\(messageId)/pin", rawBody: JSONEncoder().encode(["pinned": pinned]))
        return items.pinned ?? []
    }

    func chatPolls(chatId: String) async throws -> [ChatPoll] {
        try await send("GET", "/api/team-chats/\(chatId)/polls")
    }

    func vote(chatId: String, messageId: String, optionIds: [String]) async throws -> [ChatPoll] {
        try await send("PUT", "/api/team-chats/\(chatId)/polls/\(messageId)/vote", rawBody: JSONEncoder().encode(["optionIds": optionIds]))
    }
}

@MainActor
@Observable
final class ChatSocial {
    private(set) var reactions: [String: [ChatReaction]] = [:]
    private(set) var pins: [ChatPin] = []
    private(set) var polls: [String: ChatPoll] = [:]
    private(set) var working = false
    var error: String?

    @ObservationIgnored private let client: GSAMClient
    @ObservationIgnored private let chatId: String
    /// Goes up with each change, so a read that began before one cannot undo it on screen.
    @ObservationIgnored private var changes = 0

    init(client: GSAMClient, chatId: String) {
        self.client = client
        self.chatId = chatId
    }

    /// Reads now, then about as often as "Seen", until the chat closes.
    func run() async {
        while !Task.isCancelled {
            await load()
            do { try await Task.sleep(for: .seconds(10)) } catch { return }
        }
    }

    /// An older server has none of these: the chat then shows none.
    func load() async {
        let before = changes
        async let reactions = try? client.chatReactions(chatId: chatId)
        async let pins = try? client.chatPins(chatId: chatId)
        async let polls = try? client.chatPolls(chatId: chatId)
        let fresh = await (reactions, pins, polls)
        guard before == changes, !working else { return }
        if let value = fresh.0, value != self.reactions { self.reactions = value }
        if let value = fresh.1, value != self.pins { self.pins = value }
        if let value = fresh.2 { keep(value) }
    }

    func isPinned(_ id: String) -> Bool { pins.contains { $0.id == id } }

    func react(_ id: String, _ emoji: String) async {
        let mine = reactions[id]?.first { $0.emoji == emoji }?.mine == true
        await act { self.reactions = try await self.client.react(chatId: self.chatId, messageId: id, emoji: emoji, on: !mine) }
    }

    func pin(_ id: String) async {
        await act { self.pins = try await self.client.pinMessage(chatId: self.chatId, messageId: id, pinned: !self.isPinned(id)) }
    }

    func vote(_ poll: ChatPoll, _ option: String) async {
        await act { self.keep(try await self.client.vote(chatId: self.chatId, messageId: poll.commentId, optionIds: poll.choosing(option))) }
    }

    func startPoll(question: String, options: [String], multiple: Bool) async throws {
        try await client.change("POST", "/api/team-chats/\(chatId)/polls", [
            "question": .string(question), "options": .array(options.map(JSONValue.string)), "multiple": .bool(multiple),
        ])
        await load()
    }

    private func keep(_ list: [ChatPoll]) {
        let next = Dictionary(list.map { ($0.commentId, $0) }, uniquingKeysWith: { $1 })
        if next != polls { polls = next }
    }

    private func act(_ change: () async throws -> Void) async {
        guard !working else { return }
        working = true
        changes += 1
        defer { working = false }
        do { try await change() } catch { self.error = error.localizedDescription }
    }
}

/// In a message's long-press menu.
struct ChatSocialMenu: View {
    let social: ChatSocial
    let messageId: String

    var body: some View {
        ControlGroup {
            ForEach(ChatReaction.offered, id: \.emoji) { item in
                Button { Task { await social.react(messageId, item.emoji) } } label: { Text(item.emoji) }
                    .accessibilityLabel(item.name)
            }
        }
        .controlGroupStyle(.palette)
        Button(social.isPinned(messageId) ? "Unpin" : "Pin", systemImage: social.isPinned(messageId) ? "pin.slash" : "pin") {
            Task { await social.pin(messageId) }
        }
    }
}

/// Under a message: its poll's options, and who reacted.
struct ChatSocialRow: View {
    let social: ChatSocial
    let messageId: String
    let fromMe: Bool
    let maxWidth: CGFloat

    var body: some View {
        let reactions = social.reactions[messageId] ?? []
        let poll = social.polls[messageId]
        if poll != nil || !reactions.isEmpty {
            VStack(alignment: fromMe ? .trailing : .leading, spacing: 6) {
                if let poll { options(poll) }
                if !reactions.isEmpty {
                    HStack(spacing: 6) {
                        ForEach(reactions, id: \.emoji) { chip($0) }
                    }
                }
            }
            .frame(maxWidth: maxWidth, alignment: fromMe ? .trailing : .leading)
            .frame(maxWidth: .infinity, alignment: fromMe ? .trailing : .leading)
            .padding(.top, 4)
            .padding(.bottom, 8)
            .disabled(social.working)
        }
    }

    private func chip(_ reaction: ChatReaction) -> some View {
        Button { Task { await social.react(messageId, reaction.emoji) } } label: {
            HStack(spacing: 4) {
                Text(reaction.emoji)
                if reaction.by.count > 1 { Text("\(reaction.by.count)").monospacedDigit() }
            }
            .font(GS.font(.caption, .semibold))
            .foregroundStyle(GS.foreground)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Capsule().fill(reaction.mine ? GS.primary.opacity(0.18) : GS.card))
            .overlay(Capsule().strokeBorder(reaction.mine ? GS.primary : GS.border))
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(ChatReaction.offered.first { $0.emoji == reaction.emoji }?.name ?? reaction.emoji), from \(reaction.by.map(\.name).formatted(.list(type: .and)))")
        .accessibilityHint(reaction.mine ? "Takes yours away" : "Adds yours")
        .accessibilityAddTraits(reaction.mine ? .isSelected : [])
    }

    private func options(_ poll: ChatPoll) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(poll.options) { option in
                let picked = poll.mine.contains(option.id), names = option.voters.map(\.name).formatted(.list(type: .and))
                Button { Task { await social.vote(poll, option.id) } } label: {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Image(systemName: picked ? "checkmark.circle.fill" : "circle").foregroundStyle(picked ? GS.primary : GS.mutedForeground)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(option.label).font(GS.font(.subheadline, .medium)).foregroundStyle(GS.foreground)
                            if !names.isEmpty { Text(names).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                        }
                        Spacer(minLength: 8)
                        Text("\(option.voters.count)").font(GS.font(.subheadline)).monospacedDigit().foregroundStyle(GS.mutedForeground)
                    }
                    .multilineTextAlignment(.leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(minHeight: 44)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(picked ? GS.primary : GS.border))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(option.label), \(names.isEmpty ? "no votes" : "votes from \(names)")")
                .accessibilityHint(picked ? "Takes your vote back" : "Votes for this")
                .accessibilityAddTraits(picked ? .isSelected : [])
            }
            Text("\(poll.voted) of \(poll.people) voted\(poll.multiple ? ". Choose any." : "")")
                .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
        }
    }
}

/// The pinned message above the chat. Each tap goes to the next pin.
struct ChatPinBar: View {
    let pins: [ChatPin]
    let show: (ChatPin) -> Void
    @State private var index = 0

    var body: some View {
        if !pins.isEmpty {
            let pin = pins[index % pins.count]
            Button {
                show(pin)
                index = (index + 1) % pins.count
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "pin.fill").foregroundStyle(GS.primary)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(pins.count > 1 ? "Pinned \(index % pins.count + 1) of \(pins.count)" : "Pinned")
                            .font(GS.font(.caption, .semibold)).foregroundStyle(GS.primary)
                        Text(pin.text).font(GS.font(.footnote)).foregroundStyle(GS.foreground).lineLimit(1)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .padding(.horizontal, ChatLayout.sideMargin)
            .padding(.vertical, 6)
            .accessibilityLabel("Pinned message from \(pin.author): \(pin.text)")
            .accessibilityHint("Goes to it in the chat")
        }
    }
}

/// A question and two to ten answers.
struct NewPollView: View {
    let start: (String, [String], Bool) async throws -> Void
    @State private var question = ""
    @State private var options = ["", ""]
    @State private var multiple = false
    @State private var sending = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    private var unsaved: Bool { CancelButton.typed(question, options.joined()) }

    /// The answers to send, or nil while it is not a poll yet (the server's own limits).
    static func ready(_ question: String, _ options: [String]) -> [String]? {
        let kept = options.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        let title = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...200).contains(title.count), (2...10).contains(kept.count), kept.allSatisfy({ $0.count <= 80 }),
              Set(kept.map { $0.lowercased() }).count == kept.count else { return nil }
        return kept
    }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                SettingsSection {
                    SettingsField(title: "Question", text: $question, prompt: "When shall we meet?", lines: 1...4)
                }
                SettingsSection {
                    ForEach(options.indices, id: \.self) { SettingsField(title: "Answer \($0 + 1)", text: $options[$0]) }
                    if options.count < 10 { Button("Add an answer", systemImage: "plus") { options.append("") } }
                } header: {
                    Text("Answers")
                } footer: {
                    Text("Two to ten, each different.")
                }
                SettingsSection {
                    Toggle("People can choose more than one", isOn: $multiple)
                    if let failure { Text(failure).foregroundStyle(GS.destructive) }
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle("New poll")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Send") { send() }.disabled(sending || Self.ready(question, options) == nil)
                }
            }
        }
        .interactiveDismissDisabled(sending || unsaved)
    }

    private func send() {
        guard let kept = Self.ready(question, options) else { return }
        sending = true
        failure = nil
        Task {
            do {
                try await start(question.trimmingCharacters(in: .whitespacesAndNewlines), kept, multiple)
                dismiss()
            } catch { failure = error.localizedDescription }
            sending = false
        }
    }
}
