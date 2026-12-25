import SwiftUI
import WidgetKit

// MARK: News: the day's headline from Intelligence

struct NewsProvider: TimelineProvider {
    func placeholder(in context: Context) -> NewsEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (NewsEntry) -> Void) {
        if context.isPreview { completion(.sample); return }
        Task { completion(NewsEntry(date: .now, state: await WidgetAPI.loadNews())) }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<NewsEntry>) -> Void) {
        Task {
            // News changes about once a day: an hour is often enough.
            completion(Timeline(entries: [NewsEntry(date: .now, state: await WidgetAPI.loadNews())], policy: .after(.now.addingTimeInterval(3600))))
        }
    }
}

struct NewsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "News", provider: NewsProvider()) { entry in
            NewsWidgetView(entry: entry)
                .containerBackground(for: .widget) { WidgetBackground() }
        }
        .configurationDisplayName("News")
        .description("The day's headline from Intelligence.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline])
    }
}

extension WidgetAPI {
    /// The first company with news; a company without Intelligence answers 403 or 404 and is passed over.
    static func loadNews(now: Date = .now) async -> NewsEntry.State {
        struct Body: Decodable { var reports: [IntelReportSummary]? }
        guard let credential = WidgetCredential.read() else { return .signedOut }
        do {
            for company in try await companies(credential) {
                do {
                    let body: Body = try await get("/api/companies/\(company.id)/intelligence/reports", credential, query: ["limit": "6"])
                    if let headline = IntelReportSummary.headline(body.reports ?? [], since: IntelReportSummary.yesterday(now)) { return .news(headline) }
                } catch let error as URLError where error.code == .badServerResponse { continue }
            }
            return .none
        } catch {
            return .failed
        }
    }
}
