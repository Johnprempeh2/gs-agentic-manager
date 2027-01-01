import Observation
import SwiftUI

/// Four things to try in the sample company, one at a time. The pretend
/// server says when each is done, so doing it any other way counts too.
@MainActor
@Observable
final class SampleGuide {
    enum Step: CaseIterable, Sendable {
        case decide, ask, give, brand

        var symbol: String {
            switch self {
            case .decide: "checkmark.seal"
            case .ask: "bubble.left.and.text.bubble.right"
            case .give: "person.badge.plus"
            case .brand: "building.2"
            }
        }

        var title: String {
            switch self {
            case .decide: "Make a decision"
            case .ask: "Ask \(LookAround.lead) a question"
            case .give: "Give someone a job"
            case .brand: "Put your company on it"
            }
        }

        var detail: String {
            switch self {
            case .decide: "An agent has work ready. Read it, then say yes or ask for changes."
            case .ask: "\(LookAround.lead) knows what everyone is doing. Ask in your own words."
            case .give: "Make a task and choose who does it. They answer you there."
            case .brand: "Add your own logo and name. They stay on this device, and are gone when you leave."
            }
        }

        var link: DeepLink {
            switch self {
            case .decide: .decisions
            case .ask: .agent("ada")
            case .give: .newTask
            case .brand: .open("gsam://settings/company")
            }
        }
    }

    static let shared = SampleGuide()
    private(set) var done: Set<Step> = []
    /// "Ask for your own", from the card or the bar; `SampleBar` shows it.
    var asksForOwn = false

    var next: Step? { Step.allCases.first { !done.contains($0) } }

    func did(_ step: Step) { done.insert(step) }

    func reset() {
        // Already wearing the logo chosen in the first look.
        done = SampleCompany.logo == nil ? [] : [.brand]
        asksForOwn = false
    }
}

/// The next thing to try, on Today in the sample company; then the way to their own.
struct SampleGuideCard: View {
    let guide: SampleGuide
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let step = guide.next {
                Button { NotificationRouter.shared.pendingLink = step.link } label: {
                    HStack(spacing: 12) {
                        words(step.symbol, small: "Try this · \(guide.done.count + 1) of \(SampleGuide.Step.allCases.count)", step.title, step.detail)
                        Image(systemName: "chevron.right")
                            .font(.caption.weight(.bold))
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                HStack(spacing: 12) {
                    words("checkmark.seal.fill", small: "You tried all four", "That is GSAM", "Your own has your agents, your apps and your clients, and they do the work.")
                }
                Button { guide.asksForOwn = true } label: { Text("Ask for your own GSAM").frame(maxWidth: .infinity) }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        }
        .padding(16)
        .gsClearCard(cornerRadius: GS.Radius.card, stroke: GS.primary.opacity(0.35))
        .animation(reduceMotion ? nil : .default, value: guide.next)
    }

    @ViewBuilder
    private func words(_ symbol: String, small: String, _ title: String, _ detail: String) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 17, weight: .semibold))
            .foregroundStyle(GS.primary)
            .contentTransition(.symbolEffect(.replace))
            .frame(width: 40, height: 40)
            .background(GS.limeWash, in: .circle)
            .dynamicTypeSize(.large)
            .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
            Text(small).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground)
            Text(title).font(GS.font(.headline, .bold)).foregroundStyle(GS.foreground)
            Text(detail).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
