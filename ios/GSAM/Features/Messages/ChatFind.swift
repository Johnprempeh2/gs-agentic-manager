import Foundation
import Observation
import SwiftUI

/// Find in chat: which messages hold the words, newest first, and where the
/// arrows are. Matches are whole messages, so "3 of 12" counts messages.
@MainActor
@Observable
final class ChatFindModel {
    enum Older: Equatable {
        case idle
        /// Loading older pages: how many messages are in so far.
        case loading(Int)
        /// No older messages, or the cap was reached.
        case done
        case failed(String)
    }

    /// The most messages "Search older messages" loads into the chat.
    static let cap = 500

    /// What John types; `term` follows it once typing pauses.
    private(set) var text = ""
    private(set) var term = ""
    /// Matching message ids, newest first.
    private(set) var matches: [String] = []
    private(set) var current = 0
    private(set) var older: Older = .idle
    /// Folded replies opened because they held the current match.
    private(set) var unfolded: Set<String> = []

    @ObservationIgnored let chat: ChatModel
    @ObservationIgnored private let debounce: Duration
    @ObservationIgnored private var pending: Task<Void, Never>?

    init(chat: ChatModel, debounce: Duration = .milliseconds(200)) {
        self.chat = chat
        self.debounce = debounce
    }

    var currentId: String? { matches.indices.contains(current) ? matches[current] : nil }

    /// "3 of 12", "No matches", or nothing before a word is typed.
    var counter: String {
        if term.isEmpty { return "" }
        return matches.isEmpty ? "No matches" : "\(current + 1) of \(matches.count)"
    }

    /// Whether "Search older messages" has anything to load.
    var canSearchOlder: Bool {
        chat.mayHaveOlder && chat.messages.count < Self.cap && older != .done && !isLoadingOlder
    }

    var isLoadingOlder: Bool {
        if case .loading = older { return true }
        return false
    }

    /// Typing: the search runs once it pauses for `debounce`.
    func type(_ text: String) {
        self.text = text
        pending?.cancel()
        pending = Task { [debounce] in
            try? await Task.sleep(for: debounce)
            guard !Task.isCancelled else { return }
            search(text)
        }
    }

    /// Searches at once (a demo, or after older messages load).
    func search(_ text: String) {
        self.text = text
        term = text.trimmingCharacters(in: .whitespacesAndNewlines)
        current = 0
        matches = []
        refresh()
    }

    /// The matches again, after messages arrive or load; the current one stays put.
    func refresh() {
        let keep = currentId
        let server = chat.session.client.baseURL
        matches = term.isEmpty ? [] : chat.messages.reversed()
            .filter { ChatFind.matches(term, in: $0, server: server) }
            .map(\.id)
        current = keep.flatMap { matches.firstIndex(of: $0) } ?? 0
        openCurrent()
    }

    /// The return key and the up arrow: the next older match, wrapping to the newest.
    func next() { step(1) }

    /// The down arrow: the next newer match, wrapping to the oldest.
    func previous() { step(-1) }

    private func step(_ by: Int) {
        guard !matches.isEmpty else { return }
        current = (current + by + matches.count) % matches.count
        openCurrent()
    }

    private func openCurrent() {
        if let currentId { unfolded.insert(currentId) }
    }

    /// Loads older pages until there are no more or the chat holds `cap` messages, then searches them too.
    func searchOlder(pageSize: Int = 100) async {
        guard !isLoadingOlder else { return }
        older = .loading(chat.messages.count)
        do {
            while chat.mayHaveOlder, chat.messages.count < Self.cap, !Task.isCancelled {
                try await chat.loadOlder(limit: min(pageSize, Self.cap - chat.messages.count))
                older = .loading(chat.messages.count)
                refresh()
            }
            older = .done
        } catch is CancellationError {
            older = .idle
        } catch {
            older = .failed(error.localizedDescription)
        }
        refresh()
    }
}

/// What a message is searched by, and how a found word is marked.
enum ChatFind {
    /// Case and accents ignored, across the words as typed, as rendered
    /// (Markdown marks and link addresses gone), file names and link card titles.
    static func matches(_ term: String, in message: ChatModel.Message, server: URL?) -> Bool {
        let needle = SearchText.fold(term)
        guard !needle.isEmpty else { return false }
        return searchable(message, server: server).contains { SearchText.fold($0).contains(needle) }
    }

    static func searchable(_ message: ChatModel.Message, server: URL?) -> [String] {
        var fields = [message.body, rendered(message.body)]
        fields += message.files.compactMap(\.originalFilename)
        if let note = message.voiceNote?.originalFilename { fields.append(note) }
        for card in ChatLinkCards.cards(for: message, server: server) {
            fields += [card.title, card.subtitle]
        }
        return fields
    }

    /// The text a reader sees once Markdown is drawn.
    static func rendered(_ body: String) -> String {
        RichText.blocks(body).map(rendered).joined(separator: "\n")
    }

    static func rendered(_ block: RichText.Block) -> String {
        switch block {
        case let .heading(_, text), let .paragraph(text), let .quote(text): plain(text)
        case let .list(items): items.map { plain($0.text) }.joined(separator: "\n")
        case let .code(_, text): text
        case let .table(header, rows): ([header] + rows).map { $0.map(plain).joined(separator: " ") }.joined(separator: "\n")
        case .rule: ""
        }
    }

    /// The scroll id of the words Find is on, so a long reply scrolls to them, not its middle.
    static func anchor(_ messageId: String) -> String { "\(messageId)#find" }

    /// The first block of a reply that shows `term`.
    static func block(holding term: String, in blocks: [RichText.Block]) -> Int? {
        let needle = SearchText.fold(term)
        return blocks.firstIndex { SearchText.fold(rendered($0)).contains(needle) }
    }

    private static func plain(_ text: String) -> String {
        String(RichText.inline(text).characters)
    }

    /// How one bubble marks the words: every match washed, the current one solid.
    struct Highlight: Equatable {
        let term: String
        let current: Bool
        /// Your lime bubble, where a lime wash would not show.
        let onLime: Bool
        /// The scroll id for the words, on the current match.
        var anchor: String? = nil
    }

    static func highlighted(_ text: AttributedString, _ highlight: Highlight?) -> AttributedString {
        guard let highlight, !highlight.term.isEmpty else { return text }
        var text = text
        let plain = String(text.characters)
        var start = plain.startIndex
        while start < plain.endIndex,
              let range = plain.range(of: highlight.term, options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], range: start ..< plain.endIndex) {
            start = range.upperBound
            let lower = text.characters.index(text.startIndex, offsetBy: plain.distance(from: plain.startIndex, to: range.lowerBound))
            let upper = text.characters.index(lower, offsetBy: plain.distance(from: range.lowerBound, to: range.upperBound))
            switch (highlight.current, highlight.onLime) {
            case (true, false):
                text[lower ..< upper].backgroundColor = GS.findCurrent
                text[lower ..< upper].foregroundColor = GS.findCurrentText
            case (true, true):
                text[lower ..< upper].backgroundColor = GS.findCurrentText
                text[lower ..< upper].foregroundColor = GS.findCurrent
            case (false, false):
                text[lower ..< upper].backgroundColor = GS.findWash
            case (false, true):
                text[lower ..< upper].backgroundColor = GS.findWashOnLime
            }
        }
        return text
    }
}

/// The bar over the thread: the field, "3 of 12", the arrows and Done, and
/// "Search older messages" while the chat has more.
struct ChatFindBar: View {
    let find: ChatFindModel
    var focused: FocusState<Bool>.Binding
    let onDone: () -> Void

    var body: some View {
        VStack(spacing: 6) {
            // Two rows at the largest text sizes: one was wider than the screen and pushed the chat off it.
            GSAdaptiveStack(spacing: 4) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                    TextField("Find in chat", text: Binding(get: { find.text }, set: { find.type($0) }))
                        .font(GS.font(.body))
                        .focused(focused)
                        .submitLabel(.search)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onSubmit {
                            find.next()
                            // Return steps on; the keyboard stays.
                            focused.wrappedValue = true
                        }
                    if !find.counter.isEmpty {
                        Text(find.counter)
                            .font(GS.font(.caption, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                            .monospacedDigit()
                            .lineLimit(1)
                            .fixedSize()
                            .accessibilityHidden(true)
                    }
                }
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Capsule().fill(GS.muted))
                HStack(spacing: 4) {
                    arrow("chevron.up", label: "Older match", action: find.next)
                    arrow("chevron.down", label: "Newer match", action: find.previous)
                    Button("Done", action: onDone)
                        .font(GS.font(.body, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .buttonStyle(.plain)
                }
            }
            olderRow
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(GS.card)
        .overlay(alignment: .bottom) { Rectangle().fill(GS.border).frame(height: 1) }
        .onChange(of: find.counter) { _, counter in
            if !counter.isEmpty { AccessibilityNotification.Announcement(counter).post() }
        }
    }

    private func arrow(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(GS.font(.body, .semibold))
                .foregroundStyle(find.matches.isEmpty ? GS.mutedForeground : GS.primary)
                .gsIconButton()
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(find.matches.isEmpty)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private var olderRow: some View {
        switch find.older {
        case let .loading(count):
            HStack(spacing: 8) {
                ProgressView()
                Text("Searching older messages… \(count) of up to \(ChatFindModel.cap)")
            }
            .font(GS.font(.footnote))
            .foregroundStyle(GS.mutedForeground)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            .accessibilityElement(children: .combine)
        case let .failed(reason):
            Button { Task { await find.searchOlder() } } label: {
                Label("Older messages did not load. Try again.", systemImage: "exclamationmark.circle")
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }
            .font(GS.font(.footnote, .semibold))
            .foregroundStyle(GS.destructive)
            .buttonStyle(.plain)
            .accessibilityHint(reason)
        case .done where find.chat.mayHaveOlder:
            Text("Searched the latest \(find.chat.messages.count) messages")
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .frame(maxWidth: .infinity, alignment: .leading)
        default:
            if find.canSearchOlder {
                Button { Task { await find.searchOlder() } } label: {
                    Label("Search older messages", systemImage: "clock.arrow.circlepath")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.plain)
                .accessibilityHint("Loads up to \(ChatFindModel.cap) messages and searches them")
            }
        }
    }
}
