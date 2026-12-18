#if DEBUG
import SwiftUI

/// `-GSAMDemo decisions -GSAMQuestions open`: Everest's six questions on the improvement
/// register, open on the first, with a long numbered explanation (the TestFlight ticket's sheet).
/// `-GSAMQuestions why` opens the explanation too.
enum DemoQuestions {
    static var mode: String? { UserDefaults.standard.string(forKey: "GSAMQuestions") }
    static var opensWhy: Bool { mode == "why" }

    /// The demo server's answers for this demo; nil means "not mine".
    static func response(path: String, method: String) -> Data? {
        guard mode != nil else { return nil }
        return switch (method, path) {
        case ("GET", "/api/companies/c1/decisions-feed"): Data(feed.utf8)
        case ("GET", "/api/issues/i483/interactions"): Data(interactions.utf8)
        case ("POST", "/api/issues/i483/interactions/int483/respond"): Data("{}".utf8)
        default: nil
        }
    }

    /// Opens the question sheet over the app once signed in, as after tapping Answer.
    struct Presenter: ViewModifier {
        let store: SessionStore
        @State private var shown = false

        func body(content: Content) -> some View {
            content.sheet(isPresented: $shown) {
                if case let .signedIn(session) = store.state, let decision = decision(session) {
                    QuestionAnswerSheet(decision: decision, client: session.client, session: session) {}
                }
            }
            .task(id: store.state) {
                guard mode != nil, case .signedIn = store.state else { return }
                try? await Task.sleep(for: .seconds(2))
                shown = true
            }
        }

        private func decision(_ session: Session) -> CompanyDecision? {
            struct Feed: Decodable { let cards: [DecisionCard] }
            guard let company = session.companies.first,
                  let card = try? GSAMClient.decoder.decode(Feed.self, from: Data(feed.utf8)).cards.first
            else { return nil }
            return CompanyDecision(company: company, card: card, agents: [])
        }
    }

    private static var feed: String {
        """
        {"count":1,"assignableAgents":[{"id":"ag1","name":"Everest"}],"cards":[
          {"id":"interaction:int483","kind":"question","task":{"kind":"issue","id":"i483","title":"Improvement register: every idea and bug, John sets priority here","identifier":"GRE-483","status":"in_progress","href":"/GRE/issues/GRE-483"},
           "title":"Improvement register: every idea and bug, John sets priority here","decision":"Answer Everest's six questions so it can set up the register.",
           "why":{"text":"Everest is waiting on your answers.","waitingSince":"\(DemoExtra.ago(2_400))"},"recommendation":null,"questions":[],
           "reason":"Waiting for your answers.","waiting":{"id":"ag1","name":"Everest"},"nextStep":"Everest sets up the register.","severity":"medium","activityAt":"\(DemoExtra.ago(2_400))",
           "actions":[],"atDesk":null,
           "items":[{"id":"att483","companyId":"c1","sourceKind":"issue_thread_interaction",
             "subject":{"kind":"interaction","id":"int483","metadata":{"kind":"ask_user_questions","issueId":"i483"}},
             "relatedIssue":{"id":"i483"},"whyNow":"w","severity":"medium","activityAt":"\(DemoExtra.ago(2_400))"}]}
        ]}
        """
    }

    private static let why = "1. Problem now: ideas and bugs live in Notion, chat, TestFlight notes and GitHub, so some get lost and nobody sees the whole list. 2. Change: one register in GSAM. Everest files every idea and bug there, notes where it came from, and you set the priority. 3. Cost and risk: about two hours to set up. Low risk: nothing is deleted, and the old lists stay readable. 4. Yes or no: yes gives one place to look and a ten-minute weekly triage; no keeps things spread out and you keep chasing them. 5. My recommendation: yes."

    private static var interactions: String {
        """
        [{"id":"int483","kind":"ask_user_questions","status":"pending","payload":{"questions":[
          {"id":"q1","prompt":"Should every idea and bug go into one improvement register, where you set the priority?","helpText":"\(why)","selectionMode":"single","required":true,"allowOther":true,"options":[
            {"id":"yes","label":"Yes, set up the register","description":"Everest moves the open items across this week."},
            {"id":"no","label":"No, keep things as they are"},
            {"id":"later","label":"Not yet, ask me next month"},
            {"id":"decide","label":"You decide, Everest","description":"Everest takes its recommendation."}]},
          {"id":"q2","prompt":"Where should Everest collect ideas and bugs from?","helpText":"Pick every place you want watched. Everest checks each one daily.","selectionMode":"multi","required":true,"allowOther":true,"options":[
            {"id":"testflight","label":"TestFlight feedback"},{"id":"chat","label":"GSAM chat"},{"id":"notion","label":"Notion website tickets"},{"id":"github","label":"GitHub issues"}]},
          {"id":"q3","prompt":"How often do you want to set priorities?","selectionMode":"single","required":true,"allowOther":false,"options":[
            {"id":"weekly","label":"Every Monday"},{"id":"fortnight","label":"Every other Monday"},{"id":"asneeded","label":"Only when ten items are waiting"}]},
          {"id":"q4","prompt":"Who else may add items?","selectionMode":"multi","required":false,"allowOther":true,"options":[
            {"id":"agents","label":"All agents"},{"id":"testers","label":"TestFlight testers"},{"id":"clients","label":"Clients, through the portal"}]},
          {"id":"q5","prompt":"What should happen to items nobody picks for three months?","selectionMode":"single","required":false,"allowOther":true,"options":[
            {"id":"archive","label":"Archive them"},{"id":"ask","label":"Ask me about each one"},{"id":"keep","label":"Keep them open"}]},
          {"id":"q6","prompt":"Anything else Everest should know before it starts?","selectionMode":"single","required":false,"allowOther":true,"options":[]}
        ]}}]
        """
    }
}
#endif
