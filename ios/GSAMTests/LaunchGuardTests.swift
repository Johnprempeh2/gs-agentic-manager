import Foundation
import SwiftUI
import Testing
import UIKit
@testable import GSAM

/// SwiftUI calls a view's init on every redraw of the view above it, and
/// `State(initialValue:)` builds a new model each time. So an init (or a
/// model's init) that writes settings or calls the server runs again and
/// again; a settings write redraws every @AppStorage view, which calls the
/// init again: the "Signing in" hang of builds 79 to 85.
@MainActor
@Suite struct LaunchGuardTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")]
        )
    }

    /// Runs `build` 5 times, as redraws would, and answers how many settings
    /// writes `.standard` posted on the main thread while it ran. Writes from
    /// tests running on other threads at the same time are not counted.
    func settingsWrites(_ build: () -> Void) -> Int {
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: UserDefaults.standard, queue: nil) { _ in
            if Thread.isMainThread { writes += 1 }
        }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 5 { build() }
        return writes
    }

    /// Anything an init started has had time to reach the transport.
    func requestsAfterInits() async -> Int {
        // Deliberate fixed pause: checks that nothing is sent, so there is no condition to wait for.
        try? await Task.sleep(for: .milliseconds(300))
        return transport.sent.count
    }

    @Test func buildingHomeWritesNothingAndCallsNoOne() async {
        let session = session
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "board-token"), transport: transport, defaults: .fresh)
        let writes = settingsWrites {
            for tab in HomeView.Tab.allCases { _ = HomeView(store: store, session: session, tab: tab) }
            _ = EmptyView().askAboutHost(session: session, onSessionEnded: {})
        }
        #expect(writes == 0)
        #expect(await requestsAfterInits() == 0)
    }

    /// Project deliverables and Desk's Deliverables: their models and screens.
    @Test func buildingTheDeliverablesModelsWritesNothingAndCallsNoOne() async throws {
        let session = session
        let project = try GSAMClient.decoder.decode(WSProject.self, from: Data(#"{"id":"pr1","name":"Innovation Day"}"#.utf8))
        let link = WSLink(company: session.companies[0], item: project)
        let writes = settingsWrites {
            _ = DeliverablesFeed(session: session, projectId: "pr1")
            _ = DeskModel(session: session)
            _ = ProjectModel(link: link, session: session, onSessionEnded: {})
            _ = ProjectView(link: link, session: session, onSessionEnded: {})
            _ = ProjectDeliverablesView(project: link, session: session, onSessionEnded: {})
        }
        #expect(writes == 0)
        #expect(await requestsAfterInits() == 0)
    }

    @Test func buildingTheConnectorSetupWritesNothingAndCallsNoOne() async {
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)
        let method = ConnectorCatalog.Method(key: "k", auth: "oauth", ownershipModes: ["customer"])
        let app = ConnectorCatalog.App(slug: "gmail", name: "Gmail", methods: [method]), connector = Connector(id: "a", name: "Gmail")
        let writes = settingsWrites {
            _ = ConnectModel(app: app, method: method, client: client, companyId: "c1", canShare: true)
            _ = AIConnectModel(app: app, method: method, existing: nil, client: client, companyId: "c1", canShare: true)
            _ = ProviderSignIn(connector: connector, client: client, companyId: "c1")
            _ = ConnectorPermissionsView(connector: connector, client: client, companyId: "c1")
            _ = AgentAccessView(client: client, companyId: "c1")
        }
        #expect(writes == 0)
        #expect(await requestsAfterInits() == 0)
    }

    @Test func buildingEachTabWritesNothingAndCallsNoOne() async {
        let session = session
        let decisions = DecisionsModel(session: session)
        let agents = AgentsModel(session: session)
        let tasks = TasksModel(session: session)
        let messages = ConversationsModel(session: session)
        let blocked = BlockedModel(session: session)
        let inbox = InboxModel(session: session)
        let writes = settingsWrites {
            _ = TodayView(decisions: decisions, agents: agents, tasks: tasks, messages: messages, blocked: blocked, inbox: inbox,
                          session: session, onSessionEnded: {}, go: { _ in })
            _ = MeetingsCard(session: session, agents: agents)
            _ = ProjectsHome(segment: .constant(.projects), tasksSection: .constant(.tasks), tasksToken: 0, tasks: tasks, inbox: inbox,
                             session: session, onSessionEnded: {})
            _ = ProjectsListView(session: session, open: { _ in })
            _ = CalendarTab(session: session, agents: agents)
            _ = MessagesView(model: messages, session: session, onSessionEnded: {})
            _ = DecisionsView(model: decisions, session: session, tasks: tasks)
        }
        #expect(writes == 0)
        #expect(await requestsAfterInits() == 0)
    }

    /// The Ask sheet starts with a draft. Setting it through the model's
    /// setter sent "typing" to the server from the sheet's init, so once
    /// per redraw while the sheet was open.
    @Test func buildingAChatWithADraftCallsNoOne() async {
        let session = session
        let everest = Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:]
        )
        let writes = settingsWrites {
            _ = AskLeadSheet(conversation: everest, session: session, onSessionEnded: {}, draft: "Draft the deck", focused: true)
            _ = ChatView(model: ChatModel(conversation: everest, session: session))
        }
        #expect(writes == 0)
        #expect(await requestsAfterInits() == 0)
        #expect(ChatModel(conversation: everest, session: session, draft: "Draft the deck").draft == "Draft the deck")
    }

    /// Each Decisions load marks the cards seen; the same cards again write nothing.
    @Test func markingTheSameCardsSeenWritesOnce() {
        let defaults = UserDefaults.fresh
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { DecisionAlerts.markSeen(["d1", "d2"], defaults: defaults) }
        #expect(writes == 1)
        DecisionAlerts.markSeen(["d3"], defaults: defaults)
        #expect(writes == 2)
        #expect(Set(defaults.stringArray(forKey: DecisionAlerts.seenKey) ?? []) == ["d1", "d2", "d3"])
    }

    @Test func makingTheAppLockAgainWritesNothing() {
        let defaults = UserDefaults.fresh
        defaults.set(AppLock.Delay.fiveMinutes.rawValue, forKey: AppLock.delayKey)
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { _ = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: DemoAuthenticator()), method: .faceID) }
        #expect(writes == 0)
        let lock = AppLock(defaults: defaults, gate: SensitiveGate(authenticator: DemoAuthenticator()), method: .faceID)
        lock.delay = .immediately
        #expect(writes == 1)
    }
}

/// The launch smoke test: the real RootView, signed in to the demo server,
/// in a window. Home's body must settle once the loads are in, not keep
/// redrawing. In the serialized perf suite so no other hosted Home counts.
extension PerfHarnessTests {
    /// A real loop starves the main thread, so this then hangs rather than
    /// fails; the time limit names it. The waits below have no deadline of
    /// their own: a CI simulator stalled every test for about 35 s (run
    /// 50648299387), longer than the old 15 s wait for sign-in.
    @Test(.timeLimit(.minutes(5))) func launchSettles() async throws {
        let defaults = UserDefaults.fresh
        defaults.set(Fixtures.baseURL.absoluteString, forKey: SessionStore.serverAddressKey)
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "demo"), transport: DemoTransport(screen: .today), defaults: defaults)
        let scene = try await windowScene()
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UIHostingController(rootView: RootView(store: store, startTab: .today))
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }

        while true {
            if case .signedIn = store.state { break }
            try await Task.sleep(for: .milliseconds(50))
        }
        while LaunchProbe.homeBodies == 0 {
            try await Task.sleep(for: .milliseconds(50))
        }
        // About 2 s of run loop for the loads to land and layout to finish.
        // A stalled runner draws less, not more, so the redraw counts below
        // only fail on a real loop.
        try await Task.sleep(for: .seconds(2))
        let settled = LaunchProbe.homeBodies
        let today = LaunchProbe.todayBodies
        try await Task.sleep(for: .seconds(1.5))
        // Alone this is 0. In the full run other tests poke shared state Home
        // watches (settings, NotificationRouter): 14 to 20 redraws with 1,215
        // tests. The hang was hundreds a second.
        print("launchSettles: home \(LaunchProbe.homeBodies - settled), today \(LaunchProbe.todayBodies - today) more bodies in 1.5 s")
        #expect(settled > 0, "Home never drew")
        #expect(LaunchProbe.homeBodies - settled < 60, "Home kept redrawing: \(LaunchProbe.homeBodies - settled) bodies in 1.5 s")
        #expect(LaunchProbe.todayBodies - today < 60, "Today kept redrawing: \(LaunchProbe.todayBodies - today) bodies in 1.5 s")
    }
}
