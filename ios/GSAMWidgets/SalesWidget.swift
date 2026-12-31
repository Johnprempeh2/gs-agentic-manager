import SwiftUI
import WidgetKit

// MARK: Sales: won, lost and open, in money

struct SalesProvider: TimelineProvider {
    func placeholder(in context: Context) -> SalesEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (SalesEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(await load()) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SalesEntry>) -> Void) {
        Task {
            var entry = await load()
            #if DEBUG && targetEnvironment(simulator)
            // As NeedsYouProvider: a simulator shows the sample.
            if entry.state == .signedOut { entry = .sample }
            #endif
            // Deals move slowly: once an hour is enough, and every 15 minutes after a failure.
            completion(Timeline(entries: [entry], policy: entry.state == .failed ? W.refresh : .after(Date().addingTimeInterval(60 * 60))))
        }
    }

    private func load() async -> SalesEntry { SalesEntry(date: Date(), state: await WidgetAPI.loadSales()) }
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
