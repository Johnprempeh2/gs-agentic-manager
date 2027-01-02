import SwiftUI

/// The Workspace area: the company's clients, pipelines, projects, goals and
/// deliverables, each a screen of its own.
enum WorkspaceDestination: String, Hashable, CaseIterable, Identifiable {
    case clients, pipelines, projects, goals, deliverables
    /// Shown only where the company has it (`IntelligenceModel.isOn`).
    case intelligence
    case quickStarts

    var id: String { rawValue }

    var title: String {
        switch self {
        case .clients: "Clients"
        case .pipelines: "Pipelines"
        case .projects: "Projects"
        case .goals: "Goals"
        case .deliverables: "Deliverables"
        case .intelligence: "Intelligence"
        case .quickStarts: "Quick starts"
        }
    }

    var symbol: String {
        switch self {
        case .clients: "building.2"
        case .pipelines: "rectangle.split.3x1"
        case .projects: "folder"
        case .goals: "target"
        case .deliverables: "shippingbox"
        case .intelligence: "newspaper"
        case .quickStarts: "wand.and.stars"
        }
    }

    var blurb: String {
        switch self {
        case .clients: "Organisations and contacts"
        case .pipelines: "Deals, stage by stage"
        case .projects: "Work and its progress"
        case .goals: "Targets and how they track"
        case .deliverables: "Reports, decks and proposals"
        case .intelligence: "News, rankings and ideas"
        case .quickStarts: "Work to hand over now"
        }
    }
}

/// One Workspace screen, pushed inside the caller's NavigationStack.
struct WorkspaceDestinationView: View {
    let destination: WorkspaceDestination
    let session: Session
    let onSessionEnded: @MainActor () -> Void

    init(destination: WorkspaceDestination, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.destination = destination
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var body: some View {
        page
            .navigationTitle(destination.title)
            .navigationBarTitleDisplayMode(.large)
            .environment(\.gsamClient, session.client)
    }

    @ViewBuilder
    private var page: some View {
        switch destination {
        // These two draw their own page.
        case .intelligence: IntelligenceView(session: session, onSessionEnded: onSessionEnded).background(GS.background)
        case .quickStarts: QuickStartsView(session: session).background(GS.background)
        default: list.gsTopGlow(height: 420)
        }
    }

    private var list: some View {
        Group {
            switch destination {
            case .clients: WSClientsView(session: session, onSessionEnded: onSessionEnded)
            case .pipelines: WSPipelinesView(session: session, onSessionEnded: onSessionEnded)
            case .projects: WSProjectsView(session: session, onSessionEnded: onSessionEnded)
            case .goals: WSGoalsView(session: session, onSessionEnded: onSessionEnded)
            case .deliverables: WSDeliverablesView(session: session, onSessionEnded: onSessionEnded)
            case .intelligence, .quickStarts: EmptyView()
            }
        }
    }
}

// MARK: Shared pieces

/// Filter chips in one scrolling row: word and count, the chosen one filled.
struct WSChips: View {
    struct Chip: Identifiable {
        /// "" is "All".
        let id: String
        let label: String
        var count: Int?
        var symbol: String?
        /// A dot in this colour before the label (a project's own colour).
        var dot: Color?
    }

    let chips: [Chip]
    @Binding var selection: String

    var body: some View {
        ScrollViewReader { proxy in
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(chips) { chip in
                    let selected = chip.id == selection
                    Button {
                        withAnimation(.snappy) { selection = chip.id }
                    } label: {
                        HStack(spacing: 5) {
                            if let dot = chip.dot {
                                Circle().fill(dot).frame(width: 8, height: 8)
                                    .overlay(Circle().strokeBorder(GS.border))
                            }
                            if let symbol = chip.symbol {
                                Image(systemName: symbol).font(.system(size: 13, weight: .semibold))
                            }
                            Text(chip.label).font(GS.font(.subheadline, .semibold))
                            if let count = chip.count {
                                Text("\(count)")
                                    .font(GS.font(.caption, .bold))
                                    .monospacedDigit()
                                    .contentTransition(.numericText())
                                    .opacity(0.75)
                            }
                        }
                        .foregroundStyle(selected ? GS.primaryForeground : GS.foreground)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(Capsule().fill(selected ? GS.primary : GS.card))
                        .overlay(Capsule().strokeBorder(selected ? Color.clear : GS.border))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(chip.count.map { "\(chip.label), \($0)" } ?? chip.label)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .id(chip.id)
                }
            }
        }
        // A chosen chip off the edge (a saved pick, Not in a project) scrolls into view.
        .onChange(of: selection) { _, id in withAnimation(.snappy) { proxy.scrollTo(id, anchor: .center) } }
        .onAppear { proxy.scrollTo(selection, anchor: .center) }
        // The first chip lines up with the 16pt margin; the last can scroll
        // clear of the fade, so none is left cut mid-word.
        .contentMargins(.leading, 16, for: .scrollContent)
        .contentMargins(.trailing, 40, for: .scrollContent)
        .scrollClipDisabled()
        .mask {
            HStack(spacing: 0) {
                Color.black
                LinearGradient(colors: [.black, .clear], startPoint: .leading, endPoint: .trailing).frame(width: 32)
            }
            .padding(.vertical, -8)
        }
        }
    }
}

/// A status word with its glyph on a soft wash: never colour alone.
struct WSPill: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(spacing: 4) {
            // Hidden: iOS reads a tick as "Selected", and the row around it with it.
            Image(systemName: symbol).font(.system(size: 11, weight: .semibold)).accessibilityHidden(true)
            Text(text).font(GS.font(size: 12, .semibold, relativeTo: .caption))
        }
        .foregroundStyle(color)
        .padding(.horizontal, 9)
        .padding(.vertical, 4)
        // 0.07: status text on a stronger wash falls under 4.5:1 on the stone background.
        .background(Capsule().fill(color.opacity(0.07)))
        .overlay(Capsule().strokeBorder(color.opacity(0.45)))
        .fixedSize()
    }
}

/// Done over total as a ring, the percent inside.
struct WSProgressRing: View {
    let fraction: Double?
    var size: CGFloat = 44
    var lineWidth: CGFloat = 5

    var body: some View {
        ZStack {
            // Visible at 0% in both modes.
            Circle().stroke(GS.mutedForeground.opacity(0.22), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: fraction ?? 0)
                .stroke(GS.primary, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .animation(.smooth, value: fraction)
            if let percent, percent >= 100 {
                Image(systemName: "checkmark")
                    .font(.system(size: size * 0.34, weight: .bold))
                    .foregroundStyle(GS.primary)
            } else {
                Text(percent.map { "\($0)%" } ?? "–")
                    .font(.custom(GS.Weight.bold.rawValue, fixedSize: size * 0.24))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)
                    .lineLimit(1)
                    .padding(.horizontal, lineWidth + 2)
                    .contentTransition(.numericText())
                    .foregroundStyle(GS.foreground)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(percent.map { $0 >= 100 ? "All done" : "\($0) percent done" } ?? "No tasks yet")
    }

    /// 100 only when all done, so the tick never shows early.
    private var percent: Int? { fraction.map { $0 >= 1 ? 100 : min(99, Int(($0 * 100).rounded())) } }
}

/// Loading, failed, switched off and empty, for any Workspace list.
struct WSListOverlay: View {
    enum Phase { case loading, failed(String), loaded }

    let phase: Phase
    let isOff: Bool
    let retry: @MainActor () async -> Void
    let noun: String
    /// After the screen's own search and filters.
    let isEmpty: Bool
    let isFiltered: Bool
    let emptySymbol: String
    let emptyMessage: String
    /// What an empty list offers to ask the lead for, where the screen has no New button of its own.
    var ask: AskAbout.Item?
    @Environment(\.newItem) private var newItem

    init<Item>(model: WorkspaceListModel<Item>, noun: String, isEmpty: Bool, isFiltered: Bool, emptySymbol: String, emptyMessage: String, ask: AskAbout.Item? = nil) {
        self.ask = ask
        phase = switch model.state {
        case .loading: .loading
        case let .failed(message): .failed(message)
        case .loaded: .loaded
        }
        (isOff, retry) = (model.isOff, { await model.load() })
        (self.noun, self.isEmpty, self.isFiltered, self.emptySymbol, self.emptyMessage) = (noun, isEmpty, isFiltered, emptySymbol, emptyMessage)
    }

    init(model: ClientsModel, noun: String, isEmpty: Bool, emptySymbol: String, emptyMessage: String) {
        phase = switch model.state {
        case .loading: .loading
        case let .failed(message): .failed(message)
        case .loaded: .loaded
        }
        (isOff, retry) = (model.isOff, { await model.load() })
        isFiltered = false
        (self.noun, self.isEmpty, self.emptySymbol, self.emptyMessage) = (noun, isEmpty, emptySymbol, emptyMessage)
    }

    init(feed: DeliverablesFeed, noun: String, isEmpty: Bool, isFiltered: Bool, emptySymbol: String, emptyMessage: String, ask: AskAbout.Item? = nil) {
        self.ask = ask
        phase = switch feed.state {
        case .loading: .loading
        case let .failed(message): .failed(message)
        case .loaded: .loaded
        }
        (isOff, retry) = (feed.isOff, { await feed.load() })
        (self.noun, self.isEmpty, self.isFiltered, self.emptySymbol, self.emptyMessage) = (noun, isEmpty, isFiltered, emptySymbol, emptyMessage)
    }

    var body: some View {
        switch phase {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load \(noun)", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await retry() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if isOff {
                GSEmptyState(
                    title: "\(noun.capitalized) are off for this company",
                    symbol: "power.circle",
                    message: "They are switched off in this company's GSAM settings. Once they are on, pull to refresh."
                )
            } else if isEmpty {
                if isFiltered {
                    GSEmptyState(title: "No \(noun) match", symbol: "magnifyingglass", message: "Try another word or filter.")
                } else {
                    GSEmptyState(title: "No \(noun) yet", symbol: emptySymbol, message: emptyMessage) {
                        if let newItem {
                            Button(newItem.label, action: newItem.open).buttonStyle(GSPrimaryButtonStyle())
                        } else if let ask {
                            AskLeadButton(item: ask)
                        }
                    }
                }
            }
        }
    }
}

/// A target date ("2027-01-15" or a full timestamp) as "15 Jan" or "15 Jan 2028".
enum WSDay {
    static func label(_ text: String?) -> String? {
        guard let text, let date = date(text) else { return nil }
        let sameYear = Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year)
        return sameYear
            ? date.formatted(.dateTime.day().month(.abbreviated))
            : date.formatted(.dateTime.day().month(.abbreviated).year())
    }

    static func date(_ text: String) -> Date? {
        if let date = ISO8601.parse(text) { return date }
        let parts = text.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    /// Whole days from `now` to a day; negative once it has passed.
    static func days(to text: String, from now: Date, calendar: Calendar) -> Int? {
        date(text).flatMap { calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: $0)).day }
    }

    /// Near dates to move something to. While its own is still to come they count on from it;
    /// `soon` offers today and tomorrow too.
    static func near(now: Date, due: String?, soon: Bool = false) -> [(label: String, day: String)] {
        func day(_ days: Int, from date: Date) -> String { TaskEditSheet.day(Calendar.current.date(byAdding: .day, value: days, to: date) ?? date) }
        let ahead = due.flatMap(date).flatMap { $0 > now ? $0 : nil }
        let labels = ahead == nil ? ["In a week", "In two weeks", "In 30 days"] : ["A week later", "Two weeks later", "30 days later"]
        let first = soon ? [("Today", day(0, from: now)), ("Tomorrow", day(1, from: now))].filter { $0.1 != due } : []
        return first + zip(labels, [7, 14, 30]).map { ($0, day($1, from: ahead ?? now)) }
    }

    /// "Was due 18 Dec, 12 days ago", "Due 8 Jan, in 9 days".
    static func due(_ text: String, late: Bool, now: Date, calendar: Calendar) -> String {
        let away = RelativeDateTimeFormatter()
        away.dateTimeStyle = .named
        let days = days(to: text, from: now, calendar: calendar) ?? 0
        return "\(late ? "Was due" : "Due") \(label(text) ?? text), \(away.localizedString(from: DateComponents(day: days)))"
    }
}

/// A list row's standard look.
extension View {
    func wsRow() -> some View {
        listRowBackground(Color.clear)
            .listRowSeparatorTint(GS.border)
            .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 10, trailing: 16))
    }

    /// A row on a card of its own, so the background's lines do not run through its words.
    /// `selected` marks the one that is open beside the list.
    func wsCardRow(selected: Bool = false) -> some View { wsCard(selected: selected).wsCardPlace() }

    /// The card alone: inside a button's label, so that its edges answer to a tap too.
    func wsCard(selected: Bool = false) -> some View { modifier(CardRow(selected: selected)) }

    func wsCardPlace() -> some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: GS.Space.xs, leading: GS.Space.margin, bottom: GS.Space.xs, trailing: GS.Space.margin))
    }

    func wsHeaderRow() -> some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 6, trailing: 0))
    }
}

/// The card's colour, thin enough for the background to show through. Not glass: a list can have hundreds.
/// Solid under Reduce Transparency or Increase Contrast.
struct CardGround<S: InsettableShape>: View {
    let shape: S
    var selected = false
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        shape.fill(GS.card.opacity(reduceTransparency || contrast == .increased ? 1 : 0.75))
            .overlay(shape.strokeBorder(selected ? GS.primary : GS.border, lineWidth: selected ? 2 : 1))
    }
}

private struct CardRow: ViewModifier {
    let selected: Bool

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous)
        content
            .padding(GS.Space.m)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(CardGround(shape: shape, selected: selected))
            .accessibilityAddTraits(selected ? .isSelected : [])
            .contentShape([.interaction, .contextMenuPreview], shape)
    }
}

/// The Workspace screens' section header: the shared `GSSectionHeader`.
struct WSSectionHeader: View {
    let title: String

    var body: some View { GSSectionHeader(title) }
}

/// A card for detail screens.
struct WSCard<Content: View>: View {
    var title: String?
    @ViewBuilder var content: () -> Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let title {
                Text(title)
                    .font(GS.font(.subheadline, .bold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityAddTraits(.isHeader)
            }
            content()
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
    }
}

// MARK: Clients

extension WSPill {
    static var archived: WSPill { WSPill(text: "Archived", symbol: "archivebox", color: GS.mutedForeground) }
}

extension WSOrganisation {
    var statusLabel: String {
        switch status {
        case "client": "Client"
        case "prospect": "Prospect"
        case "target": "Target"
        case "former": "Former"
        default: (status ?? "Unknown").capitalized
        }
    }

    var statusSymbol: String {
        switch status {
        case "client": "checkmark.seal.fill"
        case "prospect": "sparkles"
        case "target": "scope"
        case "former": "clock.arrow.circlepath"
        default: "circle"
        }
    }

    var statusColor: Color {
        switch status {
        case "client": GS.status("done")
        case "prospect": GS.status("in_progress")
        case "target": GS.status("todo")
        default: GS.status("backlog")
        }
    }

    var place: String? {
        let parts = [industry, country].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    var websiteURL: URL? {
        guard let site = (website ?? domain)?.trimmingCharacters(in: .whitespaces), !site.isEmpty else { return nil }
        return URL(string: site.contains("://") ? site : "https://\(site)")
    }
}

enum WSContactLink {
    static func phone(_ number: String?) -> URL? {
        guard let digits = number?.filter({ "+0123456789".contains($0) }), !digits.isEmpty else { return nil }
        return URL(string: "tel:\(digits)")
    }

    static func text(_ number: String?) -> URL? {
        phone(number).flatMap { URL(string: $0.absoluteString.replacingOccurrences(of: "tel:", with: "sms:")) }
    }

    static func email(_ address: String?) -> URL? {
        guard let address = address?.trimmingCharacters(in: .whitespaces), address.contains("@") else { return nil }
        return URL(string: "mailto:\(address)")
    }
}

struct WSClientsView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: ClientsModel
    @State private var contact: RecentContactModel
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: ClientsModel(session: session, onSessionEnded: onSessionEnded))
        _contact = State(initialValue: RecentContactModel(session: session, onSessionEnded: onSessionEnded))
    }

    private var chips: [WSChips.Chip] {
        [("client", "Clients"), ("prospect", "Prospects"), ("target", "Targets"), ("former", "Former"), ("", "All")].map { id, label in
            .init(id: id, label: label, count: model.counts.map { $0[id] ?? 0 })
        }
    }

    var body: some View {
        List {
            if !model.isOff {
                VStack(spacing: 10) {
                    SearchField(text: $model.search, prompt: "Search clients", focused: $searchFocused)
                        .padding(.horizontal, 16)
                    WSChips(chips: chips, selection: $model.status)
                }
                .wsHeaderRow()
            }
            if model.search.isEmpty, !model.sections.isEmpty, let summary = contact.summary {
                NavigationLink(value: ContactRoute()) {
                    GSGroupedCard {
                        TodayRow(symbol: "bubble.left.and.bubble.right", title: RecentContactView.title, detail: summary) {
                            Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                        }
                    }
                }
                .gsHidesDisclosure()
                .wsRow()
                .listRowSeparator(.hidden)
            }
            if model.noMatch { GSNoMatch(title: "No clients match") }
            ForEach(model.sections) { section in
                Section {
                    ForEach(section.items) { org in
                        NavigationLink(value: WSLink(company: section.company, item: org)) {
                            WSClientRow(org: org, showsStatus: model.status.isEmpty)
                        }
                        .gsHidesDisclosure()
                        .wsCardRow()
                    }
                } header: {
                    if session.companies.count > 1 { WSSectionHeader(title: section.company.name) }
                }
            }
            if model.hasMore {
                VStack(spacing: 8) {
                    if let problem = model.moreProblem {
                        Text(problem).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                        Button("Load more") { Task { await model.loadMore() } }
                    } else {
                        ProgressView().accessibilityLabel("Loading more clients")
                    }
                }
                .frame(maxWidth: .infinity)
                // Again for each page: the row stays while there is more.
                .task(id: model.sections.reduce(0) { $0 + $1.items.count }) { await model.loadMore() }
                .wsRow()
            }
        }
        .gsScrollEdgeFade()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .gsRefreshable {
            async let recent: Void = contact.load()
            await model.load()
            await recent
        }
        .overlay {
            WSListOverlay(
                model: model, noun: "clients", isEmpty: model.sections.isEmpty && !model.noMatch,
                emptySymbol: "building.2", emptyMessage: "Add a company you work with. Its people, tasks and deals stay together here."
            )
        }
        .task(id: [model.status, model.search]) {
            // A pause in the typing before asking the server.
            if !model.search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            await model.load()
        }
        .task { await contact.loadIfStale() }
        .navigationDestination(for: ContactRoute.self) { _ in RecentContactView(model: contact) }
        .navigationDestination(for: WSLink<WSOrganisation>.self) { link in
            WSClientDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
        }
        .modifier(NewItemButton(label: "New client", isEnabled: !model.isOff, reload: model.load) { created in
            NewClientSheet(session: session, status: model.status) { link in
                // The list shows the group it went in, so it is there on the way back.
                if !model.status.isEmpty, let status = link.item.status { model.status = status }
                created(link)
            }
        } destination: { link in
            WSClientDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
        })
    }
}

struct WSClientRow: View {
    let org: WSOrganisation
    /// Off in a list that is already only clients, or only prospects.
    var showsStatus = true
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !typeSize.isAccessibilitySize {
                Avatar(name: org.name, size: 42)
            }
            VStack(alignment: .leading, spacing: 4) {
                // At accessibility sizes the pill drops under the name, which
                // then gets the full width and never truncates.
                let big = typeSize.isAccessibilitySize
                let layout = big ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6)) : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    Text(org.name)
                        .font(GS.font(size: 15, .bold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                        .lineLimit(big ? nil : 2)
                        .fixedSize(horizontal: false, vertical: big)
                    if !big { Spacer(minLength: 0) }
                    if org.archivedAt != nil {
                        WSPill.archived
                    } else if showsStatus { WSPill(text: org.statusLabel, symbol: org.statusSymbol, color: org.statusColor) }
                }
                if let place = org.place {
                    Text(place)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(big ? nil : 1)
                }
                if let deal = org.pipelines?.first, let stage = deal.stageName {
                    // Not a Label: a list gives those a wide icon column, which grows with the text.
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Image(systemName: "rectangle.split.3x1").accessibilityHidden(true)
                        Text("\(deal.pipelineName.map { "\($0) · " } ?? "")\(stage)")
                    }
                    .font(GS.font(size: 13, .medium, relativeTo: .footnote))
                    .foregroundStyle(GS.primary)
                    .lineLimit(big ? nil : 1)
                }
                if let contact = org.keyContacts?.first {
                    let more = max(0, (org.contactCount ?? org.keyContacts?.count ?? 1) - 1)
                    Text("\(contact.name)\(contact.role.map { ", \($0)" } ?? "")\(more > 0 ? " +\(more)" : "")")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(big ? nil : 1)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

struct WSClientDetailView: View {
    let link: WSLink<WSOrganisation>
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var detail: WSOrganisationDetail?
    @State private var history: LoadState<WSClientHistory> = .loading
    @State private var openLink: AppLink?
    @State private var openFile: ChatAttachment?
    @State private var log: ContactLog?
    @State private var taskFrom: WSContactEntry?
    @State private var error: String?
    @State private var addsContact = false
    @State private var editing: WSLink<WSOrganisation>?
    @State private var editingContact: WSContact?
    /// The contact just archived, to bring back from here.
    @State private var archivedContact: WSContact?
    @State private var bringingBack = false
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    private var org: WSOrganisation { detail?.organisation ?? link.item }
    private var contacts: [WSContact] { detail?.contacts ?? org.keyContacts ?? [] }
    private var place: WSContactPlace { WSContactPlace(client: WSLink(company: link.company, item: org), session: session, onSessionEnded: onSessionEnded, reload: load) }

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                VStack(spacing: 8) {
                    Avatar(name: org.name, size: 80)
                    Text(org.name)
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                    WSPill(text: org.statusLabel, symbol: org.statusSymbol, color: org.statusColor)
                    if let place = org.place {
                        Text(place).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                    }
                    if case let .loaded(history) = history, let last = history.lastContactAt {
                        Text("Last activity \(last.formatted(.relative(presentation: .named)))").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    }
                }
                .multilineTextAlignment(.center)
                .padding(.top, 8)

                if org.archivedAt != nil {
                    ArchivedCard(title: org.name) {
                        _ = try await session.client.archive(link, false)
                        await load()
                    }
                }

                actions

                if let askAbout, let (agent, _) = askAbout.lead(companyId: link.company.id) {
                    WSCard {
                        Button { askAbout.ask(AskAbout.client(link)) } label: {
                            SettingsChevron { SettingsLabel(title: "Speaking to them soon?", symbol: "sparkles", subtitle: "Ask \(agent.name) to catch you up") }
                                .font(GS.font(.body))
                                .frame(minHeight: GS.Size.control)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }

                if let error {
                    Text(error)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.destructive)
                }

                switch history {
                case .loading: EmptyView()
                case let .failed(message):
                    WSCard(title: "Deals") { Text(message).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground) }
                case let .loaded(history):
                    if let deals = history.cases, !deals.isEmpty { WSCard(title: "Deals") { ForEach(deals, content: dealRow) } }
                }

                WSCard(title: "People (\(contacts.count))") {
                    if contacts.isEmpty {
                        Text(detail == nil && error == nil ? "Loading…" : "No contacts yet.")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    ForEach(contacts) { contact in
                        WSContactRow(contact: contact, company: org.name) { editingContact = contact }
                        Divider().overlay(GS.border)
                    }
                    if let contact = archivedContact {
                        GSAdaptiveStack(spacing: GS.Space.s) {
                            Text("\(contact.name) is archived.").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                                .frame(maxWidth: .infinity, alignment: .leading)
                            BringBackButton(title: contact.name, isWorking: bringingBack, hint: "Puts them back in this list") {
                                Task { await bringBack(contact) }
                            }
                        }
                        Divider().overlay(GS.border)
                    }
                    Button { addsContact = true } label: {
                        Label("Add a contact", systemImage: "person.badge.plus")
                            .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                            .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }

                if case let .loaded(history) = history { story(history) }

                if let tags = org.tags, !tags.isEmpty {
                    WSCard(title: "Tags") {
                        Text(tags.joined(separator: " · "))
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.foreground)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .gsScrollEdgeFade()
        .gsTopGlow(height: 420)
        .gsTitleAfterScroll(org.name, past: 60)
        .pageLink(org.name, "organisations/\(org.id)", company: link.company)
        .navigationBarTitleDisplayMode(.inline)
        .makesTask(from: $taskFrom, place: place, openLink: $openLink)
        .appLink($openLink, session: session, onSessionEnded: onSessionEnded, push: true)
        .filePreview(item: $openFile)
        .logsContact($log, place: place, people: contacts, taskFrom: $taskFrom)
        .gsRefreshable { await load() }
        .task { await load() }
        .toolbar {
            // Only once it is all here: the list's rows leave some of it out.
            if detail != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Edit") { editing = WSLink(company: link.company, item: org) }
                }
            }
        }
        .sheet(isPresented: $addsContact) {
            ContactSheet(home: .client(link), session: session) {
                addsContact = false
                Task { await load() }
            }
        }
        .sheet(item: $editing) { link in
            EditClientSheet(link: link, session: session) {
                editing = nil
                Task { await load() }
            }
        }
        .sheet(item: $editingContact) { contact in
            ContactSheet(home: .client(link), session: session, editing: contact, onGone: { archived in
                editingContact = nil
                archivedContact = archived
                Task { await load() }
            }) {
                editingContact = nil
                Task { await load() }
            }
        }
    }

    private func dealRow(_ deal: WSClientDeal) -> some View {
        Button { openLink = .pipeline(prefix: link.company.issuePrefix, id: deal.pipelineId, dealId: deal.id) } label: {
            SettingsChevron {
                GSAdaptiveStack(spacing: GS.Space.s) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(deal.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        if let pipeline = deal.pipelineName { Text(pipeline).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                    }
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if let stage = deal.stageName {
                        WSPill(text: stage, symbol: deal.terminalKind == nil ? "arrow.right.circle" : "flag.checkered", color: GS.primary)
                    }
                }
            }
            .frame(minHeight: GS.Size.control)
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.plain)
    }

    /// The work, what was said, what is on file and what was written down; each only when there is some.
    @ViewBuilder
    private func story(_ history: WSClientHistory) -> some View {
        let work = history.work, contact = history.contact, files = history.files ?? []
        if !work.isEmpty { WSCard(title: "Work") { WSWorkRows(work: work, prefix: link.company.issuePrefix) { openLink = $0 } } }
        WSCard(title: "Calls, notes and emails") {
            WSContactRows(name: org.name, entries: contact, place: place, taskFrom: $taskFrom)
            LogContactRow(log: $log)
        }
        if let notes = org.notes?.trimmed, !notes.isEmpty {
            WSCard(title: "Notes") { Text(notes).font(GS.font(.subheadline)).foregroundStyle(GS.foreground).textSelection(.enabled) }
        }
        if !files.isEmpty { WSCard(title: "Files") { WSContactFileRows(files: files, opening: $openFile) } }
        let details = (org.crmFields ?? []).compactMap { field in WSDealDetailView.text(field.value).map { (field.label, $0) } }
        if !details.isEmpty {
            WSCard(title: "Details") {
                ForEach(Array(details.enumerated()), id: \.offset) { _, row in
                    LabeledContent(row.0) { Text(row.1).foregroundStyle(GS.mutedForeground).multilineTextAlignment(.trailing).textSelection(.enabled) }
                        .font(GS.font(.subheadline))
                }
            }
        }
    }

    private var actions: some View {
        GSAdaptiveStack(spacing: 10) {
            WSActionLink(title: "Call", symbol: "phone.fill", url: WSContactLink.phone(org.phone ?? contacts.first?.phone))
            WSActionLink(title: "Email", symbol: "envelope.fill", url: WSContactLink.email(org.email ?? contacts.first?.email))
            WSActionLink(title: "Website", symbol: "safari.fill", url: org.websiteURL)
        }
    }

    private func load() async {
        async let found = session.client.wsClientHistory(companyId: link.company.id, id: link.item.id)
        do {
            detail = try await session.client.wsOrganisation(companyId: link.company.id, id: link.item.id)
            error = nil
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            self.error = "Could not load the latest details. \(error.localizedDescription)"
        }
        do {
            history = .loaded(try await found)
        } catch is CancellationError {
        } catch {
            history = .failed(message: "Could not load the deals. \(error.localizedDescription)")
        }
    }

    private func bringBack(_ contact: WSContact) async {
        bringingBack = true
        defer { bringingBack = false }
        do {
            _ = try await session.client.archiveContact(contact.id, at: link, false)
            archivedContact = nil
            await load()
        } catch {
            self.error = "Could not bring \(contact.name) back. \(error.localizedDescription)"
        }
    }
}

/// A big tappable action that opens the phone, Mail or Safari; dimmed when
/// there is nothing to open.
private struct WSActionLink: View {
    let title: String
    let symbol: String
    let url: URL?

    var body: some View {
        let label = VStack(spacing: 6) {
            Image(systemName: symbol).font(.system(size: 18, weight: .semibold))
            Text(title).font(GS.font(.footnote, .semibold))
        }
        .padding(.vertical, GS.Space.s)
        .frame(maxWidth: .infinity, minHeight: 64)
        .foregroundStyle(url == nil ? GS.mutedForeground : GS.primary)
        .gsGlass(cornerRadius: 16, interactive: url != nil)
        .opacity(url == nil ? 0.5 : 1)

        if let url {
            Link(destination: url) { label }
                .accessibilityHint(url.scheme == "tel" ? "Calls" : url.scheme == "mailto" ? "Writes an email" : "Opens the website")
        } else {
            label
                .accessibilityElement(children: .combine)
                .accessibilityValue("Not on file")
        }
    }
}

struct WSContactRow: View {
    let contact: WSContact
    let company: String
    let onEdit: () -> Void
    @State private var saves = false

    var body: some View {
        HStack(spacing: 10) {
            Menu {
                Button("Edit", systemImage: "pencil", action: onEdit)
                Button("Save to your contacts", systemImage: "person.crop.circle.badge.plus") { saves = true }
                if let url = WSContactLink.text(contact.phone) {
                    Link(destination: url) { Label("Send a text", systemImage: "message") }
                }
            } label: {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(spacing: 4) {
                        Text(contact.name)
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                        Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(GS.mutedForeground)
                            .accessibilityHidden(true)
                    }
                    if let role = contact.role, !role.isEmpty {
                        Text(role).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    }
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            if let url = WSContactLink.phone(contact.phone) {
                iconLink(url, symbol: "phone.fill", label: "Call \(contact.name)")
            }
            if let url = WSContactLink.email(contact.email) {
                iconLink(url, symbol: "envelope.fill", label: "Email \(contact.name)")
            }
        }
        .sheet(isPresented: $saves) { SaveContactView(card: contact.card(company: company)).ignoresSafeArea() }
    }

    private func iconLink(_ url: URL, symbol: String, label: String) -> some View {
        Link(destination: url) {
            Image(systemName: symbol)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(GS.primary)
                .frame(width: 44, height: 44)
                .background(Circle().fill(GS.limeWash))
        }
        .accessibilityLabel(label)
    }
}

// MARK: Projects

extension WSProject {
    static let statuses = ["backlog", "planned", "in_progress", "completed", "cancelled"]

    /// Task status hue, label and glyph for a project status.
    var statusParts: (label: String, symbol: String, color: Color) { Self.parts(of: status) }

    static func parts(of status: String?) -> (label: String, symbol: String, color: Color) {
        switch status {
        case "in_progress": ("In progress", "circle.lefthalf.filled", GS.status("in_progress"))
        case "planned": ("Planned", "calendar", GS.status("todo"))
        case "completed": ("Completed", "checkmark.circle.fill", GS.status("done"))
        case "cancelled": ("Cancelled", "xmark.circle", GS.status("backlog"))
        default: ("Backlog", "circle.dashed", GS.status("backlog"))
        }
    }

    var progressLine: String {
        var parts: [String] = []
        if let total = taskCount, total > 0 { parts.append("\(doneTaskCount ?? 0) of \(total) tasks done") }
        else { parts.append("No tasks yet") }
        if let due = WSDay.label(targetDate) { parts.append("due \(due)") }
        return parts.joined(separator: " · ")
    }
}

struct WSProjectsView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSProject>
    /// For the tasks a project's page opens.
    @State private var tasks: TasksModel
    @State private var search = ""
    @AppStorage(WSLayout.projectsKey) private var layout = WSLayout.list
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .projects(session: session, onSessionEnded: onSessionEnded))
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
    }

    private var query: String { search.trimmingCharacters(in: .whitespaces) }

    private var visible: [CompanySection<WSProject>] {
        model.sections.compactMap { section in
            let items = section.items.filter { query.isEmpty || $0.name.localizedCaseInsensitiveContains(query) }
            return items.isEmpty ? nil : CompanySection(company: section.company, items: items)
        }
    }

    var body: some View {
        Group {
            if layout == .timeline {
                WSTimelineView(entries: TimelineEntry.make(visible) { TimelineItem(project: $0) }, session: session)
            } else {
                list
            }
        }
        .gsRefreshable { await model.load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "projects", isEmpty: visible.isEmpty && (query.isEmpty || layout == .timeline), isFiltered: !query.isEmpty,
                emptySymbol: "folder", emptyMessage: "A project gives your agents a goal. Your lead plans the tasks and keeps them moving."
            )
        }
        .task { await model.load() }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { WSLayoutMenu(layout: $layout) } }
        .navigationDestination(for: WSLink<WSProject>.self) { link in
            ProjectView(link: link, session: session, onSessionEnded: onSessionEnded)
        }
        .projectRoutes(session: session, tasks: tasks, onSessionEnded: onSessionEnded)
        .modifier(NewItemButton(label: "New project", reload: model.load) { created in
            NewProjectSheet(session: session, onCreated: created)
        } destination: { link in
            ProjectView(link: link, session: session, onSessionEnded: onSessionEnded)
        })
    }

    private var list: some View {
        List {
            SearchField(text: $search, prompt: "Search projects", focused: $searchFocused)
                .padding(.horizontal, 16)
                .wsHeaderRow()
            if case .loaded = model.state, visible.isEmpty, !query.isEmpty { GSNoMatch(title: "No projects match", message: "Try another word.") }
            ForEach(visible) { section in
                Section {
                    ForEach(section.items) { project in
                        NavigationLink(value: WSLink(company: section.company, item: project)) {
                            WSProjectRow(project: project)
                        }
                        .gsHidesDisclosure()
                        .contextMenu { AskAboutButton(AskAbout.project(WSLink(company: section.company, item: project))) }
                        .wsCardRow()
                    }
                } header: {
                    if session.companies.count > 1 { WSSectionHeader(title: section.company.name) }
                }
            }
        }
        .gsScrollEdgeFade()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}

struct WSProjectRow: View {
    let project: WSProject

    var body: some View {
        let status = project.statusParts
        HStack(spacing: 14) {
            WSProgressRing(fraction: project.progress, size: 48)
            VStack(alignment: .leading, spacing: 5) {
                Text(project.name)
                    .font(GS.font(size: 15, .bold, relativeTo: .subheadline))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(2)
                WSPill(text: status.label, symbol: status.symbol, color: status.color)
                Text(project.progressLine)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: Goals

extension WSGoal {
    var statusParts: (label: String, symbol: String, color: Color) { Self.parts(of: status) }

    static func parts(of status: String?) -> (label: String, symbol: String, color: Color) {
        switch status {
        case "active": ("Active", "bolt.circle.fill", GS.status("in_progress"))
        case "planned": ("Planned", "calendar", GS.status("todo"))
        case "achieved": ("Achieved", "checkmark.seal.fill", GS.status("done"))
        case "cancelled": ("Cancelled", "xmark.circle", GS.status("backlog"))
        default: ("Draft", "pencil.circle", GS.status("backlog"))
        }
    }

    /// Red, amber or green as a word and a glyph, never colour alone.
    /// Nothing once the goal is over: "Achieved" and "At risk" cannot both be true.
    var rag: (label: String, symbol: String, color: Color)? {
        switch isOver ? nil : ragRollup?.status {
        case "green": ("On track", "checkmark.circle.fill", GS.status("done"))
        case "amber": ("At risk", "exclamationmark.triangle.fill", GS.status("todo"))
        case "red": ("Off track", "xmark.octagon.fill", GS.destructive)
        default: nil
        }
    }

    /// "420 of 1,000 leads", for a KPI goal.
    var kpiLine: String? {
        guard let target else { return nil }
        let unitText = unit.map { " \($0)" } ?? ""
        let now = (current ?? 0).formatted(.number.precision(.fractionLength(0 ... 1)))
        let aim = target.formatted(.number.precision(.fractionLength(0 ... 1)))
        return aimsLower ? "\(now)\(unitText) now, aiming for \(aim) or less" : "\(now) of \(aim)\(unitText)"
    }

    var taskLine: String? {
        guard let progress, let total = progress.total, total > 0 else { return nil }
        return "\(progress.done ?? 0) of \(total) tasks done"
    }

    /// Why the status reads as it does, from what the goal carries:
    /// blocked tasks and how near the target date is. Nil when done or
    /// when there is nothing to say.
    func reason(now: Date = Date()) -> String? {
        guard !isOver else { return nil }
        var parts: [String] = []
        if let blocked = progress?.blocked, blocked > 0 { parts.append("\(blocked) blocked") }
        if let text = targetDate, let due = WSDay.date(text) {
            let calendar = Calendar.current
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: due)).day ?? 0
            let due: String = switch days {
            case ..<0: "due date passed"
            case 0: "due today"
            case 1: "due tomorrow"
            case 2 ..< 14: "due in \(days) days"
            case 14 ..< 70: "due in \(days / 7) weeks"
            default: "due in \(days / 30) months"
            }
            parts.append(due)
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    func matches(_ query: String) -> Bool {
        query.isEmpty || title.localizedCaseInsensitiveContains(query) || (description ?? "").localizedCaseInsensitiveContains(query)
    }
}

struct WSGoalsView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSGoal>
    @State private var search = ""
    /// Its page asks for itself; the line above the list is counted from the list.
    @State private var watch: GoalWatchModel
    private struct WatchRoute: Hashable {}
    @AppStorage(WSLayout.goalsKey) private var layout = WSLayout.list
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .goals(session: session, onSessionEnded: onSessionEnded))
        _watch = State(initialValue: GoalWatchModel(session: session, onSessionEnded: onSessionEnded))
    }

    private var query: String { search.trimmingCharacters(in: .whitespaces) }

    private var visible: [CompanySection<WSGoal>] {
        model.sections.compactMap { section in
            let items = WSGoalTree.roots(section.items).filter { $0.matches(query) }
            return items.isEmpty ? nil : CompanySection(company: section.company, items: items)
        }
    }

    var body: some View {
        Group {
            if layout == .timeline {
                WSTimelineView(entries: TimelineEntry.make(visible) { TimelineItem(goal: $0) }, session: session)
            } else {
                list
            }
        }
        .gsRefreshable { await model.load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "goals", isEmpty: visible.isEmpty && (query.isEmpty || layout == .timeline), isFiltered: !query.isEmpty,
                emptySymbol: "target", emptyMessage: "A goal tells your agents what to aim for. Projects and tasks can sit under it."
            )
        }
        .task { await model.load() }
        .toolbar { ToolbarItem(placement: .topBarTrailing) { WSLayoutMenu(layout: $layout) } }
        .navigationDestination(for: WatchRoute.self) { _ in GoalWatchView(model: watch) }
        .navigationDestination(for: WSLink<WSGoal>.self) { link in
            WSGoalDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
        }
        .modifier(NewItemButton(label: "New goal", reload: model.load) { created in
            NewGoalSheet(session: session, onCreated: created)
        } destination: { link in
            WSGoalDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
        })
    }

    private var list: some View {
        List {
            SearchField(text: $search, prompt: "Search goals", focused: $searchFocused)
                .padding(.horizontal, 16)
                .wsHeaderRow()
            if query.isEmpty, let summary = GoalWatch(model.sections.map { ($0.company, $0.items) }).summary(quiet: true) {
                GSGroupedCard { WatchEntry(symbol: "target", title: GoalWatchView.title, summary: summary, route: WatchRoute()) }
                    .padding(.horizontal, GS.Space.margin)
                    .gsHidesDisclosure()
                    .wsHeaderRow()
            }
            if case .loaded = model.state, visible.isEmpty, !query.isEmpty { GSNoMatch(title: "No goals match", message: "Try another word.") }
            ForEach(visible) { section in
                Section {
                    ForEach(section.items) { goal in
                        NavigationLink(value: WSLink(company: section.company, item: goal)) {
                            WSGoalRow(goal: goal)
                        }
                        .gsHidesDisclosure()
                        .contextMenu { AskAboutButton(AskAbout.goal(WSLink(company: section.company, item: goal))) }
                        .wsCardRow()
                    }
                } header: {
                    if session.companies.count > 1 { WSSectionHeader(title: section.company.name) }
                }
            }
        }
        .gsScrollEdgeFade()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}

/// A goal's progress as a neutral bar: the status lives on the pill, in
/// words, so the bar never argues with it.
struct WSGoalBar: View {
    let goal: WSGoal
    var height: CGFloat = 8

    var body: some View {
        HStack(spacing: 10) {
            GeometryReader { proxy in
                ZStack(alignment: .leading) {
                    Capsule().fill(GS.border)
                    Capsule()
                        .fill(GS.primary.opacity(0.6))
                        .frame(width: proxy.size.width * (goal.fraction ?? 0))
                        .animation(.smooth, value: goal.fraction)
                }
            }
            .frame(height: height)
            Text(goal.fraction.map { "\(Int(($0 * 100).rounded()))%" } ?? "–")
                .font(GS.font(.footnote, .bold))
                .monospacedDigit()
                .contentTransition(.numericText())
                .foregroundStyle(GS.foreground)
                .frame(minWidth: 40, alignment: .trailing)
        }
        .accessibilityElement()
        .accessibilityLabel("Progress")
        .accessibilityValue(goal.fraction.map { "\(Int(($0 * 100).rounded())) percent" } ?? "Not measured yet")
    }
}

struct WSGoalRow: View {
    let goal: WSGoal

    var body: some View {
        let status = goal.statusParts
        VStack(alignment: .leading, spacing: 8) {
            Text(goal.title)
                .font(GS.font(size: 15, .bold, relativeTo: .subheadline))
                .foregroundStyle(GS.foreground)
                .lineLimit(3)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 8) { statusAndReason(status) }
                VStack(alignment: .leading, spacing: 4) { statusAndReason(status) }
            }
            WSGoalBar(goal: goal)
            let details = [goal.kpiLine ?? goal.taskLine, WSDay.label(goal.targetDate).map { "by \($0)" }].compactMap { $0 }
            if !details.isEmpty {
                Text(details.joined(separator: " · "))
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(2)
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func statusAndReason(_ status: (label: String, symbol: String, color: Color)) -> some View {
        if let rag = goal.rag {
            WSPill(text: rag.label, symbol: rag.symbol, color: rag.color)
        } else {
            WSPill(text: status.label, symbol: status.symbol, color: status.color)
        }
        if let reason = goal.reason() {
            Text(reason)
                .font(GS.font(.footnote, .medium))
                .foregroundStyle(GS.mutedForeground)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct WSGoalDetailView: View {
    let link: WSLink<WSGoal>
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var detail: WSGoal?
    @State private var error: String?
    @State private var editing: WSGoal?
    /// Newest first; nil until they have loaded.
    @State private var checkIns: [WSCheckIn]?
    @State private var showsEveryCheckIn = false
    @State private var checkingIn = false
    @State private var goodMoment: GoodMoment?
    /// Who wrote each check-in, by agent or person id.
    @State private var names: [String: String] = [:]
    @State private var opened: AppLink?

    private var goal: WSGoal { detail ?? link.item }

    var body: some View {
        let status = goal.statusParts
        ScrollView {
            VStack(spacing: 16) {
                VStack(alignment: .leading, spacing: 12) {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { pills(status) }
                        VStack(alignment: .leading, spacing: 8) { pills(status) }
                    }
                    Text(goal.title)
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                    if let reason = goal.reason() {
                        Text(reason).font(GS.font(.subheadline, .medium)).foregroundStyle(GS.foreground)
                    }
                    WSGoalBar(goal: goal, height: 12)
                    ForEach([goal.kpiLine, goal.taskLine, WSDay.label(goal.targetDate).map { "Target date \($0)" }].compactMap { $0 }, id: \.self) { line in
                        Text(line).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(20)
                .gsGlass(cornerRadius: 24)

                if let error {
                    Text(error).font(GS.font(.footnote)).foregroundStyle(GS.destructive)
                }

                if let checkIns, !goal.isOver || !checkIns.isEmpty { checkInCard(checkIns) }

                if let description = goal.description?.trimmingCharacters(in: .whitespacesAndNewlines), !description.isEmpty {
                    WSCard(title: "About") {
                        Text(description).font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                    }
                }

                if let subGoals = goal.subGoals, !subGoals.isEmpty {
                    WSCard(title: "Sub-goals (\(subGoals.count))") {
                        ForEach(subGoals) { sub in
                            NavigationLink(value: WSLink(company: link.company, item: sub)) {
                                WSGoalRow(goal: sub).padding(.vertical, 6).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if sub.id != subGoals.last?.id { Divider().overlay(GS.border) }
                        }
                    }
                }

                if let milestones = goal.milestones, !milestones.isEmpty {
                    let done = milestones.filter { $0.status == "done" }.count
                    WSCard(title: "Milestones (\(done) of \(milestones.count) done)") {
                        ForEach(milestones) { milestone in
                            let status = milestone.status ?? "todo"
                            Button { opened = .task(prefix: link.company.issuePrefix, id: milestone.id) } label: {
                                SettingsChevron {
                                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                                        Image(systemName: TaskItem.statusSymbol(status))
                                            .foregroundStyle(GS.status(status))
                                            .accessibilityHidden(true)
                                        VStack(alignment: .leading, spacing: 2) {
                                            Text(milestone.title)
                                                .font(GS.font(.subheadline, .semibold))
                                                .foregroundStyle(GS.foreground)
                                                .strikethrough(status == "cancelled")
                                            Text("\(milestone.identifier.map { "\($0) · " } ?? "")\(TaskItem.statusLabel(status))")
                                                .font(GS.font(.footnote))
                                                .foregroundStyle(GS.mutedForeground)
                                        }
                                    }
                                }
                                .frame(minHeight: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 24)
        }
        .gsScrollEdgeFade()
        .gsTopGlow(height: 420)
        .gsTitleAfterScroll(goal.title, past: 60)
        .pageLink(goal.title, "goals/\(goal.id)", company: link.company)
        .toolbar {
            if detail != nil { ToolbarItem(placement: .topBarTrailing) { Button("Edit") { editing = goal } } }
        }
        .sheet(item: $editing) { goal in
            EditGoalSheet(goal: goal, session: session) {
                editing = nil
                Task {
                    await load()
                    if goal.status != "achieved", self.goal.status == "achieved" {
                        goodMoment = GoodMoment(title: "Goal reached", detail: goal.title, companyId: link.company.id)
                    }
                }
            }
        }
        // However it closes: the number may be in even when the note was not sent.
        .sheet(isPresented: $checkingIn, onDismiss: { Task { await load() } }) {
            CheckInSheet(goal: goal, session: session) { checkingIn = false }
        }
        .appLink($opened, session: session, onSessionEnded: onSessionEnded)
        .goodMoment($goodMoment)
        .navigationBarTitleDisplayMode(.inline)
        .gsRefreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func pills(_ status: (label: String, symbol: String, color: Color)) -> some View {
        WSPill(text: status.label, symbol: status.symbol, color: status.color)
        if let rag = goal.rag { WSPill(text: rag.label, symbol: rag.symbol, color: rag.color) }
        if let level = goal.level, level != "task" { Text(level.capitalized).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground) }
    }

    private func checkInCard(_ checkIns: [WSCheckIn]) -> some View {
        WSCard(title: checkIns.isEmpty ? "Check-ins" : "Check-ins (\(checkIns.count))") {
            if checkIns.isEmpty {
                Text("Nobody has said how this is going yet.").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            ForEach(showsEveryCheckIn ? checkIns : Array(checkIns.prefix(3))) { checkIn in
                CheckInRow(checkIn: checkIn, author: (checkIn.authorAgentId ?? checkIn.authorUserId).flatMap { names[$0] } ?? "Someone")
                Divider().overlay(GS.border)
            }
            if checkIns.count > 3, !showsEveryCheckIn {
                Button("Show all \(checkIns.count)") { showsEveryCheckIn = true }.buttonStyle(.gsTap)
            }
            if !goal.isOver {
                Button { checkingIn = true } label: { Label("Check in", systemImage: "square.and.pencil") }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        }
    }

    private func load() async {
        do {
            detail = try await session.client.wsGoal(id: link.item.id)
            let found = try await session.client.goalCheckIns(link.item.id)
            await nameAuthors(of: found)
            checkIns = found
            error = nil
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            self.error = "Could not load \(detail == nil ? "sub-goals and milestones" : "the check-ins"). \(error.localizedDescription)"
        }
    }

    /// Names are a courtesy: without them a check-in still reads, by "Someone".
    private func nameAuthors(of checkIns: [WSCheckIn]) async {
        let (client, company, me) = (session.client, link.company.id, session.account.userId)
        names[me] = "You"
        if checkIns.contains(where: { $0.authorAgentId.map { names[$0] == nil } ?? false }) {
            for agent in (try? await client.agents(companyId: company)) ?? [] { names[agent.id] = agent.name }
        }
        if checkIns.contains(where: { $0.authorUserId.map { names[$0] == nil } ?? false }) {
            for person in (try? await client.people(companyId: company, except: me)) ?? [] { names[person.id] = person.name }
        }
    }
}

private struct CheckInRow: View {
    let checkIn: WSCheckIn
    let author: String

    var body: some View {
        let when = [checkIn.createdAt?.formatted(.relative(presentation: .named, unitsStyle: .abbreviated)),
                    checkIn.progressPercent.map { "\(Int($0.rounded()))%" }].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            GSAdaptiveStack(horizontal: .firstTextBaseline, spacing: GS.Space.s) {
                HStack(spacing: GS.Space.s) {
                    Avatar(name: author, who: checkIn.authorAgentId ?? checkIn.authorUserId, size: 28)
                    Text(author).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                }
                Spacer(minLength: 0)
                Text(when).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
            }
            Text(MessageBubble.render(checkIn.body)).font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
            ForEach(checkIn.blockers ?? [], id: \.self) { blocker in
                Label(blocker, systemImage: "hand.raised.fill")
                    .labelStyle(CompactLabelStyle())
                    .font(GS.font(.footnote, .medium))
                    .foregroundStyle(GS.status("blocked"))
                    .accessibilityLabel("In the way: \(blocker)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}
