#if DEBUG
import SwiftUI

/// `-GSAMDemo chatactions`: Everest's chat with its decisions in the thread
/// (an approval with a picture, a question, one already decided) and link
/// cards for a task, a deliverable and notification settings. A standalone
/// host laid out the way ChatView places the cards; the demo server only.
enum DemoChatActions {
    /// The demo server's answers for this demo; nil means "not mine".
    static func response(path: String, method: String) -> Data? {
        switch (method, path) {
        case ("GET", "/api/companies/c1/decisions-feed"): Data(feed.utf8)
        default: nil
        }
    }

    static let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")
    static let everest = Conversation(
        id: "agent:ag1", kind: .agent, company: company, name: "Everest", agentId: "ag1", issueId: "chat1",
        lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
    )

    private static func ago(_ seconds: TimeInterval) -> Date { Date().addingTimeInterval(-seconds) }

    static var messages: [ChatModel.Message] {
        [
            .init(id: "m0", body: "Good morning John. The SSL certificates renew tonight and need your yes.", createdAt: ago(7_200), fromMe: false, author: "Everest"),
            .init(id: "m1", body: "The new home screen is ready, on top of GRE-4101. Here is how it looks on a phone.", createdAt: ago(3_300), fromMe: false, author: "Everest"),
            .init(id: "m2", body: "Looks sharp. Anything else before the launch?", createdAt: ago(1_500), fromMe: true, author: nil),
            .init(
                id: "m3",
                body: "One question on the launch day. The release is GRE-4210 and the [launch post draft](/GRE/issues/GRE-4210#work-product-wp1) is ready to read. Turn on [ship alerts](gsam://settings/notifications) to hear when it goes live.",
                createdAt: ago(900), fromMe: false, author: "Everest"
            ),
        ]
    }

    private static func card(_ id: String, kind: String, title: String, decision: String, severity: String, waited: TimeInterval,
                             actions: String, items: String = "[]") -> String {
        """
        {"id":"\(id)","kind":"\(kind)","task":{"kind":"issue","id":"i-\(id)","title":"\(title)","identifier":"GRE-4210","status":"in_review","href":"/GRE/issues/GRE-4210"},
         "title":"\(title)","decision":"\(decision)","why":{"text":"The launch waits on it.","waitingSince":"\(ago(waited).formatted(.iso8601))"},
         "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. It passed every check.","actionId":null},
         "questions":[],"reason":"r","waiting":{"id":"ag1","name":"Everest"},"nextStep":"Everest carries on.","severity":"\(severity)",
         "activityAt":"\(ago(waited).formatted(.iso8601))","actions":\(actions),"atDesk":null,"items":\(items)}
        """
    }

    private static let approve = #"{"id":"approve","label":"Approve","description":"Everest ships it.","recommended":true,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/approvals/ap1/approve","body":{}}],"href":null,"input":null}"#
    private static let reject = #"{"id":"reject","label":"Decline","description":"Everest stops and reads your reason.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/approvals/ap1/reject","body":{}}],"href":null,"input":{"field":"decisionNote","type":"text","label":"Why not?","required":true,"options":null}}"#
    private static let notNow = #"{"id":"not_now","label":"Not now","description":"Hide it for a day.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/i1/snooze","body":{}}],"href":null,"input":null}"#

    private static var approval: String {
        card("home", kind: "approval", title: "Ship the new home screen", decision: "Approve the redesign so Everest can ship it with the release.",
             severity: "high", waited: 3_000, actions: "[\(approve),\(reject),\(notNow)]",
             items: #"[{"sourceKind":"approval","subject":{"id":"ap1","metadata":null},"relatedIssue":null,"detail":{"kind":"approval","approvalType":"ship","summaryExcerpt":null,"images":[{"assetId":"home1","alt":"New home screen"}]}}]"#)
    }

    private static var question: String {
        card("day", kind: "question", title: "Pick the launch day", decision: "Everest asks which day the launch post goes out.",
             severity: "medium", waited: 600, actions: "[\(notNow)]",
             items: #"[{"sourceKind":"issue_thread_interaction","subject":{"id":"int1","metadata":{"kind":"ask_user_questions","issueId":"chat1"}},"relatedIssue":{"id":"chat1"}}]"#)
    }

    private static var feed: String {
        #"{"count":2,"assignableAgents":[{"id":"ag1","name":"Everest"}],"cards":[\#(approval),\#(question)]}"#
    }

    static var decided: CompanyDecision? {
        let json = card("ssl", kind: "approval", title: "Renew the SSL certificates", decision: "Renew them tonight.",
                        severity: "low", waited: 7_000, actions: "[\(approve)]")
        guard let card = try? GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8)) else { return nil }
        return CompanyDecision(company: company, card: card, agents: [])
    }

    /// Waits for the demo sign-in, then shows the chat.
    struct Host: View {
        let store: SessionStore

        var body: some View {
            Group {
                if case let .signedIn(session) = store.state {
                    Thread(session: session)
                } else {
                    ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(GS.background)
                }
            }
            .task { await store.restore() }
        }
    }

    /// The thread as ChatView lays it out once the integration lines go in.
    private struct Thread: View {
        let session: Session
        @State private var actions: ChatActionsModel?
        @State private var link: AppLink?
        @State private var width: CGFloat = 0

        var body: some View {
            NavigationStack {
                ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 2) {
                        let messages = DemoChatActions.messages
                        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                            let previous = index > 0 ? messages[index - 1] : nil
                            ForEach(actions?.cards(after: previous?.createdAt ?? .distantPast, before: message.createdAt) ?? []) { decision in
                                if let actions { ChatDecisionCardView(decision: decision, model: actions) }
                            }
                            let startsRun = ChatRun.starts(message, after: previous)
                            MessageBubble(message: message, showsAuthor: !message.fromMe && startsRun, startsRun: startsRun,
                                          endsRun: ChatRun.ends(message, before: index + 1 < messages.count ? messages[index + 1] : nil),
                                          maxWidth: ChatLayout.bubbleMaxWidth(in: width), issuePrefixes: ["GRE"], onRetry: {})
                                .padding(.top, ChatLayout.gapAbove(startsRun: startsRun, startsDay: false))
                            ForEach(ChatLinkCards.cards(for: message, server: session.client.baseURL, prefixes: ["GRE"])) { chatLink in
                                ChatLinkCardView(link: chatLink) { link = chatLink.target }
                                    .frame(maxWidth: ChatLayout.bubbleMaxWidth(in: width), alignment: .leading)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.top, 4)
                            }
                        }
                        ForEach(actions?.cards(after: messages.last?.createdAt ?? .distantPast, before: .distantFuture) ?? []) { decision in
                            if let actions { ChatDecisionCardView(decision: decision, model: actions) }
                        }
                        Color.clear.frame(height: 1).id("end")
                    }
                    .padding(.horizontal, 12)
                    .padding(.bottom, 8)
                }
                // Lands on the newest, as the chat opens (after the cards load).
                .task(id: actions?.shown.count) {
                    try? await Task.sleep(for: .milliseconds(600))
                    proxy.scrollTo("end", anchor: .bottom)
                }
                // The same centred column as the chat on iPad.
                .gsReadableWidth(ChatLayout.columnWidth)
                }
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
                .background(GS.background)
                .navigationTitle("Everest")
                .navigationBarTitleDisplayMode(.inline)
                .chatActions(actions) { link = $0 }
                .appLink($link, session: session, onSessionEnded: {})
                .task {
                    let model = ChatActionsModel(session: session, conversation: DemoChatActions.everest)
                    if let decided = DemoChatActions.decided { model.demoDecided(decided, verb: "approved", at: Date().addingTimeInterval(-6_900)) }
                    actions = model
                    await model.run()
                }
            }
            .environment(\.gsamClient, session.client)
        }
    }
}
#endif
