import SwiftUI

/// "Look around first": a made-up company's morning, for someone with no GSAM
/// yet. Everything here is written below: no server, no sign-in, and nothing
/// saved but the theme they try, so it never touches a real session or alerts.
enum LookAround {
    static let company = "Harbour Studio"
    static let lead = "Ada"

    enum Step: Int, CaseIterable {
        case decide, ask, team, result

        var title: String {
            switch self {
            case .decide: "Good morning, Sam"
            case .ask: "Ask \(lead) anything"
            case .team: "Your team is at work"
            case .result: "That was one morning"
            }
        }

        var message: String {
            switch self {
            case .decide: "Your agents worked while you slept. One thing needs you."
            case .ask: "\(lead) leads your agents and knows your company's work."
            case .team: "Tap an agent to see what it does. Pick the ones you would want."
            case .result: "You made one decision. The rest went on without you."
            }
        }
    }

    struct Line: Identifiable, Equatable {
        let id: String
        let symbol: String
        let text: String
    }

    /// What the agents do with the answer. "Not now" stops the work.
    static func outcome(approved: Bool) -> [Line] {
        approved
            ? [.init(id: "sent", symbol: "paperplane.fill", text: "The proposal goes to Lumen Events"),
               .init(id: "booked", symbol: "calendar.badge.plus", text: "A follow-up is set for Thursday"),
               .init(id: "crm", symbol: "person.crop.circle.badge.checkmark", text: "The client's record is up to date")]
            : [.init(id: "held", symbol: "pause.circle.fill", text: "Nothing goes out"),
               .init(id: "reason", symbol: "text.bubble", text: "\(lead) asks what to change")]
    }

    struct Question: Identifiable, Equatable {
        var id: String { ask }
        let ask: String
        let answer: String
    }

    static let questions: [Question] = [
        .init(ask: "What happened overnight?",
              answer: "Noah finished the Lumen Events proposal. Iris drafted replies to two booking emails for you to check. Theo found a broken link on the website and fixed it."),
        .init(ask: "Who should I call today?",
              answer: "Call Brook & Co. Their contract ends in three weeks and nobody has spoken to them this month. I put their last three emails in the task."),
        .init(ask: "What is holding us up?",
              answer: "The spring campaign waits on photos from the client. I asked for them on Monday. If they are not here by noon, I will suggest stock photos for you to approve."),
    ]

    struct Agent: Identifiable, Equatable {
        var id: String { name }
        let name: String
        let role: String
        let now: String
        let detail: String
        var isWorking = true
        /// What to ask for in the enquiry to get one like it. None for the lead: every company has one.
        var area: GSAMEnquiry.Area?
        var picture: String { (area?.look ?? GSAMEnquiry.leadLook).path }
    }

    static func picture(_ name: String) -> String? { team.first { $0.name == name }?.picture }

    static let team: [Agent] = [
        .init(name: "Ada", role: "Lead", now: "Planning the day", detail: "Splits the work between agents, checks it, and brings you only what needs a person."),
        .init(name: "Noah", role: "Sales", now: "Writing a follow-up", detail: "Drafts proposals and follow-ups from your client records. You approve before anything is sent.", area: .crm),
        .init(name: "Iris", role: "Bookings", now: "Answering an email", detail: "Reads the bookings mailbox, finds a time and drafts the reply.", area: .booking),
        .init(name: "Theo", role: "Website", now: "Checking 40 pages", detail: "Looks for broken links and slow pages every night, and fixes what you allow.", area: .website),
        .init(name: "Maya", role: "Reports", now: "Waiting for Friday", detail: "Writes the weekly report from finished work, every Friday at 4 pm.", isWorking: false, area: .strategy),
    ]

    /// "Sales and Website", in the team's order.
    static func roles(_ picked: Set<GSAMEnquiry.Area>) -> String {
        team.filter { $0.area.map(picked.contains) == true }.map(\.role).formatted(.list(type: .and).locale(Locale(identifier: "en_GB")))
    }
}

struct LookAroundView: View {
    /// "Ask for your own": closes this and opens the enquiry, with the agents they picked.
    let onAsk: (Set<GSAMEnquiry.Area>) -> Void
    /// "Open the whole app": closes this and opens the sample company in the real screens.
    let onOpen: () -> Void
    @State private var picked: Set<GSAMEnquiry.Area> = []
    @State private var step = LookAround.Step.decide
    @State private var position = ScrollPosition(edge: .top)
    @State private var approved: Bool?
    @State private var shown = 0
    @State private var asked: [LookAround.Question] = []
    @State private var answered = 0
    @State private var agent: String?
    @State private var hasLogo = SampleCompany.logo != nil
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        NavigationStack {
            ScrollViewReader { reader in
                SettingsScroll {
                    VStack(alignment: .leading, spacing: GS.Space.s) {
                        progress
                        Text(step.title)
                            .font(GS.font(size: 30, .bold, relativeTo: .largeTitle))
                            .foregroundStyle(GS.foreground)
                            .accessibilityAddTraits(.isHeader)
                        Text(step.message).font(GS.font(.body)).foregroundStyle(GS.mutedForeground)
                    }
                    .padding(.horizontal, GS.Space.s)
                    Group {
                        switch step {
                        case .decide: decide
                        case .ask: ask
                        case .team: team
                        case .result: result
                        }
                    }
                    .transition(.opacity)
                    // The largest text leaves little room between the bars, so only Next stays put.
                    if typeSize.isAccessibilitySize { quiet("Open the whole app", onOpen) }
                }
                .scrollPosition($position)
                .onChange(of: step) { position.scrollTo(edge: .top) }
                .onChange(of: answered) { withAnimation(motion) { reader.scrollTo("last", anchor: .bottom) } }
            }
            .safeAreaInset(edge: .bottom) { footer }
            .navigationTitle(LookAround.company)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 0) {
                        Text(LookAround.company).font(GS.font(.headline, .semibold)).foregroundStyle(GS.foreground)
                        Text("Sample company").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
        .font(GS.font(.body))
        .tint(GS.primary)
        .sensoryFeedback(.success, trigger: approved) { _, new in new == true }
        .sensoryFeedback(.selection, trigger: step)
        #if DEBUG
        .task {
            // `-GSAMLookStep 2` opens on a step, for screenshots; `-GSAMLookPlay YES` also taps through it.
            if let start = LookAround.Step(rawValue: UserDefaults.standard.integer(forKey: "GSAMLookStep")), start != .decide { step = start }
            guard UserDefaults.standard.bool(forKey: "GSAMLookPlay") else { return }
            switch step {
            case .decide: answer(true)
            case .ask: put(LookAround.questions[0])
            case .team: agent = "Noah"; picked = [.crm]
            case .result: picked = [.crm, .website]
            }
        }
        #endif
    }

    private var motion: Animation? { reduceMotion ? nil : .smooth }

    private var progress: some View {
        HStack(spacing: GS.Space.xs) {
            ForEach(LookAround.Step.allCases, id: \.self) { item in
                Capsule().fill(item.rawValue <= step.rawValue ? GS.primary : GS.mutedForeground.opacity(0.3)).frame(height: 4)
            }
        }
        .padding(.bottom, GS.Space.s)
        .accessibilityElement()
        .accessibilityLabel("Step \(step.rawValue + 1) of \(LookAround.Step.allCases.count)")
    }

    // MARK: 1. A decision

    @ViewBuilder
    private var decide: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            HStack(spacing: GS.Space.s) {
                Avatar(name: "Noah", imagePath: LookAround.picture("Noah"), size: 40)
                Text("Noah · Sales").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                Spacer()
                if let approved {
                    WSPill(text: approved ? "Approved" : "Not now", symbol: approved ? "checkmark.circle.fill" : "pause.circle.fill",
                           color: GS.status(approved ? "done" : "todo"))
                }
            }
            Text("Send the proposal to Lumen Events?").font(GS.font(.title3, .bold)).foregroundStyle(GS.foreground)
            Text("Two pages, for their spring launch. It uses the prices you agreed last month.")
                .font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
            Label("\(LookAround.lead) says approve. They asked for it by noon.", systemImage: "sparkle")
                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            if approved == nil {
                HStack(spacing: GS.Space.s) {
                    Button { answer(true) } label: { Text("Approve").frame(maxWidth: .infinity) }.buttonStyle(GSPrimaryButtonStyle())
                    quiet("Not now") { answer(false) }
                }
            }
        }
        .padding(GS.Space.l)
        .gsGlass(cornerRadius: GS.Radius.card)

        if let approved {
            GSGroupedCard {
                ForEach(LookAround.outcome(approved: approved).prefix(shown)) { line in
                    Label { Text(line.text).font(GS.font(.subheadline, .medium)).foregroundStyle(GS.foreground) } icon: { Image(systemName: line.symbol).foregroundStyle(GS.primary) }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            Text("Your agents stop where you say, and wait for your answer.")
                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).padding(.horizontal, GS.Space.s)
        }
    }

    private func answer(_ yes: Bool) {
        withAnimation(motion) { approved = yes; shown = 1 }
        Task {
            for count in 2 ... LookAround.outcome(approved: yes).count {
                if !reduceMotion { try? await Task.sleep(for: .seconds(0.7)) }
                withAnimation(motion) { shown = count }
            }
        }
    }

    // MARK: 2. A question

    @ViewBuilder
    private var ask: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            ForEach(Array(asked.enumerated()), id: \.element.id) { index, question in
                Text(question.ask)
                    .font(GS.font(.subheadline, .medium)).foregroundStyle(GS.primaryForeground)
                    .padding(.horizontal, GS.Space.l).padding(.vertical, GS.Space.m)
                    .background(GS.primary, in: RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous))
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .accessibilityLabel("You: \(question.ask)")
                if index < answered {
                    HStack(alignment: .top, spacing: GS.Space.s) {
                        Avatar(name: LookAround.lead, imagePath: LookAround.picture(LookAround.lead), size: 40)
                        Text(question.answer)
                            .font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                            .padding(GS.Space.l)
                            .gsGlass(cornerRadius: GS.Radius.card)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("\(LookAround.lead): \(question.answer)")
                } else {
                    TypingBubble(names: [LookAround.lead])
                }
            }
            ForEach(LookAround.questions.filter { !asked.contains($0) }) { question in
                Button { put(question) } label: {
                    HStack {
                        Text(question.ask).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).multilineTextAlignment(.leading)
                        Spacer(minLength: GS.Space.s)
                        Image(systemName: "arrow.up.circle.fill").foregroundStyle(GS.primary)
                    }
                    .padding(.horizontal, GS.Space.l).padding(.vertical, GS.Space.m)
                    .frame(minHeight: GS.Size.row)
                    .gsGlass(cornerRadius: GS.Radius.card, interactive: true)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(answered < asked.count)
            }
            Color.clear.frame(height: 1).id("last").accessibilityHidden(true)
        }
    }

    private func put(_ question: LookAround.Question) {
        withAnimation(motion) { asked.append(question) }
        Task {
            try? await Task.sleep(for: .seconds(1.1))
            withAnimation(motion) { answered = asked.count }
            AccessibilityNotification.Announcement("\(LookAround.lead): \(question.answer)").post()
        }
    }

    // MARK: 3. The team

    private var team: some View {
        GSGroupedCard {
            ForEach(LookAround.team) { item in
                member(item)
            }
        }
        .sensoryFeedback(.selection, trigger: picked)
    }

    private func member(_ item: LookAround.Agent) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Button { withAnimation(motion) { agent = agent == item.id ? nil : item.id } } label: {
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    HStack(spacing: GS.Space.m) {
                        Avatar(name: item.name, imagePath: item.picture, size: 52, live: item.isWorking)
                        if !typeSize.isAccessibilitySize { title(item) }
                        Spacer(minLength: 0)
                        if let area = item.area, picked.contains(area) {
                            Image(systemName: "checkmark.circle.fill").foregroundStyle(GS.primary).accessibilityLabel("On your list")
                        }
                        Image(systemName: "chevron.down").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground)
                            .rotationEffect(.degrees(agent == item.id ? 180 : 0)).accessibilityHidden(true)
                    }
                    if typeSize.isAccessibilitySize { title(item) }
                    if agent == item.id {
                        Text(item.detail).font(GS.font(.subheadline)).foregroundStyle(GS.foreground).multilineTextAlignment(.leading)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(agent == item.id ? "" : "Says what it does")
            if agent == item.id, let area = item.area { pick(area, role: item.role) }
        }
    }

    private func title(_ item: LookAround.Agent) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(item.name) · \(item.role)").font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
            Text(item.now).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
        .multilineTextAlignment(.leading)
    }

    private func pick(_ area: GSAMEnquiry.Area, role: String) -> some View {
        let isPicked = picked.contains(area)
        return Button {
            withAnimation(motion) { if isPicked { picked.remove(area) } else { picked.insert(area) } }
        } label: {
            Label(isPicked ? "On your list" : "I want one like this", systemImage: isPicked ? "checkmark.circle.fill" : "plus.circle")
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(isPicked ? "\(role) agent, on your list" : "I want a \(role) agent like this")
        .accessibilityAddTraits(isPicked ? .isSelected : [])
    }

    // MARK: 4. The end

    @ViewBuilder
    private var result: some View {
        SettingsSection("Make it yours") {
            LogoColourRows(title: "See it in your logo's colour") { SampleCompany.logo = ChatUpload.logo($0)?.data; hasLogo = SampleCompany.logo != nil }
            if hasLogo { SettingsLabel(title: "Your logo is on the sample company too", symbol: "building.2", subtitle: "It is gone when you leave it.") }
            if theme != .greatstone {
                Button { theme = .greatstone } label: { SettingsLabel(title: "Go back to GSAM's green", symbol: "arrow.uturn.backward") }.buttonStyle(.plain)
            }
        }
        SettingsSection {
            if !picked.isEmpty {
                SettingsLabel(title: "On your list: \(LookAround.roles(picked))", symbol: "checklist", subtitle: "Filled in for you when you ask for your own.")
            }
            SettingsLabel(title: "You stay in charge", symbol: "checkmark.seal", subtitle: "Agents stop and ask where you say they should.")
            SettingsLabel(title: "It fits your company", symbol: "person.3", subtitle: "Greatstone sets up the agents and connections you need.")
            SettingsLabel(title: "It runs from your \(UIDevice.current.model)", symbol: UIDevice.current.userInterfaceIdiom == .pad ? "ipad" : "iphone", subtitle: "Decisions, chats, calls and a daily briefing.")
        }
    }

    // MARK: Footer

    private var footer: some View {
        VStack(spacing: GS.Space.xs) {
            if step == .result {
                Button { onAsk(picked) } label: { Text("Ask for your own GSAM").frame(maxWidth: .infinity) }.buttonStyle(GSPrimaryButtonStyle())
            } else {
                Button { next() } label: { Text("Next").frame(maxWidth: .infinity) }
                    .buttonStyle(GSPrimaryButtonStyle())
                    // The first step is the point of GSAM: decide something.
                    .disabled(step == .decide && approved == nil)
            }
            if !typeSize.isAccessibilitySize { quiet("Open the whole app", onOpen) }
        }
        .settles(on: step)
        .padding(.horizontal, GS.Space.margin)
        .padding(.vertical, GS.Space.s)
        // As wide as the page on an iPad, not the screen.
        .frame(maxWidth: 560).frame(maxWidth: .infinity)
    }

    private func quiet(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(title, action: action)
            .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
            .buttonStyle(.gsTap(inset: GS.Space.m))
    }

    private func next() {
        guard let new = LookAround.Step(rawValue: step.rawValue + 1) else { return }
        withAnimation(motion) { step = new }
    }
}
