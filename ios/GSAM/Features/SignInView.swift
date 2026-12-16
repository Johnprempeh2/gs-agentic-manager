import SafariServices
import SwiftUI

struct SignInView: View {
    @Bindable var store: SessionStore
    @State private var isStarting = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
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
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 4, bottom: 8, trailing: 4))
                }
                Section {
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
                        .font(GS.font(.footnote))
                }

                if case let .signedOut(message?) = store.state {
                    Section {
                        Label(message, systemImage: "exclamationmark.triangle.fill")
                            .font(GS.font(.subheadline, .medium))
                            .foregroundStyle(GS.destructive)
                            .accessibilityLabel("Error: \(message)")
                    }
                }

                Section {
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
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
                    .listRowBackground(Color.clear)
                    .padding(.horizontal, 1)
                    .disabled(isStarting || store.serverAddress.trimmingCharacters(in: .whitespaces).isEmpty)
                } footer: {
                    Text("GSAM opens its sign-in page. Sign in with your GSAM login and tap Approve.")
                        .font(GS.font(.footnote))
                }
            }
            .scrollContentBackground(.hidden)
            .gsReadableWidth(560)
            .background(GS.background)
            .toolbar(.hidden, for: .navigationBar)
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
