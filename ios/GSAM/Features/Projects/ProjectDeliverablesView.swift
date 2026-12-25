import SwiftUI

/// Every deliverable of one project, newest first, a page at a time, with
/// the server's search. From a project's See all.
struct ProjectDeliverablesView: View {
    let project: WSLink<WSProject>
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var feed: DeliverablesFeed
    @State private var search = ""
    @State private var reviewing: WSLink<WSDeliverable>?
    @State private var link: AppLink?

    init(project: WSLink<WSProject>, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.project = project
        self.session = session
        self.onSessionEnded = onSessionEnded
        _feed = State(initialValue: DeliverablesFeed(session: session, companies: [project.company], projectId: project.item.id,
                                                    onSessionEnded: onSessionEnded))
    }

    var body: some View {
        List {
            if case .loaded = feed.state, !feed.all.isEmpty {
                Text(summary)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .listRowBackground(GS.background)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
            }
            ForEach(feed.all) { item in
                Button { open(item) } label: { DeskDeliverableRow(deliverable: item.item, project: nil) }
                    .buttonStyle(.plain)
                    .disabled(!item.item.canOpen)
                    .contextMenu { AskAboutButton(AskAbout.deliverable(item)) }
                    .listRowBackground(GS.background)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 5, leading: 16, bottom: 5, trailing: 16))
            }
            DeliverablesMoreRow(feed: feed)
                .listRowBackground(GS.background)
                .listRowSeparator(.hidden)
        }
        .gsScrollEdgeFade()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(GS.background)
        .overlay {
            WSListOverlay(
                feed: feed, noun: "deliverables", isEmpty: feed.all.isEmpty, isFiltered: !feed.search.isEmpty,
                emptySymbol: "shippingbox", emptyMessage: "They appear here when the team finishes work in this project."
            )
        }
        .navigationTitle("Deliverables")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search \(project.item.name)")
        .refreshable { await feed.load() }
        .task(id: search) {
            let words = search.trimmingCharacters(in: .whitespacesAndNewlines)
            let loaded: Bool = if case .loaded = feed.state { true } else { false }
            guard !loaded || words != feed.search else { return }
            // Typing waits for a pause; the first load does not.
            if loaded { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            feed.search = words
            await feed.load()
        }
        .fullScreenCover(item: $reviewing) { target in
            ReviewView(model: ReviewModel(company: target.company, deliverable: target.item, session: session, onSessionEnded: onSessionEnded)) { _ in
                Task { await feed.load() }
            }
        }
        .appLink($link, session: session, onSessionEnded: onSessionEnded)
    }

    /// "27 deliverables in Innovation Day, newest first" or "3 deliverables match “deck”".
    private var summary: String {
        let count = Spoken.count(feed.total, "deliverable")
        return feed.search.isEmpty ? "\(count) in \(project.item.name), newest first" : "\(count) \(feed.total == 1 ? "matches" : "match") \u{201C}\(feed.search)\u{201D}"
    }

    private func open(_ target: WSLink<WSDeliverable>) {
        if target.item.opensOnReview {
            reviewing = target
        } else if let task = target.taskLink(client: session.client) {
            link = task
        }
    }
}
