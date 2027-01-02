import AppIntents
import SwiftUI
import WidgetKit

@main
struct GSAMWidgetBundle: WidgetBundle {
    var body: some Widget {
        NeedsYouWidget()
        ApprovalsWidget()
        AgentWidget()
        PulseWidget()
        TeamWidget()
        ProjectsWidget()
        SalesWidget()
        NewsWidget()
        AskLeadControl()
        PlayBriefingControl()
        OpenPageControl()
        AgentLiveActivity()
    }
}

struct NeedsYouEntry: TimelineEntry {
    let date: Date
    let data: NeedsYou
    /// Approvals only (the Approvals widget), not every decision.
    var approvals = false
    /// Shown for a moment after a button in the widget was pressed: whether it went through.
    var worked: Bool?
    /// From when the numbers are, while GSAM cannot be reached.
    var keptAt: Date?
}

struct NeedsYouProvider: TimelineProvider {
    var approvals = false

    func placeholder(in context: Context) -> NeedsYouEntry {
        NeedsYouEntry(date: Date(), data: .preview, approvals: approvals)
    }

    func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        let (approvals, family) = (approvals, context.family)
        Task {
            let (data, keptAt) = await WidgetAPI.kept(family) { await WidgetAPI.load(approvalsOnly: approvals) }
            completion(NeedsYouEntry(date: Date(), data: data, approvals: approvals, keptAt: keptAt))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
        let (approvals, family) = (approvals, context.family)
        let worked = WidgetPress.recent()
        Task {
            let (loaded, keptAt) = await WidgetAPI.kept(family) { await WidgetAPI.load(approvalsOnly: approvals) }
            var data = loaded
            #if DEBUG && targetEnvironment(simulator)
            // Nobody signs in on a simulator: the sample shows how it looks on a real Home Screen.
            if !data.signedIn { data = .preview }
            #endif
            var entries = [NeedsYouEntry(date: Date(), data: data, approvals: approvals, keptAt: keptAt)]
            // Just tapped: how it went first, then the next decision.
            if let worked {
                entries = [NeedsYouEntry(date: Date(), data: data, approvals: approvals, worked: worked, keptAt: keptAt),
                           NeedsYouEntry(date: Date(timeIntervalSinceNow: WidgetPress.shows(worked)), data: data, approvals: approvals, keptAt: keptAt)]
            }
            completion(Timeline(entries: entries, policy: W.refresh))
        }
    }
}

/// A widget button on the top decision (its one-tap yes, or Not now),
/// without opening the app. Only actions `WCard.widgetAction` allows run.
struct WidgetDecisionIntent: AppIntent {
    static let title: LocalizedStringResource = "Decide"
    static let isDiscoverable = false
    /// A Lock Screen button decides nothing until the iPhone is unlocked, as the notification's Approve.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @Parameter(title: "Card") var cardId: String
    @Parameter(title: "Company") var companyId: String
    @Parameter(title: "Action") var actionId: String

    init() {}
    init(cardId: String, companyId: String, actionId: String) {
        self.cardId = cardId
        self.companyId = companyId
        self.actionId = actionId
    }

    func perform() async throws -> some IntentResult {
        WidgetPress.mark(worked: await WidgetAPI.run(actionId: actionId, cardId: cardId, companyId: companyId))
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

struct NeedsYouWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NeedsYou", provider: NeedsYouProvider()) { entry in
            NeedsYouView(entry: entry)
                .widgetPage()
        }
        .configurationDisplayName("Needs you")
        .description("What your agents are waiting on, with one-tap Approve.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

/// Only the approvals: releases, spends and hires your agents asked for.
struct ApprovalsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Approvals", provider: NeedsYouProvider(approvals: true)) { entry in
            NeedsYouView(entry: entry)
                .widgetPage()
        }
        .configurationDisplayName("Approvals")
        .description("Approvals waiting on you. Low-stakes ones approve in one tap.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}

struct NeedsYouView: View {
    let entry: NeedsYouEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme
    @Environment(\.widgetRenderingMode) private var mode

    private let accent = W.accent
    private var data: NeedsYou { entry.data }
    private var noun: String { entry.approvals ? (data.count == 1 ? "approval" : "approvals") : (data.count == 1 ? "decision" : "decisions") }

    private var spoken: String { W.at(entry.keptAt) + (data.known ? "\(data.count) \(noun) need you" : subtitle) }

    /// The rectangular widget opens its top card; the rest open Decisions.
    private var link: URL {
        if family == .accessoryRectangular, let top = data.top { return DeepLink.decision(top.id).url }
        return DeepLink.decisions.url
    }

    private var problem: String? {
        if !data.signedIn { return "Sign in to GSAM" }
        if data.failed { return "Can't reach GSAM" }
        return nil
    }

    var body: some View {
        content.widgetURL(link)
    }

    @ViewBuilder private var content: some View {
        switch family {
        case .accessoryCircular:
            // A ring that fills as decisions pile up (full at 10), the count inside.
            ZStack {
                AccessoryWidgetBackground()
                Gauge(value: Double(min(data.count, 10)), in: 0 ... 10) {
                    Image(systemName: entry.approvals ? "checkmark.seal" : "checklist")
                } currentValueLabel: {
                    VStack(spacing: -1) {
                        Image(systemName: entry.approvals ? "checkmark.seal" : "checklist").font(.system(size: 9, weight: .semibold))
                        Text(data.number).font(W.font(17)).minimumScaleFactor(0.6)
                    }
                }
                .gaugeStyle(.accessoryCircularCapacity)
                .widgetAccentable()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
        case .accessoryRectangular:
            let text = LockText.rectangular(count: data.count, top: data.top?.title)
            // "2 waiting" over the top card's title; "Nothing needs you" alone.
            let head = problem == nil ? (text.detail ?? text.title) : "GSAM"
            let line = problem ?? (text.detail == nil ? nil : text.title)
            VStack(alignment: .leading, spacing: 1) {
                Label {
                    Text(head).font(W.font(13, "Montserrat-SemiBold"))
                } icon: {
                    Image(systemName: entry.approvals ? "checkmark.seal" : "checklist")
                }
                .widgetAccentable()
                if let line {
                    Text(line).font(W.font(14)).lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        case .accessoryInline:
            Label(problem ?? LockText.inline(decisions: data.count), systemImage: "checklist")
        case .systemMedium:
            medium
        default:
            small
        }
    }

    private var header: some View {
        WidgetHeader(title: entry.approvals ? "APPROVALS" : "NEEDS YOU", keptAt: entry.keptAt)
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 4) {
            header
            Spacer(minLength: 0)
            Text(data.number)
                .font(W.font(44))
                .foregroundStyle(data.count > 0 ? accent : .primary)
                .contentTransition(.numericText())
            Text(subtitle)
                .font(W.font(12, "Montserrat-Medium"))
                .foregroundStyle(.soft)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(data.known ? "\(spoken). \(subtitle)" : spoken)
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                header
                Spacer(minLength: 0)
                Text(data.number).font(W.font(40)).foregroundStyle(data.count > 0 ? accent : .primary)
                Text(noun).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.soft)
            }
            .frame(width: 92, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(spoken)
            VStack(alignment: .leading, spacing: 6) {
                if let worked = entry.worked {
                    Spacer(minLength: 0)
                    if worked {
                        Label("Done", systemImage: "checkmark.circle.fill").font(W.font(16)).foregroundStyle(accent)
                    } else {
                        Label("That did not go through", systemImage: "exclamationmark.circle").font(W.font(14))
                        Text("Tap to decide in GSAM.").font(W.font(12, "Montserrat-Medium")).foregroundStyle(.soft)
                    }
                    Spacer(minLength: 0)
                } else if let top = data.top {
                    Text(top.title).font(W.font(14)).lineLimit(top.ask == nil ? 2 : 1)
                    if let ask = top.ask {
                        Text(ask).font(W.font(12, "Montserrat-Medium")).lineLimit(4)
                    } else if let text = top.recommendation?.text {
                        Text(text).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                    buttons(top)
                } else {
                    Spacer(minLength: 0)
                    Text(subtitle).font(W.font(14)).foregroundStyle(.soft)
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Answer and Review open the app; a plain low-stakes yes and Not now go from here.
    /// High and critical open the app, as the app asks before those.
    @ViewBuilder private func buttons(_ top: WCard) -> some View {
        let company = data.topCompanyId ?? ""
        HStack(spacing: 6) {
            if top.isQuestion {
                Link(destination: DeepLink.decisions.url) { pill("Answer", filled: true) }
                    .accessibilityLabel("Answer: \(top.title)")
            } else if top.opensReview {
                Link(destination: DeepLink.decision(top.id).url) { pill("Review", filled: true) }
                    .accessibilityLabel("Review: \(top.title)")
            } else if let action = top.widgetOneTap {
                Button(intent: WidgetDecisionIntent(cardId: top.id, companyId: company, actionId: action.id)) {
                    pill(action.label, filled: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(action.label): \(top.title)")
            } else {
                Text("Open to decide").font(W.font(12, "Montserrat-SemiBold")).foregroundStyle(accent)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let notNow = top.widgetNotNow {
                Button(intent: WidgetDecisionIntent(cardId: top.id, companyId: company, actionId: notNow.id)) {
                    pill(notNow.label, filled: false)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(notNow.label): \(top.title)")
            }
        }
    }

    private func pill(_ label: String, filled: Bool) -> some View {
        Text(label)
            .font(W.font(12, "Montserrat-SemiBold"))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 7)
            // A tinted or clear Home Screen paints the words and the shape one colour, so the shape stays see-through there.
            .foregroundStyle(filled && mode == .fullColor ? (scheme == .dark ? Color.black : Color.white) : accent)
            .background(accent.opacity(!filled ? 0.15 : mode == .fullColor ? 1 : 0.35), in: Capsule())
    }

    private var subtitle: String {
        if entry.worked == true { return "Done." }
        if !data.signedIn { return "Open GSAM to sign in." }
        if data.failed { return "Can't reach GSAM right now." }
        if data.count == 0 { return entry.approvals ? "Nothing to approve." : "All clear. No agent is waiting." }
        return data.top?.title ?? "Waiting on you"
    }
}
