import SwiftUI

/// Something Search found in Intelligence, with what its page needs.
struct IntelFind: Hashable {
    enum Page: Hashable { case rank(IntelRank), story(IntelStory), day(String) }
    let page: Page
    let companyId: String
}

extension IntelligenceModel {
    /// Names on the rankings, the day's stories, saved ones and past headlines that match.
    func find(_ query: String, saved: [IntelStory]) -> [SearchHit] {
        guard let company, !SearchText.words(query).isEmpty else { return [] }
        func hit(_ id: String, _ title: String, _ subtitle: String?, _ page: IntelFind.Page) -> SearchHit {
            SearchHit(id: "intelligence:\(id)", kind: .intelligence, title: title, subtitle: subtitle, company: company,
                      target: .intelligence(IntelFind(page: page, companyId: company.id)))
        }
        func found(_ stories: [IntelStory], _ place: String) -> [SearchHit] {
            stories.filter { SearchText.matches(query, [$0.title, $0.summary, $0.source] + $0.points) }
                .map { hit("story:\($0.title)", $0.title, [$0.source, place].compactMap(\.self).joined(separator: " · "), .story($0)) }
        }
        let ranks = boards.flatMap(\.ranks).filter { SearchText.matches(query, [$0.entry.name, $0.entry.maker]) }
            .map { hit("rank:\($0.id)", $0.entry.name, "Number \($0.entry.rank) in \($0.label)", .rank($0)) }
        // ponytail: headlines of the last 60 reports, ten shown; the stories of past days need a search on the server.
        let past = days.filter { SearchText.matches(query, [headlines[$0]]) }.prefix(10)
            .map { hit("day:\($0)", headlines[$0] ?? "", Self.dayLabel($0), .day($0)) }
        return ranks + found(stories + trends, latest.map { Self.dayLabel($0) } ?? "Latest") + found(saved, "Saved") + past
    }
}

/// The page for what Search found.
struct IntelFindView: View {
    let find: IntelFind
    let model: IntelligenceModel
    let onSessionEnded: @MainActor () -> Void

    var body: some View {
        switch find.page {
        case let .rank(rank): IntelRankView(rank: rank, model: model)
        case let .story(story): IntelStoryView(story, model: model, companyId: find.companyId)
        case let .day(day):
            IntelligenceView(session: model.session, day: day, onSessionEnded: onSessionEnded)
                .navigationTitle("Intelligence")
                .navigationBarTitleDisplayMode(.inline)
        }
    }
}
