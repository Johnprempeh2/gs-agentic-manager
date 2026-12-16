import Foundation
import Observation

/// How many tasks are blocked across companies, for Today's pulse.
@MainActor
@Observable
final class BlockedModel {
    private(set) var total = 0
    private(set) var oldest: Date?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    func load() async {
        let client = session.client
        do {
            let overviews = try await withThrowingTaskGroup(of: BlockedWorkOverview.self) { group in
                for company in session.companies {
                    group.addTask { try await client.blockedWork(companyId: company.id) }
                }
                var all: [BlockedWorkOverview] = []
                for try await overview in group { all.append(overview) }
                return all
            }
            total = overviews.reduce(0) { $0 + $1.totalBlocked }
            oldest = overviews.compactMap(\.oldestWaitingSince).min()
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            // Today still shows the rest; the Tasks tab shows the error.
        }
    }
}
