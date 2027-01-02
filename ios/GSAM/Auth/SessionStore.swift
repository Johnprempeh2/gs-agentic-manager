import Foundation
import Observation
import UIKit
import UserNotifications

/// A signed-in GSAM session: who John is, which companies he can see, and a
/// client that sends his token.
struct Session: Equatable, Sendable {
    let client: GSAMClient
    let account: Account
    private let signedInTo: [Company]
    /// With any lead chosen since sign-in, wherever it was chosen.
    var companies: [Company] { signedInTo.map(client.leads.applied) }

    init(client: GSAMClient, account: Account, companies: [Company]) {
        self.client = client
        self.account = account
        signedInTo = companies
    }

    /// Home starts again when this changes: another person, or a company that joined, left or was renamed.
    /// Not for a new logo: that would close the page someone just added it on.
    var homeID: String {
        let companies = signedInTo.map { company in
            var company = company
            company.logoUrl = nil
            return "\(company)"
        }
        return ([account.userId] + companies).joined(separator: "\n")
    }

    static func == (lhs: Session, rhs: Session) -> Bool {
        lhs.client.baseURL == rhs.client.baseURL && lhs.account == rhs.account && lhs.companies == rhs.companies
    }
}

/// Signs in with the GSAM login, keeps the token in the token store, and
/// signs out. The sign-in is the challenge flow the gsam CLI uses: the app
/// asks for a challenge, John approves it on the GSAM sign-in page, and the
/// app polls until the server says approved.
@MainActor
@Observable
final class SessionStore {
    enum State: Equatable {
        case restoring
        case signedOut(message: String?)
        case waitingForApproval(URL)
        case signedIn(Session)
        /// A saved sign-in exists, but the server did not answer.
        case unreachable(message: String)
    }

    private(set) var state: State = .restoring
    var serverAddress: String

    @ObservationIgnored private let tokenStore: TokenStore
    @ObservationIgnored private let transport: HTTPTransport
    @ObservationIgnored private let cache: ResponseCache?
    /// Chat messages waiting to send; cleared with the sign-in.
    @ObservationIgnored private let outbox: Outbox?
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private let protectedDataAvailable: @MainActor () -> Bool
    @ObservationIgnored private let sampleOpened: @MainActor (Bool) -> Void
    @ObservationIgnored private var pollTask: Task<Void, Never>?
    @ObservationIgnored private var pendingChallenge: (client: GSAMClient, challenge: CLIAuthChallenge)?
    /// Signed in from the saved account because the server did not answer;
    /// checked with the server again once it does.
    @ObservationIgnored private(set) var isOfflineSession = false

    static let serverAddressKey = "gsam.serverAddress"
    /// Who signed in last (id, name, email), for opening the app offline.
    /// Never the token: that stays in the token store.
    static let savedAccountKey = "gsam.savedAccount"

    init(
        tokenStore: TokenStore = KeychainTokenStore(),
        transport: HTTPTransport = URLSession.shared,
        defaults: UserDefaults = .standard,
        cache: ResponseCache? = nil,
        outbox: Outbox? = nil,
        sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) },
        protectedDataAvailable: @escaping @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable },
        sampleOpened: @escaping @MainActor (Bool) -> Void = { SampleCompany.isOpen = $0; if !$0 { SampleCompany.logo = nil; Faces.shared.keep([(SampleCompany.id, nil, nil)]) }; SampleGuide.shared.reset() }
    ) {
        self.sampleOpened = sampleOpened
        self.protectedDataAvailable = protectedDataAvailable
        self.tokenStore = tokenStore
        self.transport = transport
        self.cache = cache
        self.outbox = outbox
        self.defaults = defaults
        self.sleep = sleep
        serverAddress = defaults.string(forKey: Self.serverAddressKey) ?? ""
    }

    /// The server address John typed, as a URL, or nil with a reason.
    func validatedServerURL() -> Result<URL, SignInError> {
        Self.serverURL(from: serverAddress)
    }

    /// Siri reads the saved address with this too, outside the app's screens.
    nonisolated static func serverURL(from address: String) -> Result<URL, SignInError> {
        let text = address.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .failure(.missingAddress) }
        guard !text.contains(where: \.isWhitespace) else { return .failure(.invalidAddress) }
        // People type "gsam.example.ts.net:3100", as a browser lets them.
        guard let url = URL(string: text.contains("://") ? text : "https://" + text), let scheme = url.scheme?.lowercased(), url.host != nil else {
            return .failure(.invalidAddress)
        }
        guard scheme == "https" else { return .failure(.insecureAddress) }
        return .success(url)
    }

    // MARK: Restore

    func restore() async {
        if defaults.string(forKey: Self.serverAddressKey) == nil, protectedDataAvailable() {
            forgetStaleSignIn()
        }
        guard case let .success(url) = validatedServerURL(), let token = try? tokenStore.read() else {
            state = .signedOut(message: nil)
            return
        }
        let client = GSAMClient(baseURL: url, token: token, transport: transport, cache: cache)
        // Home opens at once on what the last visit saved, as it does with no
        // network, and the sign-in is checked behind it: a 401 still signs out.
        if let account = savedAccount(), let companies = try? await SavedAnswers.read({ try await client.companies() }) {
            isOfflineSession = true
            state = .signedIn(Session(client: client, account: account, companies: companies))
            await revalidate()
            return
        }
        await loadSession(client: client, offlineFallback: true)
    }

    /// No saved address means a fresh install: deleting the app clears its
    /// settings, but the Keychain keeps the old token and the widgets' copy.
    /// Nothing can use that token without the address, yet the widgets, share
    /// sheet and notification extension would, so both go. A sign-in saves the
    /// address before the token, so this never removes a new sign-in. Skipped
    /// while the phone is locked, when the settings may only look empty.
    private func forgetStaleSignIn() {
        try? tokenStore.delete()
        WidgetBridge.publish(server: nil, token: nil)
    }

    private func loadSession(client: GSAMClient, offlineFallback: Bool = false) async {
        // Both answers, even when one fails, so an offline start can use the saved companies.
        async let accountRead = Self.result { try await client.account() }
        async let companiesRead = Self.result { try await client.companies() }
        let (account, companies) = await (accountRead, companiesRead)
        switch (account, companies) {
        case let (.success(account), .success(companies)):
            saveAccount(account)
            isOfflineSession = false
            state = .signedIn(Session(client: client, account: account, companies: companies))
        case (.failure(GSAMError.signedOut), _), (_, .failure(GSAMError.signedOut)):
            sessionEnded()
        case let (.failure(GSAMError.cannotReach), .success(companies)) where offlineFallback:
            // No network at a cold start: the saved account and the saved
            // company list open Home with the Offline banner. Changes still
            // go to the server, and fail, until it answers.
            if let saved = savedAccount() {
                isOfflineSession = true
                state = .signedIn(Session(client: client, account: saved, companies: companies))
            } else {
                state = .unreachable(message: GSAMError.cannotReach.localizedDescription)
            }
        case let (.failure(error), _), let (_, .failure(error)):
            state = .unreachable(message: error.localizedDescription)
        }
    }

    private nonisolated static func result<T: Sendable>(_ read: @Sendable () async throws -> T) async -> Result<T, Error> {
        do { return .success(try await read()) } catch { return .failure(error) }
    }

    /// After an offline start, once the server answers again: check the
    /// sign-in. A 401 signs out; no answer yet keeps the offline session.
    func revalidate() async {
        guard isOfflineSession, case let .signedIn(session) = state else { return }
        do {
            async let account = session.client.account()
            async let companies = session.client.companies()
            let fresh = try await Session(client: session.client, account: account, companies: companies)
            saveAccount(fresh.account)
            isOfflineSession = false
            if fresh != session { state = .signedIn(fresh) }
        } catch GSAMError.signedOut {
            sessionEnded()
        } catch {}
    }

    private func saveAccount(_ account: Account) {
        defaults.set(try? JSONEncoder().encode(account), forKey: Self.savedAccountKey)
        // They have their GSAM now.
        defaults.removeObject(forKey: GSAMEnquiry.askedKey)
        defaults.removeObject(forKey: GSAMEnquiry.draftKey)
    }

    private func savedAccount() -> Account? {
        defaults.data(forKey: Self.savedAccountKey).flatMap { try? JSONDecoder().decode(Account.self, from: $0) }
    }

    private func forgetAccount() {
        defaults.removeObject(forKey: Self.savedAccountKey)
        isOfflineSession = false
    }

    // MARK: Sign in

    func startSignIn() async {
        cancelPolling()
        let url: URL
        switch validatedServerURL() {
        case let .success(valid):
            url = valid
            defaults.set(serverAddress, forKey: Self.serverAddressKey)
        case let .failure(reason):
            state = .signedOut(message: reason.localizedDescription)
            return
        }
        let client = GSAMClient(baseURL: url, transport: transport, cache: cache)
        let challenge: CLIAuthChallenge
        do {
            challenge = try await client.createSignInChallenge()
        } catch {
            state = .signedOut(message: error.localizedDescription)
            return
        }
        guard let approvalURL = client.approvalURL(for: challenge) else {
            state = .signedOut(message: GSAMError.unreadableResponse.localizedDescription)
            return
        }
        pendingChallenge = (client, challenge)
        state = .waitingForApproval(approvalURL)
        pollTask = Task { await self.poll(client: client, challenge: challenge) }
        await pollTask?.value
    }

    private func poll(client: GSAMClient, challenge: CLIAuthChallenge) async {
        let interval = Duration.milliseconds(max(1000, challenge.suggestedPollIntervalMs ?? 1000))
        while !Task.isCancelled {
            if Date() >= challenge.expiresAt {
                finishPolling(.signedOut(message: SignInError.expired.localizedDescription))
                return
            }
            do {
                try await sleep(interval)
            } catch {
                return
            }
            let status: CLIAuthChallengeStatus.Status
            do {
                status = try await client.signInChallengeStatus(challenge).status
            } catch is CancellationError {
                return
            } catch {
                // A dropped connection or a rate limit while John is on the
                // approval page: keep waiting until the challenge expires.
                continue
            }
            guard !Task.isCancelled else { return }
            switch status {
            case .pending:
                continue
            case .approved:
                await completeSignIn(client: client.withToken(challenge.boardApiToken))
                return
            case .cancelled:
                finishPolling(.signedOut(message: SignInError.cancelled.localizedDescription))
                return
            case .expired:
                finishPolling(.signedOut(message: SignInError.expired.localizedDescription))
                return
            }
        }
    }

    private func completeSignIn(client: GSAMClient) async {
        pendingChallenge = nil
        guard let token = client.token else { return }
        do {
            try tokenStore.save(token)
        } catch {
            state = .signedOut(message: SignInError.keychain.localizedDescription)
            return
        }
        await loadSession(client: client)
    }

    private func finishPolling(_ next: State) {
        pendingChallenge = nil
        state = next
    }

    private func cancelPolling() {
        pollTask?.cancel()
        pollTask = nil
    }

    /// John closed the approval page without approving.
    func cancelSignIn() async {
        cancelPolling()
        let pending = pendingChallenge
        pendingChallenge = nil
        state = .signedOut(message: nil)
        if let pending {
            try? await pending.client.cancelSignInChallenge(pending.challenge)
        }
    }

    // MARK: The sample company

    /// The whole app on a made-up company: no address, no token, nothing saved. Leaving it is `signOut`.
    func openSample() async {
        cancelPolling()
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(did: { step in Task { @MainActor in SampleGuide.shared.did(step) } }))
        guard let account = try? await client.account(), let companies = try? await client.companies() else { return }
        sampleOpened(true)
        state = .signedIn(Session(client: client, account: account, companies: companies))
    }

    // MARK: Sign out

    func signOut() async {
        cancelPolling()
        if case let .signedIn(session) = state, !session.isSample {
            // Best effort: the token is gone from the phone either way.
            await RemotePush.unregister(client: session.client)
            try? await session.client.revokeCurrentToken()
        }
        clearLocalData()
        state = .signedOut(message: nil)
    }

    /// A screen got 401: the token expired or was revoked on the server.
    /// The server already dropped it, so there is nothing to unregister.
    func sessionEnded() {
        cancelPolling()
        clearLocalData()
        state = .signedOut(message: GSAMError.signedOut.localizedDescription)
    }

    /// Everything the sign-in left on the phone, for sign-out and a 401 alike:
    /// the token (the app's and the widgets'), the saved account, saved
    /// answers, the outbox, iPhone search, the Live Activity, alerts waiting or
    /// shown (the daily rhythm too), the badge, recent searches, saved
    /// stories, pictures, an unsent meeting note, a sent enquiry and the lead chat unpinned on this phone.
    private func clearLocalData() {
        WidgetBridge.publish(server: nil, token: nil)
        Spotlight.clear()
        LiveActivityController.endAll()
        try? tokenStore.delete()
        forgetAccount()
        cache?.clear()
        outbox?.clear()
        RecentSearches(defaults: defaults).clear()
        for key in [DecisionAlerts.seenKey, DailyRhythm.countsKey, SavedStory.key, FollowedRank.key, FollowedPlan.key, RemotePush.deliveringKey, ChatPins.leadUnpinnedKey, MeetingsModel.unsentKey] {
            defaults.removeObject(forKey: key)
        }
        // Someone who asked for their own from inside the sample still has that enquiry.
        if case let .signedIn(session) = state, session.isSample {} else { defaults.removeObject(forKey: GSAMEnquiry.sentKey) }
        sampleOpened(false)
        let alerts = UNUserNotificationCenter.current()
        alerts.removeAllPendingNotificationRequests()
        alerts.removeAllDeliveredNotifications()
        alerts.setBadgeCount(0, withCompletionHandler: nil)
        AvatarCache.shared.images.removeAllObjects()
        URLCache.shared.removeAllCachedResponses()
        try? FileManager.default.removeItem(at: PreviewFiles.folder)
    }
}

/// Deliverables and chat files saved for Quick Look and the review screen.
/// One folder, so sign-out deletes them all.
enum PreviewFiles {
    static var folder: URL { FileManager.default.temporaryDirectory.appending(path: "gsam-previews") }
}

enum SignInError: Error, Equatable, LocalizedError {
    case missingAddress
    case invalidAddress
    case insecureAddress
    case cancelled
    case expired
    case keychain

    var errorDescription: String? {
        switch self {
        case .missingAddress:
            "Enter the GSAM server address."
        case .invalidAddress:
            "That is not a server address. Use the full address, for example https://gsam.example.ts.net:3100."
        case .insecureAddress:
            "Use the https address of the GSAM server."
        case .cancelled:
            "Sign-in was cancelled. Try again."
        case .expired:
            "Sign-in timed out. Try again."
        case .keychain:
            "This device could not save your sign-in. Try again."
        }
    }
}
