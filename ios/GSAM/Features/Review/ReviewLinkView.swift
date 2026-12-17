import SwiftUI

/// A deliverable link (`/GRE/deliverables?open=…`, or a task's
/// `#work-product-…`): fetches it, then shows the review screen. A work
/// product that is no deliverable hands over to its task.
struct ReviewLinkView: View {
    let prefix: String?
    let id: String
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    var onNotDeliverable: (() -> Void)?
    var onDone: (String) -> Void = { _ in }
    @State private var model: ReviewModel?
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if let model {
            ReviewView(model: model, onDone: onDone)
        } else if let message = failure {
            NavigationStack {
                GSEmptyState(title: "Could not open this", symbol: "exclamationmark.magnifyingglass", message: message)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(GS.background)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            }
        } else {
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(GS.background)
                .task { await load() }
        }
    }

    private func load() async {
        let match = session.companies.first { $0.issuePrefix?.caseInsensitiveCompare(prefix ?? "") == .orderedSame }
        guard let company = match ?? (session.companies.count == 1 ? session.companies.first : nil) else {
            failure = "It may have been deleted, or your login cannot see it."
            return
        }
        do {
            let deliverable = try await session.client.wsDeliverable(companyId: company.id, id: id)
            model = ReviewModel(company: company, deliverable: deliverable, session: session, onSessionEnded: onSessionEnded)
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            if let onNotDeliverable { onNotDeliverable(); return }
            failure = error.localizedDescription
        }
    }
}
