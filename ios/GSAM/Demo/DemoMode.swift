#if DEBUG
import Foundation
import UIKit
import UserNotifications

/// Sample data for simulator screenshots, with no server. Debug builds only.
/// Launch with `-GSAMDemo <screen>`: signIn, messages, chat, decisions, tasks, newTask, agents, orgChart, team, blocked, briefing, empty or error.
/// `team` opens Team live; add `-GSAMTeamSelect ag2` to open an agent's card.
/// `offline` is Today with no server, from what an earlier demo run saved.
/// `share` is the share extension's "Send to GSAM" sheet, with a shared link.
/// `tour` is the first-run tour over Today; `tourLast` opens on its last card.
/// `call` is a voice call with Everest, mid-answer.
/// `agentProfile` opens Everest's profile with a rich week.
/// `watch` opens Everest's profile, then "Watch it work" on a scripted live run.
/// `watchlive` is the same on the current runtime (acpx engine), whose steps come from the run's log.
/// `week` plays the "Your week" recap with a busy week; add `-GSAMWeekCard 2` to start on a card.
/// `chat` opens Everest's chat; add `-GSAMDraft "text"` to start with it typed.
/// `chatqueued` opens Mica's chat with John's message queued for 2 min and "Ask Everest instead"; `chatstarting` has its run starting.
/// `chatsteer` opens Everest's chat while it drafts a deck; John's second message is answered with the current reply.
/// `outbox` opens Everest's chat with one message waiting to send and one GSAM refused.
/// `board` opens Tasks as a board, with a fuller set of tasks.
/// `review` opens Mica's Markdown brief on the review screen, with Approve and Request changes.
/// `reviewshots` opens a review with no file handed over but 8 screenshots (GRE-9253, build 86).
/// `search` opens Search with "deck" typed; `searchEmpty` opens it empty, with recent searches.
/// `timeline` opens Projects as a timeline, with a fuller set of projects.
/// `meetings` is Today with a sample calendar on the Next meetings card.
/// `catchup` opens Everest's chat with 18 unread, summarised by the fake summariser.
/// `smartReplies` opens Everest's chat with replies written by the fake summariser.
/// `explain` opens Needs you with the release card explained by the fake summariser.
/// `feedback` is Today with "Report a problem" open over it, as after a shake, an app problem typed.
/// `report` opens it on the type picker; `reportagent` on Agent behaviour about Mica;
/// `reportcustomer` on an app problem from a customer's company, bound for Greatstone by email.
/// `whatsnew` is Today with "What's new in GSAM" open, as after an update from build 39.
/// `desk` opens Desk with project chips over the decisions (Innovation Day pinned); `deskdeliverables` opens its Deliverables;
/// `deskunlinked` opens them on Not in a project with Add to project open.
/// Add `-GSAM.desk.project.c1 pr1` to open it filtered to Innovation Day.
/// `triage` opens Desk's decisions one at a time on Mica's question card; `answer` also opens its answers.
/// `answerlist` opens the same way on a card with a confirmation and suggested tasks: Answer shows the checklist.
/// `newmessage` is Messages with New message open: people, a new group, and agents.
/// `taskdetail` opens the release task with its deliverables; `taskedit` also opens Edit task.
/// `projectslist`, `project` and `taskmap` are Projects: the list, Innovation Day, and its task map on what holds it up (a standalone host).
/// `projectdeliverables` scrolls Innovation Day to its Deliverables; `projectdeliverablesall` opens their See all list.
/// `taskmapwide` is the task map of a project with 25 top tasks, one with 30 sub-tasks.
/// `focusproject` is Innovation Day led by three focus sessions (add `-GSAMFocusNew "…"` to type in New session, `-GSAMFocusBackground` to open the background tasks);
/// `focussession` opens the opening-deck session with its thread, three tasks and two deliverables (`-GSAMWorkDone YES`: all three done).
/// Add `-GSAMTodayClear YES` to Today (or `focustoday`) for no decisions: its hero is then the briefing (or the running session).
/// `calendar` opens the Calendar tab on sample calendars (work, personal, Google) and GSAM due dates; no EventKit.
/// Add `-GSAMCalendarMode day|threeDay|week|month|list` for the view, `-GSAMCalendarSheet` for the Calendars sheet,
/// `-GSAMCalendarAgents` to show the agents' work (off otherwise), `-GSAMCalendarHour 9` to open the grid at 9 am.
/// `chatactions` is Everest's chat with decisions and link cards in the thread (a standalone host).
/// `htmlviewer` opens the demo HTML deliverable in the safe HTML viewer.
/// `settings` opens Settings over Today; `connectors` opens its Connectors, `connectorDetail` Gmail's page, `connectorCatalog` Add a connector, `connectGoogle`, `connectFields` and `connectKey` one app's setup (`-GSAMConnectApp <slug>` for any other), `connectDraft` an unfinished one, `connectPermissions` agents and actions, `connectAccess` every agent's access, `connectBot` a chat bot, `connectBotSetup` one being set up (`-GSAMBotApp telegram|discord|slack|microsoft-teams|github|imessage-photon`, `-GSAMBotStep connect|blocked|attention|verify|install|repositories|check|test`), `updatelog` the Update log.
/// Add `-GSAMSettingsPage <row id>` to `settings` for any page by its catalog id (`members`, `hire`), or `member`, `agentSetup`, `agentInstructions`, `agentFile`, `skill`, `twoStep`, `twoStepOff`.
/// `-GSAMDemoRole viewer` shows those pages read-only; `-GSAMDemoConflict YES` has a file change on the server while it is open.
/// `notifications` opens Settings on Notifications.
/// `applock` is the lock screen over Today with Settings open; `applocksettings` is Settings › Sign-in and devices with the lock on.
/// Both use a fake authenticator: demo mode never calls LocalAuthentication.
/// `newProject` opens Workspace Projects with its New project sheet; `deal` opens the Lumen Events deal on the New business board.
/// `intelligence` is the Intelligence feed (see `DemoIntelligence`); `-GSAMNew YES` with `signIn` opens "New to GSAM?".
/// `newcompany` is a customer's brand-new company with "Get started" at 1 of 4; `newcompanydone` has all four done.
/// Add `-GSAMTab projects|messages|needsYou|calendar` to open on another tab.
struct DemoMode {
    static var botApp: String { UserDefaults.standard.string(forKey: "GSAMBotApp") ?? "telegram" }
    static var botStep: String { UserDefaults.standard.string(forKey: "GSAMBotStep") ?? "test" }
    static var botAppName: String { ["microsoft-teams": "Microsoft Teams", "github": "GitHub", "imessage-photon": "iMessage Photon"][botApp] ?? botApp.capitalized }

    enum Screen: String {
        case signIn, whatsnew, today, inbox, clients, pipelines, projects, goals, deliverables, intelligence, quickStarts, messages, chat, decisions, tasks, board, newTask, agents, orgChart, team, blocked, empty, error, offline, briefing, tour, tourLast, call, share, agentProfile, week, search, searchEmpty, outbox, review, reviewshots, timeline, meetings, catchup, smartReplies, explain, watch, watchlive, feedback, triage, answer, answerlist, chatactions, newmessage, taskdetail, taskedit, htmlviewer, report, reportagent, reportcustomer, projectslist, project, projectdeliverables, projectdeliverablesall, taskmap, taskmapwide, calendar, settings, connectors, connectorDetail, connectorCatalog, connectGoogle, connectFields, connectKey, connectDraft, connectPermissions, connectAccess, connectBot, connectBotSetup, updatelog, notifications, newProject, deal, applock, applocksettings, newcompany, newcompanydone, chatqueued, chatstarting, chatsteer, chatfind, chatfindolder, desk, deskdeliverables, deskunlinked, focusproject, focussession, focustoday, focusnew, voicelong
    }

    /// The chat screen opens the first conversation once Messages loads.
    nonisolated(unsafe) static var opensFirstChat = false
    /// `-GSAMStuck YES`: Ridge stopped on a problem, until it is tried again or marked as sorted.
    nonisolated(unsafe) static var stuck = UserDefaults.standard.bool(forKey: "GSAMStuck")
    /// Messages opens this agent's chat once it loads.
    nonisolated(unsafe) static var opensAgentChat: String?
    /// Messages opens New message, with people as well as agents.
    nonisolated(unsafe) static var opensNewMessage = false
    /// Connectors opens this app's setup, or its named page.
    nonisolated(unsafe) static var opensConnect: String?
    /// Workspace screens open from Today.
    nonisolated(unsafe) static var opensWorkspace: WorkspaceDestination?
    nonisolated(unsafe) static var opensBlocked = false
    /// Today opens Agents as the org chart, with a bigger team.
    nonisolated(unsafe) static var opensOrgChart = false
    /// Today opens Agents as the list.
    nonisolated(unsafe) static var opensAgents = false
    /// Today opens Team live with the bigger team, several of them working.
    nonisolated(unsafe) static var opensTeamLive = false
    /// Team live's sample data: the bigger team and what they are on.
    nonisolated(unsafe) static var teamDemo = false
    /// The agent whose card Team live opens with.
    nonisolated(unsafe) static var teamSelection: String?
    /// The crew Team live zooms to after opening (`-GSAMTeamCrew build`).
    nonisolated(unsafe) static var teamCrew: String?
    /// The chat shows Everest typing and "Seen" under John's message.
    nonisolated(unsafe) static var showsChatPresence = false
    /// The chat opens with this typed in the composer (`-GSAMDraft "…"`), once.
    nonisolated(unsafe) static var chatDraft: String?
    /// The chat sends this once its agent is on a reply (`chatsteer`), once.
    nonisolated(unsafe) static var chatSteerSend: String?
    /// The chat opens with Find showing these words (`chatfind`, `chatfindolder`).
    nonisolated(unsafe) static var chatFind: String?
    /// Tasks opens the New task sheet.
    nonisolated(unsafe) static var opensNewTask = false
    /// Tasks opens this task once it loads; with `opensTaskEdit`, its Edit sheet too.
    nonisolated(unsafe) static var opensTask: String?
    nonisolated(unsafe) static var opensTaskEdit = false
    /// Today starts playing the briefing.
    nonisolated(unsafe) static var playsBriefing = false
    nonisolated(unsafe) static var opensLastTourCard = false
    /// Shows the voice call screen over the app.
    nonisolated(unsafe) static var showsCall = false
    /// Today opens Everest's profile, once.
    nonisolated(unsafe) static var opensAgentProfile = false
    /// The profile's sample data: a team under Everest, its week and runs.
    nonisolated(unsafe) static var profileDemo = false
    /// The profile opens "Watch it work" on its scripted run, once.
    nonisolated(unsafe) static var opensWatch = false
    /// Today opens the "Your week" recap, once, with its sample week.
    nonisolated(unsafe) static var opensWeek = false
    nonisolated(unsafe) static var weekDemo = false
    /// The recap card to start on (`-GSAMWeekCard 2`).
    nonisolated(unsafe) static var weekCard = 0
    /// With `-GSAMWeekCard`, the recap holds still on its card for a screenshot.
    nonisolated(unsafe) static var weekHold = false
    /// Today opens Search with this typed, once.
    nonisolated(unsafe) static var opensSearch: String?
    /// Today opens New focus session with this goal typed in (`focusnew`).
    nonisolated(unsafe) static var opensNewSession: String?
    /// Today opens the review screen on the sample brief, once.
    nonisolated(unsafe) static var opensReview = false
    /// Needs you opens its first review card's review screen, once.
    nonisolated(unsafe) static var opensReviewCard = false
    /// Projects come back as the timeline's fuller sample.
    nonisolated(unsafe) static var timelineDemo = false
    /// Today's meetings card reads a sample calendar.
    nonisolated(unsafe) static var meetingsDemo = false
    /// The Calendar tab reads sample calendars, never EventKit.
    nonisolated(unsafe) static var calendarDemo = false
    /// Catch me up uses the fake summariser, so it shows without Apple Intelligence.
    nonisolated(unsafe) static var catchUpDemo = false
    /// The first decision opens and explains itself.
    nonisolated(unsafe) static var explainDemo = false
    /// Today opens "Report a problem", once, set up as this screen.
    nonisolated(unsafe) static var opensReport: Screen?
    /// Decisions opens one at a time on a question card; with `opensAnswer`, its answers open too.
    nonisolated(unsafe) static var opensTriage = false
    /// Desk opens on Deliverables.
    nonisolated(unsafe) static var opensDeskDeliverables = false
    nonisolated(unsafe) static var opensAnswer = false
    /// Today's account button opens Settings, once, on these pages.
    nonisolated(unsafe) static var opensSettings = false
    nonisolated(unsafe) static var settingsPage: [SettingsRoute]?
    /// The page asked for on the command line, for a page that opens part-way through.
    static var pageId: String? { UserDefaults.standard.string(forKey: "GSAMSettingsPage") }
    /// A Workspace list opens its New sheet, once.
    nonisolated(unsafe) static var opensNewItem = false
    /// Pipelines opens the first board on this deal, once.
    nonisolated(unsafe) static var opensDeal: String?
    /// The alert permission the new-company demos pretend the phone has.
    nonisolated(unsafe) static var firstRunAlerts: UNAuthorizationStatus?
    /// "Get started"'s marks for demo runs, wiped each launch.
    nonisolated(unsafe) static var firstRunDefaults: UserDefaults?

    let screen: Screen

    /// `-GSAMLandscape`: turns the window to landscape, for CI's landscape screenshots.
    @MainActor static func turnsLandscapeIfAsked() {
        guard ProcessInfo.processInfo.arguments.contains("-GSAMLandscape"),
              let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscape)) { _ in }
    }

    static func fromLaunchArguments(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> DemoMode? {
        guard let index = arguments.firstIndex(of: "-GSAMDemo"), arguments.indices.contains(index + 1),
              let screen = Screen(rawValue: arguments[index + 1])
        else { return nil }
        return DemoMode(screen: screen)
    }

    /// Tasks is not a tab: these screens open it over Today. `-GSAMLink gsam://…` opens any screen over the sample, such as a new company's empty Clients.
    var link: DeepLink? {
        if let url = UserDefaults.standard.string(forKey: "GSAMLink").flatMap(URL.init(string:)) { return DeepLink(url: url) }
        return switch screen {
        case .blocked, .tasks, .board, .taskdetail, .taskedit: .tasks
        case .newTask: .newTask
        case .inbox: .inbox
        default: nil
        }
    }

    var tab: HomeView.Tab {
        if let raw = UserDefaults.standard.string(forKey: "GSAMTab"), let tab = HomeView.Tab(rawValue: raw) { return tab }
        return switch screen {
        case .decisions, .explain, .triage, .answer, .answerlist, .desk, .deskdeliverables, .deskunlinked, .reviewshots: .needsYou
        case .calendar: .calendar
        case .blocked, .tasks, .board, .newTask, .inbox, .taskdetail, .taskedit: .today
        case .agents, .orgChart, .team, .agentProfile, .watch, .watchlive, .search, .searchEmpty: .today
        case .settings, .connectors, .connectorDetail, .connectorCatalog, .connectGoogle, .connectFields, .connectKey, .connectDraft, .connectPermissions, .connectAccess, .connectBot, .connectBotSetup, .updatelog, .notifications, .newProject, .deal, .applock, .applocksettings: .today
        case .focustoday, .focusnew: .today
        case .today, .signIn, .newcompany, .newcompanydone, .feedback, .report, .reportagent, .reportcustomer, .whatsnew, .clients, .pipelines, .projects, .goals, .deliverables, .intelligence, .quickStarts, .offline, .briefing, .tour, .tourLast, .call, .week, .review, .timeline, .meetings: .today
        default: .messages
        }
    }

    @MainActor
    func makeStore() -> SessionStore {
        Self.opensFirstChat = screen == .chat || screen == .outbox || screen == .catchup || screen == .smartReplies
        Self.opensNewMessage = screen == .newmessage
        Self.opensAgentChat = DemoReplyStatus.covers(screen) ? "ag2" : DemoChatFind.covers(screen) || DemoChatSteer.covers(screen) || DemoVoiceLong.covers(screen) ? "ag1" : nil
        Self.chatSteerSend = DemoChatSteer.covers(screen) ? DemoChatSteer.followUp : nil
        Self.chatFind = DemoChatFind.term(screen)
        // The lead starts pinned on every demo launch.
        UserDefaults.standard.removeObject(forKey: ChatPins.leadUnpinnedKey)
        Self.catchUpDemo = screen == .catchup || screen == .smartReplies || screen == .chatfind || screen == .explain || screen == .inbox
        Self.explainDemo = screen == .explain
        Self.opensReport = [.feedback, .report, .reportagent, .reportcustomer].contains(screen) ? screen : nil
        Self.opensDeskDeliverables = screen == .deskdeliverables
        DemoDesk.opensAddToProject = screen == .deskunlinked
        // Desk starts on All unless `-GSAM.desk.project.c1` says otherwise.
        UserDefaults.standard.removeObject(forKey: DeskModel.selectionKey("c1"))
        Self.opensTriage = screen == .triage || screen == .answer || screen == .answerlist
        Self.opensAnswer = screen == .answer || screen == .answerlist
        Self.opensSettings = [.settings, .connectors, .connectorDetail, .connectorCatalog, .connectGoogle, .connectFields, .connectKey, .connectDraft, .connectPermissions, .connectAccess, .connectBot, .connectBotSetup, .updatelog, .notifications, .applock, .applocksettings].contains(screen)
        Self.settingsPage = switch screen {
        case .connectors: [.connectors]
        case .connectorDetail: [.connectors, .connector(Connector(id: "cn-gmail", name: "Gmail"))]
        case .connectorCatalog, .connectGoogle, .connectFields, .connectKey: [.connectors, .connectorCatalog]
        case .connectDraft: [.connectors, .connector(Connector(id: "cn-google-drive", name: "Google Drive for the organization", status: "draft"))]
        case .connectPermissions: [.connectors, .connector(Connector(id: "cn-gmail", name: "Gmail"))]
        case .connectAccess: [.connectors]
        case .connectBot: [.connectors, .connector(Connector(id: "cn-bot-1", name: "\(Self.botAppName): Everest", transport: "chat_sdk"))]
        case .connectBotSetup: [.connectors, .connector(Connector(id: "cn-bot-2", name: "\(Self.botAppName): Quartz", transport: "chat_sdk", chatStatus: "verifying"))]
        case .updatelog: [.updateLog]
        case .notifications: [.notifications]
        case .applocksettings: [.security]
        case .settings: switch UserDefaults.standard.string(forKey: "GSAMSettingsPage") {
            case "inbox": [.connectors, .connector(Connector(id: "cn-inbox-1", name: "Email: Everest"))]
            case "newMailbox": [.mailboxes]
            case "member": [.members, .member("m2")]
            case "agentSetup": [.agents, .agentSetup("ag2")]
            case "agentInstructions": [.agentInstructions("ag2")]
            case "agentFile": [.agentFile("ag2", "AGENTS.md", editable: DemoSettingsPages.role == "owner")]
            case "skill": [.skills, .skill("sk1")]
            case "skillVersions": [.skills, .skillVersions("sk1", "Client brief", editable: true)]
            case "agentPermissions": [.agentPermissions("ag2")]
            case "agentTiming": [.agentTiming("ag2")]
            case "agentVariables": [.agentVariables("ag2")]
            case "agentPipelines": [.agentPipelines("ag2")]
            case "instancePerson": [.instancePerson("u2")]
            case "environment": [.environment("en2")]
            case "routine": [.routines, .routine("r1")]
            case "newRoutine": [.routines, .routine(nil)]
            case "plugin": [.plugin("pl1")]
            case "exportPreview": [.exportCompany]
            case "importPreview", "importReplace": [.importCompany]
            case "twoStep": [.password(.turnOnTwoStep)]
            case "twoStepOff": [.password(.turnOffTwoStep)]
            case let id: SettingsView.path(forSection: id)
            }
        default: nil
        }
        Self.opensConnect = switch screen {
        case .connectGoogle: "gmail"
        case .connectFields: "supabase"
        case .connectKey: UserDefaults.standard.string(forKey: "GSAMConnectApp") ?? "stripe"
        case .connectDraft, .connectBotSetup: "draft"
        case .connectPermissions: "permissions"
        case .connectAccess: "access"
        case .settings where UserDefaults.standard.string(forKey: "GSAMSettingsPage") == "newMailbox": "mailbox"
        default: nil
        }
        if screen == .outbox { Self.seedOutbox() }
        Self.opensBlocked = screen == .blocked
        Self.opensOrgChart = screen == .orgChart
        Self.opensAgents = screen == .agents
        Self.opensTeamLive = screen == .team
        Self.teamDemo = screen == .team
        Self.teamSelection = UserDefaults.standard.string(forKey: "GSAMTeamSelect")
        Self.teamCrew = UserDefaults.standard.string(forKey: "GSAMTeamCrew")
        Self.showsChatPresence = screen == .chat
        Self.chatDraft = screen == .chat ? UserDefaults.standard.string(forKey: "GSAMDraft") : nil
        Self.opensNewTask = screen == .newTask
        Self.opensTask = screen == .taskdetail || screen == .taskedit ? "t1" : nil
        Self.opensTaskEdit = screen == .taskedit
        // Board for the board screen; the list everywhere else.
        UserDefaults.standard.set(screen == .board ? "board" : "list", forKey: TasksModel.layoutKey)
        // Main tasks only, unless launched with `-tasks.showsSubtasks YES`.
        UserDefaults.standard.removeObject(forKey: TasksModel.showsSubtasksKey)
        Self.playsBriefing = screen == .briefing
        Self.opensLastTourCard = screen == .tourLast
        Self.showsCall = screen == .call
        Self.opensAgentProfile = [.agentProfile, .watch, .watchlive].contains(screen)
        Self.profileDemo = [.agentProfile, .watch, .watchlive].contains(screen) || Self.stuck
        Self.opensWatch = screen == .watch || screen == .watchlive
        DemoWatch.acpx = screen == .watchlive
        Self.opensWeek = screen == .week
        Self.weekDemo = screen == .week
        Self.weekCard = UserDefaults.standard.integer(forKey: "GSAMWeekCard")
        Self.weekHold = screen == .week && UserDefaults.standard.object(forKey: "GSAMWeekCard") != nil
        Self.opensReview = screen == .review
        Self.opensReviewCard = screen == .reviewshots
        Self.opensSearch = screen == .search ? "deck" : screen == .searchEmpty ? "" : nil
        Self.opensNewSession = screen == .focusnew ? "Line up three sponsors for next year" : nil
        if screen == .search || screen == .searchEmpty {
            RecentSearches().clear()
            ["Mica", "pricing slide", "Northwind", "Innovation Day"].forEach(RecentSearches().add)
        }
        // Only `whatsnew` shows What's new, as after an update from build 39.
        UserDefaults.standard.set(screen == .whatsnew ? 39 : WhatsNew.currentBuild, forKey: WhatsNew.lastSeenKey)
        // Only the tour screens show the tour, so other screenshots stay clean.
        UserDefaults.standard.set(screen != .tour && screen != .tourLast, forKey: Tour.seenKey)
        Self.opensWorkspace = switch screen {
        case .timeline, .newProject: .projects
        case .deal: .pipelines
        default: WorkspaceDestination(rawValue: screen.rawValue)
        }
        Self.opensNewItem = screen == .newProject
        // "Get started" from scratch each launch: not dismissed, not finished.
        Self.firstRunAlerts = screen == .newcompany ? .notDetermined : screen == .newcompanydone ? .authorized : nil
        let firstRunDefaults = UserDefaults(suiteName: "gsam.demo.firstrun") ?? .standard
        firstRunDefaults.removePersistentDomain(forName: "gsam.demo.firstrun")
        // All done: the card was started on an earlier day, before the project.
        if screen == .newcompanydone { firstRunDefaults.set(true, forKey: FirstRunModel.startedKey("c1")) }
        Self.firstRunDefaults = firstRunDefaults
        Self.opensDeal = screen == .deal ? "d2" : nil
        Self.timelineDemo = screen == .timeline
        Self.meetingsDemo = screen == .meetings || screen == .calendar
        Self.calendarDemo = screen == .calendar
        // `-GSAMCalendarMode month` picks the view; week otherwise.
        if screen == .calendar { UserDefaults.standard.set(UserDefaults.standard.string(forKey: "GSAMCalendarMode") ?? CalendarMode.week.rawValue, forKey: CalendarModel.modeKey) }
        UserDefaults.standard.removeObject(forKey: CalendarModel.hiddenKey)
        if screen == .calendar { UserDefaults.standard.set(UserDefaults.standard.bool(forKey: "GSAMCalendarAgents"), forKey: CalendarModel.agentWorkKey) }
        NotificationRouter.shared.pendingLink = link
        if screen == .meetings { UserDefaults.standard.set(true, forKey: MeetingsModel.showKey) }
        // Timeline for the timeline screen; the list everywhere else.
        UserDefaults.standard.set(screen == .timeline ? "timeline" : "list", forKey: WSLayout.projectsKey)
        UserDefaults.standard.set("list", forKey: WSLayout.goalsKey)
        let defaults = UserDefaults(suiteName: "gsam.demo") ?? .standard
        // `-GSAMFirst YES`: a phone that has never signed in.
        defaults.set(UserDefaults.standard.bool(forKey: "GSAMFirst") ? "" : "https://gsam.example.ts.net:3100", forKey: SessionStore.serverAddressKey)
        let cache = ResponseCache(directory: ResponseCache.shared.directory.deletingLastPathComponent().appending(path: "gsam-demo-responses"))
        if screen == .error { cache.clear() }
        return SessionStore(
            tokenStore: InMemoryTokenStore(token: screen == .signIn ? nil : "demo"),
            transport: DemoTransport(screen: screen),
            defaults: defaults,
            cache: cache,
            outbox: Outbox.shared
        )
    }

    /// The app lock for a demo run: its own defaults, a fake authenticator
    /// that says yes, and Face ID named without asking LocalAuthentication.
    /// On only for the app lock screens; `applock` stays locked for its
    /// screenshot (Unlock opens it), `applocksettings` unlocks on launch.
    @MainActor
    func makeAppLock() -> AppLock {
        let suite = "gsam.demo.applock"
        let defaults = UserDefaults(suiteName: suite) ?? .standard
        defaults.removePersistentDomain(forName: suite)
        defaults.set(screen == .applock || screen == .applocksettings, forKey: AppLock.enabledKey)
        return AppLock(defaults: defaults, gate: SensitiveGate(authenticator: DemoAuthenticator()), method: .faceID,
                       promptsOnReturn: screen == .applocksettings)
    }

    /// A demo outbox for Everest's chat: one waiting, one refused.
    @MainActor
    private static func seedOutbox() {
        let outbox = Outbox(directory: Outbox.shared.directory.deletingLastPathComponent().appending(path: "gsam-demo-outbox"))
        outbox.clear()
        let everest = Conversation(
            id: "agent:ag1", kind: .agent, company: Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE"),
            name: "Everest", agentId: "ag1", issueId: "chat1", lastMessageAt: nil, lastMessagePreview: nil,
            lastMessageFromMe: true, unreadCount: 0, muted: false, names: [:]
        )
        try? outbox.add(id: "demo-refused", conversation: everest, body: "Send the deck to Northwind as well.", files: [])
        outbox.markFailed("demo-refused", reason: "GSAM said: This chat was closed. Start a new one to send it.")
        try? outbox.add(id: "demo-waiting", conversation: everest, body: "Great. Ship it tonight after the checks pass.", files: [])
        Outbox.shared = outbox
    }
}

/// Says yes at once. Demo mode's only authenticator: never LocalAuthentication.
struct DemoAuthenticator: DeviceAuthenticator {
    func authenticate(reason: String) async -> DeviceAuthResult { .approved }
}

struct DemoTransport: HTTPTransport {
    let screen: DemoMode.Screen
    private static let firstAsked = Date.now
    /// Empty answers: the `empty` demo, and a new company's.
    private var blank: Bool { screen == .empty || DemoFirstRun.covers(screen) }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let path = request.url?.path() ?? ""
        let body: String
        // `-GSAMSlow 6`: a server that takes that many seconds, to see how screens open.
        let slow = UserDefaults.standard.integer(forKey: "GSAMSlow")
        if slow > 0 { try await Task.sleep(for: .seconds(slow)) }
        // `-GSAMAway 12`: after that many seconds GSAM starts again, which takes it 40.
        let away = UserDefaults.standard.double(forKey: "GSAMAway")
        let first = Self.firstAsked // before the clock is read: `-GSAMAway 0.01` is away from the start
        if away > 0, (away - 0.02 ..< away + 40).contains(-first.timeIntervalSinceNow) {
            return (Data("<html>Bad Gateway</html>".utf8), HTTPURLResponse(url: request.url!, statusCode: 502, httpVersion: nil, headerFields: nil)!)
        }
        // Every page as it is when GSAM cannot be reached; only the account and its company are known.
        if screen == .error, !path.hasSuffix("/cli-auth/me"), !path.hasSuffix("/api/companies") { throw URLError(.cannotConnectToHost) }
        // `-GSAMRefuse timeline`: a server from before that page, to see what a screen says. `-GSAMRefuseStatus 500`: one that fails.
        if let refused = UserDefaults.standard.string(forKey: "GSAMRefuse"), path.hasSuffix("/" + refused) {
            let status = UserDefaults.standard.integer(forKey: "GSAMRefuseStatus")
            return (Data("{}".utf8), HTTPURLResponse(url: request.url!, statusCode: status == 0 ? 404 : status, httpVersion: nil, headerFields: nil)!)
        }
        if path == DemoSettings.companyLogoPath {
            return (DemoSettings.companyLogo, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path == DemoSettings.fernwayLogoPath {
            return (DemoSettings.fernwayLogo, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasSuffix(".png") {
            return (Self.samplePicture, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let answer = DemoSettings.picture(request, path: path) {
            return (answer, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasPrefix("/api/assets/") {
            return (Self.samplePicture, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if request.httpMethod ?? "GET" == "GET", let data = DemoFocus.workItem(path: path) {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if DemoFirstRun.covers(screen), let data = DemoFirstRun.response(screen: screen, path: path, method: request.httpMethod ?? "GET", query: request.url?.query() ?? "", sent: request.httpBody) {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if DemoSettingsPages.refuses(path: path) {
            return (Data("{}".utf8), HTTPURLResponse(url: request.url!, statusCode: 403, httpVersion: nil, headerFields: nil)!)
        }
        // `-GSAMPlan overdue` or `ending`: the plan needs its owner.
        if path == "/api/instance/billing-account", let plan = UserDefaults.standard.string(forKey: "GSAMPlan") {
            let day = Date.now.addingTimeInterval(12 * 86_400).formatted(.iso8601.year().month().day())
            let status = plan == "ending" ? #""state":"cancel_pending","accessEndsOn":"\#(day)""# : #""state":"active","renewsOn":"2027-09-01""#
            let body = #"{"account":{"planName":"Team","currency":"GBP","serviceFeeCents":1200000,"termKind":"annual"},"status":{\#(status)},"invoices":[{"reference":"DEMO-004","periodStart":"2026-11-01","periodEnd":"2026-11-30","amountCents":120000,"currency":"GBP","status":"\#(plan == "overdue" ? "overdue" : "paid")"}]}"#
            return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoSettings.response(path: path, method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let query = request.url?.query(), query.contains("descendantOf=") {
            return (Data(DemoFocus.work(query: query).utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoChatFind.response(screen: screen, path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoChatSteer.response(screen: screen, path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        // A company that has not chosen its topics has no reports.
        if UserDefaults.standard.bool(forKey: "GSAMIntelNew"), path.contains("/intelligence/reports/") {
            return (Data("{}".utf8), HTTPURLResponse(url: request.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!)
        }
        if let (data, status) = DemoVoiceLong.response(screen: screen, path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoReplyStatus.response(screen: screen, path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if DemoDesk.covers(screen), let data = DemoDesk.response(path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if screen == .chatactions, let data = DemoChatActions.response(path: path, method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if DemoFocus.coversToday(screen), let data = DemoFocus.todayResponse(path: path, query: request.url?.query() ?? "") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if DemoProjects.isMine(screen), let data = DemoProjects.response(path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoTaskHub.response(path: path, method: request.httpMethod ?? "GET", body: request.httpBody) {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let file = DemoFiles.content(path: path) {
            return (file, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasPrefix("/api/attachments/img") {
            return (Self.samplePicture, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasPrefix("/api/attachments/"), path.hasSuffix("/content") {
            return (DemoExtra.voiceNoteAudio, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasSuffix("/speech"), let audio = DemoExtra.speech(request.httpBody) {
            return (audio, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "audio/wav", "X-Speech-Truncated": "0"])!)
        }
        if screen == .catchup, let data = DemoCatchUp.response(path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if let data = DemoQuestions.response(path: path, method: request.httpMethod ?? "GET") { return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!) }
        if screen == .review || screen == .reviewshots,
           let data = DemoReview.response(path: path, method: request.httpMethod ?? "GET", shots: screen == .reviewshots) {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if screen == .answerlist, let data = DemoAnswerList.response(path: path, method: request.httpMethod ?? "GET") {
            return (data, HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if screen == .triage || screen == .answer, path.hasSuffix("/interactions") {
            return (Data(Self.questionSet.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
        if path.hasSuffix("/cli-auth/me") {
            body = #"{"user":{"id":"u1","name":"John","email":"john@example.com"},"userId":"u1","companyIds":["c1"]}"#
        } else if path.hasSuffix("/api/companies") {
            // A customer's company, on a server that is not Greatstone's.
            // `-GSAMTwoCompanies YES`: one login, two companies.
            body = screen == .reportcustomer ? #"[{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL"}]"#
                : UserDefaults.standard.bool(forKey: "GSAMTwoCompanies")
                ? #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"},{"id":"c2","name":"Northwind Logistics","issuePrefix":"NWL"}]"#
                : #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"\#(DemoSettings.logoField)}]"#
        } else if path.hasSuffix("/calendar"), screen != .error, screen != .offline {
            body = DemoCalendarTab.gsamJSON(mine: (request.url?.query() ?? "").contains("scope=mine"))
        } else if screen == .error || screen == .offline {
            throw URLError(.cannotConnectToHost)
        } else if screen == .outbox, path.hasSuffix("/comments"), request.httpMethod == "POST" {
            // Tailscale is off for sending: the waiting message stays waiting.
            throw URLError(.cannotConnectToHost)
        } else if DemoMode.stuck, path.hasSuffix("/agents") {
            body = Self.agents.replacingOccurrences(of: #""role":"engineer","status":"idle""#, with: #""role":"engineer","status":"error""#)
        } else if path.hasSuffix("/wakeup") {
            DemoMode.stuck = false
            body = #"{"id":"r10","status":"queued"}"#
        } else if path.hasSuffix("/heartbeat-runs/r7/events") {
            body = "[]"
        } else if path.hasSuffix("/heartbeat-runs/r7") {
            body = #"{"id":"r7","status":"failed","runtimeMode":"native","createdAt":"\#(DemoExtra.ago(9_260))","startedAt":"\#(DemoExtra.ago(9_240))","finishedAt":"\#(DemoExtra.ago(9_000))","errorCode":"provider_quota","error":"You've hit your limit · resets 9pm (Europe/London)","contextSnapshot":{"issueId":"t1"}}"#
        } else if path.hasSuffix("/pause") || path.hasSuffix("/resume") || path.hasSuffix("/clear-error") {
            DemoMode.stuck = false
            let paused = path.hasSuffix("/pause")
            let id = path.split(separator: "/").dropLast().last.map(String.init) ?? ""
            let rows = (try? JSONSerialization.jsonObject(with: Data(Self.agents.utf8)) as? [[String: Any]]) ?? []
            var agent = rows.first { $0["id"] as? String == id } ?? [:]
            agent["status"] = paused ? "paused" : "idle"
            body = (try? JSONSerialization.data(withJSONObject: agent)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        } else if let chats = DemoChats.body(path: path, method: request.httpMethod ?? "GET", empty: blank) {
            body = chats
        } else if let extra = DemoExtra.body(path: path, query: request.url?.query() ?? "", method: request.httpMethod ?? "GET", empty: blank, requestBody: request.httpBody) {
            body = extra
        } else if path.hasSuffix("/agents") {
            // In the chat, Everest is at work, so the header names its task.
            body = screen == .chat || screen == .chatsteer ? Self.agents.replacingOccurrences(of: #""role":"ceo","status":"idle""#, with: #""role":"ceo","status":"running""#) : Self.agents
        } else if path.contains("/chats/"), request.httpMethod == "POST" {
            body = #"{"id":"chat1"}"#
        } else if path.hasSuffix("/chats") {
            body = blank ? "[]" : Self.agentChats
        } else if path.hasSuffix("/team-chats") {
            body = blank ? "[]" : Self.teamChats
        } else if path.hasSuffix("/comments"), request.httpMethod == "POST" {
            // Echo a sent comment (a chat reply or a task's Nudge) back as posted.
            let sent = (try? JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: String]) ?? [:]
            let comment: [String: Any] = [
                // Its own id, as GSAM gives it: the request's id is the app's.
                "id": UUID().uuidString, "issueId": path.split(separator: "/").dropLast().last.map(String.init) ?? "",
                "authorType": "user", "authorAgentId": NSNull(), "authorUserId": "u1",
                "body": sent["body"] ?? "", "createdAt": Date().formatted(.iso8601),
            ]
            body = (try? JSONSerialization.data(withJSONObject: comment)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
        } else if path.hasSuffix("/comments"), request.httpMethod == "GET" {
            let isNewer = request.url?.query()?.contains("after=") ?? false
            body = isNewer ? "[]" : Self.comments
        } else if path.hasSuffix("/issues"), request.httpMethod == "GET" {
            body = blank ? "[]" : screen == .settings && request.url?.query()?.contains("status=done") == true ? DemoWeek.body(path: path, query: "status=done") ?? "[]"
                : screen == .board ? Self.boardTasks(query: request.url?.query() ?? "")
                : screen == .chat ? Self.tasks.replacingOccurrences(of: "[{", with: #"[{"id":"t5","companyId":"c1","identifier":"GRE-4240","title":"Verify the December invoices","description":null,"status":"in_progress","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":"run3","updatedAt":"\#(Self.ago(120))","lastActivityAt":"\#(Self.ago(60))","isUnreadForMe":false},{"#, options: .anchored)
                : Self.tasks
        } else if path.hasPrefix("/api/issues/"), !path.hasSuffix("/comments"), !path.hasSuffix("/read") {
            body = request.httpMethod == "GET" ? Self.taskJSON(path) : "{}"
        } else if path.hasSuffix("/decisions-feed") {
            // `-GSAMTodayClear YES`: nothing to decide, so Today's hero is a running session or the briefing.
            let clear = blank || UserDefaults.standard.bool(forKey: "GSAMTodayClear")
            body = screen == .triage || screen == .answer ? Self.triageDecisions : clear ? #"{"count":0,"assignableAgents":[],"cards":[]}"# : Self.decisions
        } else if path.hasSuffix("/attention") {
            body = blank ? #"{"totalCount":0,"items":[]}"# : Self.attention
        } else if path.hasSuffix("/blocked-work") {
            body = blank
                ? #"{"totalBlocked":0,"oldestWaitingSince":null,"items":[],"truncated":false}"#
                : Self.blocked
        } else {
            body = "{}"
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        return (Data(body.utf8), response)
    }

    /// A made-up phone screen for the picture deliverable.
    private static var samplePicture: Data {
        UIGraphicsImageRenderer(size: CGSize(width: 300, height: 220)).pngData { context in
            let colors = [UIColor(rgb: 0x0E3B2A).cgColor, UIColor(rgb: 0x1B5039).cgColor, UIColor(rgb: 0x9BCB00).cgColor]
            let gradient = CGGradient(colorsSpace: nil, colors: colors as CFArray, locations: [0, 0.6, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 300, y: 220), options: [])
            UIColor.white.withAlphaComponent(0.92).setFill()
            UIBezierPath(roundedRect: CGRect(x: 110, y: 28, width: 80, height: 164), cornerRadius: 14).fill()
            UIColor(rgb: 0xC8FF00).setFill()
            UIBezierPath(roundedRect: CGRect(x: 120, y: 150, width: 60, height: 18), cornerRadius: 9).fill()
            UIColor(rgb: 0x1B5039).withAlphaComponent(0.25).setFill()
            for row in 0..<4 { UIBezierPath(roundedRect: CGRect(x: 120, y: 48 + row * 22, width: 60 - row * 8, height: 10), cornerRadius: 5).fill() }
        }
    }

    private static func ago(_ seconds: TimeInterval) -> String {
        Date().addingTimeInterval(-seconds).formatted(.iso8601)
    }

    private static var attention: String {
        """
        {"totalCount":3,"items":[
          {"id":"a1","companyId":"c1","sourceKind":"approval","severity":"high","activityAt":"\(ago(1_800))",
           "whyNow":"Everest asks you to approve the November release.",
           "subject":{"kind":"approval","id":"ap1","title":"Release v2026.11.6 to live","identifier":null,"status":"pending","href":"/GRE/approvals/ap1"}},
          {"id":"a2","companyId":"c1","sourceKind":"issue_thread_interaction","severity":"medium","activityAt":"\(ago(7_200))",
           "whyNow":"Mica asks which header design to ship.",
           "subject":{"kind":"interaction","id":"i1","title":"Pick the new board header","identifier":"GRE-4101","status":"pending","href":"/GRE/issues/GRE-4101"}},
          {"id":"a3","companyId":"c1","sourceKind":"decision","severity":"low","activityAt":"\(ago(90_000))",
           "whyNow":"Summit wants a yes or no on the weekly cost report.",
           "subject":{"kind":"decision","id":"d1","title":"Send the cost report every Monday","identifier":"GRE-4077","status":"open","href":"/GRE/issues/GRE-4077"}}
        ]}
        """
    }

    /// `-GSAMLongAsk YES`: Mica asks in one long block, as agents often do.
    private static func ask(_ short: String) -> String {
        guard UserDefaults.standard.bool(forKey: "GSAMLongAsk") else { return short }
        return "I tried both headers on the board this week. The emerald one is easier to read in daylight, and the logo stands out more. The charcoal one fits the new dark theme better. Four people looked at them on Tuesday. Two liked each one, so that did not settle it. Which header should I ship? The old header stays until you choose. If you are not sure, I can show emerald to half of the visitors for a week and compare. That takes one more day of work."
    }

    /// Mica's open questions as an agent asks them (`ask_user_questions`), first in the deck.
    private static var triageDecisions: String {
        """
        {"count":1,"assignableAgents":[{"id":"ag2","name":"Mica"}],"cards":[
          {"id":"task:i10","kind":"question","task":{"kind":"issue","id":"i10","title":"Pick the new board header","identifier":"GRE-4101","status":"blocked","href":"/GRE/issues/GRE-4101"},
           "title":"Pick the new board header","decision":"\(ask("Mica has two questions before shipping the redesign."))",
           "why":{"text":"The redesign waits on it.","waitingSince":"\(ago(86_400))"},
           "recommendation":{"by":{"id":"ag2","name":"Mica"},"text":"The emerald header. It reads better in daylight.","actionId":null},
           "questions":[],"reason":"Mica asked a question.","waiting":{"id":"ag2","name":"Mica"},"nextStep":"Mica builds the one you pick.","severity":"high","activityAt":"\(ago(600))",
           "actions":[
             {"id":"open","label":"Answer","description":"Open the question on the task and answer it there.","recommended":false,"disabledReason":null,"type":"link","requests":[],"href":"/GRE/issues/GRE-4101#interaction-int10","input":null},
             {"id":"cancel_task","label":"Cancel task","description":"Stop the work.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"PATCH","path":"/issues/i10","body":{"status":"cancelled"}}],"href":null,"input":null},
             {"id":"not_now","label":"Not now","description":"Hide it for a day.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/i10/snooze","body":{}}],"href":null,"input":null}
           ],"atDesk":null,
           "items":[{"sourceKind":"issue_thread_interaction","subject":{"id":"int10","metadata":{"kind":"ask_user_questions","issueId":"i10"}},"relatedIssue":{"id":"i10"}}]}
        ]}
        """
    }

    private static let questionSet = """
    [{"id":"int10","kind":"ask_user_questions","status":"pending","payload":{"questions":[
      {"id":"q1","prompt":"\(ask("Which header should Mica ship?"))","selectionMode":"single","required":true,"allowOther":false,
       "options":[{"id":"emerald","label":"Emerald","description":"Mica's pick. Reads better in daylight."},{"id":"charcoal","label":"Charcoal"}]},
      {"id":"q2","prompt":"Anything Mica should change?","selectionMode":"single","options":[]}]}}]
    """

    private static var decisions: String {
        """
        {"count":2,"assignableAgents":[{"id":"ag1","name":"Everest"},{"id":"ag2","name":"Mica"},{"id":"ag3","name":"Ridge"}],"cards":[
          {"id":"task:i9","kind":"approval","task":{"kind":"issue","id":"i9","title":"Release v2026.12.2 to live","identifier":"GRE-4210","status":"in_review","href":"/GRE/issues/GRE-4210"},
           "title":"Release v2026.12.2 to live","decision":"Approve the December release so Everest can ship it tonight.",
           "why":{"text":"It holds up GRE-4211 Tell clients about the new dashboard.","waitingSince":"\(ago(5_400))"},
           "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. All 412 checks passed on staging.","actionId":"approve"},
           "questions":[],"reason":"Waiting for board approval.","waiting":{"id":"ag1","name":"Everest"},
           "nextStep":"Everest ships it at 8 PM and posts the notes.","severity":"high","activityAt":"\(ago(1_800))",
           "items":[{"sourceKind":"approval","subject":{"id":"ap9","metadata":null},"relatedIssue":null,"detail":{"kind":"approval","lastUpdate":null,"workProduct":null,"summaryExcerpt":null,"images":[{"assetId":"shot9","alt":"Release dashboard on staging"}]}}],
           "actions":[
             {"id":"approve","label":"Approve","description":"Everest ships the release.","recommended":true,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/approvals/ap9/approve","body":{}}],"href":null,"input":null},
             {"id":"reject","label":"Reject","description":"Everest stops and reads your reason.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/approvals/ap9/reject","body":{}}],"href":null,"input":{"field":"decisionNote","type":"text","label":"Why not?","required":true,"options":null}},
             {"id":"not_now","label":"Not now","description":"Hide it for a day.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/i9/snooze","body":{}}],"href":null,"input":null},
             {"id":"reassign","label":"Give to another agent","description":"Another agent takes it over.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"PATCH","path":"/issues/i9","body":{}}],"href":null,"input":{"field":"assigneeAgentId","type":"agent","label":"Agent","required":true,"options":null}}
           ],"atDesk":null},
          {"id":"task:i10","kind":"question","task":{"kind":"issue","id":"i10","title":"Pick the new board header","identifier":"GRE-4101","status":"blocked","href":"/GRE/issues/GRE-4101"},
           "title":"Pick the new board header","decision":"\(ask("Choose which header Mica ships."))",
           "why":{"text":"The redesign waits on it.","waitingSince":"\(ago(86_400))"},
           "recommendation":{"by":{"id":"ag2","name":"Mica"},"text":"The emerald header. It reads better in daylight.","actionId":null},
           "questions":[{"prompt":"Which header?","options":[{"id":"o1","label":"Emerald","description":null,"recommended":true},{"id":"o2","label":"Charcoal","description":null,"recommended":false}]}],
           "reason":"Mica asked a question.","waiting":{"id":"ag2","name":"Mica"},"nextStep":"Mica builds the one you pick.","severity":"medium","activityAt":"\(ago(7_200))",
           "items":[{"sourceKind":"issue_thread_interaction","subject":{"id":"q10","metadata":null},"relatedIssue":null,"detail":{"kind":"questions","lastUpdate":null,"workProduct":null,"summaryExcerpt":null,"images":[],"deliverables":[{"id":"html-dec10","title":"Header options","contentType":"text/html","contentPath":"/api/attachments/html-dec10/content","originalFilename":"header-options.html"}]}}],
           "actions":[
             {"id":"answer","label":"Answer","description":"Mica gets your choice.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/i10/comments","body":{},"clientRequestId":true}],"href":null,"input":{"field":"body","type":"choice","label":"Header","required":true,"options":[{"value":"Emerald","label":"Emerald"},{"value":"Charcoal","label":"Charcoal"}]}},
             {"id":"not_now","label":"Not now","description":"Hide it for a day.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"POST","path":"/issues/i10/snooze","body":{}}],"href":null,"input":null}
           ],"atDesk":null},
          {"id":"setup:ag3:auth","kind":"connection","task":null,"title":"Ridge cannot reach GitHub","decision":"Sign Ridge in to GitHub again.",
           "why":{"text":"Three tasks stopped.","waitingSince":"\(ago(172_800))"},"recommendation":null,"questions":[],
           "reason":"The GitHub token expired.","waiting":{"id":"ag3","name":"Ridge"},"nextStep":"Ridge retries once it can sign in.","severity":"low","activityAt":"\(ago(90_000))",
           "actions":[],"atDesk":{"command":"gh auth login"}}
        ]}
        """
    }

    private static var tasks: String {
        """
        [{"id":"t1","companyId":"c1","identifier":"GRE-4210","title":"Release v2026.12.2 to live","description":\(DemoTaskHub.about(inList: true)),"status":"in_review","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(ago(1_800))","lastActivityAt":"\(ago(1_800))","isUnreadForMe":true},
         {"id":"t2","companyId":"c1","identifier":"GRE-4101","title":"Pick the new board header and build it in the design system","description":"Two options in the doc.","status":"in_progress","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run1","updatedAt":"\(ago(600))","lastActivityAt":"\(ago(300))","isUnreadForMe":false},
         {"id":"t3","companyId":"c1","identifier":"GRE-4150","title":"Move the backups to the new disk (GRE-4102 check)","description":null,"status":"blocked","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(ago(86_400))","lastActivityAt":null,"isUnreadForMe":false},
         {"id":"t4","companyId":"c1","identifier":"GRE-4222","title":"Book the venue for Innovation Day","description":null,"status":"todo","priority":"low","assigneeAgentId":null,"assigneeUserId":"u1","executionRunId":null,"updatedAt":"\(ago(172_800))","lastActivityAt":null,"isUnreadForMe":false},
         {"id":"t6","companyId":"c1","identifier":"GRE-4211","title":"Run the release checks on staging","description":null,"status":"in_progress","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":"run4","updatedAt":"\(ago(900))","lastActivityAt":"\(ago(240))","isUnreadForMe":false,"parentId":"t1"},
         {"id":"t7","companyId":"c1","identifier":"GRE-4212","title":"Write the release notes","description":null,"status":"todo","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(ago(3_600))","lastActivityAt":null,"isUnreadForMe":false,"parentId":"t1"},
         {"id":"t8","companyId":"c1","identifier":"GRE-4213","title":"Check the rollback steps","description":null,"status":"todo","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(ago(5_400))","lastActivityAt":null,"isUnreadForMe":false,"parentId":"t6"}]
        """
    }

    /// The board's tasks, a few per column, for the statuses asked for.
    private static func boardTasks(query: String) -> String {
        let statuses = query.split(separator: "&").first { $0.hasPrefix("status=") }
            .map { String($0.dropFirst(7)).removingPercentEncoding?.split(separator: ",").map(String.init) ?? [] } ?? []
        func task(
            _ id: String, _ number: Int, _ title: String, _ status: String, _ priority: String,
            agent: String?, user: String? = nil, run: String? = nil, ago seconds: TimeInterval
        ) -> String {
            let quote: (String?) -> String = { $0.map { "\"\($0)\"" } ?? "null" }
            return #"{"id":"\#(id)","companyId":"c1","identifier":"GRE-\#(number)","title":"\#(title)","description":null,"status":"\#(status)","priority":"\#(priority)","assigneeAgentId":\#(quote(agent)),"assigneeUserId":\#(quote(user)),"executionRunId":\#(quote(run)),"updatedAt":"\#(ago(seconds))","lastActivityAt":"\#(ago(seconds))","isUnreadForMe":false,"completedAt":"\#(ago(seconds))"}"#
        }
        let all = [
            task("b1", 4222, "Book the venue for Innovation Day", "todo", "low", agent: nil, user: "u1", ago: 172_800),
            task("b2", 4231, "Draft the January client newsletter", "todo", "medium", agent: "ag1", ago: 7_200),
            task("b3", 4234, "Renew the SSL certificates before they lapse", "todo", "high", agent: "ag3", ago: 14_400),
            task("b4", 4101, "Build the new board header in the design system", "in_progress", "medium", agent: "ag2", run: "run1", ago: 300),
            task("b5", 4218, "Migrate the pipeline reports to the new warehouse", "in_progress", "critical", agent: "ag1", run: "run2", ago: 900),
            task("b6", 4225, "Tidy last month's expense receipts", "in_progress", "low", agent: "ag3", ago: 10_800),
            task("b7", 4210, "Release v2026.12.2 to live", "in_review", "high", agent: "ag1", ago: 1_800),
            task("b8", 4199, "New pricing slide for the Northwind deck", "in_review", "medium", agent: "ag2", ago: 21_600),
            task("b9", 4150, "Move the backups to the new disk (GRE-4102 check)", "blocked", "medium", agent: "ag3", ago: 86_400),
            task("b10", 4190, "Send the November cost report", "done", "medium", agent: "ag1", ago: 3_600),
            task("b11", 4188, "Fix the login loop on the client portal", "done", "high", agent: "ag3", ago: 28_800),
            task("b12", 4176, "Write the onboarding guide for new agents", "done", "low", agent: "ag2", ago: 90_000),
        ]
        let shown = all.filter { row in statuses.contains { row.contains(#""status":"\#($0)""#) } }
        return "[" + shown.joined(separator: ",") + "]"
    }

    private static func taskJSON(_ path: String) -> String {
        let id = path.split(separator: "/").last.map(String.init) ?? ""
        guard let data = tasks.data(using: .utf8),
              let rows = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]],
              let row = rows.first(where: { $0["id"] as? String == id || $0["identifier"] as? String == id }),
              let out = try? JSONSerialization.data(withJSONObject: row)
        else { return "{}" }
        return String(decoding: out, as: UTF8.self)
    }

    private static let agents = """
    [{"id":"ag1","avatarUrl":"/api/agent-avatars/gem-v1/gs-emerald/refined.brilliant.rest.png","name":"Everest","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null,"budgetMonthlyCents":50000,"spentMonthlyCents":31200},
     {"id":"ag2","avatarUrl":"/api/agent-avatars/gem-v1/gs-orchid/refined.cushion.rest.png","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1"},
     {"id":"ag3","avatarUrl":"/api/agent-avatars/gem-v1/gs-tide/refined.hexagon.rest.png","name":"Ridge","title":"Operations","role":"engineer","status":"idle","reportsTo":"ag1"}]
    """

    private static var agentChats: String {
        """
        [{"agentId":"ag1","issueId":"chat1","lastMessageAt":"\(ago(600))","lastMessagePreview":"The deck is ready. I put the pricing slide second.","lastMessageFromMe":false,"unreadCount":2},
         {"agentId":"ag2","issueId":"chat2","lastMessageAt":"\(ago(10_800))","lastMessagePreview":"Can you send the new logo files?","lastMessageFromMe":true,"unreadCount":0},
         {"agentId":"ag3","issueId":"chat3","lastMessageAt":"\(ago(259_200))","lastMessagePreview":"Backups ran clean overnight.","lastMessageFromMe":false,"unreadCount":0}]
        """
    }

    private static var teamChats: String {
        """
        [{"id":"tc3","identifier":"GRE-9003","kind":"group","title":"GRE-4101","members":[{"type":"user","id":"u1","name":"John"},{"type":"agent","id":"ag2","name":"Mica"}],
          "lastMessageAt":"\(ago(5_400))","lastMessagePreview":"Option B is in the design system now.","lastMessageFromMe":false,"unreadCount":1,"muted":false},
         {"id":"tc1","identifier":"GRE-9001","kind":"group","title":"Ops room","members":[{"type":"user","id":"u1","name":"John"},{"type":"agent","id":"ag3","name":"Ridge"}],
          "lastMessageAt":"\(ago(86_400))","lastMessagePreview":"You can deploy after six.","lastMessageFromMe":false,"unreadCount":0,"muted":false},
         {"id":"tc2","identifier":"GRE-9002","kind":"direct","title":"Direct message","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"}],
          "lastMessageAt":"\(ago(172_800))","lastMessagePreview":"Thanks, I will look at the deck tomorrow.","lastMessageFromMe":false,"unreadCount":0,"muted":true}]
        """
    }

    private static var comments: String {
        """
        [{"id":"m4","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\(ago(600))",
          "body":"The deck is ready. I put the **pricing** slide second."},
         {"id":"m3","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\(ago(660))",
          "body":"I checked the numbers against the November report."},
         {"id":"m2","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(ago(3_600))",
          "body":"Can you make the Innovation Day deck shorter? Ten slides at most."},
         {"id":"m1","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\(ago(90_000))",
          "body":"Good morning John. Three tasks finished overnight."}]
        """
    }

    private static var blocked: String {
        """
        {"totalBlocked":7,"oldestWaitingSince":"\(ago(259_200))","truncated":false,
         "rootCauses":[
          {"issue":{"id":"b1","identifier":"GRE-4196","title":"Buy the Apple Developer account","status":"blocked"},
           "owner":{"type":"board","agentId":null,"userId":null},"action":"Pay for the account, then say so on the task.",
           "heldIssueIds":["b4","b5"],"oldestWaitingSince":"\(ago(259_200))"}],
         "items":[
          {"issue":{"id":"b1","identifier":"GRE-4196","title":"Buy the Apple Developer account","status":"blocked"},
           "waitingSince":"\(ago(259_200))","owner":{"type":"board","agentId":null,"userId":null},"tidyReason":null},
          {"issue":{"id":"b4","identifier":"GRE-4198","title":"Put the app on TestFlight","status":"blocked"},
           "waitingSince":"\(ago(180_000))","owner":{"type":"board","agentId":null,"userId":null},"tidyReason":null},
          {"issue":{"id":"b5","identifier":"GRE-4199","title":"Write the App Store page","status":"blocked"},
           "waitingSince":"\(ago(172_800))","owner":{"type":"board","agentId":null,"userId":null},"tidyReason":null},
          {"issue":{"id":"b6","identifier":"GRE-4131","title":"Choose the photo for the January newsletter","status":"blocked"},
           "waitingSince":"\(ago(90_000))","owner":{"type":"board","agentId":null,"userId":null},"tidyReason":null},
          {"issue":{"id":"b2","identifier":"GRE-4150","title":"Move the backups to the new disk (GRE-4102 check)","status":"blocked"},
           "waitingSince":"\(ago(86_400))","owner":{"type":"agent","agentId":"ag1","userId":null},"tidyReason":null},
          {"issue":{"id":"b7","identifier":"GRE-4117","title":"Send the November invoices","status":"blocked"},
           "waitingSince":"\(ago(50_000))","owner":{"type":"nobody","agentId":null,"userId":null},"tidyReason":"waiting_on_finished_work"},
          {"issue":{"id":"b3","identifier":"GRE-4122","title":"Check the Pipedrive export","status":"blocked"},
           "waitingSince":"\(ago(14_400))","owner":{"type":"nobody","agentId":null,"userId":null},"tidyReason":null}
        ]}
        """
    }
}

import SwiftUI

extension DemoMode {
    /// The share extension's sheet, as it looks with a link from Safari.
    @MainActor static var shareSheet: some View {
        let model = ShareModel(api: nil)
        let company = ShareCompany(id: "c1", name: "Greatstone International")
        func agent(_ id: String, _ name: String, role: String? = nil, reportsTo: String? = nil) -> WAgent {
            WAgent(id: id, name: name, title: nil, status: "idle", role: role, reportsTo: reportsTo, avatarUrl: nil)
        }
        model.targets = ShareTarget.list([(company, [
            agent("ag2", "Atlas", reportsTo: "ag1"), agent("ag1", "Everest", role: "ceo"),
            agent("ag3", "Juniper", reportsTo: "ag1"), agent("ag4", "Kestrel", reportsTo: "ag1"),
        ])])
        model.selectedId = model.targets.first?.id
        model.items = [.link(URL(string: "https://developer.apple.com/documentation/uikit/uiactivityviewcontroller")!)]
        model.note = "Worth a look for the share sheet work."
        model.phase = .ready
        return Color.black.opacity(0.35).ignoresSafeArea()
            .sheet(isPresented: .constant(true)) {
                ShareSheetView(model: model, done: {}, cancel: {})
                    .presentationDetents([.medium, .large])
            }
    }
}
#endif
