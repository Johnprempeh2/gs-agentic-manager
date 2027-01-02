import SwiftUI

/// Intelligence: the day's quick win and stories, the news, rankings, tools
/// and ideas to turn into work. Pushed from Today.
struct IntelligenceView: View {
    enum Part: String, CaseIterable {
        case forYou = "For you", news = "News", rankings = "Rankings", tools = "Tools", ideas = "Ideas", saved = "Saved"
    }

    /// The day to open on, from Search; nil is the latest.
    let start: String?
    @State private var model: IntelligenceModel
    @State private var part = Part.forYou.rawValue
    @State private var page: WebPage?
    @State private var link: AppLink?
    @State private var choosing = false
    /// The last day read before this visit, for Catch up; nil until the first load.
    @State private var since: String?
    @State private var making: IntelTask?
    /// The idea just put away, for Undo.
    @State private var dismissed: IntelIdea?
    @AppStorage(IntelligenceModel.readKey) private var read = ""
    @AppStorage(SavedStory.key) private var savedData = Data()
    @AppStorage(FollowedRank.key) private var followedData = Data()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var zoom

    init(session: Session, day: String? = nil, onSessionEnded: @escaping @MainActor () -> Void) {
        start = day
        _model = State(initialValue: IntelligenceModel(session: session, onSessionEnded: onSessionEnded))
        #if DEBUG
        if let part = UserDefaults.standard.string(forKey: "GSAMIntelPart") { _part = State(initialValue: part) }
        #endif
    }

    var body: some View {
        SettingsScroll {
            switch model.state {
            case .loading:
                ProgressView().frame(maxWidth: .infinity).padding(.top, GS.Space.xxl)
            case let .failed(message):
                GSEmptyState(title: "Could not load Intelligence", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.open(day: model.day) } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case .loaded(false):
                GSEmptyState(title: "Intelligence is off", symbol: "power.circle", message: "This company does not have Intelligence.")
            case .loaded:
                if model.choices.count > 1 {
                    WSChips(chips: model.choices.map { .init(id: $0.id, label: $0.name) },
                            selection: Binding(get: { model.company?.id ?? "" }, set: { id in Task { await model.choose(id) } }))
                        .padding(.horizontal, -GS.Space.margin)
                }
                if chips.count > 1 { WSChips(chips: chips, selection: $part).padding(.horizontal, -GS.Space.margin) }
                content
            }
        }
        .environment(\.intelCompany, model.company?.id)
        .gsRefreshable { await model.open(day: model.day) }
        .task {
            // Back from a story, the day on screen stays.
            let first = since == nil
            if first { since = read }
            await model.open(day: first ? start : model.day)
            if model.day == nil, let latest = model.latest, latest > read { read = latest }
        }
        .toolbar {
            if model.topics != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Topics", systemImage: "slider.horizontal.3") { choosing = true }
                }
            }
            if model.days.count > 1 {
                ToolbarItem(placement: .topBarTrailing) { days }
            }
        }
        .navigationDestination(for: IntelStory.self) { story in
            IntelStoryView(story, model: model, companyId: model.company?.id ?? "", among: part == Part.saved.rawValue ? saved : model.stories + model.trends)
                .navigationTransition(.zoom(sourceID: story, in: zoom))
        }
        .navigationDestination(for: IntelRank.self) { IntelRankView(rank: $0, model: model) }
        .sheet(item: $page) { SafariView(url: $0.url).ignoresSafeArea() }
        .sheet(isPresented: $choosing) { IntelTopicsView(model: model) }
        .makesTask(from: $making, model: model, companyId: model.company?.id ?? "", openLink: $link)
        .appLink($link, session: model.session, onSessionEnded: {}, push: true)
        .alert("Not done", isPresented: Binding(get: { model.problem != nil }, set: { if !$0 { model.problem = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(model.problem ?? "") }
        .sensoryFeedback(.selection, trigger: part)
    }

    private var chips: [WSChips.Chip] {
        Part.allCases.filter { part in
            switch part {
            case .forYou: true
            case .news: !model.stories.isEmpty
            case .rankings: !model.boards.isEmpty
            case .tools: !(model.pulse?.sections.tools ?? []).isEmpty
            case .ideas: !model.ideas.isEmpty
            case .saved: !saved.isEmpty
            }
        }
        .map { .init(id: $0.rawValue, label: $0.rawValue, count: $0 == .ideas ? model.openIdeas.count : nil) }
    }

    private var days: some View {
        Menu {
            // ponytail: the last two weeks; older days are on the website.
            ForEach(model.days.prefix(14), id: \.self) { day in
                Button {
                    Task { await model.open(day: day) }
                } label: {
                    Text(IntelligenceModel.dayLabel(day))
                    if let headline = model.headlines[day] { Text(headline) }
                    if day == (model.day ?? model.latest) { Image(systemName: "checkmark") }
                }
            }
        } label: { Label("Earlier days", systemImage: "calendar") }
    }

    @ViewBuilder
    private var content: some View {
        // A day without the chosen part falls back to For you.
        switch chips.contains(where: { $0.id == part }) ? Part(rawValue: part) ?? .forYou : .forYou {
        case .forYou: forYou
        case .news: news
        case .rankings: ForEach(model.boards) { IntelBoardCard(board: $0) }
        case .tools: tools
        case .ideas: ideas
        case .saved:
            if saved.count > 1, let companyId = model.company?.id {
                IntelListenBar(title: "\(BriefingPlayer.newsTitle), saved stories", script: IntelligenceModel.script(saved: saved)) {
                    BriefingPlayer.shared.read(IntelligenceModel.script(saved: saved), title: $0, companyId: companyId, client: model.session.client)
                }
            }
            ForEach(saved, id: \.self) { storyLink($0) }
        }
    }

    private var saved: [IntelStory] { SavedStory.stories(savedData, companyId: model.company?.id) }

    // MARK: For you

    @ViewBuilder
    private var forYou: some View {
        let sections = model.pulse?.sections
        if let day = model.day ?? model.latest {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                Text(IntelligenceModel.dayLabel(day))
                    .font(GS.font(.footnote, .semibold)).textCase(.uppercase).kerning(1.2)
                    .foregroundStyle(GS.mutedForeground)
                Text(model.pulse?.headline ?? model.briefing?.headline ?? "The day in your field")
                    .font(GS.font(.title2, .bold))
                    .foregroundStyle(GS.foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if let script = model.script, let companyId = model.company?.id {
                IntelListenBar(title: "\(BriefingPlayer.newsTitle), \(IntelligenceModel.dayLabel(day))", script: script) {
                    BriefingPlayer.shared.read(script, title: $0, companyId: companyId, client: model.session.client)
                }
            }
        }
        if model.day != nil {
            Button { Task { await model.open() } } label: {
                Label("Back to the latest", systemImage: "arrow.uturn.backward")
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                    .frame(minHeight: GS.Size.control).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        } else {
            catchUp
        }
        if let win = sections?.quickWin { quickWin(win) }
        if let lead = model.stories.first {
            section("Top story") { storyLink(lead, large: true) }
        }
        // The rankings are always the latest, so they stay off earlier days.
        if model.day == nil { following }
        if !model.trends.isEmpty {
            section("Worth knowing") { ForEach(model.trends) { storyLink($0) } }
        }
        if let opportunities = sections?.opportunities, !opportunities.isEmpty {
            section("Opportunities") { ForEach(opportunities.indices, id: \.self) { opportunity(opportunities[$0]) } }
        }
        if let review = sections?.weekInReview {
            section("The week in review") { Text(review).intelBody().intelCard() }
        }
        if model.pulse == nil, model.briefing == nil {
            nothingYet
        }
    }

    /// The names followed on the rankings, wherever they stand today.
    @ViewBuilder
    private var following: some View {
        let ranks = model.boards.flatMap(\.ranks).filter { FollowedRank.has($0, companyId: model.company?.id, in: followedData) }
        if !ranks.isEmpty {
            section("You follow") { GSGroupedCard { ForEach(ranks) { IntelRankRow(rank: $0, detail: $0.label) } } }
        }
    }

    /// The days missed since the last visit, by headline.
    @ViewBuilder
    private var catchUp: some View {
        let missed = model.missed(since: since ?? "").prefix(5)
        if !missed.isEmpty {
            section("Catch up") {
                GSGroupedCard(dividerInset: GS.Space.l) {
                    ForEach(missed, id: \.self) { day in
                        Button { Task { await model.open(day: day) } } label: {
                            HStack(spacing: GS.Space.m) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(IntelligenceModel.dayLabel(day)).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground)
                                    Text(model.headlines[day] ?? "").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                                        .multilineTextAlignment(.leading).lineLimit(2)
                                }
                                Spacer(minLength: GS.Space.xs)
                                Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityHint("Opens that day")
                    }
                }
            }
        }
    }

    /// The two steps to a first report: choose topics, then ask for it.
    @ViewBuilder
    private var nothingYet: some View {
        if let topics = model.topics, !topics.topics.isEmpty, let companyId = model.company?.id {
            GSEmptyState(title: "Nothing to read yet", symbol: "newspaper",
                         message: "Your topics are ready. Ask your lead to write a report on them every morning.") {
                IntelAskButton(item: .init(companyId: companyId, draft: topics.request))
            }
        } else if model.topics != nil, model.canManage {
            GSEmptyState(title: "Choose what to follow", symbol: "newspaper",
                         message: "Pick a few topics, such as your industry or your competitors. Your agents read up on them and write you a report.") {
                Button("Choose topics") { choosing = true }.buttonStyle(GSPrimaryButtonStyle())
            }
        } else {
            GSEmptyState(title: "Nothing to read yet", symbol: "newspaper",
                         message: "Your agents have not published a report. An owner or admin can choose what they follow.")
        }
    }

    private func quickWin(_ win: IntelReport.QuickWin) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            HStack {
                Label("Quick win", systemImage: "bolt.fill").font(GS.font(.footnote, .bold)).foregroundStyle(GS.primary)
                Spacer()
                if let time = win.timeNeeded { Text(time).font(GS.font(.caption, .semibold)).foregroundStyle(GS.mutedForeground) }
            }
            Text(win.title).font(GS.font(.headline, .bold)).foregroundStyle(GS.foreground)
            if let action = win.action { Text(action).intelBody() }
            if let outcome = win.outcome { Label(outcome, systemImage: "checkmark.circle").intelBody() }
            if let url = IntelligenceModel.web(win.url) {
                Button("Open it") { page = WebPage(url: url) }.buttonStyle(GSPrimaryButtonStyle())
            }
            if let companyId = model.company?.id {
                IntelActions(ask: .init(companyId: companyId, draft: "About the quick win \"\(win.title)\"\(model.day.map { " from \(IntelligenceModel.dayLabel($0))" } ?? ""): ")) {
                    making = IntelTask(win)
                }
            }
        }
        .intelCard(tint: GS.limeWash)
    }

    private func opportunity(_ item: IntelReport.Opportunity) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            Text(item.title).font(GS.font(.headline, .semibold)).foregroundStyle(GS.foreground)
            if let who = item.targetClients { Label(who, systemImage: "person.2").intelBody() }
            if let next = item.nextStep { Label(next, systemImage: "arrow.right.circle").intelBody() }
            if let companyId = model.company?.id {
                IntelActions(ask: .init(companyId: companyId, draft: "About the opportunity \"\(item.title)\": ")) { making = IntelTask(item) }
            }
        }
        .intelCard()
    }

    // MARK: News

    @ViewBuilder
    private var news: some View {
        ForEach(model.stories) { storyLink($0, large: $0.id == model.stories.first?.id) }
        let radar = model.briefing?.sections.radar
        radarSection("On the move", radar?.movers)
        radarSection("New names", radar?.emerging)
        radarSection("Keep an eye on", radar?.watchlist)
    }

    @ViewBuilder
    private func radarSection(_ title: String, _ items: [IntelReport.RadarItem]?) -> some View {
        if let items, !items.isEmpty {
            section(title) {
                GSGroupedCard {
                    ForEach(items.indices, id: \.self) { index in
                        let item = items[index]
                        sourceRow(item.url) {
                            IntelLogo(domain: item.domain, url: item.url)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: GS.Space.xs) {
                                    Text(item.name).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                                    if let direction = item.direction {
                                        Image(systemName: direction == "up" ? "arrow.up.right" : "arrow.down.right")
                                            .font(.caption.weight(.bold))
                                            .foregroundStyle(direction == "up" ? GS.primary : GS.destructive)
                                            .accessibilityLabel(direction == "up" ? "Rising" : "Falling")
                                    }
                                }
                                if let text = item.note ?? item.why ?? item.what { Text(text).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: Tools

    @ViewBuilder
    private var tools: some View {
        let sections = model.pulse?.sections
        ForEach((sections?.tools ?? []).indices, id: \.self) { index in
            let tool = sections!.tools![index]
            VStack(alignment: .leading, spacing: GS.Space.s) {
                sourceRow(tool.url) {
                    VStack(alignment: .leading, spacing: GS.Space.s) {
                        HStack(spacing: GS.Space.m) {
                            IntelLogo(domain: tool.domain, url: tool.url)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(tool.name).font(GS.font(.headline, .semibold)).foregroundStyle(GS.foreground)
                                if let pricing = tool.pricing { Text(pricing).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                            }
                        }
                        if let what = tool.what { Text(what).intelBody() }
                        if let take = tool.quickTake { Text(take).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                    }
                }
                if let companyId = model.company?.id {
                    HStack {
                        IntelActions(ask: .init(companyId: companyId, draft: "Would \(tool.name)\(tool.url.map { " (\($0))" } ?? "") help us? Say what it would do for us and what it would cost.")) {
                            making = IntelTask(IntelStory(tool))
                        }
                        Spacer(minLength: 0)
                        SaveStoryButton(story: IntelStory(tool), companyId: companyId)
                            .labelStyle(TapSizedIcon()).foregroundStyle(GS.primary)
                            .accessibilityHint(tool.name)
                    }
                }
            }
            .intelCard()
        }
        if let creators = sections?.creators, !creators.isEmpty {
            section("Worth your time") {
                GSGroupedCard {
                    ForEach(creators.indices, id: \.self) { index in
                        let item = creators[index]
                        sourceRow(item.url) {
                            IntelLogo(domain: item.domain, url: item.url)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(item.content ?? item.creator).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                                Text([item.creator, item.platform].compactMap(\.self).joined(separator: " · ")).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                            }
                        }
                    }
                }
            }
        }
    }

    // MARK: Ideas

    @ViewBuilder
    private var ideas: some View {
        if let dismissed {
            HStack {
                Text("Put away").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                Spacer()
                Button("Undo") { Task { await model.restore(dismissed); self.dismissed = nil } }
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary).buttonStyle(.gsTap)
            }
            .padding(.horizontal, GS.Space.l)
            .gsGlass(cornerRadius: GS.Radius.card)
        }
        if model.openIdeas.isEmpty {
            GSEmptyState(title: "All sorted", symbol: "checkmark.circle", message: "New ideas from your agents show here.")
        }
        ForEach(model.openIdeas) { idea in
            VStack(alignment: .leading, spacing: GS.Space.s) {
                if let effort = idea.effortText { Text(effort).font(GS.font(.caption, .semibold)).foregroundStyle(GS.primary) }
                Text(idea.title).font(GS.font(.headline, .semibold)).foregroundStyle(GS.foreground)
                if let why = idea.why { Text(why).intelBody() }
                GSAdaptiveStack(spacing: GS.Space.s) {
                    Button("Make it a task") {
                        Task {
                            if let made = await model.makeTask(idea), let task = made.issueIdentifier ?? made.issueId {
                                link = .task(prefix: model.company?.issuePrefix, id: task)
                            }
                        }
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                    Button("Not for us") {
                        Task { await model.dismiss(idea); if !model.openIdeas.contains(where: { $0.id == idea.id }) { dismissed = idea } }
                    }
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                    .buttonStyle(.gsTap(inset: GS.Space.s))
                }
                .disabled(model.busy.contains(idea.id))
            }
            .intelCard()
            .transition(.opacity)
        }
        .animation(reduceMotion ? nil : .snappy, value: model.openIdeas.map(\.id))
    }

    // MARK: Pieces

    private func section(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.m) { GSSectionHeader(title); content() }
    }

    private func storyLink(_ story: IntelStory, large: Bool = false) -> some View {
        NavigationLink(value: story) { IntelStoryCard(story: story, large: large) }
            .buttonStyle(.plain)
            .matchedTransitionSource(id: story, in: zoom) { $0.clipShape(.rect(cornerRadius: GS.Radius.card)) }
            .contextMenu {
                if let companyId = model.company?.id { SaveStoryButton(story: story, companyId: companyId) }
                Button("Make it a task", systemImage: "checklist") { making = IntelTask(story) }
                if let url = story.url { ShareLink(item: url, subject: Text(story.title)) }
            }
    }

    private func open(_ text: String?) { if let url = IntelligenceModel.web(text) { page = WebPage(url: url) } }

    /// A row that opens its source; plain when it has none.
    @ViewBuilder
    private func sourceRow(_ url: String?, @ViewBuilder _ content: () -> some View) -> some View {
        let row = HStack(spacing: GS.Space.m) { content(); Spacer(minLength: 0) }.contentShape(Rectangle())
        if IntelligenceModel.web(url) == nil { row } else {
            Button { open(url) } label: { row }.buttonStyle(.plain).accessibilityHint("Opens the source")
        }
    }
}

// MARK: - Cards

extension Text {
    func intelBody() -> some View { font(GS.font(.subheadline)).foregroundStyle(GS.foreground).fixedSize(horizontal: false, vertical: true) }
}

private extension Label {
    func intelBody() -> some View { labelStyle(CompactLabelStyle(iconWidth: 22)).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).fixedSize(horizontal: false, vertical: true) }
}

extension View {
    func intelCard(tint: Color? = nil) -> some View {
        padding(GS.Space.l).frame(maxWidth: .infinity, alignment: .leading).gsGlass(cornerRadius: GS.Radius.card, tint: tint)
    }
}

/// A brand's mark by its web address, or a newspaper when GSAM has none.
struct IntelLogo: View {
    let domain: String?
    var url: String?
    @State private var image: UIImage?
    @Environment(\.gsamClient) private var client
    @Environment(\.intelCompany) private var companyId
    @Environment(\.dynamicTypeSize) private var typeSize

    private var path: String? {
        guard let companyId, let host = domain ?? IntelligenceModel.web(url)?.host() else { return nil }
        return "/api/companies/\(companyId)/intelligence/logo/\(host)"
    }

    var body: some View {
        // Decoration: at the largest text sizes the words get its room.
        if !typeSize.isAccessibilitySize { mark }
    }

    private var mark: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit().padding(6) } else { Image(systemName: "newspaper").foregroundStyle(GS.primary) }
        }
        .frame(width: 36, height: 36)
        // Brand marks are drawn for white.
        .background(image == nil ? GS.limeWash : .white, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityHidden(true)
        .task(id: path) {
            guard let path, let client else { return }
            image = await AvatarCache.shared.image(path: path, client: client, maxSide: 128)
        }
    }
}

private struct IntelCompanyKey: EnvironmentKey { static let defaultValue: String? = nil }

extension EnvironmentValues {
    /// The company whose Intelligence is on screen, for its logos.
    var intelCompany: String? {
        get { self[IntelCompanyKey.self] }
        set { self[IntelCompanyKey.self] = newValue }
    }
}

struct IntelStoryCard: View {
    let story: IntelStory
    var large = false

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            HStack(spacing: GS.Space.s) {
                IntelLogo(domain: story.domain)
                VStack(alignment: .leading, spacing: 0) {
                    if let source = story.source { Text(source).font(GS.font(.caption, .semibold)).foregroundStyle(GS.foreground) }
                    if let tag = story.tag { Text(tag).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                }
                Spacer(minLength: 0)
                if story.rumoured { Text("Not confirmed").font(GS.font(.caption, .semibold)).foregroundStyle(GS.status("todo")) }
            }
            Text(story.title)
                .font(large ? GS.font(.title3, .bold) : GS.font(.headline, .semibold))
                .foregroundStyle(GS.foreground)
                .multilineTextAlignment(.leading)
            if let summary = story.summary { Text(summary).intelBody().lineLimit(large ? 5 : 3).multilineTextAlignment(.leading) }
        }
        .intelCard()
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

/// "Listen": the day or a story read aloud, with the sentence being read. The same
/// player as the briefing, so it carries on with the phone locked.
private struct IntelListenBar: View {
    let title: String
    let script: String
    let start: (String) -> Void
    private let player = BriefingPlayer.shared

    private var mine: Bool { player.title == title }
    private var active: Bool { mine && player.isActive }
    private var preparing: Bool { mine && player.phase == .preparing }

    var body: some View {
        TimelineView(.animation(minimumInterval: 0.25, paused: !(mine && player.phase == .playing))) { _ in
            VStack(alignment: .leading, spacing: GS.Space.s) {
                HStack(spacing: GS.Space.m) {
                    Button(action: tap) {
                        Group {
                            if preparing { ProgressView().tint(GS.primaryForeground) } else { Image(systemName: mine && player.phase == .playing ? "pause.fill" : "play.fill") }
                        }
                        // Sized to its circle, not to the text.
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GS.primaryForeground)
                        .frame(width: GS.Size.control, height: GS.Size.control)
                        .background(Circle().fill(GS.primary))
                    }
                    .buttonStyle(.plain)
                    .disabled(preparing)
                    .accessibilityLabel(mine && player.phase == .playing ? "Pause" : active ? "Carry on" : "Listen, \(length)")
                    VStack(alignment: .leading, spacing: GS.Space.xs) {
                        Text(active ? player.caption ?? title : preparing ? "Getting it ready…" : "Listen · \(length)")
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                            .fixedSize(horizontal: false, vertical: true)
                        if active { ProgressBar(value: player.progress).accessibilityHidden(true) }
                        if mine, case let .failed(message) = player.phase {
                            Text(message).font(GS.font(.footnote)).foregroundStyle(GS.destructive)
                        }
                    }
                    Spacer(minLength: 0)
                    if active {
                        Button { player.stop() } label: { Image(systemName: "xmark").font(GS.font(.footnote, .bold)).foregroundStyle(GS.mutedForeground).gsIconButton() }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Stop")
                    }
                }
            }
        }
        .padding(GS.Space.s)
        .gsGlass(cornerRadius: GS.Radius.card)
        #if DEBUG
        // `-GSAMIntelListen YES` starts it, for screenshots.
        .task { if UserDefaults.standard.bool(forKey: "GSAMIntelListen") { start(title) } }
        #endif
    }

    private var length: String {
        let minutes = Int((Double(script.count) / BriefingPlayer.charactersPerSecond / 60).rounded())
        return minutes == 0 ? "under a minute" : minutes == 1 ? "about a minute" : "about \(minutes) minutes"
    }

    private func tap() {
        guard active else { start(title); return }
        player.phase == .playing ? player.pause() : player.resume()
    }
}

private struct IntelBoardCard: View {
    let board: IntelBoard
    @State private var all = false

    var body: some View {
        let ranks = board.ranks
        VStack(alignment: .leading, spacing: GS.Space.m) {
            GSSectionHeader(board.label, actionTitle: ranks.count > 5 ? (all ? "Show fewer" : "Show all \(ranks.count)") : nil) {
                withAnimation(.snappy) { all.toggle() }
            }
            GSGroupedCard {
                ForEach(all ? ranks : Array(ranks.prefix(5))) { IntelRankRow(rank: $0, detail: $0.entry.maker) }
            }
        }
    }
}

/// "Ask Everest": the lead's chat, with what it is about already typed.
struct IntelAskButton: View {
    let item: AskAbout.Item
    @Environment(AskAboutPresenter.self) private var presenter: AskAboutPresenter?

    var body: some View {
        if let presenter, let (agent, _) = presenter.lead(companyId: item.companyId) {
            Button { presenter.ask(item) } label: {
                Label("Ask \(agent.name)", systemImage: "sparkles")
                    .padding(.horizontal, GS.Space.s)
                    .frame(minHeight: GS.Size.control)
                    .contentShape(Rectangle())
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primary)
        }
    }
}

// MARK: - One story

struct IntelStoryView: View {
    /// Starts as the one tapped; "Next" moves on without going back to the list.
    @State private var story: IntelStory
    let model: IntelligenceModel
    let companyId: String
    /// As it was when the page opened, so taking a story out of Saved keeps the place.
    @State private var list: [IntelStory]
    @State private var page: WebPage?
    @State private var making: IntelTask?
    @State private var link: AppLink?

    init(_ story: IntelStory, model: IntelligenceModel, companyId: String, among list: [IntelStory] = []) {
        _story = State(initialValue: story)
        self.model = model
        self.companyId = companyId
        _list = State(initialValue: list)
    }

    var body: some View {
        SettingsScroll {
            VStack(alignment: .leading, spacing: GS.Space.m) {
                Text([story.source, story.tag].compactMap(\.self).joined(separator: " · "))
                    .font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
                Text(story.title).font(GS.font(.title2, .bold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
                if story.rumoured {
                    Label("Reported, not confirmed", systemImage: "questionmark.circle").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.status("todo"))
                }
                if let summary = story.summary { Text(summary).font(GS.font(.body)).foregroundStyle(GS.foreground) }
            }
            IntelListenBar(title: Self.playing(story), script: IntelligenceModel.script(story)) { _ in listen() }
            if !story.points.isEmpty {
                part("What happened") {
                    ForEach(story.points, id: \.self) { point in
                        HStack(alignment: .firstTextBaseline, spacing: GS.Space.s) {
                            Image(systemName: "circle.fill").font(.system(size: 6)).foregroundStyle(GS.primary).accessibilityHidden(true)
                            Text(point).intelBody()
                        }
                    }
                }
            }
            if let action = story.action { part("Do this", tint: GS.limeWash) { Text(action).intelBody() } }
            if let analysis = story.analysis { part("Full analysis") { Text(analysis).intelBody() } }
            if let lens = story.lens { part("What it means for us") { Text(lens).intelBody() } }
            VStack(alignment: .leading, spacing: GS.Space.s) {
                if let url = story.url {
                    Button(story.isTool ? "Visit its website" : "Read the source") { page = WebPage(url: url) }.buttonStyle(GSPrimaryButtonStyle())
                }
                IntelActions(ask: .init(companyId: companyId, draft: "About \"\(story.title)\"\(story.url.map { " (\($0.absoluteString))" } ?? ""): ")) {
                    making = IntelTask(story)
                }
            }
            if list.count > 1 { onward }
        }
        // Each story starts at its top.
        .id(story)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { SaveStoryButton(story: story, companyId: companyId) }
            if let url = story.url { ToolbarItem(placement: .topBarTrailing) { ShareLink(item: url, subject: Text(story.title)) } }
        }
        .sheet(item: $page) { SafariView(url: $0.url).ignoresSafeArea() }
        .makesTask(from: $making, model: model, companyId: companyId, openLink: $link)
        .appLink($link, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
    }

    /// What the player calls it: Intelligence first, so the strip above the tabs leads back here.
    private static func playing(_ story: IntelStory) -> String { "\(BriefingPlayer.newsTitle), \(story.title)" }

    private func listen() {
        BriefingPlayer.shared.read(IntelligenceModel.script(story), title: Self.playing(story), companyId: companyId, client: model.session.client)
    }

    @ViewBuilder
    private var onward: some View {
        if let next = IntelStory.next(after: story, in: list) {
            Button {
                // Listening goes on with the story you go to.
                let listening = BriefingPlayer.shared.phase == .playing && BriefingPlayer.shared.title == Self.playing(story)
                withAnimation { story = next.story }
                if listening { listen() }
                AccessibilityNotification.ScreenChanged().post()
            } label: {
                HStack(spacing: GS.Space.m) {
                    VStack(alignment: .leading, spacing: GS.Space.xs) {
                        Text("Next, \(next.place) of \(list.count)").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
                        Text(next.story.title).font(GS.font(.headline, .semibold)).foregroundStyle(GS.foreground).multilineTextAlignment(.leading)
                    }
                    Spacer(minLength: 0)
                    Image(systemName: "arrow.right").font(.headline).foregroundStyle(GS.primary).accessibilityHidden(true)
                }
                .intelCard()
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
        } else {
            Text("That is the last story.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).frame(maxWidth: .infinity)
        }
    }

    private func part(_ title: String, tint: Color? = nil, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            Text(title).font(GS.font(.subheadline, .bold)).foregroundStyle(GS.mutedForeground).accessibilityAddTraits(.isHeader)
            content()
        }
        .intelCard(tint: tint)
    }
}

/// Only the picture, with room for a finger around it.
private struct TapSizedIcon: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.icon
            .frame(minWidth: GS.Size.control, minHeight: GS.Size.control)
            .contentShape(Rectangle())
    }
}

/// Keeps a story to read later, or takes it out again.
private struct SaveStoryButton: View {
    let story: IntelStory
    let companyId: String
    @AppStorage(SavedStory.key) private var data = Data()

    var body: some View {
        let saved = SavedStory.has(story, companyId: companyId, in: data), title = saved ? "Remove from Saved" : "Save for later"
        Button { data = SavedStory.toggle(story, companyId: companyId, in: data) } label: {
            Label(title, systemImage: saved ? "bookmark.fill" : "bookmark")
        }
        // Said out loud also where only the picture shows.
        .accessibilityLabel(title)
        .sensoryFeedback(.selection, trigger: saved)
    }
}

// MARK: - Today's row

/// The day's headline on Today's grouped card, with "New" until it is read.
struct IntelligenceRow: View {
    let model: IntelligenceModel
    @AppStorage(IntelligenceModel.readKey) private var read = ""

    var body: some View {
        if let headline = model.headline, let latest = model.latest {
            NavigationLink(value: TodayRoute.workspace(.intelligence)) {
                TodayRow(symbol: "newspaper", title: "Intelligence", detail: headline) {
                    if latest > read { Text("New").font(GS.font(.caption, .bold)).foregroundStyle(GS.primary) }
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens Intelligence")
        }
    }
}
