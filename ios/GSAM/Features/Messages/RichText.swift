import SwiftUI

/// An agent's reply as the AI chat apps show it: Markdown blocks laid out
/// natively (headings, lists, quotes, code, tables), not raw "#" and "|".
/// ponytail: a line-based parser for the common cases; anything it does not
/// know stays a paragraph. Swap for swift-markdown if agents need more.
enum RichText {
    enum Block: Equatable {
        case heading(level: Int, text: String)
        case paragraph(String)
        case list([ListItem])
        case quote(String)
        case code(language: String?, text: String)
        case table(header: [String], rows: [[String]])
        case rule
    }

    struct ListItem: Equatable {
        /// 0 at the margin, 1 nested once (deeper nests as 1).
        var level: Int
        /// "3." for a numbered item, nil for a bullet.
        var number: String?
        var text: String
    }

    static func blocks(_ source: String) -> [Block] {
        let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var blocks: [Block] = []
        var paragraph: [String] = []
        var index = 0

        func flush() {
            let text = paragraph.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { blocks.append(.paragraph(text)) }
            paragraph = []
        }

        while index < lines.count {
            let line = lines[index]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.hasPrefix("```") {
                flush()
                let language = trimmed.dropFirst(3).trimmingCharacters(in: .whitespaces)
                var code: [String] = []
                index += 1
                // An unclosed fence (a reply still streaming) runs to the end.
                while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                    code.append(lines[index])
                    index += 1
                }
                blocks.append(.code(language: language.isEmpty ? nil : language, text: code.joined(separator: "\n")))
                index += 1
                continue
            }
            if trimmed.isEmpty {
                flush()
                index += 1
                continue
            }
            if let heading = trimmed.firstMatch(of: /^(#{1,6})\s+(.+?)\s*#*$/) {
                flush()
                blocks.append(.heading(level: min(heading.1.count, 3), text: String(heading.2)))
                index += 1
                continue
            }
            if trimmed.wholeMatch(of: /(-\s*){3,}|(\*\s*){3,}|(_\s*){3,}/) != nil {
                flush()
                blocks.append(.rule)
                index += 1
                continue
            }
            if trimmed.hasPrefix("|"), index + 1 < lines.count, isTableDivider(lines[index + 1]) {
                flush()
                let header = cells(trimmed)
                var rows: [[String]] = []
                index += 2
                while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
                    var row = cells(lines[index])
                    // Every row as wide as the header, so the grid lines up.
                    row = Array((row + Array(repeating: "", count: max(0, header.count - row.count))).prefix(header.count))
                    rows.append(row)
                    index += 1
                }
                blocks.append(.table(header: header, rows: rows))
                continue
            }
            if trimmed.hasPrefix(">") {
                flush()
                var quote: [String] = []
                while index < lines.count, let match = lines[index].firstMatch(of: /^\s*>\s?(.*)$/) {
                    quote.append(String(match.1))
                    index += 1
                }
                blocks.append(.quote(quote.joined(separator: "\n")))
                continue
            }
            if listItem(line) != nil {
                flush()
                var items: [ListItem] = []
                while index < lines.count {
                    let next = lines[index]
                    if let item = listItem(next) {
                        items.append(item)
                    } else if !next.trimmingCharacters(in: .whitespaces).isEmpty, next.first == " " || next.first == "\t", !items.isEmpty {
                        // An indented line carries on the item above.
                        items[items.count - 1].text += "\n" + next.trimmingCharacters(in: .whitespaces)
                    } else {
                        break
                    }
                    index += 1
                }
                blocks.append(.list(items))
                continue
            }
            paragraph.append(line)
            index += 1
        }
        flush()
        return blocks
    }

    /// Whether a reply's last line is words (not code, a table or a rule),
    /// so the bubble's time can sit at its end, as in WhatsApp.
    static func endsInText(_ blocks: [Block]) -> Bool {
        switch blocks.last {
        case .heading, .paragraph, .list, .quote: true
        default: false
        }
    }

    private static func listItem(_ line: String) -> ListItem? {
        guard let match = line.firstMatch(of: /^([ \t]*)([-*+•]|\d{1,3}[.)])[ \t]+(.+)$/) else { return nil }
        let indent = match.1.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
        let marker = String(match.2)
        let number = marker.first?.isNumber == true ? String(marker.dropLast()) + "." : nil
        return ListItem(level: indent >= 2 ? 1 : 0, number: number, text: String(match.3))
    }

    private static func isTableDivider(_ line: String) -> Bool {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        return trimmed.contains("-") && trimmed.wholeMatch(of: /\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?/) != nil
    }

    private static func cells(_ line: String) -> [String] {
        var row = line.trimmingCharacters(in: .whitespaces)
        if row.hasPrefix("|") { row.removeFirst() }
        if row.hasSuffix("|") { row.removeLast() }
        return row.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    /// Inline Markdown (bold, italic, `code`, links), with task ids and bare
    /// web addresses made tappable.
    static func inline(_ text: String, issuePrefixes: Set<String> = []) -> AttributedString {
        let linked = autolink(AppLink.linkifyTaskIds(readableTimes(text), prefixes: issuePrefixes))
        return (try? AttributedString(
            markdown: linked,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)
        )) ?? AttributedString(text)
    }

    /// The same with nothing to tap, for a question or a choice that is itself a button.
    static func words(_ text: String) -> AttributedString {
        var words = inline(text)
        words.link = nil
        return words
    }

    /// "2027-01-02T12:42:06Z" as "2 Jan at 12:42", in the reader's own time. Code and links stay as they are.
    static func readableTimes(_ text: String) -> String {
        guard text.range(of: #"\dT\d\d:"#, options: .regularExpression) != nil else { return text }
        let pattern = /(`[^`\n]*`|\]\([^)]*\)|<[^>\s]+>|https?:\/\/\S+)|\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(:\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})(?!\w)/
        return text.replacing(pattern) { match in
            guard let start = match.2, let zone = match.4,
                  let date = try? Date("\(start)\(match.3 ?? ":00")\(zone)", strategy: .iso8601) else { return String(match.0) }
            let thisYear = Calendar.current.isDate(date, equalTo: .now, toGranularity: .year)
            let day = Date.FormatStyle.dateTime.day().month(.abbreviated).hour().minute()
            return date.formatted(thisYear ? day : day.year())
        }
    }

    /// Bare "https://…" (or "gsam://…") becomes a Markdown autolink; links already written
    /// as [text](url) or <url>, and code spans, stay as they are.
    static func autolink(_ text: String) -> String {
        var result = ""
        var rest = Substring(text)
        // Skip code spans and existing links, wrap bare addresses.
        let pattern = /(`[^`\n]*`|\[[^\]]*\]\([^)]*\)|<[^>\s]+>)|((?:https?|gsam):\/\/[^\s<>()]+[^\s<>().,;:!?'"])/
        while let match = rest.firstMatch(of: pattern) {
            result += rest[..<match.range.lowerBound]
            if let url = match.2 { result += "<\(url)>" } else { result += match.0 }
            rest = rest[match.range.upperBound...]
        }
        return result + rest
    }
}

/// The blocks of one reply, set compactly for a chat bubble.
struct RichTextView: View {
    let blocks: [RichText.Block]
    var issuePrefixes: Set<String> = []
    /// Joins the end of the last line: the bubble's time in clear, so the
    /// time drawn over that corner never covers a word.
    var trailer: Text? = nil
    /// Find in chat's words, marked where they appear.
    var highlight: ChatFind.Highlight? = nil
    /// A file rather than a bubble: real heading sizes, and a line wrapped in the file runs on.
    var isDocument = false
    @ScaledMetric(relativeTo: .body) private var lineGap: CGFloat = 3

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            let anchorAt = highlight?.anchor == nil ? nil : ChatFind.block(holding: highlight?.term ?? "", in: blocks)
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                if index == anchorAt, let anchor = highlight?.anchor {
                    view(for: block, trailer: index == blocks.count - 1 ? trailer : nil).padding(.top, gap(above: index)).id(anchor)
                } else {
                    view(for: block, trailer: index == blocks.count - 1 ? trailer : nil).padding(.top, gap(above: index))
                }
            }
        }
    }

    /// A heading belongs to what follows it, so it stands off what came before.
    private func gap(above index: Int) -> CGFloat {
        guard index > 0 else { return 0 }
        switch blocks[index] {
        case .heading: return 10
        // A line that is all bold, which agents write as a heading.
        case let .paragraph(text) where text.wholeMatch(of: /\*\*[^*\n]+\*\*:?/) != nil: return 10
        default: return 0
        }
    }

    private func headingFont(_ level: Int) -> Font {
        if isDocument { return GS.font(level == 1 ? .title2 : level == 2 ? .title3 : .headline, .bold) }
        return level == 1 ? GS.font(.headline, .bold) : GS.font(.body, level == 2 ? .bold : .semibold)
    }

    private func inline(_ text: String) -> Text {
        Text(ChatFind.highlighted(RichText.inline(text, issuePrefixes: issuePrefixes), highlight))
    }

    @ViewBuilder
    private func view(for block: RichText.Block, trailer: Text?) -> some View {
        let end = trailer ?? Text("")
        switch block {
        case let .heading(level, text):
            (inline(text) + end)
                .font(headingFont(level))
                .foregroundStyle(GS.foreground)
                .padding(.top, level == 1 ? 2 : 0)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
        case let .paragraph(text):
            prose(inline(isDocument ? text.replacingOccurrences(of: "\n", with: " ") : text) + end)
        case let .list(items):
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(item.number ?? (item.level == 0 ? "•" : "◦"))
                            .font(GS.font(.body, item.number == nil ? .bold : .semibold))
                            .foregroundStyle(item.number == nil ? GS.primary : GS.mutedForeground)
                            .monospacedDigit()
                            .frame(minWidth: item.number == nil ? 8 : 16, alignment: .leading)
                        prose(inline(item.text) + (index == items.count - 1 ? end : Text("")))
                    }
                    .padding(.leading, item.level == 0 ? 0 : 14)
                }
            }
        case let .quote(text):
            HStack(spacing: 8) {
                Capsule().fill(GS.primary.opacity(0.45)).frame(width: 3)
                prose(inline(text) + end, color: GS.mutedForeground)
            }
            .fixedSize(horizontal: false, vertical: true)
        case let .code(language, text):
            CodeBlockView(language: language, code: text, change: CodeChange(language: language, text))
        case let .table(header, rows):
            TableBlockView(header: header, rows: rows, cell: inline)
        case .rule:
            Rectangle().fill(GS.border).frame(height: 1).padding(.vertical, 2)
        }
    }

    private func prose(_ text: Text, color: Color = GS.foreground) -> some View {
        text
            .font(GS.font(.body))
            .lineSpacing(lineGap)
            .foregroundStyle(color)
            .tint(GS.primary)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
    }
}

extension View {
    /// The start of a long text over a fade, or all of it.
    func folded(_ folds: Bool, height: CGFloat) -> some View {
        frame(height: folds ? height : nil, alignment: .top)
            .clipped()
            .mask {
                LinearGradient(stops: folds ? [.init(color: .black, location: 0.7), .init(color: .clear, location: 1)] : [.init(color: .black, location: 0), .init(color: .black, location: 1)],
                               startPoint: .top, endPoint: .bottom)
            }
    }
}

/// What an agent wrote on a page of the app, laid out; a long one shows its start.
struct FoldingText: View {
    let text: String
    var issuePrefixes: Set<String> = []
    var lines: CGFloat = 8
    @State private var expanded = false
    @State private var fullHeight: CGFloat = 0
    @ScaledMetric(relativeTo: .body) private var lineHeight: CGFloat = 24
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        // Never for the sake of a line or two.
        let folds = fullHeight > lineHeight * (lines + 2)
        VStack(alignment: .leading, spacing: 6) {
            RichTextView(blocks: RichText.blocks(text), issuePrefixes: issuePrefixes)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fullHeight = $0 }
                .folded(folds && !expanded, height: lineHeight * lines)
                // Folded, the rest lies unseen behind what follows: VoiceOver reads it all in one go, not mixed with that.
                .contentShape(.accessibility, Rectangle())
                .accessibilityElement(children: folds && !expanded ? .ignore : .contain)
                .accessibilityLabel(folds && !expanded ? CatchUp.plainText(text) : "")
                .accessibilityAddTraits(folds && !expanded ? .isStaticText : [])
            if folds {
                Button(expanded ? "Show less" : "Show more") { withAnimation(reduceMotion ? nil : .snappy) { expanded.toggle() } }
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .buttonStyle(.gsTap)
            }
        }
    }
}

/// A change written as a diff, as lines added and removed.
struct CodeChange: Equatable {
    enum Kind: String { case added = "Added", removed = "Removed", same = "", note = " " }
    struct Line: Equatable {
        let kind: Kind
        let text: String
    }

    var lines: [Line] = []
    /// A document in words rather than code, so its lines may be set as words.
    var isProse = true

    /// Nil for anything not marked as a diff.
    init?(language: String?, _ text: String) {
        guard ["diff", "patch"].contains(language?.lowercased()) else { return nil }
        func path(_ line: Substring) -> String {
            let name = line.dropFirst(4).split(separator: "\t").first.map(String.init) ?? ""
            return name.hasPrefix("a/") || name.hasPrefix("b/") ? String(name.dropFirst(2)) : name
        }
        let all = text.split(separator: "\n", omittingEmptySubsequences: false)
        var index = 0
        while index < all.count {
            let line = all[index]
            if line.hasPrefix("--- "), index + 1 < all.count, all[index + 1].hasPrefix("+++ ") {
                let (old, new) = (path(line), path(all[index + 1]))
                let note = old == new ? new : old == "/dev/null" ? "New file: \(new)" : new == "/dev/null" ? "File removed: \(old)" : "\(old) is now \(new)"
                lines.append(Line(kind: .note, text: note))
                let file = new == "/dev/null" ? old : new
                isProse = isProse && [".md", ".txt", ".mdx"].contains(where: file.lowercased().hasSuffix)
                index += 2
                continue
            }
            // Git's own lines; the file's name follows.
            if line.hasPrefix("diff --git ") || line.firstMatch(of: /^index [0-9a-f]+\.\.[0-9a-f]+/) != nil { index += 1; continue }
            if let place = line.wholeMatch(of: /@@(?: -[\d,]+ \+[\d,]+ @@)?(.*)/) {
                let name = place.1.trimmingCharacters(in: CharacterSet(charactersIn: " @"))
                if !name.isEmpty { lines.append(Line(kind: .note, text: name)) } else if lines.contains(where: { $0.kind != .note }) { lines.append(Line(kind: .note, text: "…")) }
            } else if line.hasPrefix("+") {
                lines.append(Line(kind: .added, text: String(line.dropFirst())))
            } else if line.hasPrefix("-") {
                lines.append(Line(kind: .removed, text: String(line.dropFirst())))
            } else {
                lines.append(Line(kind: .same, text: String(line.hasPrefix(" ") ? line.dropFirst() : line)))
            }
            index += 1
        }
    }

    /// "1 line added, 2 removed".
    var summary: String {
        let added = lines.filter { $0.kind == .added }.count, removed = lines.filter { $0.kind == .removed }.count
        func named(_ count: Int) -> String { count == 1 ? "1 line" : "\(count) lines" }
        if added > 0, removed > 0 { return "\(named(added)) added, \(removed) removed" }
        return added > 0 ? "\(named(added)) added" : removed > 0 ? "\(named(removed)) removed" : "No lines changed"
    }
}

/// The lines of a change, each on its own tint with a plus or a minus, and wrapped so nothing hides off the side.
private struct CodeChangeView: View {
    let change: CodeChange

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(change.lines.enumerated()), id: \.offset) { _, line in
                let tint = line.kind == .added ? GS.status("done") : line.kind == .removed ? GS.status("blocked") : .clear
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if line.kind != .note {
                        Text(line.kind == .added ? "+" : line.kind == .removed ? "\u{2212}" : " ")
                            .font(.system(.body, design: .monospaced, weight: .bold))
                            .foregroundStyle(tint)
                    }
                    Text(line.text.isEmpty ? " " : line.text)
                        .font(line.kind == .note ? GS.font(.caption, .semibold) : change.isProse ? GS.font(.subheadline) : .system(.footnote, design: .monospaced))
                        .foregroundStyle(line.kind == .added || line.kind == .removed ? GS.foreground : GS.mutedForeground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, line.kind == .note ? 8 : 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(tint.opacity(0.14))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel([line.kind.rawValue.trimmingCharacters(in: .whitespaces), line.text].filter { !$0.isEmpty }.joined(separator: ": "))
                .accessibilityHidden(line.text.trimmingCharacters(in: .whitespaces).isEmpty && line.kind == .same)
            }
        }
        .padding(.vertical, 4)
        .textSelection(.enabled)
    }
}

/// Monospaced on a quiet card, scrolling sideways, with Copy. A change shows its lines added and removed.
struct CodeBlockView: View {
    let language: String?
    let code: String
    var change: CodeChange? = nil
    @State private var copied = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(change?.summary ?? language ?? "code")
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.mutedForeground)
                Spacer()
                Button {
                    UIPasteboard.general.string = code
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
                } label: {
                    Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(copied ? "Copied" : "Copy code")
                .sensoryFeedback(.success, trigger: copied) { _, new in new }
            }
            .padding(.leading, 10)
            .padding(.trailing, 8)
            Rectangle().fill(GS.border).frame(height: 1)
            if let change {
                CodeChangeView(change: change)
            } else {
                ScrollView(.horizontal) {
                    Text(code)
                        .font(.system(.footnote, design: .monospaced))
                        .foregroundStyle(GS.foreground)
                        .lineSpacing(3)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: true, vertical: true)
                        .padding(10)
                }
                .scrollIndicators(.hidden)
            }
        }
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.muted))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

/// A small grid with a header row, scrolling sideways when it is wide.
private struct TableBlockView: View {
    let header: [String]
    let rows: [[String]]
    let cell: (String) -> Text

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: 0, verticalSpacing: 0) {
                GridRow {
                    ForEach(Array(header.enumerated()), id: \.offset) { _, title in
                        cell(title).font(GS.font(.subheadline, .semibold)).padding(.horizontal, 10).padding(.vertical, 6)
                            // Fills its column, so the header band has no gaps.
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(GS.muted)
                    }
                }
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    Divider().gridCellUnsizedAxes(.horizontal)
                    GridRow {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, value in
                            cell(value).font(GS.font(.subheadline)).padding(.horizontal, 10).padding(.vertical, 6)
                        }
                    }
                }
            }
            .foregroundStyle(GS.foreground)
            .tint(GS.primary)
            .fixedSize()
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .scrollIndicators(.hidden)
    }
}
