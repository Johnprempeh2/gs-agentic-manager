import MessageUI
import SwiftUI
import UIKit

// The "Report a problem" sheet: pick a type, say what happened, send. Most
// reports become a task in the company; a customer's app problem goes to
// Greatstone by email instead, after showing exactly what will be sent.

struct ProblemSheet: View {
    let report: ReportProblem
    let session: Session
    let screen: String?
    let network: String
    let chatTitle: String?
    private let capturedScreenshot: UIImage?
    /// What GSAM filled in, not the person.
    private let start: String
    @State private var kind: ReportKind?
    @State private var text: String
    @State private var expected: String
    @State private var aboutId: String?
    @State private var agents: [Agent] = []
    /// Nil until the person flips the toggle: then the type's default applies.
    @State private var screenshotChoice: Bool?
    @State private var companyId: String
    @State private var sender = ProblemSender()
    @State private var time = Date.now
    @State private var mail: Mail?
    @State private var emailed = false
    @FocusState private var focused: Bool

    init(report: ReportProblem, session: Session, screenshot: UIImage?, screen: String?, network: String, chatTitle: String? = nil) {
        self.report = report
        self.session = session
        self.screen = screen
        self.network = network
        self.chatTitle = chatTitle
        capturedScreenshot = screenshot
        start = report.draft + report.draftExpected
        _kind = State(initialValue: report.draftKind)
        _text = State(initialValue: report.draft)
        _expected = State(initialValue: report.draftExpected)
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var company: Company? { session.companies.first { $0.id == companyId } }
    private var ownInstance: Bool { VendorSupport.isOwnInstance(server: session.client.baseURL, companyName: company?.name) }
    private var about: Agent? { aboutId.flatMap { id in agents.first { $0.id == id } } }
    private var owner: ReportRouting.Owner? {
        kind.map { ReportRouting.owner(for: $0, agents: agents, about: about, ownInstance: ownInstance, preferredLead: company?.defaultChatAgentId) }
    }

    private var toVendor: Bool {
        if case .vendor = owner { return true }
        return false
    }

    private var includesScreenshot: Bool {
        capturedScreenshot != nil && (screenshotChoice ?? owner.map(ReportRouting.screenshotOnByDefault) ?? true)
    }

    private var details: ProblemReport.Details {
        .capture(session: session, companyId: companyId, screen: screen, network: network, now: time)
    }

    private var email: (subject: String, body: String) {
        ProblemReport.email(text: text, details: details, kind: kind ?? .app, screenshot: includesScreenshot)
    }

    private var unsaved: Bool {
        if case .sent = sender.state { return false }
        return !emailed && text + expected != start && CancelButton.typed(text, expected)
    }

    private var canSend: Bool {
        kind != nil && company != nil && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && sender.state != .sending
    }

    var body: some View {
        NavigationStack {
            Group {
                if case let .sent(task, assignee) = sender.state {
                    sent(title: "Sent", line: "\(task.identifier ?? "The task") is with \(assignee ?? "your team").", task: task)
                        .gsTransition(.move(edge: .trailing).combined(with: .opacity))
                } else if emailed {
                    sent(title: "Thank you", line: "Greatstone has your report and will look into it.", task: nil)
                        .gsTransition(.move(edge: .trailing).combined(with: .opacity))
                } else if let kind {
                    form(kind)
                        .gsTransition(.move(edge: .trailing).combined(with: .opacity))
                } else {
                    picker
                        .gsTransition(.move(edge: .leading).combined(with: .opacity))
                }
            }
            .animation(.default, value: sender.state)
            .animation(.default, value: kind)
            .animation(.default, value: emailed)
            .background { AuroraBackground().ignoresSafeArea() }
            .tint(GS.primary)
            .navigationTitle("Report a problem")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .interactiveDismissDisabled(unsaved)
        .task(id: companyId) { await loadAgents() }
        .onAppear {
            // The keyboard only for an empty report, so a filled-in one shows what it sends.
            if kind != nil, text.isEmpty { focused = true }
            report.draft = ""
            report.draftKind = nil
            report.draftExpected = ""
            report.draftAbout = nil
        }
        .onChange(of: sender.state) {
            if case .sent = sender.state { focused = false }
        }
        .sheet(item: $mail) { mail in
            Group {
                if mail.composer {
                    MailComposer(mail: mail) { sent in
                        self.mail = nil
                        if sent { emailed = true }
                    }
                } else {
                    ShareSheet(items: mail.shareItems) { shared in
                        self.mail = nil
                        if shared { emailed = true }
                    }
                }
            }
            .ignoresSafeArea()
        }
    }

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        if case .sent = sender.state {
            ToolbarItem(placement: .confirmationAction) { Button("Done") { report.close() } }
        } else if emailed {
            ToolbarItem(placement: .confirmationAction) { Button("Done") { report.close() } }
        } else {
            ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) { report.close() } }
            if kind != nil {
                ToolbarItem(placement: .confirmationAction) {
                    if sender.state == .sending {
                        ProgressView().accessibilityLabel("Sending")
                    } else {
                        Button(toVendor ? "Email" : "Send") { Task { await send() } }
                            .disabled(!canSend)
                            .accessibilityHint(canSend ? (toVendor ? "Opens an email to Greatstone to check and send." : "Sends a task.") : "Say what happened first.")
                    }
                }
            }
        }
    }

    // MARK: Type picker

    private var picker: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 8) {
                    GreatstoneMark(height: 34)
                    Text("Tell Greatstone what went wrong")
                        .font(GS.font(.title2, .bold))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                    Text("Pick the closest. It takes a minute.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                .padding(.bottom, 8)
                ForEach(ReportKind.allCases) { kind in
                    Button {
                        self.kind = kind
                        focused = true
                    } label: {
                        KindCard(kind: kind)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(kind.name)
                    .accessibilityHint(kind.line)
                }
            }
            .padding(20)
        }
    }

    // MARK: Form

    private func form(_ kind: ReportKind) -> some View {
        SettingsScroll {
            SettingsSection {
                GSAdaptiveStack {
                    HStack(spacing: 12) {
                        Image(systemName: kind.symbol)
                            .foregroundStyle(GS.primary)
                            .accessibilityHidden(true)
                        Text(kind.name)
                            .font(GS.font(.headline, .semibold))
                        Spacer()
                    }
                    Button("Change") { self.kind = nil }
                        .buttonStyle(.gsTap)
                        .font(GS.font(.subheadline, .medium)).foregroundStyle(GS.primary)
                        .accessibilityLabel("Change type, now \(kind.name)")
                        .accessibilityInputLabels(["Change", "Change type"])
                }
                TextField(kind.prompt, text: $text, axis: .vertical)
                    .font(GS.font(.body))
                    .lineLimit(4 ... 10)
                    .focused($focused)
            } footer: {
                Text("Tap the microphone on the keyboard to say it instead.")
            }

            if kind == .agent {
                SettingsSection("The agent") {
                    SettingsPicker("Which agent?", selection: $aboutId) {
                        Text("Not sure").tag(String?.none)
                        ForEach(agents.filter { $0.status != "terminated" }) { agent in
                            Text(agent.name).tag(Optional(agent.id))
                        }
                    }
                    TextField("What did you expect?", text: $expected, axis: .vertical)
                        .lineLimit(2 ... 6)
                }
            }

            if let screenshot = capturedScreenshot {
                SettingsSection {
                    Toggle("Include screenshot", isOn: Binding(get: { includesScreenshot }, set: { screenshotChoice = $0 }))
                    if includesScreenshot {
                        Image(uiImage: screenshot)
                            .resizable()
                            .scaledToFit()
                            .frame(maxHeight: 180)
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(GS.border))
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel("Screenshot of the screen you were on")
                    }
                } header: {
                    Text("Screenshot")
                } footer: {
                    if toVendor { Text("The screenshot may show your company's data.") }
                }
            }

            CreateCompanyPicker(session: session, companyId: $companyId)

            if toVendor {
                vendorPreview
            } else {
                SettingsSection {
                    DisclosureGroup("Details sent") {
                        ForEach(details.lines, id: \.label) { line in
                            LabeledContent(line.label, value: line.value)
                                .font(GS.font(.footnote))
                        }
                    }
                } footer: {
                    Text("Goes to \(ownerName) as a task. No sign-in details or server address are sent.")
                }
            }

            if case let .failed(message) = sender.state {
                SettingsSection {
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

    /// For a customer: the email, word for word, before it leaves.
    private var vendorPreview: some View {
        SettingsSection {
            LabeledContent("To", value: VendorSupport.address)
            LabeledContent("Subject", value: email.subject)
            Text(email.body)
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .textSelection(.enabled)
        } header: {
            Text("What Greatstone receives")
        } footer: {
            Text("App problems go to Greatstone, who make the app, from your Mail app. Only what is shown here is sent: no sign-in details, server address or other company data.")
        }
    }

    private var ownerName: String {
        if case let .task(agent?) = owner { return agent.name }
        return "your lead"
    }

    // MARK: Sent

    private func sent(title: String, line: String, task: CreatedIssue?) -> some View {
        VStack(spacing: 16) {
            GreatstoneMark(height: 44)
            Text(title)
                .font(GS.font(.title2, .bold))
                .accessibilityAddTraits(.isHeader)
            Text(line)
                .font(GS.font(.body))
                .foregroundStyle(GS.mutedForeground)
                .multilineTextAlignment(.center)
            if let task {
                Button {
                    let prefix = company?.issuePrefix.map { "/\($0)" } ?? ""
                    let href = "\(prefix)/issues/\(task.identifier ?? task.id)"
                    report.close { NotificationRouter.shared.pendingLink = .open(href) }
                } label: {
                    Label("Open task", systemImage: "arrow.up.forward.square")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                .padding(.top, 8)
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .contain)
    }

    // MARK: Actions

    private func loadAgents() async {
        guard let loaded = try? await session.client.agents(companyId: companyId) else { return }
        agents = loaded
        // The agent of the chat the person was in, if any.
        if aboutId == nil, let chatTitle { aboutId = loaded.first { $0.name == chatTitle }?.id }
    }

    private func send() async {
        guard let company, let kind else { return }
        time = .now
        if toVendor {
            let email = self.email
            mail = Mail(
                to: VendorSupport.address, subject: email.subject, body: email.body,
                screenshot: includesScreenshot ? capturedScreenshot?.jpegData(compressionQuality: 0.7) : nil,
                composer: MFMailComposeViewController.canSendMail()
            )
            return
        }
        sender.onSessionEnded = report.onSessionEnded
        await sender.send(
            // The live session, so a sign-out since the sheet opened sends nothing.
            session: report.session, company: company,
            draft: .init(kind: kind, text: text, aboutId: kind == .agent ? aboutId : nil, expected: kind == .agent ? expected : ""),
            details: details,
            screenshot: includesScreenshot ? capturedScreenshot?.jpegData(compressionQuality: 0.7) : nil
        )
    }
}

/// One of the four type choices: an icon, the name and one line.
private struct KindCard: View {
    let kind: ReportKind

    var body: some View {
        HStack(spacing: 14) {
            Image(systemName: kind.symbol)
                .font(GS.font(.title3, .semibold))
                .foregroundStyle(GS.primary)
                .gsIconButton()
                .background(GS.limeWash, in: Circle())
            VStack(alignment: .leading, spacing: 3) {
                Text(kind.name)
                    .font(GS.font(.headline, .semibold))
                    .foregroundStyle(GS.foreground)
                Text(kind.line)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.mutedForeground)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(GS.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .contentShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
    }
}

// MARK: Email to Greatstone

/// The email, ready for Mail or, when Mail is not set up, the share sheet.
struct Mail: Identifiable {
    let id = UUID()
    let to: String
    let subject: String
    let body: String
    let screenshot: Data?
    let composer: Bool

    /// For the share sheet, which has no address or subject fields.
    var shareItems: [Any] {
        var items: [Any] = ["To: \(to)\nSubject: \(subject)\n\n\(body)"]
        if let screenshot, let image = UIImage(data: screenshot) { items.append(image) }
        return items
    }
}

struct MailComposer: UIViewControllerRepresentable {
    let mail: Mail
    let done: (Bool) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done: done) }

    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let composer = MFMailComposeViewController()
        composer.mailComposeDelegate = context.coordinator
        composer.setToRecipients([mail.to])
        composer.setSubject(mail.subject)
        composer.setMessageBody(mail.body, isHTML: false)
        if let screenshot = mail.screenshot {
            composer.addAttachmentData(screenshot, mimeType: "image/jpeg", fileName: "screenshot.jpg")
        }
        return composer
    }

    func updateUIViewController(_: MFMailComposeViewController, context _: Context) {}

    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        let done: (Bool) -> Void
        init(done: @escaping (Bool) -> Void) { self.done = done }

        func mailComposeController(_: MFMailComposeViewController, didFinishWith result: MFMailComposeResult, error _: Error?) {
            done(result == .sent || result == .saved)
        }
    }
}

struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]
    let done: (Bool) -> Void

    func makeUIViewController(context _: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        controller.completionWithItemsHandler = { _, completed, _, _ in done(completed) }
        return controller
    }

    func updateUIViewController(_: UIActivityViewController, context _: Context) {}
}
