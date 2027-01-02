import AVFoundation
import MediaPlayer
import Observation
import UIKit

// "Your briefing": a minute of John's day, read in the lead agent's voice.
// The script is built from the same API answers Today shows; the voice is the
// server's read-aloud (POST /api/companies/:id/speech, WAV), else this
// iPhone's own en-GB voice, so it always plays.

/// What the briefing talks about. Plain values, so the script is testable.
struct BriefingFacts: Equatable, Sendable {
    struct Decision: Equatable, Sendable {
        let title: String
        /// The agent waiting on John, when the card names one.
        let waiting: String?
        /// The card's kind: approval, question, connection…
        var kind = "decision"
    }

    var name: String?
    var lead: String?
    /// Nil when it could not be checked: "Nothing needs you" is only said when it is known.
    var decisionCount: Int? = 0
    var decisions: [Decision] = []
    var late: [String] = []
    var due: [String] = []
    var finishedCount = 0
    var finished: [String] = []
    var working: [String] = []
    /// Agents that stopped on a problem.
    var stuck: [String] = []
    /// Where John left off.
    var focus: String?
    /// The day's Intelligence headline.
    var news: String?
}

enum BriefingScript {
    /// About a minute of speech. The server reads up to 4000 (MAX_READ_ALOUD_CHARS).
    static let maxCharacters = 900

    /// The spoken script: short sentences, no IDs, links or markdown.
    static func build(_ facts: BriefingFacts, hour: Int) -> String {
        let part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"
        let name = facts.name.map(clean).flatMap { $0.isEmpty ? nil : $0 }
        let opening = [name.map { "\(part) \($0)." } ?? "\(part).",
                       facts.lead.map(clean).map { "It's \($0) with your briefing." }].compactMap { $0 }
        let closing = hour < 18 ? "That's your briefing. Have a good day." : "That's your briefing. Have a good evening."

        var body: [String] = []
        let decisions = facts.decisions.prefix(3)
        if facts.decisionCount == 0 {
            body.append(facts.stuck.isEmpty ? "Nothing needs you right now." : "Nothing is waiting for a decision.")
        } else {
            body.append(facts.decisionCount.map { $0 == 1 ? "One thing needs you." : "\(words($0, capital: true)) things need you." } ?? "I could not check everything that needs you.")
            for decision in decisions {
                let title = clean(decision.title)
                guard !title.isEmpty else { continue }
                switch (decision.waiting.map(clean), decision.kind) {
                case let (who?, "approval"): body.append("\(who) wants a yes on \(title).")
                case let (who?, "question"): body.append("\(who) has a question about \(title).")
                case let (who?, _): body.append("\(who) needs you on \(title).")
                default: body.append("\(title) is waiting for you.")
                }
            }
            let more = (facts.decisionCount ?? 0) - decisions.count
            if more > 0 { body.append("And \(words(more)) more in the app.") }
        }
        if let problem = stuck(facts.stuck) { body.append(problem) }
        if let first = facts.late.first.map(clean) {
            body.append(facts.late.count == 1 ? "One task is late: \(first)." : "\(words(facts.late.count, capital: true)) tasks are late, starting with \(first).")
        }
        if let first = facts.due.first.map(clean) {
            body.append(facts.due.count == 1 ? "Due today: \(first)." : "\(words(facts.due.count, capital: true)) tasks are due today, starting with \(first).")
        }
        let finished = facts.finished.prefix(2).map(clean)
        let finishedCount = max(facts.finishedCount, facts.finished.count)
        if let first = finished.first {
            let including = finished.count > 1 ? "\(first) and \(finished[1])" : first
            body.append(finishedCount == 1 ? "Since yesterday, one task finished: \(first)." : "Since yesterday, \(words(finishedCount)) tasks finished, including \(including).")
        }
        let working = facts.working.map(clean)
        switch working.count {
        case 0: body.append("No one is working right now.")
        case 1: body.append("\(working[0]) is working now.")
        case 2: body.append("\(working[0]) and \(working[1]) are working now.")
        default: body.append("\(working[0]), \(working[1]) and \(words(working.count - 2)) more are working now.")
        }
        if let focus = facts.focus.map(clean), !focus.isEmpty {
            body.append("You left off on \(focus).")
        }
        // Not `clean`: it takes a name like "GPT-6" for a task ID.
        if let news = IntelligenceModel.say(facts.news) { body.append("In the news: \(news)") }

        // Keep under the cap: drop whole sentences from the end of the body.
        var lines = opening + body + [closing]
        while lines.joined(separator: " ").count > maxCharacters, lines.count > opening.count + 1 {
            lines.remove(at: lines.count - 2)
        }
        return lines.joined(separator: " ")
    }

    /// Who stopped on a problem, in a sentence; Siri says the same.
    static func stuck(_ names: [String]) -> String? {
        switch names.count {
        case 0: nil
        case 1...3: "\(names.map(clean).formatted(.list(type: .and).locale(Locale(identifier: "en_GB")))) stopped on a problem and \(names.count == 1 ? "needs" : "need") your help."
        default: "\(words(names.count, capital: true)) agents stopped on a problem and need your help."
        }
    }

    /// The script's sentences, for the caption.
    static func sentences(_ script: String) -> [String] {
        var out: [String] = []
        script.enumerateSubstrings(in: script.startIndex..., options: .bySentences) { sentence, _, _, _ in
            if let sentence = sentence?.trimmingCharacters(in: .whitespaces), !sentence.isEmpty { out.append(sentence) }
        }
        return out
    }

    /// A title as it should sound: no links, task IDs or markdown, at most a short line.
    static func clean(_ text: String) -> String { clean(text, limit: 90) }

    /// The same, at most `limit` characters.
    static func clean(_ text: String, limit: Int) -> String {
        var text = text
            .replacing(/\[([^\]]*)\]\([^)]*\)/) { String($0.output.1) }
            .replacing(/https?:\/\/\S+/, with: "")
            .replacing(/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/, with: "")
            .replacing(/\b[A-Z][A-Z0-9]+-\d+\b:?/, with: "")
            .replacing(/[*_`#\[\]<>|~\\]/, with: "")
            .replacing(/\s+/, with: " ")
            .trimmingCharacters(in: CharacterSet(charactersIn: " .:;,-"))
        if text.count > limit {
            let head = text.prefix(limit)
            text = String(head[..<(head.lastIndex(of: " ") ?? head.endIndex)])
        }
        return text
    }

    /// "five", for numbers a voice reads better as words.
    static func words(_ number: Int, capital: Bool = false) -> String {
        guard number <= 20 else { return "\(number)" }
        let formatter = NumberFormatter()
        formatter.numberStyle = .spellOut
        formatter.locale = Locale(identifier: "en_GB")
        let word = formatter.string(from: number as NSNumber) ?? "\(number)"
        return capital ? word.prefix(1).uppercased() + word.dropFirst() : word
    }
}

/// The facts behind a briefing, the lead agent, and the company whose voice reads it.
struct BriefingSource: Sendable {
    var facts = BriefingFacts()
    var lead: Agent?
    var companyId: String?

    /// Reads what Today reads: the account, decisions, the morning summary and agents.
    static func load(client: GSAMClient, today: String = YourDayModel.isoDay(Date())) async throws -> BriefingSource {
        var source = BriefingSource()
        source.facts.name = (try? await client.account())?.user?.name?.split(separator: " ").first.map(String.init)
        let companies = try await client.companies()
        var cards: [CompanyDecision] = []
        var checkedAll = true
        for company in companies {
            async let feed = try? client.decisionsFeed(companyId: company.id)
            async let summary = try? client.morningSummary(companyId: company.id)
            async let agents = client.agents(companyId: company.id)
            async let news = client.latestHeadline(companyId: company.id)
            let live = try await agents.filter { $0.status != "terminated" }
            if source.lead == nil, let lead = live.lead(preferring: company.defaultChatAgentId) {
                source.lead = lead
                source.companyId = company.id
            }
            let headline = await news
            source.facts.news = source.facts.news ?? headline
            source.facts.working += live.filter(\.isWorking).map(\.name)
            source.facts.stuck += live.filter { $0.status == "error" }.map(\.name)
            if let feed = await feed {
                cards += feed.cards.filter { $0.atDesk == nil }.map { CompanyDecision(company: company, card: $0, agents: []) }
            } else {
                checkedAll = false
            }
            if let summary = await summary {
                let lines = YourDayModel.lines(for: summary, company: company, today: today)
                source.facts.late += lines.filter { $0.kind == .late }.map(\.title)
                source.facts.due += lines.filter { $0.kind == .due }.map(\.title)
                source.facts.finished += lines.filter { $0.kind == .done }.map(\.title)
                source.facts.finishedCount += summary.finished.count
                source.facts.focus = source.facts.focus ?? summary.handoff?.focus?.text
            }
        }
        let ordered = DecisionsModel.ordered(cards)
        source.facts.decisionCount = checkedAll ? ordered.count : nil
        source.facts.decisions = ordered.prefix(3).map { .init(title: $0.card.title, waiting: $0.card.waiting?.name, kind: $0.card.kind) }
        source.facts.lead = source.lead?.name
        source.companyId = source.companyId ?? companies.first?.id
        return source
    }
}

/// Where the voice comes from.
enum BriefingVoice: Equatable {
    /// The server's read-aloud WAV, in the agents' voice.
    case server(Data, truncated: Bool)
    /// Speech is off or failed: this iPhone reads it.
    case device

    static func choose(client: GSAMClient, companyId: String?, text: String, timeout: TimeInterval = 120) async -> BriefingVoice {
        guard let companyId else { return .device }
        do {
            let spoken = try await client.speech(companyId: companyId, text: text, timeout: timeout)
            return .server(spoken.audio, truncated: spoken.truncated)
        } catch {
            return .device
        }
    }
}

extension GSAMClient {
    /// Reads text aloud in the voice-note voice (server/src/routes/voice-calls.ts):
    /// WAV, with `X-Speech-Truncated: 1` when the text was cut.
    func speech(companyId: String, text: String, timeout: TimeInterval = 120) async throws -> (audio: Data, truncated: Bool) {
        var request = try makeRequest("POST", "/api/companies/\(companyId)/speech", body: ["text": text])
        request.setValue("audio/wav", forHTTPHeaderField: "Accept")
        request.timeoutInterval = timeout
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await transport.send(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw GSAMError.cannotReach
        }
        guard let http = response as? HTTPURLResponse else { throw GSAMError.unreadableResponse }
        try Self.check(http, data: data)
        return (data, http.value(forHTTPHeaderField: "X-Speech-Truncated") == "1")
    }
}

/// Plays the briefing: with the screen locked, in AirPods, and on the lock
/// screen's Now Playing. One briefing at a time, shared with Siri.
@MainActor
@Observable
final class BriefingPlayer: NSObject {
    static let shared = BriefingPlayer()

    enum Phase: Equatable { case idle, preparing, playing, paused, failed(String) }

    private(set) var phase: Phase = .idle
    private(set) var lead: Agent?
    private(set) var sentences: [String] = []
    /// Characters the iPhone voice has reached (device voice only).
    private(set) var deviceOffset = 0
    private(set) var onDevice = false

    @ObservationIgnored private var script = ""
    /// What is playing: the briefing, an agent's answer or a day of Intelligence.
    private(set) var title = BriefingPlayer.briefingTitle
    static let briefingTitle = "Your briefing"
    static let newsTitle = "Intelligence"
    @ObservationIgnored private var player: AVAudioPlayer?
    @ObservationIgnored private let synthesizer = AVSpeechSynthesizer()
    @ObservationIgnored private var utterance: AVSpeechUtterance?
    @ObservationIgnored private var deviceBase = 0
    @ObservationIgnored private var artwork: UIImage?
    @ObservationIgnored private var job: Task<Void, Never>?

    /// How loud it reads. Silent in the demo and the tests: they came out of the Mac's speakers.
    #if DEBUG
    static var voiceVolume: Float = DemoMode.fromLaunchArguments() == nil ? 1 : 0
    #else
    static let voiceVolume: Float = 1
    #endif

    /// The iPhone voice's pace, for its clock (it has no duration).
    static let charactersPerSecond = 14.0

    /// How fast it reads, kept on this iPhone. The rate is the iPhone voice's
    /// own scale, which is not even: these were timed on its en-GB voice.
    static let speeds: [(speed: Double, rate: Float)] = [(1, 0.5), (1.25, 0.545), (1.5, 0.59), (2, 0.68)]
    static let speedKey = "gsam.listenSpeed"
    private(set) var speed = BriefingPlayer.speeds.map(\.speed).first { $0 == UserDefaults.standard.double(forKey: BriefingPlayer.speedKey) } ?? 1
    /// A phone call paused it, so the end of the call may start it again.
    @ObservationIgnored private var wasInterrupted = false

    override init() {
        super.init()
        synthesizer.delegate = self
        Self.registerRemoteCommands()
        let center = NotificationCenter.default
        center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] note in
            let began = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue
            let options = AVAudioSession.InterruptionOptions(rawValue: note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            MainActor.assumeIsolated { self?.interrupted(began: began, resumes: options.contains(.shouldResume)) }
        }
        center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
            guard note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            MainActor.assumeIsolated { self?.headphonesRemoved() }
        }
    }

    /// A phone call or an alarm took the sound, or gave it back.
    func interrupted(began: Bool, resumes: Bool = false) {
        if began {
            wasInterrupted = phase == .playing
            pause()
        } else {
            if wasInterrupted, resumes { resume() }
            wasInterrupted = false
        }
    }

    /// Your day is not for the room: headphones out or gone, it waits.
    func headphonesRemoved() {
        pause()
        VoiceNotePlayer.pauseCurrent()
    }

    /// Another sound in GSAM starts: a call, a voice note, the microphone.
    func giveWay() {
        phase == .preparing ? stop() : pause()
    }

    /// The next speed, and back to the first after the last.
    func nextSpeed() {
        let index = Self.speeds.firstIndex { $0.speed == speed } ?? 0
        speed = Self.speeds[(index + 1) % Self.speeds.count].speed
        UserDefaults.standard.set(speed, forKey: Self.speedKey)
        guard isActive else { return }
        if let player { player.rate = Float(speed) } else { speakOnDevice(from: deviceOffset, paused: phase == .paused) }
        updateNowPlaying()
    }

    var isActive: Bool { phase == .playing || phase == .paused }

    var duration: TimeInterval {
        if let player { return player.duration }
        return Double(script.count) / Self.charactersPerSecond
    }

    var elapsed: TimeInterval {
        if let player { return player.currentTime }
        return Double(deviceOffset) / Self.charactersPerSecond
    }

    var progress: Double {
        duration > 0 ? min(1, elapsed / duration) : 0
    }

    /// The sentence being read, found by how far through the script it is.
    var caption: String? {
        guard isActive, !sentences.isEmpty else { return nil }
        let total = sentences.reduce(0) { $0 + $1.count }
        let reached = Double(total) * progress
        var sum = 0
        for sentence in sentences {
            sum += sentence.count
            if Double(sum) > reached { return sentence }
        }
        return sentences.last
    }

    /// Builds the briefing and plays it; resumes when paused.
    func start(client: GSAMClient) {
        switch phase {
        case .paused: resume(); return
        case .preparing, .playing: return
        default: break
        }
        title = Self.briefingTitle
        phase = .preparing
        job = Task {
            do {
                let source = try await BriefingSource.load(client: client)
                let script = BriefingScript.build(source.facts, hour: Calendar.current.component(.hour, from: Date()))
                let voice = await BriefingVoice.choose(client: client, companyId: source.companyId, text: script)
                guard !Task.isCancelled else { return }
                lead = source.lead
                artwork = nil
                if let path = source.lead?.avatarPath { artwork = await AvatarCache.shared.image(path: path, client: client) }
                play(script, voice: voice)
            } catch is CancellationError {
                phase = .idle
            } catch GSAMError.signedOut {
                phase = .failed("Your sign-in has ended. Sign in again to hear your briefing.")
            } catch {
                phase = .failed("Could not get your briefing. \(error.localizedDescription)")
            }
        }
    }

    /// Reads an agent's reply in the server voice, for "Ask an agent".
    /// False when the server has no voice to give in time: Siri reads it then.
    func playReply(_ text: String, from agent: Agent, companyId: String, client: GSAMClient) async -> Bool {
        guard case let .server(data, _) = await BriefingVoice.choose(client: client, companyId: companyId, text: text, timeout: 10) else {
            return false
        }
        stop()
        title = "\(agent.name)'s answer"
        lead = agent
        artwork = nil
        play(text, voice: .server(data, truncated: false))
        return phase == .playing
    }

    /// Reads any text aloud under its own title, in the agents' voice when
    /// the server has one. Starts over whatever was playing.
    func read(_ text: String, title: String, companyId: String, client: GSAMClient) {
        stop()
        self.title = title
        lead = nil
        artwork = nil
        phase = .preparing
        job = Task {
            let voice = await BriefingVoice.choose(client: client, companyId: companyId, text: text, timeout: 60)
            guard !Task.isCancelled else { return }
            play(text, voice: voice)
        }
    }

    func toggle(client: GSAMClient) {
        phase == .playing ? pause() : start(client: client)
    }

    func pause() {
        guard phase == .playing else { return }
        if let player { player.pause() } else { synthesizer.pauseSpeaking(at: .word) }
        phase = .paused
        updateNowPlaying()
    }

    func resume() {
        guard phase == .paused else { return }
        activateSession()
        if let player { player.play() } else { synthesizer.continueSpeaking() }
        phase = .playing
        updateNowPlaying()
    }

    /// Back 15 seconds; the iPhone voice goes back to the start of that sentence.
    func skipBack() {
        guard isActive else { return }
        if let player {
            player.currentTime = max(0, player.currentTime - 15)
        } else {
            let target = max(0, deviceOffset - Int(15 * Self.charactersPerSecond))
            var start = 0
            for sentence in sentences {
                let next = start + sentence.count + 1
                if next > target { break }
                start = next
            }
            speakOnDevice(from: min(start, script.count), paused: phase == .paused)
        }
        updateNowPlaying()
    }

    func stop() {
        job?.cancel()
        player?.stop()
        player = nil
        utterance = nil
        synthesizer.stopSpeaking(at: .immediate)
        phase = .idle
        deviceOffset = 0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: Playing

    private func play(_ script: String, voice: BriefingVoice) {
        self.script = script
        sentences = BriefingScript.sentences(script)
        deviceOffset = 0
        activateSession()
        if case let .server(data, _) = voice, let player = try? AVAudioPlayer(data: data) {
            player.delegate = self
            player.enableRate = true
            player.rate = Float(speed)
            player.volume = Self.voiceVolume
            self.player = player
            onDevice = false
            phase = player.play() ? .playing : .failed("Could not play your briefing.")
        } else {
            player = nil
            onDevice = true
            speakOnDevice(from: 0, paused: false)
            phase = .playing
        }
        updateNowPlaying()
    }

    private func speakOnDevice(from offset: Int, paused: Bool) {
        let text = String(script.dropFirst(offset))
        deviceBase = offset
        deviceOffset = offset
        let next = AVSpeechUtterance(string: text)
        next.voice = Self.bestVoice
        next.volume = Self.voiceVolume
        next.rate = Self.speeds.first { $0.speed == speed }?.rate ?? AVSpeechUtteranceDefaultSpeechRate
        utterance = next
        synthesizer.stopSpeaking(at: .immediate)
        synthesizer.speak(next)
        if paused { synthesizer.pauseSpeaking(at: .immediate) }
    }

    /// The best en-GB voice installed (premium, then enhanced), else the default.
    private static var bestVoice: AVSpeechSynthesisVoice? {
        AVSpeechSynthesisVoice.speechVoices()
            .filter { $0.language == "en-GB" }
            .max { $0.quality.rawValue < $1.quality.rawValue }
            ?? AVSpeechSynthesisVoice(language: "en-GB")
    }

    private func finished() {
        player = nil
        utterance = nil
        phase = .idle
        deviceOffset = 0
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Plays in silent mode, with the screen locked and through AirPods.
    private func activateSession() {
        VoiceNotePlayer.pauseCurrent()
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
    }

    // MARK: Lock screen

    private func updateNowPlaying() {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: lead?.name ?? "GSAM",
            MPMediaItemPropertyPlaybackDuration: duration,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: phase == .playing ? speed : 0.0,
        ]
        if let artwork { info[MPMediaItemPropertyArtwork] = Self.artwork(artwork) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    /// Outside the main actor: the system asks for the picture on its own queue.
    nonisolated private static func artwork(_ image: UIImage) -> MPMediaItemArtwork {
        MPMediaItemArtwork(boundsSize: image.size) { _ in image }
    }

    nonisolated private static func registerRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()
        func on(_ command: MPRemoteCommand, _ action: @escaping @MainActor @Sendable (BriefingPlayer) -> Void) {
            command.isEnabled = true
            command.addTarget { _ in
                Task { @MainActor in action(BriefingPlayer.shared) }
                return .success
            }
        }
        on(center.playCommand) { $0.resume() }
        on(center.pauseCommand) { $0.pause() }
        on(center.togglePlayPauseCommand) { $0.phase == .playing ? $0.pause() : $0.resume() }
        center.skipBackwardCommand.preferredIntervals = [15]
        on(center.skipBackwardCommand) { $0.skipBack() }
    }
}

extension BriefingPlayer: AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.finished() }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange, utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let current = self.utterance, ObjectIdentifier(current) == id else { return }
            self.deviceOffset = self.deviceBase + characterRange.location
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        let id = ObjectIdentifier(utterance)
        Task { @MainActor in
            guard let current = self.utterance, ObjectIdentifier(current) == id else { return }
            self.finished()
        }
    }
}
