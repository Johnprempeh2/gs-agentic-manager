import SwiftUI
import UserNotifications

enum AppearanceChoice: String, CaseIterable, Identifiable {
    case system, light, dark
    static let key = "gsam.appearance"
    var id: String { rawValue }
    var label: String { rawValue.capitalized }
    var scheme: ColorScheme? {
        switch self {
        case .system: nil
        case .light: .light
        case .dark: .dark
        }
    }
}

/// Settings: who is signed in, decision alerts, look, and the web for the rest.
struct SettingsView: View {
    @Environment(\.account) private var account
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @AppStorage(AppearanceChoice.key) private var appearance = AppearanceChoice.system.rawValue
    @State private var alerts: UNAuthorizationStatus = .notDetermined
    @State private var webPage: WebPage?
    @State private var checking = false
    @State private var checkResult: String?
    @State private var confirmingSignOut = false
    @State private var showsTour = false
    @AppStorage(ReportProblem.shakeKey) private var shakeToReport = true

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 14) {
                        Avatar(name: account.name ?? "?", size: 52)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(account.name ?? "Signed in")
                                .font(GS.font(.headline, .bold))
                            if let email = account.email, email != account.name {
                                Text(email).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                            }
                            if let host = account.host {
                                Label(host, systemImage: "lock.shield")
                                    .font(GS.font(.caption))
                                    .foregroundStyle(GS.mutedForeground)
                            }
                        }
                    }
                    .padding(.vertical, 4)
                    .accessibilityElement(children: .combine)
                }

                Section {
                    switch alerts {
                    case .authorized, .provisional, .ephemeral:
                        Label("Decision alerts are on", systemImage: "bell.badge.fill")
                            .foregroundStyle(GS.primary)
                        Text(RemotePush.serverDelivers
                             ? "Instant: GSAM sends them the moment something needs you."
                             : "Checked in the background when iOS allows, usually within the hour.")
                            .font(GS.font(.footnote))
                            .foregroundStyle(GS.mutedForeground)
                        Button {
                            Task {
                                checking = true
                                let count = await DecisionAlerts.check()
                                checking = false
                                checkResult = count == 0 ? "Nothing new." : "\(count) new."
                            }
                        } label: {
                            HStack {
                                Text("Check now")
                                Spacer()
                                if checking { ProgressView() } else if let checkResult { Text(checkResult).foregroundStyle(GS.mutedForeground) }
                            }
                        }
                    case .denied:
                        Label("Alerts are off in iOS Settings", systemImage: "bell.slash")
                        Button("Open iOS Settings") {
                            if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                        }
                    default:
                        Button {
                            Task {
                                _ = await DecisionAlerts.requestPermission()
                                await RemotePush.start()
                                alerts = await DecisionAlerts.permission()
                                await DecisionAlerts.check()
                            }
                        } label: {
                            Label("Turn on decision alerts", systemImage: "bell.badge")
                        }
                    }
                    NavigationLink {
                        NotificationSettingsView()
                    } label: {
                        Label("What to hear about", systemImage: "slider.horizontal.3")
                    }
                } header: {
                    Text("Alerts")
                } footer: {
                    Text("Choose which notifications GSAM sends, summaries, quiet hours and pauses. The app icon shows how many decisions wait on you.")
                }

                Section("Appearance") {
                    Picker("Theme", selection: $appearance) {
                        ForEach(AppearanceChoice.allCases) { Text($0.label).tag($0.rawValue) }
                    }
                    .pickerStyle(.segmented)
                    .sensoryFeedback(.selection, trigger: appearance)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }

                Section("Today") { MeetingsSettingsToggle() }

                Section {
                    Button {
                        ReportProblem.shared.open()
                    } label: {
                        Label("Report a problem", systemImage: "ladybug")
                    }
                    Toggle(isOn: $shakeToReport) {
                        Label("Shake to report", systemImage: "iphone.gen3.radiowaves.left.and.right")
                    }
                } header: {
                    Text("Problems")
                } footer: {
                    Text("Sends your lead a task with a screenshot and the app's details. Shake the phone anywhere to start one.")
                }

                Section {
                    Button {
                        showsTour = true
                    } label: {
                        Label("Show the tour", systemImage: "sparkles")
                    }
                    WhatsNewSettingsRow { dismiss() }
                    if let url = account.webURL {
                        Button {
                            webPage = WebPage(url: url)
                        } label: {
                            Label("Open GSAM on the web", systemImage: "safari")
                        }
                    }
                } header: {
                    Text("Everything else")
                } footer: {
                    Text("Skills, routines, connectors and the rest of admin open in the website. Sign in once; Safari remembers you.")
                }

                Section {
                    Button("Sign out", role: .destructive) { confirmingSignOut = true }
                        .confirmationDialog("Sign out of GSAM on this device?", isPresented: $confirmingSignOut, titleVisibility: .visible) {
                            Button("Sign out", role: .destructive) {
                                dismiss()
                                account.signOut()
                            }
                        }
                } footer: {
                    Text("GSAM \(Self.version)")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 12)
                }
            }
            .font(GS.font(.body))
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .fullScreenCover(isPresented: $showsTour) {
                TourView { showsTour = false }
            }
            .sheet(item: $webPage) { page in
                SafariView(url: page.url).ignoresSafeArea()
            }
            .task { alerts = await DecisionAlerts.permission() }
        }
        .presentationDragIndicator(.visible)
    }

    static var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "?") (\(info?["CFBundleVersion"] as? String ?? "?"))"
    }
}
