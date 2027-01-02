import SafariServices
import SwiftUI

/// Part of what opens the form, so the picks always arrive with it.
private struct NewEnquiry: Identifiable {
    let id = UUID()
    var areas: Set<GSAMEnquiry.Area> = []
}

struct SignInView: View {
    @Bindable var store: SessionStore
    @State private var isStarting = false
    @State private var enquiry: NewEnquiry?
    @State private var looksAround = false
    /// "Open the whole app", once the look around has closed.
    @State private var opensSample = false
    /// Opens once the sample company has closed, with the agents they picked there.
    @State private var asksNext: NewEnquiry?
    /// The address a scanned code filled in.
    @State private var scanned: String?
    /// When they asked Greatstone for a GSAM from this phone; 0 is never.
    @AppStorage(GSAMEnquiry.askedKey) private var askedAt = 0.0
    @AppStorage(GSAMEnquiry.draftKey) private var draft: Data?
    /// Settled when the screen opens, so nothing moves while they type.
    @State private var neverSignedIn: Bool

    init(store: SessionStore) {
        self.store = store
        _neverSignedIn = State(initialValue: store.serverAddress.isEmpty)
    }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                VStack(alignment: .leading, spacing: 10) {
                    // The website's branded title: the mark inline, left of the name.
                    HStack(spacing: 10) {
                        GreatstoneMark(height: 30)
                        Text("GSAM")
                            .font(GS.font(size: 32, .bold, relativeTo: .largeTitle))
                            .foregroundStyle(GS.foreground)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isHeader)
                    Text("Your agents, decisions and messages, wherever you are.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .gsOffLines()
                }
                .padding(.horizontal, 8)

                // Someone new has no address to type, so their way in comes first.
                if newcomerFirst { newcomer }
                signIn
                if !newcomerFirst { newcomer }
            }
            .tint(GS.primary)
            .gsReadableWidth(560)
            // An empty bar keeps the logo clear of an iPad window's buttons; with nothing in it, it takes no room.
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) } }
        }
        #if DEBUG
        .task {
            if let server = UserDefaults.standard.string(forKey: "GSAMConnect") { NotificationRouter.shared.offeredServer = server }
            if UserDefaults.standard.bool(forKey: "GSAMNew") { enquiry = NewEnquiry() }
            if UserDefaults.standard.object(forKey: "GSAMLookStep") != nil { looksAround = true }
            // `-GSAMDemo signIn -GSAMSample YES`: straight into the sample company.
            if UserDefaults.standard.bool(forKey: "GSAMSample"), !Self.sampled { Self.sampled = true; await store.openSample() }
        }
        #endif
        // Only fills the address in, and never during a sign-in: they check it and tap Sign in.
        .onChange(of: NotificationRouter.shared.offeredServer, initial: true) { _, offered in
            guard let offered else { return }
            NotificationRouter.shared.offeredServer = nil
            guard !isStarting, !isWaiting else { return }
            store.serverAddress = offered
            scanned = offered
        }
        .sheet(item: $enquiry) { NewToGSAMView(asked: asked != nil, areas: $0.areas) }
        .fullScreenCover(isPresented: $looksAround, onDismiss: closedLookAround) {
            LookAroundView(onAsk: { asksNext = NewEnquiry(areas: $0); looksAround = false }, onOpen: { opensSample = true; looksAround = false })
        }
        .sheet(isPresented: approvalSheetBinding) {
            if case let .waitingForApproval(url) = store.state {
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
    }

    #if DEBUG
    /// The test switch opens the sample once, so Leave can be tried.
    private static var sampled = false
    #endif

    private func closedLookAround() {
        enquiry = asksNext
        asksNext = nil
        if opensSample { opensSample = false; Task { await store.openSample() } }
    }

    private var newcomerFirst: Bool { neverSignedIn && scanned == nil }

    @ViewBuilder private var signIn: some View {
        SettingsSection {
            TextField("Your GSAM address", text: $store.serverAddress)
                .font(GS.font(.body))
                .keyboardType(.URL)
                .textContentType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityLabel("GSAM server address")
        } header: {
            Text(newcomerFirst ? "Already have GSAM?" : "Server")
        } footer: {
            if let scanned, scanned == store.serverAddress {
                // In full: the field cuts off a long address at its end, the part that says whose it is.
                Text("Filled in from your link: \(scanned.replacingOccurrences(of: "https://", with: "")). Check it is your company's address before you sign in.")
            } else {
                Text("The address you open GSAM at in the browser. A signed-in device can show it as a code to scan: Settings, Another device. If your company uses Tailscale, turn it on first.")
            }
        }

        if case let .signedOut(message?) = store.state {
            SettingsSection {
                Label(message, systemImage: "exclamationmark.triangle.fill")
                    .font(GS.font(.subheadline, .medium))
                    .foregroundStyle(GS.destructive)
                    .accessibilityLabel("Error: \(message)")
            }
        }

        VStack(alignment: .leading, spacing: 8) {
            Button {
                Task {
                    isStarting = true
                    await store.startSignIn()
                    isStarting = false
                }
            } label: {
                HStack(spacing: 8) {
                    if isStarting, !isWaiting {
                        ProgressView().tint(GS.primaryForeground)
                    }
                    Text("Sign in with GSAM")
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(isStarting || store.serverAddress.trimmingCharacters(in: .whitespaces).isEmpty)
            Text("GSAM opens its sign-in page. Sign in with your GSAM login and tap Approve.")
                .font(GS.font(.caption))
                .foregroundStyle(GS.mutedForeground)
                .gsOffLines()
                .padding(.horizontal, 8)
        }
    }

    private var newcomer: some View {
        SettingsSection {
            Button { enquiry = NewEnquiry() } label: {
                SettingsChevron { enquiryLabel }
                    .font(GS.font(.body))
            }
            .buttonStyle(.plain)
            Button { looksAround = true } label: {
                SettingsChevron { SettingsLabel(title: "Look around first", symbol: "eye", subtitle: "Try a sample company, no sign-in") }
                    .font(GS.font(.body))
            }
            .buttonStyle(.plain)
        }
    }

    private var enquiryLabel: SettingsLabel {
        if draft != nil { return SettingsLabel(title: "Finish your enquiry", symbol: "square.and.pencil", subtitle: "Your answers are saved on this device") }
        if let asked { return SettingsLabel(title: "Your GSAM enquiry", symbol: "sparkles", subtitle: "Started \(asked.formatted(.dateTime.day().month())). See what happens next") }
        return SettingsLabel(title: "New to GSAM?", symbol: "sparkles", subtitle: "Ask for your own digital office")
    }

    private var asked: Date? { askedAt > 0 ? Date(timeIntervalSince1970: askedAt) : nil }

    private var isWaiting: Bool {
        if case .waitingForApproval = store.state { return true }
        return false
    }

    /// Open while the server waits for John to approve. Closing it by hand
    /// cancels the sign-in.
    private var approvalSheetBinding: Binding<Bool> {
        Binding(
            get: { isWaiting },
            set: { isPresented in
                if !isPresented, isWaiting {
                    Task { await store.cancelSignIn() }
                }
            }
        )
    }
}

/// The GSAM approval page in Safari, inside the app.
struct SafariView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
