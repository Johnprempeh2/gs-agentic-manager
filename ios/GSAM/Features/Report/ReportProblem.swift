import Network
import Observation
import SwiftUI
import UIKit

// "Report a problem": shake the phone (or Settings › Report a problem) and a
// task goes to the company's lead with a screenshot and the app's details.
// Only what the person typed, the screenshot and the lines in "Details sent"
// leave the phone: never the token, the server address or the account.

extension Notification.Name {
    static let gsamDeviceShook = Notification.Name("gsam.deviceShook")
}

extension UIWindow {
    /// The standard SwiftUI shake hook: UIKit tells the window, the app hears a notification.
    override open func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake { NotificationCenter.default.post(name: .gsamDeviceShook, object: nil) }
    }
}

/// The report's words: its title, the details and the body, built from plain values.
enum ProblemReport {
    struct Details: Equatable {
        var appVersion: String
        var build: String
        var system: String
        var device: String
        var screen: String?
        var company: String?
        var network: String
        var time: Date

        /// The lines shown under "Details sent" and written into the task.
        var lines: [(label: String, value: String)] {
            var lines = [("App", "GSAM \(appVersion) (\(build))"), ("iOS", system), ("Device", device)]
            if let screen { lines.append(("Screen", screen)) }
            if let company { lines.append(("Company", company)) }
            lines.append(("Network", network))
            lines.append(("Time", time.formatted(.iso8601)))
            return lines
        }

        /// Reads the app and the phone; from the session only the company's name.
        static func capture(
            session: Session, companyId: String, screen: String?, network: String,
            now: Date = .now, info: [String: Any]? = Bundle.main.infoDictionary
        ) -> Details {
            Details(
                appVersion: info?["CFBundleShortVersionString"] as? String ?? "?",
                build: info?["CFBundleVersion"] as? String ?? "?",
                system: UIDevice.current.systemVersion,
                device: deviceModel,
                screen: screen,
                company: session.companies.first { $0.id == companyId }?.name,
                network: network,
                time: now
            )
        }

        /// The model identifier (iPhone17,1), which names the hardware and no one.
        static var deviceModel: String {
            if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return "\(simulated) (Simulator)" }
            var info = utsname()
            uname(&info)
            return withUnsafeBytes(of: &info.machine) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        }
    }

    /// What the person filled in, apart from the screenshot.
    struct Draft: Equatable {
        var kind: ReportKind
        var text: String
        /// For agent behaviour: the agent it is about, and what was expected.
        var aboutId: String? = nil
        var expected = ""
    }

    /// The kind's name and the first line typed, cut to fit a list row.
    static func title(_ text: String, kind: ReportKind = .app) -> String {
        let first = text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? "Report from the app"
        return kind.titlePrefix + ": " + (first.count > 80 ? String(first.prefix(79)) + "…" : first)
    }

    /// The agent and what was expected, for agent behaviour; empty otherwise.
    static func context(kind: ReportKind, about: Agent?, expected: String) -> [(label: String, value: String)] {
        guard kind == .agent else { return [] }
        var lines: [(label: String, value: String)] = [("Type", kind.name)]
        if let about { lines.append(("About", about.title.map { "\(about.name) (\($0))" } ?? about.name)) }
        let expected = expected.trimmingCharacters(in: .whitespacesAndNewlines)
        if !expected.isEmpty { lines.append(("Expected", expected)) }
        return lines
    }

    /// The task's description: what was typed, then the details, in Markdown.
    static func body(text: String, details: Details, kind: ReportKind = .app, about: Agent? = nil, expected: String = "") -> String {
        let context = Self.context(kind: kind, about: about, expected: expected)
            .map { "**\($0.label):** \($0.value)\n" }.joined()
        let list = details.lines.map { "- **\($0.label):** \($0.value)" }.joined(separator: "\n")
        return "\(text.trimmingCharacters(in: .whitespacesAndNewlines))\n\n\(context.isEmpty ? "" : context + "\n")---\n\n**Details sent from the iPhone app**\n\n\(list)\n"
    }

    /// The email to Greatstone, in plain text: exactly what the sheet shows
    /// before sending, and nothing else.
    static func email(text: String, details: Details, kind: ReportKind, screenshot: Bool) -> (subject: String, body: String) {
        let list = details.lines.map { "\($0.label): \($0.value)" }.joined(separator: "\n")
        let body = "\(text.trimmingCharacters(in: .whitespacesAndNewlines))\n\nDetails sent\n\(list)\nScreenshot: \(screenshot ? "attached" : "not sent")\n"
        return ("GSAM " + title(text, kind: kind), body)
    }
}

/// Sends one report. Its request id is made once, so Retry (or a repeat after
/// a lost answer) finds the task the first try made instead of making two.
@MainActor
@Observable
final class ProblemSender {
    enum State: Equatable {
        case editing, sending
        case sent(CreatedIssue, assignee: String?)
        case failed(String)
    }

    let requestId = UUID().uuidString.lowercased()
    private(set) var state: State = .editing
    /// Set once the screenshot is on the task, so a retry does not add it twice.
    private var screenshotSent = false
    var onSessionEnded: () -> Void = {}

    func send(session: Session?, company: Company, draft: ProblemReport.Draft, details: Details, screenshot: Data?) async {
        guard let session else {
            state = .failed("You are signed out. Sign in, then send it again.")
            return
        }
        let ownInstance = VendorSupport.isOwnInstance(server: session.client.baseURL, companyName: company.name)
        // A customer's app problem goes to Greatstone by email, never into their workspace.
        if case .vendor = ReportRouting.owner(for: draft.kind, agents: [], ownInstance: ownInstance) {
            state = .failed("App problems go to Greatstone by email.")
            return
        }
        state = .sending
        do {
            let agents = try await session.client.agents(companyId: company.id)
            let about = draft.aboutId.flatMap { id in agents.first { $0.id == id } }
            guard case let .task(assignee) = ReportRouting.owner(
                for: draft.kind, agents: agents, about: about,
                ownInstance: ownInstance, preferredLead: company.defaultChatAgentId
            ) else { return }
            let created = try await session.client.createTask(
                companyId: company.id,
                title: ProblemReport.title(draft.text, kind: draft.kind),
                description: ProblemReport.body(text: draft.text, details: details, kind: draft.kind, about: about, expected: draft.expected),
                assigneeAgentId: assignee?.id,
                priority: "medium",
                idempotencyKey: "app-problem:\(requestId)"
            )
            if let screenshot, !screenshotSent {
                do {
                    _ = try await session.client.uploadAttachment(
                        companyId: company.id, issueId: created.id, commentId: nil,
                        data: screenshot, filename: "screenshot.jpg", contentType: "image/jpeg"
                    )
                    screenshotSent = true
                } catch {
                    state = .failed("The task was made, but the screenshot did not upload. \(error.localizedDescription)")
                    return
                }
            }
            state = .sent(created, assignee: assignee?.name)
        } catch GSAMError.signedOut {
            state = .failed("You are signed out. Sign in, then send it again.")
            onSessionEnded()
        } catch {
            state = .failed("Not sent. \(error.localizedDescription)")
        }
    }

    typealias Details = ProblemReport.Details
}

/// Opens the report sheet over whatever is on screen, Settings included.
@MainActor
@Observable
final class ReportProblem {
    static let shared = ReportProblem()
    static let shakeKey = "gsam.shakeToReport"

    /// Shake to report is on unless turned off in Settings.
    static func shakeOpens(_ defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: shakeKey) as? Bool ?? true
    }

    /// Set while signed in; nil means nothing can be sent.
    var session: Session?
    var onSessionEnded: () -> Void = {}
    /// Filled in for the demo screenshots; cleared when the sheet opens.
    var draft = ""
    var draftKind: ReportKind?
    var draftExpected = ""
    /// The agent the demo report is about, as if opened from its chat.
    var draftAbout: String?
    @ObservationIgnored private weak var presented: UIViewController?
    @ObservationIgnored private let network = NWPathMonitor()

    init() {
        network.start(queue: DispatchQueue(label: "gsam.report.network"))
    }

    /// A shake: opens the sheet when the setting is on, someone is signed in
    /// and no report is open. Returns whether it opened.
    @discardableResult
    func shook(defaults: UserDefaults = .standard) -> Bool {
        guard Self.shakeOpens(defaults), session != nil, !isOpen else { return false }
        return open()
    }

    var isOpen: Bool { presented?.presentingViewController != nil }

    @discardableResult
    func open() -> Bool {
        guard let session, !isOpen, let window = Self.keyWindow, let root = window.rootViewController else { return false }
        // Taken before the sheet covers it.
        let screenshot = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
        }
        var top = root
        while let next = top.presentedViewController { top = next }
        let sheet = ProblemSheet(
            report: self, session: session, screenshot: screenshot,
            screen: Self.screenName(root: root, top: top), network: networkDescription,
            chatTitle: draftAbout ?? Self.visibleTitle(root: root, top: top)
        )
        let host = UIHostingController(rootView: sheet.tint(GS.primary))
        // iPad: a centred form sheet, not one stretched across the screen; a phone is unaffected.
        host.modalPresentationStyle = .formSheet
        host.sheetPresentationController?.prefersGrabberVisible = true
        top.present(host, animated: true)
        presented = host
        return true
    }

    func close(then: @escaping () -> Void = {}) {
        guard let presented else { return then() }
        presented.dismiss(animated: true, completion: then)
    }

    private var networkDescription: String {
        let path = network.currentPath
        let kind = path.status != .satisfied ? "No network"
            : path.usesInterfaceType(.wifi) ? "Wi-Fi"
            : path.usesInterfaceType(.cellular) ? "Mobile data"
            : path.usesInterfaceType(.wiredEthernet) ? "Wired" : "Connected"
        return kind + (OfflineStatus.shared.updatedAt == nil ? ", GSAM answering" : ", showing saved data (GSAM not answering)")
    }

    private static var keyWindow: UIWindow? {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
    }

    /// The title of the screen on top (in a chat, the agent's name): best effort from UIKit.
    private static func visibleTitle(root: UIViewController, top: UIViewController) -> String? {
        let base = top === root ? (firstChild(UITabBarController.self, in: root)?.selectedViewController ?? root) : top
        return firstChild(UINavigationController.self, in: base)?.topViewController?.navigationItem.title
    }

    private static func firstChild<T: UIViewController>(_: T.Type, in controller: UIViewController) -> T? {
        if let match = controller as? T { return match }
        for child in controller.children { if let match = firstChild(T.self, in: child) { return match } }
        return nil
    }

    /// The tab on screen and, when a sheet is open, its title: best effort from UIKit.
    private static func screenName(root: UIViewController, top: UIViewController) -> String? {
        func first<T: UIViewController>(_: T.Type, in controller: UIViewController) -> T? {
            if let match = controller as? T { return match }
            for child in controller.children { if let match = first(T.self, in: child) { return match } }
            return nil
        }
        let tab = first(UITabBarController.self, in: root)?.selectedViewController?.tabBarItem.title
        let screen = first(UINavigationController.self, in: top)?.topViewController?.navigationItem.title
        let parts = [tab, top === root ? nil : screen.map { "\($0) (sheet)" } ?? "a sheet"].compactMap { $0 }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " › ")
    }
}

extension View {
    /// Keeps the report's session in step with sign-in and listens for a shake. At the app root.
    func reportsProblems(store: SessionStore) -> some View {
        modifier(ReportsProblems(store: store))
    }
}

private struct ReportsProblems: ViewModifier {
    let store: SessionStore

    private var session: Session? {
        // Nobody reads a report from the sample company.
        if case let .signedIn(session) = store.state, !session.isSample { return session }
        return nil
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: session, initial: true) { _, session in
                ReportProblem.shared.session = session
                ReportProblem.shared.onSessionEnded = { [store] in store.sessionEnded() }
                if session == nil { ReportProblem.shared.close() }
            }
            .onReceive(NotificationCenter.default.publisher(for: .gsamDeviceShook)) { _ in
                ReportProblem.shared.shook()
            }
            #if DEBUG
            .task(id: session?.account.userId) {
                guard session != nil, let preset = DemoMode.opensReport else { return }
                DemoMode.opensReport = nil
                try? await Task.sleep(for: .seconds(5))
                let report = ReportProblem.shared
                switch preset {
                case .reportagent:
                    report.draftKind = .agent
                    report.draft = "Mica sent the logo as a JPEG when I asked for SVG files."
                    report.draftExpected = "SVG files, as I asked in the chat."
                    report.draftAbout = "Mica"
                case .report:
                    break
                default:
                    report.draftKind = .app
                    report.draft = "Tapped Done on a task and the list jumped back to the top.\nHappened twice on Today too."
                }
                report.open()
            }
            #endif
    }
}
