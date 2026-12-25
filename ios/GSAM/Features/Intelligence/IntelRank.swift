import Charts
import SwiftUI

/// One name on a ranking, with the ranking it is on.
struct IntelRank: Hashable, Identifiable, Sendable {
    let board: String
    let label: String
    let scoreLabel: String?
    let comparedTo: String?
    let entry: IntelBoard.Entry

    /// Its place changes from day to day; its name on the ranking does not.
    var id: String { "\(board)|\(entry.name.lowercased())" }

    /// "Up 2 since 18 Dec", or nil when there is nothing to compare with.
    var change: String? {
        if entry.movement?.isNew == true { return "New on this ranking" }
        guard let delta = entry.movement?.rankDelta, let since = WSDay.label(comparedTo) else { return nil }
        return delta == 0 ? "Same place as \(since)" : "\(delta > 0 ? "Up" : "Down") \(abs(delta)) since \(since)"
    }
}

extension IntelBoard {
    var ranks: [IntelRank] {
        (entries ?? []).map { IntelRank(board: board, label: label, scoreLabel: scoreLabel, comparedTo: comparedTo, entry: $0) }
    }
}

struct IntelScore: Equatable, Identifiable, Sendable {
    let day: Date
    let score: Double
    var id: Date { day }
    var text: String { Self.text(score) }
    static func text(_ score: Double) -> String { score.formatted(.number.precision(.fractionLength(0 ... 1))) }
}

/// One ranking's scores by day, as the server keeps them.
struct IntelBoardHistory: Decodable, Equatable, Sendable {
    struct Point: Decodable, Equatable, Sendable { let snapshotDate: String; var scores: [String: Double?]? }
    let board: String
    var points: [Point]?

    /// One name's scores, oldest first. The server keys them by lower-case name.
    func scores(of name: String) -> [IntelScore] {
        (points ?? []).compactMap { point in
            guard let day = WSDay.date(point.snapshotDate), let score = point.scores?[name.lowercased()] ?? nil else { return nil }
            return IntelScore(day: day, score: score)
        }
    }
}

/// Names followed on the rankings: on this phone only, gone at sign-out.
enum FollowedRank {
    static let key = "gsam.intelligence.followed"

    private static func all(_ data: Data) -> [String] { (try? JSONDecoder().decode([String].self, from: data)) ?? [] }
    private static func id(_ rank: IntelRank, _ companyId: String) -> String { "\(companyId)|\(rank.id)" }

    static func has(_ rank: IntelRank, companyId: String?, in data: Data) -> Bool {
        companyId.map { all(data).contains(id(rank, $0)) } ?? false
    }

    static func toggle(_ rank: IntelRank, companyId: String, in data: Data) -> Data {
        let id = id(rank, companyId), list = all(data)
        return (try? JSONEncoder().encode(list.contains(id) ? list.filter { $0 != id } : list + [id])) ?? data
    }
}

/// A name's place, score and movement; opens its page.
struct IntelRankRow: View {
    let rank: IntelRank
    let detail: String?

    var body: some View {
        let entry = rank.entry
        NavigationLink(value: rank) {
            HStack(spacing: GS.Space.m) {
                Text("\(entry.rank)").font(GS.font(.headline, .bold)).monospacedDigit().foregroundStyle(GS.primary).frame(minWidth: 24)
                IntelLogo(domain: entry.domain, url: entry.url)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                    if let detail { Text(detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                VStack(alignment: .trailing, spacing: 2) {
                    if let score = entry.score { Text(IntelScore.text(score)).font(GS.font(.subheadline, .bold)).monospacedDigit().foregroundStyle(GS.foreground) }
                    movement(entry.movement)
                }
                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func movement(_ move: IntelBoard.Movement?) -> some View {
        if move?.isNew == true {
            Text("New").font(GS.font(.caption, .semibold)).foregroundStyle(GS.primary)
        } else if let delta = move?.rankDelta, delta != 0 {
            Label("\(abs(delta))", systemImage: delta > 0 ? "arrow.up" : "arrow.down")
                .labelStyle(.titleAndIcon)
                .font(GS.font(.caption, .semibold)).monospacedDigit()
                .foregroundStyle(delta > 0 ? GS.primary : GS.destructive)
                .accessibilityLabel(delta > 0 ? "Up \(delta)" : "Down \(-delta)")
        }
    }
}

// MARK: - One name

/// Where a name stands, how its score moved, and what the agents say about it.
struct IntelRankView: View {
    let rank: IntelRank
    let model: IntelligenceModel
    @State private var page: WebPage?
    @State private var failed = false
    @AppStorage(FollowedRank.key) private var followed = Data()

    var body: some View {
        let entry = rank.entry
        SettingsScroll(waves: true) {
            HStack(alignment: .top, spacing: GS.Space.m) {
                IntelLogo(domain: entry.domain, url: entry.url)
                VStack(alignment: .leading, spacing: GS.Space.xs) {
                    Text(entry.name).font(GS.font(.title2, .bold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
                    Text("Number \(entry.rank) in \(rank.label)").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                    if let line = [entry.maker, rank.change].compactMap(\.self).joined(separator: " · ").nonEmpty {
                        Text(line).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    }
                }
            }
            if entry.score != nil { history }
            if let verdict = entry.verdict {
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    Text("What your agents say").font(GS.font(.subheadline, .bold)).foregroundStyle(GS.mutedForeground).accessibilityAddTraits(.isHeader)
                    Text(verdict).intelBody()
                }
                .intelCard()
            }
            if let companyId = model.company?.id {
                let on = FollowedRank.has(rank, companyId: companyId, in: followed)
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    HStack(spacing: GS.Space.s) {
                        Button { followed = FollowedRank.toggle(rank, companyId: companyId, in: followed) } label: {
                            Label(on ? "Following" : "Follow", systemImage: on ? "star.fill" : "star")
                        }
                        .buttonStyle(GSPrimaryButtonStyle())
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .sensoryFeedback(.selection, trigger: on)
                        IntelAskButton(item: .init(companyId: companyId, draft: "About \(entry.name), number \(entry.rank) in our \(rank.label) ranking: "))
                    }
                    Text(on ? "It shows on For you, on this device." : "Follow it to see it on For you.")
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let url = IntelligenceModel.web(entry.url) {
                ToolbarItem(placement: .topBarTrailing) { Button("Open the website", systemImage: "safari") { page = WebPage(url: url) } }
            }
        }
        .sheet(item: $page) { SafariView(url: $0.url).ignoresSafeArea() }
        .environment(\.intelCompany, model.company?.id)
        .task { await load() }
    }

    private var history: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            if let scores = model.scores(of: rank) {
                if scores.count > 1 {
                    IntelScoreChart(scores: scores, label: rank.scoreLabel ?? "Score")
                } else {
                    Text("The line starts once there are scores for two days.").intelBody()
                }
            } else if failed {
                Text("The earlier scores did not load.").intelBody()
                Button("Try again") { Task { await load() } }.buttonStyle(GSPrimaryButtonStyle())
            } else {
                ProgressView().frame(maxWidth: .infinity, minHeight: 200)
            }
        }
        .intelCard()
    }

    private func load() async {
        failed = false
        failed = await !model.loadHistory()
    }
}

/// One score over time. Touch the line to read a day; the number above follows.
struct IntelScoreChart: View {
    let scores: [IntelScore]
    let label: String
    @State private var picked: Date?

    private var shown: IntelScore? {
        guard let picked else { return scores.last }
        return scores.min { abs($0.day.timeIntervalSince(picked)) < abs($1.day.timeIntervalSince(picked)) }
    }

    private var range: ClosedRange<Double> {
        let all = scores.map(\.score)
        let low = all.min() ?? 0, high = all.max() ?? 0
        let room = max((high - low) * 0.15, 0.5)
        return low - room ... high + room
    }

    var body: some View {
        if let shown, let first = scores.first, let last = scores.last {
            VStack(alignment: .leading, spacing: 2) {
                Text(label).font(GS.font(.subheadline, .bold)).foregroundStyle(GS.mutedForeground)
                HStack(alignment: .firstTextBaseline, spacing: GS.Space.s) {
                    Text(shown.text).font(GS.font(.title2, .bold)).monospacedDigit().foregroundStyle(GS.foreground)
                    Text(day(shown.day)).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
                }
            }
            .accessibilityElement(children: .combine)
            Chart {
                ForEach(scores) { LineMark(x: .value("Day", $0.day), y: .value(label, $0.score)) }
                    .foregroundStyle(GS.primary)
                    .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                if picked != nil { RuleMark(x: .value("Day", shown.day)).foregroundStyle(GS.mutedForeground).lineStyle(StrokeStyle(lineWidth: 1)) }
                PointMark(x: .value("Day", shown.day), y: .value(label, shown.score)).symbolSize(80).foregroundStyle(GS.primary)
                    // The line already says this day.
                    .accessibilityHidden(true)
            }
            .chartYScale(domain: range)
            .chartXSelection(value: $picked)
            .chartXAxis {
                AxisMarks(values: .automatic(desiredCount: 3)) {
                    AxisValueLabel(format: .dateTime.day().month(.abbreviated)).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
            }
            .chartYAxis {
                AxisMarks(values: .automatic(desiredCount: 3)) {
                    AxisGridLine().foregroundStyle(GS.border)
                    AxisValueLabel().font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
            }
            .frame(height: 180)
            .accessibilityLabel("\(label) from \(first.text) on \(day(first.day)) to \(last.text) on \(day(last.day))")
            .sensoryFeedback(.selection, trigger: shown.day) { _, _ in picked != nil }
        }
    }

    private func day(_ date: Date) -> String { date.formatted(.dateTime.day().month(.abbreviated)) }
}

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
