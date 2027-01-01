import SwiftUI
import WidgetKit

// MARK: Sales: won, lost and open, in money

struct SalesProvider: TimelineProvider {
    func placeholder(in context: Context) -> SalesEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (SalesEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        let family = context.family
        Task { completion(await load(family)) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SalesEntry>) -> Void) {
        let family = context.family
        Task {
            var entry = await load(family)
            #if DEBUG && targetEnvironment(simulator)
            // As NeedsYouProvider: a simulator shows the sample.
            if entry.state == .signedOut { entry = .sample }
            #endif
            // Deals move slowly: once an hour is enough, and every 15 minutes after a failure.
            completion(Timeline(entries: [entry], policy: entry.state == .failed || entry.keptAt != nil ? W.refresh : .after(Date().addingTimeInterval(60 * 60))))
        }
    }

    private func load(_ family: WidgetFamily) async -> SalesEntry {
        let (state, keptAt) = await WidgetAPI.kept(family) { await WidgetAPI.loadSales() }
        return SalesEntry(date: Date(), state: state, keptAt: keptAt)
    }
}

struct SalesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "Sales", provider: SalesProvider()) { entry in
            SalesWidgetView(entry: entry)
                .widgetPage()
        }
        .configurationDisplayName("Sales")
        .description("What you won in the last 30 days, and what is still open.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
    }
}
