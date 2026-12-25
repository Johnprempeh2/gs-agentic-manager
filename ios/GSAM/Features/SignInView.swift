import SafariServices
import SwiftUI

struct SignInView: View {
    @Bindable var store: SessionStore
    @State private var isStarting = false
    @State private var isNew = false
    @State private var looksAround = false
    /// Ask for a GSAM once "Look around" has closed.
    @State private var asksNext = false

    var body: some View {
        NavigationStack {
            SettingsScroll(waves: true) {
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
                    Text("Your agents, decisions and messages, on your phone.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                .padding(.horizontal, 8)
                .padding(.top, 24)

                SettingsSection {
                    TextField("Your GSAM address", text: $store.serverAddress)
                        .font(GS.font(.body))
                        .keyboardType(.URL)
                        .textContentType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel("GSAM server address")
                } header: {
                    Text("Server")
                } footer: {
                    Text("The address you open GSAM at in the browser; your admin can send it. If your company uses Tailscale, turn it on first.")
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
                        .padding(.horizontal, 8)
                }

                SettingsSection {
                    Button { isNew = true } label: {
                        SettingsChevron { SettingsLabel(title: "New to GSAM?", symbol: "sparkles", subtitle: "Ask for your own digital office") }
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
            .tint(GS.primary)
            .gsReadableWidth(560)
            .toolbar(.hidden, for: .navigationBar)
        }
        #if DEBUG
        .task {
            if UserDefaults.standard.bool(forKey: "GSAMNew") { isNew = true }
            if UserDefaults.standard.object(forKey: "GSAMLookStep") != nil { looksAround = true }
        }
        #endif
        .sheet(isPresented: $isNew) { NewToGSAMView() }
        .fullScreenCover(isPresented: $looksAround, onDismiss: { if asksNext { asksNext = false; isNew = true } }) {
            LookAroundView { asksNext = true; looksAround = false }
        }
        .sheet(isPresented: approvalSheetBinding) {
            if case let .waitingForApproval(url) = store.state {
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
    }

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
