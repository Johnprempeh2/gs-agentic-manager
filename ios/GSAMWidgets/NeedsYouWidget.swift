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
        AskLeadControl()
        AgentLiveActivity()
    }
}

struct NeedsYouEntry: TimelineEntry {
    let date: Date
    let data: NeedsYou
    /// Approvals only (the Approvals widget), not every decision.
    var approvals = false
    /// Shown for a moment after a button in the widget went through.
    var justDone = false
}

struct NeedsYouProvider: TimelineProvider {
    var approvals = false

    func placeholder(in context: Context) -> NeedsYouEntry {
        NeedsYouEntry(date: Date(), data: .preview, approvals: approvals)
    }

    func getSnapshot(in context: Context, completion: @escaping (NeedsYouEntry) -> Void) {
        if context.isPreview { completion(placeholder(in: context)); return }
        let approvals = approvals
        Task { completion(NeedsYouEntry(date: Date(), data: await WidgetAPI.load(approvalsOnly: approvals), approvals: approvals)) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NeedsYouEntry>) -> Void) {
        let approvals = approvals
        Task {
            let data = await WidgetAPI.load(approvalsOnly: approvals)
            var entries = [NeedsYouEntry(date: Date(), data: data, approvals: approvals)]
            // Just tapped: "Done" first, then the next decision.
            if let end = WidgetDone.until() {
                entries = [NeedsYouEntry(date: Date(), data: data, approvals: approvals, justDone: true),
                           NeedsYouEntry(date: end, data: data, approvals: approvals)]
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
        _ = await WidgetAPI.run(actionId: actionId, cardId: cardId, companyId: companyId)
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}

struct NeedsYouWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NeedsYou", provider: NeedsYouProvider()) { entry in
            NeedsYouView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
                .widgetURL(DeepLink.decisions.url)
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
                .containerBackground(for: .widget) { WidgetBackground() }
                .widgetURL(DeepLink.decisions.url)
        }
        .configurationDisplayName("Approvals")
        .description("Approvals waiting on you. Low-stakes ones approve in one tap.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular])
    }
}

enum W {
    static let lime = Color(red: 200 / 255, green: 1, blue: 0)
    static let emerald = Color(red: 27 / 255, green: 80 / 255, blue: 57 / 255)
    static func font(_ size: CGFloat, _ weight: String = "Montserrat-Bold") -> Font { .custom(weight, size: size) }
    /// Every widget reloads about every 15 minutes.
    static var refresh: TimelineReloadPolicy { .after(Date().addingTimeInterval(15 * 60)) }
}

struct WidgetBackground: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        if scheme == .dark {
            LinearGradient(colors: [Color(red: 0.05, green: 0.17, blue: 0.12), Color(red: 0.07, green: 0.07, blue: 0.07)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        } else {
            LinearGradient(colors: [Color(red: 0.85, green: 0.95, blue: 0.86), Color(red: 0.91, green: 0.93, blue: 0.89)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
}

struct NeedsYouView: View {
    let entry: NeedsYouEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var accent: Color { scheme == .dark ? W.lime : W.emerald }
    private var data: NeedsYou { entry.data }
    private var noun: String { entry.approvals ? (data.count == 1 ? "approval" : "approvals") : (data.count == 1 ? "decision" : "decisions") }

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: -2) {
                    Text("\(data.count)").font(W.font(22))
                    Image(systemName: entry.approvals ? "checkmark.seal" : "checklist").font(.system(size: 10, weight: .semibold))
                }
            }
            .accessibilityLabel("\(data.count) \(noun) need you")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(data.count == 0 ? "All clear" : entry.approvals ? "\(data.count) to approve" : "\(data.count) need\(data.count == 1 ? "s" : "") you")
                    .font(W.font(15))
                    .widgetAccentable()
                Text(data.top?.title ?? (data.signedIn ? "No agent is waiting." : "Open GSAM to sign in."))
                    .font(W.font(12, "Montserrat-Medium"))
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        case .accessoryInline:
            Label(data.count == 0 ? "GSAM: all clear" : "GSAM: \(data.count) need you", systemImage: "checklist")
        case .systemMedium:
            medium
        default:
            small
        }
    }

    private var header: some View {
        HStack(spacing: 6) {
            Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                .frame(height: 14).foregroundStyle(accent)
            Text(entry.approvals ? "APPROVALS" : "NEEDS YOU").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 4) {
            header
            Spacer(minLength: 0)
            Text("\(data.count)")
                .font(W.font(44))
                .foregroundStyle(data.count > 0 ? accent : .primary)
                .contentTransition(.numericText())
            Text(subtitle)
                .font(W.font(12, "Montserrat-Medium"))
                .foregroundStyle(.secondary)
                .lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(data.count) \(noun) need you. \(subtitle)")
    }

    private var medium: some View {
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                header
                Spacer(minLength: 0)
                Text("\(data.count)").font(W.font(40)).foregroundStyle(data.count > 0 ? accent : .primary)
                Text(noun).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary)
            }
            .frame(width: 92, alignment: .leading)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(data.count) \(noun) need you")
            VStack(alignment: .leading, spacing: 6) {
                if entry.justDone {
                    Spacer(minLength: 0)
                    Label("Done", systemImage: "checkmark.circle.fill").font(W.font(16)).foregroundStyle(accent)
                    Spacer(minLength: 0)
                } else if let top = data.top {
                    Text(top.title).font(W.font(14)).lineLimit(2)
                    if let text = top.recommendation?.text {
                        Text(text).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(2)
                    }
                    Spacer(minLength: 0)
                    buttons(top)
                } else {
                    Spacer(minLength: 0)
                    Text(subtitle).font(W.font(14)).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// Answer opens the app; a plain low-stakes yes and Not now go from here.
    /// High and critical open the app, as the app asks before those.
    @ViewBuilder private func buttons(_ top: WCard) -> some View {
        let company = data.topCompanyId ?? ""
        HStack(spacing: 6) {
            if top.isQuestion {
                Link(destination: DeepLink.decisions.url) { pill("Answer", filled: true) }
                    .accessibilityLabel("Answer: \(top.title)")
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
            .foregroundStyle(filled ? (scheme == .dark ? Color.black : Color.white) : accent)
            .background(filled ? accent : accent.opacity(0.15), in: Capsule())
    }

    private var subtitle: String {
        if entry.justDone { return "Done." }
        if !data.signedIn { return "Open GSAM to sign in." }
        if data.failed { return "Can't reach GSAM. Is Tailscale on?" }
        if data.count == 0 { return entry.approvals ? "Nothing to approve." : "All clear. No agent is waiting." }
        return data.top?.title ?? "Waiting on you"
    }
}
