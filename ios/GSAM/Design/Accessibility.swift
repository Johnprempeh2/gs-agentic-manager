import Foundation
import SwiftUI

/// Words VoiceOver reads, built from what the screen shows.
enum Spoken {
    /// "2 hours", "5 minutes": the largest unit, in full words.
    static func age(_ seconds: TimeInterval) -> String {
        Duration.seconds(max(60, seconds)).formatted(.units(allowed: [.days, .hours, .minutes], width: .wide, maximumUnitCount: 1))
    }

    /// "1 minute, 5 seconds" for a clock that runs, so it is read as a time and not "1 colon 05".
    static func clock(_ seconds: TimeInterval) -> String {
        Duration.seconds(max(0, seconds.rounded())).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide))
    }
}

extension DecisionCard {
    /// One line for VoiceOver: what tapping yes does, to what, how risky,
    /// who asks and how long it has waited. The colour stripe's severity is
    /// otherwise not spoken. "Approve: Hire a designer, high risk, from Everest, waiting 2 hours".
    func spokenSummary(company: String? = nil, now: Date = .now) -> String {
        // A desk card cannot be decided here: name its kind, not a yes it has not got.
        let verb = atDesk == nil ? primaryAction?.label ?? kindLabel : kindLabel
        var parts = ["\(verb): \(title)", "\(severity.rawValue) risk"]
        if let asker { parts.append("from \(asker)") }
        if let company { parts.append("in \(company)") }
        parts.append("waiting \(Spoken.age(now.timeIntervalSince(waitingSinceOrActivity)))")
        return parts.joined(separator: ", ")
    }

    /// Who waits for the answer, else who advises.
    var asker: String? { waiting?.name ?? recommendation?.by?.name }

    /// What is asked, why, and the agent's pick: read after the summary.
    var spokenDetail: String {
        var parts = [decision]
        for question in questions {
            if question.prompt != decision { parts.append(question.prompt) }
            if !question.options.isEmpty { parts.append("Choices: " + question.options.map { $0.label + ($0.recommended ? ", recommended" : "") }.joined(separator: "; ")) }
        }
        parts.append("Why: \(why.text)")
        if let recommendation, !recommendation.text.isEmpty {
            parts.append("\(recommendation.by?.name ?? "The agent") recommends: \(recommendation.text)")
        }
        // Most parts are sentences already: no second full stop.
        return parts.dropFirst().reduce(parts[0]) { $0 + ($0.last.map { ".?!".contains($0) } == true ? " " : ". ") + $1 }
    }
}

extension Spoken {
    /// "1 event", "3 events": a count with its noun, singular for one.
    static func count(_ n: Int, _ noun: String, plural: String? = nil) -> String {
        "\(n) \(n == 1 ? noun : plural ?? noun + "s")"
    }

    /// "7 of 17 done. 5 in progress, 3 blocked, 2 not started": a progress bar or ring read out.
    static func progress(_ progress: TaskMap.Progress) -> String {
        guard progress.total > 0 else { return "No tasks yet" }
        let parts = [(progress.done, "done"), (progress.active, "in progress"), (progress.blocked, "blocked"), (progress.notStarted, "not started")]
            .filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }
        return "\(progress.done) of \(progress.total) done. " + parts.joined(separator: ", ")
    }
}

extension TaskMap.Node {
    /// A task map card read out: key, title, status, owner, what it waits on.
    /// "GRE-12, Book the venue, Blocked, Everest has it, waiting on 2 tasks, on the critical path".
    func spokenLabel(agent: String?, kids: Int = 0, onPath: Bool = false, pinned: Bool = false) -> String {
        var parts = [identifier, title, TaskItem.statusLabel(status)].compactMap { $0 }
        if let agent { parts.append("\(agent) has it") }
        else if userId != nil { parts.append("a person has it") }
        else { parts.append("no one has it yet") }
        if !isFinished, !blockedBy.isEmpty { parts.append("waiting on \(Spoken.count(blockedBy.count, "task"))") }
        if kids > 0 { parts.append(Spoken.count(kids, "sub-task")) }
        if onPath { parts.append("on the critical path") }
        if pinned { parts.append("pinned") }
        return parts.joined(separator: ", ")
    }
}

/// A row at normal text sizes; a column at the accessibility sizes, so
/// nothing is squeezed or cut at the largest text.
struct GSAdaptiveStack<Content: View>: View {
    var horizontal: VerticalAlignment = .center
    var vertical: HorizontalAlignment = .leading
    var spacing: CGFloat? = nil
    @ViewBuilder var content: Content
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: vertical, spacing: spacing))
            : AnyLayout(HStackLayout(alignment: horizontal, spacing: spacing))
        layout { content }
    }
}

/// Its content at its own height, up to a limit.
struct GSMaxHeight: Layout {
    let limit: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(ProposedViewSize(width: proposal.width, height: limit)) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
    }
}

/// Chips in a row that go on to the next line when they do not fit, each kept whole.
struct GSWrap: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 0

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(subviews, width: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, frame) in zip(subviews, place(subviews, width: bounds.width).frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: ProposedViewSize(frame.size))
        }
    }

    private func place(_ subviews: Subviews, width: CGFloat) -> (frames: [CGRect], size: CGSize) {
        Self.frames(subviews.map { view in
            let whole = view.sizeThatFits(.unspecified)
            // Wider than the page, at the largest text: its words wrap instead.
            return whole.width <= width ? whole : view.sizeThatFits(ProposedViewSize(width: width, height: nil))
        }, width: width, spacing: spacing, lineSpacing: lineSpacing)
    }

    static func frames(_ sizes: [CGSize], width: CGFloat, spacing: CGFloat = 8, lineSpacing: CGFloat = 0) -> (frames: [CGRect], size: CGSize) {
        var frames: [CGRect] = [], x: CGFloat = 0, y: CGFloat = 0, line: CGFloat = 0, widest: CGFloat = 0
        for size in sizes {
            if x > 0, x + size.width > width { x = 0; y += line + lineSpacing; line = 0 }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            widest = max(widest, x + size.width)
            x += size.width + spacing
            line = max(line, size.height)
        }
        return (frames, CGSize(width: widest, height: y + line))
    }
}

private struct GSLineLimit: ViewModifier {
    let lines: Int
    @Environment(\.dynamicTypeSize) private var typeSize
    func body(content: Content) -> some View {
        content.lineLimit(typeSize.isAccessibilitySize ? nil : lines)
    }
}

extension View {
    /// `.lineLimit(_:)` that lifts at the accessibility text sizes, so the words wrap instead of being cut.
    func gsLineLimit(_ lines: Int) -> some View { modifier(GSLineLimit(lines: lines)) }

    /// An icon button's 44 pt target. The icon grows with the text size until it fills the circle, then stops.
    func gsIconButton() -> some View {
        dynamicTypeSize(...DynamicTypeSize.xxxLarge).frame(width: GS.Size.control, height: GS.Size.control)
            // The room around the icon answers too, whatever the button's style.
            .contentShape(Rectangle())
    }
}

/// A big title that never breaks inside a word: it shrinks until its longest word fits the line.
struct GSBigTitle: View {
    let text: String
    let size: CGFloat
    @ScaledMetric private var scale: CGFloat
    @State private var width: CGFloat = 0

    init(_ text: String, size: CGFloat) {
        self.text = text
        self.size = size
        _scale = ScaledMetric(wrappedValue: 1, relativeTo: .largeTitle)
    }

    var body: some View {
        Text(text)
            .font(.custom(GS.Weight.bold.rawValue, fixedSize: Self.fitting(text, size: size * scale, width: width)))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    static func fitting(_ text: String, size: CGFloat, width: CGFloat) -> CGFloat {
        guard width > 0, let font = UIFont(name: GS.Weight.bold.rawValue, size: size) else { return size }
        let longest = text.split(whereSeparator: \.isWhitespace)
            .map { (String($0) as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
        return longest > width ? size * width / longest * 0.98 : size
    }
}
