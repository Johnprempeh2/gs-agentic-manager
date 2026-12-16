import SwiftUI
import Foundation
import Observation

/// How many tasks are blocked across companies, for Today's pulse.
@MainActor
@Observable
final class BlockedModel {
    private(set) var total = 0
    private(set) var oldest: Date?
    /// Every blocked task, longest wait first.
    private(set) var items: [(company: Company, item: BlockedWorkItem)] = []
    private(set) var loaded = false

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    func load() async {
        let client = session.client
        do {
            let pairs = try await withThrowingTaskGroup(of: (Company, BlockedWorkOverview).self) { group in
                for company in session.companies {
                    group.addTask { (company, try await client.blockedWork(companyId: company.id)) }
                }
                var all: [(Company, BlockedWorkOverview)] = []
                for try await pair in group { all.append(pair) }
                return all
            }
            total = pairs.reduce(0) { $0 + $1.1.totalBlocked }
            oldest = pairs.compactMap(\.1.oldestWaitingSince).min()
            items = pairs.flatMap { company, overview in overview.items.map { (company, $0) } }
                .sorted { ($0.item.waitingSince ?? .distantFuture) < ($1.item.waitingSince ?? .distantFuture) }
            loaded = true
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            // Today still shows the rest; the Tasks tab shows the error.
            loaded = true
        }
    }
}


/// The blocked tasks Today counts, longest wait first, each saying who must act.
struct BlockedListView: View {
    let model: BlockedModel
    let session: Session
    @State private var webPage: WebPage?

    var body: some View {
        List {
            ForEach(model.items, id: \.item.id) { pair in
                Button {
                    webPage = issuePath(pair.company, pair.item.issue).flatMap { session.client.webURL(for: $0) }.map(WebPage.init)
                } label: {
                    BlockedRow(item: pair.item, url: nil)
                }
                .buttonStyle(.plain)
                .listRowBackground(GS.background)
                .listRowSeparatorTint(GS.border)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(GS.background)
        .navigationTitle("Blocked")
        .navigationBarTitleDisplayMode(.large)
        .refreshable { await model.load() }
        .overlay {
            if model.loaded, model.items.isEmpty {
                GSEmptyState(title: "Nothing is blocked", symbol: "checkmark.circle", message: "Every task can move. Nice.")
            }
        }
        .sheet(item: $webPage) { page in SafariView(url: page.url).ignoresSafeArea() }
    }

    private func issuePath(_ company: Company, _ issue: IssueRef) -> String? {
        guard let prefix = company.issuePrefix, let identifier = issue.identifier else { return nil }
        return "/\(prefix)/issues/\(identifier)"
    }
}
