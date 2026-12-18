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

    /// "App problem: " and the first line typed, cut to fit a list row.
    static func title(_ text: String) -> String {
        let first = text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? "Report from the app"
        return "App problem: " + (first.count > 80 ? String(first.prefix(79)) + "…" : first)
    }

    /// What was typed, then the details, in Markdown.
    static func body(text: String, details: Details) -> String {
        let list = details.lines.map { "- **\($0.label):** \($0.value)" }.joined(separator: "\n")
        return "\(text.trimmingCharacters(in: .whitespacesAndNewlines))\n\n---\n\n**Details sent from the iPhone app**\n\n\(list)\n"
    }

    /// Who gets it: the company's lead, by the same rule as chat and Siri.
    static func assignee(_ agents: [Agent], company: Company) -> Agent? {
        agents.lead(preferring: company.defaultChatAgentId)
    }
}

/// Sends one report. Its request id is made once, so Retry (or a repeat after
/// a lost answer) finds the task the first try made instead of making two.
@MainActor
@Observable
final class ProblemSender {
    enum State: Equatable {
        case editing, sending
        case sent(CreatedIssue, lead: String?)
        case failed(String)
    }

    let requestId = UUID().uuidString.lowercased()
    private(set) var state: State = .editing
    /// Set once the screenshot is on the task, so a retry does not add it twice.
    private var screenshotSent = false
    var onSessionEnded: () -> Void = {}

    func send(session: Session?, company: Company, text: String, details: Details, screenshot: Data?) async {
        guard let session else {
            state = .failed("You are signed out. Sign in, then send it again.")
            return
        }
        state = .sending
        do {
            let lead = ProblemReport.assignee(try await session.client.agents(companyId: company.id), company: company)
            let created = try await session.client.createTask(
                companyId: company.id,
                title: ProblemReport.title(text),
                description: ProblemReport.body(text: text, details: details),
                assigneeAgentId: lead?.id,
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
            state = .sent(created, lead: lead?.name)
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
    /// Typed in for the demo screenshot.
    var draft = ""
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
            screen: Self.screenName(root: root, top: top), network: networkDescription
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
        if case let .signedIn(session) = store.state { return session }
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
                guard session != nil, DemoMode.opensFeedback else { return }
                DemoMode.opensFeedback = false
                try? await Task.sleep(for: .seconds(5))
                ReportProblem.shared.draft = "Tapped Done on a task and the list jumped back to the top.\nHappened twice on Today too."
                ReportProblem.shared.open()
            }
            #endif
    }
}

// MARK: Sheet

struct ProblemSheet: View {
    let report: ReportProblem
    let session: Session
    let screen: String?
    let network: String
    @State private var screenshot: UIImage?
    @State private var text: String
    @State private var companyId: String
    @State private var sender = ProblemSender()
    @State private var time = Date.now
    @FocusState private var focused: Bool

    init(report: ReportProblem, session: Session, screenshot: UIImage?, screen: String?, network: String) {
        self.report = report
        self.session = session
        self.screen = screen
        self.network = network
        _screenshot = State(initialValue: screenshot)
        _text = State(initialValue: report.draft)
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var company: Company? { session.companies.first { $0.id == companyId } }
    private var details: ProblemReport.Details {
        .capture(session: session, companyId: companyId, screen: screen, network: network, now: time)
    }

    private var canSend: Bool {
        company != nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && sender.state != .sending
    }

    var body: some View {
        NavigationStack {
            Group {
                if case let .sent(task, lead) = sender.state {
                    sent(task, lead: lead)
                        .gsTransition(.move(edge: .trailing).combined(with: .opacity))
                } else {
                    form
                }
            }
            .animation(.default, value: sender.state)
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle("Report a problem")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if case .sent = sender.state {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Done") { report.close() }
                    }
                } else {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { report.close() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        if sender.state == .sending {
                            ProgressView().accessibilityLabel("Sending")
                        } else {
                            Button("Send") { Task { await send() } }
                                .disabled(!canSend)
                                .accessibilityHint(canSend ? "Sends a task to your lead." : "Say what went wrong first.")
                        }
                    }
                }
            }
        }
        .onAppear {
            focused = true
            report.draft = ""
        }
        .onChange(of: sender.state) {
            if case .sent = sender.state { focused = false }
        }
    }

    private var form: some View {
        Form {
            Section {
                TextField("What went wrong?", text: $text, axis: .vertical)
                    .font(GS.font(.body))
                    .lineLimit(4 ... 10)
                    .focused($focused)
            } footer: {
                Text("Tap the microphone on the keyboard to say it instead.")
            }

            if let screenshot {
                Section("Screenshot") {
                    HStack(alignment: .top, spacing: 16) {
                        Image(uiImage: screenshot)
                            .resizable()
                            .scaledToFit()
                            .frame(maxHeight: 180)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(GS.mutedForeground.opacity(0.3)))
                            .accessibilityLabel("Screenshot of the screen you were on")
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Shows the screen you were on.")
                                .font(GS.font(.footnote))
                                .foregroundStyle(GS.mutedForeground)
                            Button("Remove", role: .destructive) { self.screenshot = nil }
                                .buttonStyle(.bordered)
                                .accessibilityLabel("Remove screenshot")
                        }
                    }
                    .padding(.vertical, 4)
                }
            }

            CreateCompanyPicker(session: session, companyId: $companyId)

            Section {
                DisclosureGroup("Details sent") {
                    ForEach(details.lines, id: \.label) { line in
                        LabeledContent(line.label, value: line.value)
                            .font(GS.font(.footnote))
                    }
                }
            } footer: {
                Text("Goes to your lead as a task. Nothing else is sent: no sign-in details or server address.")
            }

            if case let .failed(message) = sender.state {
                Section {
                    Label(message, systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.destructive)
                    Button("Retry") { Task { await send() } }
                        .disabled(!canSend)
                }
            }
        }
        .font(GS.font(.body))
    }

    private func sent(_ task: CreatedIssue, lead: String?) -> some View {
        VStack(spacing: 16) {
            Image(systemName: "checkmark.circle.fill")
                .font(GS.font(size: 56, .bold, relativeTo: .largeTitle))
                .foregroundStyle(GS.primary)
                .accessibilityHidden(true)
            Text("Sent")
                .font(GS.font(.title2, .bold))
            Text("\(task.identifier ?? "The task") is with \(lead ?? "your team").")
                .font(GS.font(.body))
                .foregroundStyle(GS.mutedForeground)
                .multilineTextAlignment(.center)
            Button {
                let prefix = company?.issuePrefix.map { "/\($0)" } ?? ""
                let href = "\(prefix)/issues/\(task.identifier ?? task.id)"
                report.close { NotificationRouter.shared.pendingLink = .open(href) }
            } label: {
                Label("Open task", systemImage: "arrow.up.forward.square")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .padding(.top, 8)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }

    private func send() async {
        guard let company else { return }
        time = .now
        sender.onSessionEnded = report.onSessionEnded
        await sender.send(
            // The live session, so a sign-out since the sheet opened sends nothing.
            session: report.session, company: company, text: text, details: details,
            screenshot: screenshot?.jpegData(compressionQuality: 0.7)
        )
    }
}
