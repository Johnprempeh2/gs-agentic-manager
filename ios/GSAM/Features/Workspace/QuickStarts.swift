import SwiftUI

/// One piece of work any company can hand its lead, with the message written.
struct QuickStart: Identifiable, Equatable, Sendable {
    let title: String
    let symbol: String
    let detail: String
    /// What the lead reads. One that ends in ": " waits for the person to finish it.
    let message: String

    var id: String { title }

    struct Group: Identifiable, Sendable {
        let title: String
        let items: [QuickStart]
        var id: String { title }
    }

    /// Nothing here goes out of the company before the person has seen it: the message says so.
    static let groups: [Group] = [
        Group(title: "Start here", items: [
            QuickStart(title: "Get to know us", symbol: "book", detail: "Your lead reads your website and files, and says what it understood",
                       message: "Please read our website and the files you can see. Then tell me in one page what we do, who our customers are, and what you are not sure about. Our website is: "),
            QuickStart(title: "Find work to hand over", symbol: "hands.sparkles", detail: "Three jobs your agents could take off you this week",
                       message: "Look at what we are working on, and suggest three jobs you and the team could take off me this week. For each one, say what you need from me."),
        ]),
        Group(title: "Customers", items: [
            QuickStart(title: "Answer new enquiries", symbol: "envelope.open", detail: "A reply ready for each one. Needs your email connected",
                       message: "When a new enquiry comes in by email, please draft a reply. Show me each one before anything goes out."),
            QuickStart(title: "Follow up quiet quotes", symbol: "clock.arrow.circlepath", detail: "A friendly nudge when nobody has answered. Needs your email connected",
                       message: "Please find the quotes and proposals we sent more than a week ago that nobody has answered. Draft a short, friendly follow-up for each. Show me before anything goes out."),
            QuickStart(title: "Ask for reviews", symbol: "star.bubble", detail: "A thank-you note for customers you have just finished with",
                       message: "Please draft a short thank-you message, asking for a review, for the customers we finished work for this month. Show me before anything goes out."),
        ]),
        Group(title: "Every week", items: [
            QuickStart(title: "A plan each Monday", symbol: "calendar", detail: "What is due, what is late, and what needs you",
                       message: "Every Monday at 8 in the morning, please send me a short plan for the week: what is due, what is late, and what needs a decision from me."),
            QuickStart(title: "A round-up each Friday", symbol: "checkmark.seal", detail: "What got done, and what is still open",
                       message: "Every Friday at 4 in the afternoon, please send me a short round-up: what got done this week, what is still open, and anything I should worry about."),
        ]),
        Group(title: "Money and paperwork", items: [
            QuickStart(title: "Chase late invoices", symbol: "sterlingsign.circle", detail: "A polite reminder for each one, ready for you to approve",
                       message: "Please list the invoices that are past their date, and how late each one is. Draft a polite reminder for each. Show me before anything goes out."),
            QuickStart(title: "Turn notes into actions", symbol: "checklist", detail: "Who does what, and by when, from a meeting or a call",
                       message: "Please turn these notes into a list of actions, with who does each one and by when. The notes: "),
        ]),
        Group(title: "Get noticed", items: [
            QuickStart(title: "Check our website", symbol: "safari", detail: "The five things to fix first, as a new customer sees it",
                       message: "Please go through our website as a new customer would. List the five things to fix first, and why each one matters. Our website is: "),
            QuickStart(title: "Plan a month of posts", symbol: "text.bubble", detail: "Words and picture ideas for social media, in your voice",
                       message: "Please plan four weeks of social media posts, three a week, in our voice. Give me the words and a picture idea for each. Show me before anything goes out."),
            QuickStart(title: "Watch our competitors", symbol: "binoculars", detail: "What they changed this month, and what to do about it",
                       message: "Please look at our competitors' websites. Tell me what changed this month and what we should do about it. The ones to look at are: "),
        ]),
    ]
}

/// Quick starts: tap one and the lead's chat opens with the message written.
/// Nothing is sent until the person sends it.
struct QuickStartsView: View {
    let session: Session
    @State private var companyId: String
    @Environment(AskAboutPresenter.self) private var presenter: AskAboutPresenter?

    init(session: Session) {
        self.session = session
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    /// This company's own lead: never another company's.
    private var lead: Agent? {
        presenter?.lead(companyId: companyId).flatMap { $0.1.id == companyId ? $0.0 : nil }
    }

    var body: some View {
        SettingsScroll(waves: true) {
            if session.companies.count > 1 {
                WSChips(chips: session.companies.map { .init(id: $0.id, label: $0.name) }, selection: $companyId)
                    .padding(.horizontal, -GS.Space.margin)
            }
            if let presenter, let lead {
                Text("Pick one and \(lead.name)'s chat opens with the message written. Change it if you like, then send it.")
                    .font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground).padding(.horizontal, GS.Space.s)
                ForEach(QuickStart.groups) { group in
                    SettingsSection(group.title) {
                        ForEach(group.items) { item in
                            Button { presenter.ask(.init(companyId: companyId, draft: item.message)) } label: {
                                SettingsChevron { SettingsLabel(title: item.title, symbol: item.symbol, subtitle: item.detail) }
                            }
                            .buttonStyle(.plain)
                            .accessibilityHint("Opens the chat with the message written")
                        }
                    }
                }
            } else if case let .failed(message) = presenter?.messages.state {
                GSEmptyState(title: "Could not load your agents", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await presenter?.messages.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            } else if case .loaded = presenter?.messages.state {
                GSEmptyState(title: "Choose your lead agent first", symbol: "star.circle", message: "Your lead takes the work and shares it out.") {
                    Button("Choose a lead") { NotificationRouter.shared.pendingLink = .open("gsam://settings/lead") }.buttonStyle(GSPrimaryButtonStyle())
                }
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, GS.Space.xxl)
            }
        }
        .font(GS.font(.body))
    }
}
