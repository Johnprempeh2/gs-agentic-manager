import MessageUI
import SwiftUI

/// What someone new tells Greatstone when they ask for their own GSAM.
struct GSAMEnquiry: Codable, Equatable {
    enum Purpose: String, Codable {
        /// A new company, from the sign-in screen.
        case newOffice
        /// A company that uses GSAM and has no plan recorded.
        case plan
    }

    /// Jobs to hand over: the parts of GSAM that are sold, in plain words.
    enum Area: String, CaseIterable, Codable, Identifiable {
        case crm = "Sales and CRM", marketing = "Marketing and content", website = "Website", booking = "Booking",
             strategy = "Goals and reporting", knowledge = "Company knowledge", software = "Software development"
        var id: String { rawValue }
        var symbol: String {
            switch self {
            case .crm: "person.2"
            case .marketing: "megaphone"
            case .website: "globe"
            case .booking: "calendar"
            case .strategy: "target"
            case .knowledge: "books.vertical"
            case .software: "chevron.left.forwardslash.chevron.right"
            }
        }

        /// The sample company's agent for the same work wears it too, so "one like this" looks like it.
        var look: GemLook {
            switch self {
            case .crm: GemLook(palette: "gs-tide", shape: .round, front: .face(.glasses))
            case .marketing: GemLook(palette: "gs-lagoon", shape: .star, front: .face(.starry))
            case .website: GemLook(palette: "gs-sunrise", shape: .hexagon, front: .face(.grin))
            case .booking: GemLook(palette: "gs-orchid", shape: .heart)
            case .strategy: GemLook(palette: "gs-emerald", shape: .stack, front: .face(.calm))
            case .knowledge: GemLook(palette: "gs-paper", shape: .oval, front: .face(.curious))
            case .software: GemLook(palette: "gs-void", shape: .cushion, front: .face(.shades))
            }
        }

        /// The agent that would do it: an example, so roles and no names.
        var agent: Agent {
            switch self {
            case .crm: Agent(role: "Sales agent", firstWeek: "Follows up the quotes nobody has answered", asks: "before an email goes out")
            case .marketing: Agent(role: "Marketing agent", firstWeek: "Plans a month of posts in your voice", asks: "before anything is posted")
            case .website: Agent(role: "Website agent", firstWeek: "Finds the broken links and slow pages", asks: "before a page changes")
            case .booking: Agent(role: "Bookings agent", firstWeek: "Reads the bookings inbox and suggests times", asks: "before a booking is confirmed")
            case .strategy: Agent(role: "Reporting agent", firstWeek: "Writes a one-page report every Friday", asks: "before a report is shared")
            case .knowledge: Agent(role: "Knowledge agent", firstWeek: "Reads your files and answers questions about them", asks: "when two files disagree")
            case .software: Agent(role: "Software agent", firstWeek: "Fixes small faults and tests each one", asks: "before anything goes live")
            }
        }
    }

    struct Agent: Equatable {
        let role: String
        let firstWeek: String
        /// Finishes "Asks you ".
        let asks: String
    }

    static let leadLook = GemLook(palette: "gs-lime", shape: .brilliant)
    static let leadWork = "Shares out the work, checks it and answers your questions"

    /// The example team as one picture, to show a colleague.
    static func picture(_ areas: Set<Area>, company: String, logo: String? = nil) -> TeamPicture {
        TeamPicture(title: "The team we could have", company: trim(company),
                    members: [.init(id: "lead", name: "Lead", job: leadWork, picture: leadLook.path)]
                        + Area.allCases.filter(areas.contains).map {
                            .init(id: $0.id, name: $0.agent.role.replacingOccurrences(of: " agent", with: ""), job: $0.agent.firstWeek, picture: $0.look.path)
                        }, logo: logo)
    }

    /// The website form's own choices.
    static let sizes = ["Under 10", "11 to 50", "51 to 250", "More than 250"]
    /// The address on Greatstone's public contact page.
    static let address = "dx@greatstonesoftware.co.uk"
    /// The same enquiry on the website, with GSAM already chosen.
    static let webForm = URL(string: "https://greatstoneint.com/contact#enquire/gs-agentic-manager")!
    /// When someone new last asked from this phone; the sign-in screen shows it until they sign in.
    static let askedKey = "gsam.enquiryAt"
    /// An enquiry someone new began and has not sent, so a phone call does not cost them their answers.
    static let draftKey = "gsam.enquiryDraft"
    /// What they asked for, kept on this phone until their first agent has heard it.
    static let sentKey = "gsam.enquirySent"
    static let privacy = URL(string: "https://greatstoneint.com/privacy")!

    var purpose = Purpose.newOffice
    var areas: Set<Area> = []
    var size = ""
    var name = ""
    var company = ""
    var note = ""

    private static func trim(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Their reply address is the one the email comes from.
    var ready: Bool { !Self.trim(name).isEmpty && !Self.trim(company).isEmpty }
    var started: Bool { self != GSAMEnquiry(purpose: purpose) }

    static func draft(in defaults: UserDefaults = .standard) -> GSAMEnquiry? {
        defaults.data(forKey: draftKey).flatMap { try? JSONDecoder().decode(GSAMEnquiry.self, from: $0) }
    }

    /// Only a new company's enquiry is kept; an emptied one is forgotten.
    func keep(in defaults: UserDefaults = .standard) {
        guard purpose == .newOffice else { return }
        if started, let data = try? JSONEncoder().encode(self) { defaults.set(data, forKey: Self.draftKey) } else { defaults.removeObject(forKey: Self.draftKey) }
    }

    static func sent(in defaults: UserDefaults = .standard) -> GSAMEnquiry? {
        defaults.data(forKey: sentKey).flatMap { try? JSONDecoder().decode(GSAMEnquiry.self, from: $0) }
    }

    /// Off to Greatstone: remembered for the sign-in screen and their first agent, and no longer a draft.
    func handOver(in defaults: UserDefaults = .standard) {
        guard purpose == .newOffice else { return }
        defaults.set(Date.now.timeIntervalSince1970, forKey: Self.askedKey)
        defaults.set(try? JSONEncoder().encode(self), forKey: Self.sentKey)
        defaults.removeObject(forKey: Self.draftKey)
    }

    private var picked: [String] { Area.allCases.filter(areas.contains).map(\.rawValue) }

    /// For their first agent: the work, not who they are, which it knows. Nil when they only left a name.
    var brief: String? {
        var parts: [String] = []
        if !picked.isEmpty { parts.append("We want help with:\n" + picked.map { "- \($0)" }.joined(separator: "\n")) }
        if !Self.trim(note).isEmpty { parts.append(Self.trim(note)) }
        guard !parts.isEmpty else { return nil }
        if !size.isEmpty { parts.append("Team size: \(size)") }
        return parts.joined(separator: "\n\n")
    }

    /// "Sales and CRM, Booking", or their own words.
    var gist: String { picked.isEmpty ? Self.trim(note) : picked.joined(separator: ", ") }

    var subject: String {
        purpose == .newOffice ? "GSAM for \(Self.trim(company))" : "GSAM plan for \(Self.trim(company))"
    }

    /// Only what the person typed or picked; they read it in Mail before it goes.
    var body: String {
        var lines = [purpose == .newOffice ? "I would like GSAM set up for my company." : "I would like to talk about a GSAM plan for my company.", "",
                     "Name: \(Self.trim(name))", "Company: \(Self.trim(company))"]
        if !size.isEmpty { lines.append("Team size: \(size)") }
        if !picked.isEmpty { lines += ["", "Work to hand over:"] + picked.map { "- \($0)" } }
        if !Self.trim(note).isEmpty { lines += ["", Self.trim(note)] }
        return (lines + ["", "Sent from the GSAM iPhone app."]).joined(separator: "\n")
    }

    /// For a phone whose mail app is not Apple's.
    var mailto: URL? {
        var parts = URLComponents()
        parts.scheme = "mailto"
        parts.path = Self.address
        parts.queryItems = [URLQueryItem(name: "subject", value: subject), URLQueryItem(name: "body", value: body)]
        // Mail apps read "+" as a plus and "&" as the next field.
        parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return parts.url
    }
}

/// "New to GSAM?": what it is, what to hand over, and an enquiry to
/// Greatstone. Nothing leaves the phone until the person sends the email.
struct NewToGSAMView: View {
    @State private var enquiry: GSAMEnquiry
    @State private var mail: Mail?
    @State private var web: WebPage?
    @State private var handedOver: Bool
    @State private var asksToLeave = false
    @State private var showsPicture = false
    @State private var sent = GSAMEnquiry.sent()
    /// The form before anyone touched it.
    private let blank: GSAMEnquiry
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    /// The sample company's, when they ask from inside it.
    @Environment(\.gsamClient) private var client
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(purpose: GSAMEnquiry.Purpose = .newOffice, company: String = "", name: String = "", asked: Bool = false, areas: Set<GSAMEnquiry.Area> = []) {
        // The name they gave the sample company is their own.
        let company = purpose == .newOffice && company.isEmpty ? SampleCompany.ownName ?? "" : company
        blank = GSAMEnquiry(purpose: purpose, name: name, company: company)
        let draft = purpose == .newOffice ? GSAMEnquiry.draft() : nil
        // Agents picked while looking around join what they had begun.
        var enquiry = draft ?? blank
        enquiry.areas.formUnion(areas)
        if enquiry.company.isEmpty { enquiry.company = company }
        _handedOver = State(initialValue: asked && draft == nil && areas.isEmpty)
        _enquiry = State(initialValue: enquiry)
    }

    private var heading: String { enquiry.purpose == .newOffice ? "Your own digital office" : "Talk about your plan" }
    private var unsent: Bool { enquiry != blank && !handedOver }

    var body: some View {
        NavigationStack {
            Group { if handedOver { thanks } else { form } }
                .gsTitleAfterScroll(handedOver ? "What happens next" : heading, past: 90)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(handedOver ? "Done" : "Cancel") { if unsent { asksToLeave = true } else { dismiss() } }
                            .confirmationDialog(enquiry.purpose == .newOffice ? "Keep this enquiry?" : "Leave without sending?", isPresented: $asksToLeave, titleVisibility: .visible) {
                                if enquiry.purpose == .newOffice {
                                    Button("Keep for later") { enquiry.keep(); dismiss() }
                                    // Empty, not `blank`: that one may hold the sample company's name.
                                    Button("Delete", role: .destructive) { GSAMEnquiry(purpose: .newOffice).keep(); dismiss() }
                                } else {
                                    Button("Leave", role: .destructive) { dismiss() }
                                }
                            } message: {
                                Text(enquiry.purpose == .newOffice ? "Nothing has been sent. If you keep it, it stays on this device." : "Nothing has been sent.")
                            }
                    }
                }
        }
        .font(GS.font(.body))
        .tint(GS.primary)
        .interactiveDismissDisabled(unsent)
        .onChange(of: enquiry) { _, new in new.keep() }
        .sheet(item: $mail) { mail in
            MailComposer(mail: mail) { sent in
                self.mail = nil
                if sent { handedOver = true }
            }
            .ignoresSafeArea()
        }
        .sheet(item: $web) { SafariView(url: $0.url).ignoresSafeArea() }
        .sensoryFeedback(.success, trigger: handedOver) { _, new in new }
        .onChange(of: handedOver) { _, new in
            guard new, enquiry.purpose == .newOffice else { return }
            enquiry.handOver()
            sent = enquiry
        }
    }

    // MARK: The form

    private var form: some View {
        SettingsScroll {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                GreatstoneMark(height: 34)
                Text(heading)
                    .font(GS.font(size: 30, .bold, relativeTo: .largeTitle))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                Text(enquiry.purpose == .newOffice
                    ? "A team of AI agents that does the repeat work and asks you when it matters."
                    : "Tell Greatstone what your company needs from GSAM.")
                    .font(GS.font(.body)).foregroundStyle(GS.mutedForeground)
            }
            .padding(.horizontal, GS.Space.s)

            if enquiry.purpose == .newOffice {
                SettingsSection {
                    promise("checkmark.seal", "You decide", "Agents stop and ask where you say they should.")
                    promise("lock", "Yours alone", "A separate, private GSAM for your company.")
                    promise("iphone", "In your pocket", "Approve, chat and call your team from here.")
                }
            }

            VStack(alignment: .leading, spacing: GS.Space.m) {
                GSSectionHeader("What should it take off your hands?").padding(.horizontal, GS.Space.l)
                LazyVGrid(columns: typeSize.isAccessibilitySize ? [GridItem()] : [GridItem(spacing: GS.Space.s), GridItem(spacing: GS.Space.s)], spacing: GS.Space.s) {
                    ForEach(GSAMEnquiry.Area.allCases) { area in areaButton(area) }
                }
                .sensoryFeedback(.selection, trigger: enquiry.areas)
            }

            if enquiry.purpose == .newOffice, !enquiry.areas.isEmpty {
                team(enquiry.areas, title: "The team you could have", note: "An example of a first week. You agree the real team with Greatstone.")
            }

            SettingsSection("About you") {
                SettingsField(title: "Your name", text: $enquiry.name).textContentType(.name)
                SettingsField(title: "Company", text: $enquiry.company).textContentType(.organizationName)
                SettingsPicker("Team size", selection: $enquiry.size) {
                    Text("Choose").tag("")
                    ForEach(GSAMEnquiry.sizes, id: \.self) { Text($0).tag($0) }
                }
                SettingsField(title: "Anything else", text: $enquiry.note, prompt: "The work that keeps coming back", lines: 2...6)
            }

            VStack(alignment: .leading, spacing: GS.Space.s) {
                Button { send() } label: { Text("Ask Greatstone").frame(maxWidth: .infinity) }
                    .buttonStyle(GSPrimaryButtonStyle())
                    .disabled(!enquiry.ready)
                Text(enquiry.ready ? "This opens an email for you to check and send. Greatstone uses it to reply to you." : "Add your name and your company first. Then this opens an email for you to check and send.")
                    .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                Button { web = WebPage(url: GSAMEnquiry.webForm) } label: {
                    Text("Use the website form instead").frame(maxWidth: .infinity, minHeight: GS.Size.control)
                }
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                Button("Privacy policy") { web = WebPage(url: GSAMEnquiry.privacy) }
                    .font(GS.font(.caption, .semibold)).foregroundStyle(GS.primary).buttonStyle(.gsTap)
            }
            .padding(.horizontal, GS.Space.s)
        }
    }

    private func promise(_ symbol: String, _ title: String, _ detail: String) -> some View {
        SettingsLabel(title: title, symbol: symbol, subtitle: detail).accessibilityElement(children: .combine)
    }

    /// Grows as they pick: what each agent would do first, and where it stops to ask.
    private func team(_ areas: Set<GSAMEnquiry.Area>, title: String, note: String) -> some View {
        SettingsSection {
            member(GSAMEnquiry.leadLook, "Lead agent", GSAMEnquiry.leadWork, "when something needs a person")
            ForEach(GSAMEnquiry.Area.allCases.filter(areas.contains)) { area in
                member(area.look, area.agent.role, area.agent.firstWeek, area.agent.asks)
            }
            Button { showsPicture = true } label: {
                Label("Show a colleague", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity, minHeight: GS.Size.control)
            }
            .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
            .sheet(isPresented: $showsPicture) { TeamPictureSheet(picture: GSAMEnquiry.picture(areas, company: enquiry.company, logo: Faces.shared.path(SampleCompany.id)), client: client) }
        } header: {
            Text(title)
        } footer: {
            Text(note)
        }
        .transition(.opacity)
    }

    private func member(_ look: GemLook, _ role: String, _ does: String, _ asks: String) -> some View {
        HStack(alignment: .top, spacing: GS.Space.m) {
            Avatar(name: role, imagePath: look.path, size: 52).settingsPicture(width: 52)
            VStack(alignment: .leading, spacing: 2) {
                Text(role).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                Text(does).font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                Label("Asks you \(asks)", systemImage: "checkmark.seal")
                    .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func areaButton(_ area: GSAMEnquiry.Area) -> some View {
        let picked = enquiry.areas.contains(area)
        return Button {
            withAnimation(reduceMotion ? nil : .smooth) {
                if picked { enquiry.areas.remove(area) } else { enquiry.areas.insert(area) }
            }
        } label: {
            HStack(spacing: GS.Space.s) {
                Image(systemName: picked ? "checkmark" : area.symbol).font(GS.font(.footnote, .semibold)).frame(minWidth: 20)
                Text(area.rawValue).font(GS.font(.subheadline, .semibold)).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .foregroundStyle(picked ? GS.primaryForeground : GS.foreground)
            .padding(.horizontal, GS.Space.m).padding(.vertical, GS.Space.xs)
            .frame(maxWidth: .infinity, minHeight: GS.Size.row)
            .background { if picked { RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.primary) } }
            .gsGlass(cornerRadius: GS.Radius.card, interactive: true)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }

    private func send() {
        if MFMailComposeViewController.canSendMail() {
            mail = Mail(to: GSAMEnquiry.address, subject: enquiry.subject, body: enquiry.body, screenshot: nil, composer: true)
        } else if let url = enquiry.mailto {
            // No mail app at all: the website form still reaches them.
            openURL(url) { opened in if opened { handedOver = true } else { web = WebPage(url: GSAMEnquiry.webForm) } }
        }
    }

    // MARK: After

    private var thanks: some View {
        SettingsScroll {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                Image(systemName: "paperplane.fill").font(.largeTitle).foregroundStyle(GS.primary).accessibilityHidden(true)
                Text("What happens next").font(GS.font(.title, .bold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
                Text("Once your email has gone, Greatstone replies to the address you sent it from.")
                    .font(GS.font(.body)).foregroundStyle(GS.mutedForeground)
            }
            .padding(.horizontal, GS.Space.s)
            if enquiry.purpose == .plan {
                SettingsSection {
                    promise("phone", "You talk it through", "What your company uses, and what it needs next.")
                    promise("doc.text", "You agree a plan", "Nothing changes until you say yes.")
                    promise("creditcard", "Your plan shows here", "In Settings, under Plan and billing.")
                }
            } else {
                SettingsSection {
                    promise("phone", "A free first talk", "Which work keeps coming back, and whether GSAM fits.")
                    promise("hammer", "Your GSAM is set up", "Your agents, your connections, your approval points.")
                    promise("person.badge.key", "You sign in here", "Greatstone sends your address. Type it on the first screen.")
                }
                SettingsSection("While you wait") {
                    promise("list.bullet", "List the work that repeats", "Whatever comes back every week is a good first job.")
                    promise("key", "Find your logins", "Email, calendar and files: what your agents work with.")
                    promise("checkmark.seal", "Choose who says yes", "The person who approves, and what needs their yes.")
                }
                if let sent, !sent.areas.isEmpty {
                    team(sent.areas, title: "What you asked for", note: "An example of a first week. Your first agent can start from this once you sign in on this phone.")
                }
            }
            Button("Ask again") { handedOver = false }
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                .frame(maxWidth: .infinity, minHeight: GS.Size.control)
        }
    }
}
