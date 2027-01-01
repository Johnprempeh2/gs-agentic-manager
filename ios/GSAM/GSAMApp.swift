import SwiftUI

@main
struct GSAMApp: App {
    @State private var store: SessionStore
    private let startTab: HomeView.Tab
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    init() {
        GS.applyAppearance()
        DecisionAlerts.register()
        ExportFile.sweep()
        GSTips.start()
        #if DEBUG
        if let demo = DemoMode.fromLaunchArguments() {
            _store = State(initialValue: demo.makeStore())
            startTab = demo.tab
            return
        }
        #endif
        _store = State(initialValue: SessionStore(cache: .shared, outbox: .shared))
        startTab = .today
    }

    private var isSignedIn: Bool { if case .signedIn = store.state { true } else { false } }

    var body: some Scene {
        WindowGroup {
            Group {
                #if DEBUG
                if DemoMode.fromLaunchArguments()?.screen == .share {
                    DemoMode.shareSheet
                } else if DemoMode.fromLaunchArguments()?.screen == .htmlviewer {
                    HTMLFileViewer(page: DemoFiles.htmlPage)
                } else if DemoMode.fromLaunchArguments()?.screen == .chatactions {
                    DemoChatActions.Host(store: store)
                } else if let screen = DemoMode.fromLaunchArguments()?.screen, DemoProjects.isMine(screen) {
                    DemoProjects.Host(store: store, screen: screen)
                } else {
                    RootView(store: store, startTab: startTab)
                        .modifier(DemoQuestions.Presenter(store: store))
                        .overlay {
                            if DemoMode.showsCall { VoiceCallView(engine: .demo(), name: "Everest", avatarPath: nil) }
                        }
                }
                #else
                RootView(store: store, startTab: startTab)
                #endif
            }
                #if DEBUG
                .task { DemoMode.turnsLandscapeIfAsked() }
                #endif
                .gsTheme()
                // The lock and the app switcher cover, in a window above every sheet.
                .appLock()
        }
        .commands { KeyboardCommands(isSignedIn: isSignedIn) }
    }
}

struct RootView: View {
    let store: SessionStore
    let startTab: HomeView.Tab
    @AppStorage(Tour.seenKey) private var tourSeen = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        Group {
            switch store.state {
            case .restoring:
                VStack(spacing: 16) {
                    GreatstoneMark(height: 48)
                    ProgressView()
                    Text("Signing in")
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(GS.background)
            case .signedOut, .waitingForApproval:
                SignInView(store: store)
            case let .signedIn(session):
                // Above Home, not over it, so each screen's bar sits below the banner.
                VStack(spacing: 0) {
                    if session.isSample { SampleBar { Task { await store.signOut() } }.environment(\.gsamClient, session.client) } else { OfflineBanner() }
                    HomeView(store: store, session: session, tab: startTab)
                        .askAboutHost(session: session, onSessionEnded: { store.sessionEnded() })
                }
                    .id(session.homeID)
                    .task(id: session.account.userId) { if !session.isSample { await RemotePush.start() } }
                    .task { GSTips.visited() }
                    .flushesOutbox(client: session.client)
                    // After an offline start, check the sign-in once the server answers.
                    .onChange(of: OfflineStatus.shared.updatedAt == nil) { _, online in
                        if online { Task { await store.revalidate() } }
                    }
                    .onChange(of: phase) { _, new in
                        if new == .active { Task { await store.revalidate() } }
                        // Keeps the Live Activity, widgets and badge current once the app is closed.
                        if new == .background, !session.isSample {
                            BackgroundRefresh.schedule()
                            // The morning and evening teasers, from the latest saved counts.
                            Task { await DailyRhythm.reschedule() }
                        }
                    }
                    .fullScreenCover(isPresented: Binding(get: { !tourSeen && !session.isSample }, set: { if !$0 { tourSeen = true } })) {
                        TourView { tourSeen = true }
                    }
            case let .unreachable(message):
                ContentUnavailableView {
                    Label("Cannot reach GSAM", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Try again") { Task { await store.restore() } }
                        .buttonStyle(GSPrimaryButtonStyle())
                    Button("Sign out", role: .destructive) { Task { await store.signOut() } }
                }
            }
        }
        .gsMotionState()
        // Shake (or Settings) for "Report a problem"; only while signed in.
        .reportsProblems(store: store)
        .task { await store.restore() }
        // gsam://decisions, gsam://agent/<id>, gsam://briefing… from widgets, controls and Shortcuts.
        .onOpenURL { QuickActionSceneDelegate.open($0) }
    }
}
