import AVFoundation
import Observation

// A hands-free voice call with an agent, the iPhone twin of the browser's
// ui/src/lib/voice-call-session.ts. Listens all the time, cuts each utterance
// at a natural pause, sends it as 16 kHz WAV (the format doc/VOICE-CALLS.md
// calls best), plays each sentence of the answer as it arrives, and stops
// talking as soon as the person talks over it.
//
// An answer is only cut off once the person can hear it: words said while the
// agent is still thinking are answered next, in order (GRE-7828). Every answer
// that played to the end is confirmed, so the server posts only the rest on
// the chat (GRE-7882).

/// Says when someone starts talking and when they have finished, from the
/// microphone level (ui/src/lib/voice-activity.ts).
///
/// An utterance always ends (GRE-9115): the room's level is learnt while the
/// person talks too, and a very long one is sent anyway. Before, steady noise
/// above the fixed quiet level kept John "talking" for good, so nothing was
/// sent and the agent never answered while the meter moved.
struct VoiceActivityDetector {
    enum Event: Equatable { case start, end }

    var threshold: Float = 0.02
    /// Speech must last this long to count.
    var minSpeech: TimeInterval = 0.12
    /// While the agent talks, this long, so the agent's own echo or a cough
    /// does not cut it off.
    var minBargeIn: TimeInterval = 0.3
    /// This much quiet ends the utterance.
    var endSilence: TimeInterval = 0.65
    /// An utterance this long is sent even if the room never goes quiet.
    var maxUtterance: TimeInterval = 15
    private(set) var speaking = false
    /// The room's own level, from the quietest moments.
    private(set) var noiseFloor: Float?
    private var loudSince: TimeInterval?
    private var quietSince: TimeInterval?
    private var speechSince: TimeInterval?
    /// The quietest reading in the current second of speech.
    private var quietest: (level: Float, since: TimeInterval)?

    mutating func reset() {
        speaking = false
        loudSince = nil
        quietSince = nil
        speechSince = nil
        quietest = nil
    }

    /// One microphone reading on a call: learns the room, then steps with a
    /// threshold raised while the agent talks.
    mutating func listen(level: Float, at now: TimeInterval, agentTalking: Bool, bargeInFactor: Float) -> Event? {
        learn(level, at: now)
        threshold = Self.threshold(noiseFloor: noiseFloor ?? 0)
        return step(
            level: level, at: now,
            threshold: threshold * (agentTalking ? bargeInFactor : 1),
            minSpeech: agentTalking ? minBargeIn : minSpeech
        )
    }

    private mutating func learn(_ level: Float, at now: TimeInterval) {
        guard let floor = noiseFloor else {
            noiseFloor = level
            return
        }
        if !speaking {
            noiseFloor = floor * 0.95 + min(level, floor * 3) * 0.05
            return
        }
        // While talking, words have gaps: if even the quietest moment of a
        // whole second is above the floor, that is the room, not the voice.
        guard let quiet = quietest else {
            quietest = (level, now)
            return
        }
        if now - quiet.since < 1 {
            quietest = (min(quiet.level, level), quiet.since)
            return
        }
        if quiet.level > floor { noiseFloor = floor + (quiet.level - floor) / 4 }
        quietest = (level, now)
    }

    /// One level reading; the threshold is raised while the agent talks.
    mutating func step(level: Float, at now: TimeInterval, threshold: Float? = nil, minSpeech: TimeInterval? = nil) -> Event? {
        let loud = level >= (threshold ?? self.threshold)
        if !speaking {
            guard loud else {
                loudSince = nil
                return nil
            }
            let since = loudSince ?? now
            loudSince = since
            guard now - since >= (minSpeech ?? self.minSpeech) else { return nil }
            speaking = true
            speechSince = now
            quietSince = nil
            return .start
        }
        if let speechSince, now - speechSince >= maxUtterance {
            reset()
            return .end
        }
        if loud {
            quietSince = nil
            return nil
        }
        let since = quietSince ?? now
        quietSince = since
        guard now - since >= endSilence else { return nil }
        reset()
        return .end
    }

    /// Speech is this much louder than the room: between a quiet phone
    /// (voice processing lowers the level) and a noisy one. In a loud room
    /// (a street, a car) it stays above the noise so a pause still ends a turn.
    static func threshold(noiseFloor: Float) -> Float {
        max(min(0.02, max(0.006, noiseFloor * 3.5)), noiseFloor * 1.6)
    }

    static func rms(_ samples: [Float]) -> Float {
        guard !samples.isEmpty else { return 0 }
        return (samples.reduce(0) { $0 + $1 * $1 } / Float(samples.count)).squareRoot()
    }
}

enum WAV {
    /// 16-bit mono PCM WAV at `targetRate`, averaging the input samples that
    /// fall into each output sample (the browser's encodeWav).
    static func encode(_ samples: [Float], inputRate: Double, targetRate: Int = 16_000) -> Data {
        let ratio = inputRate / Double(targetRate)
        let count = Int(Double(samples.count) / ratio)
        var data = Data(capacity: 44 + count * 2)
        func append<T: FixedWidthInteger>(_ value: T) { withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) } }
        data.append(contentsOf: Array("RIFF".utf8))
        append(UInt32(36 + count * 2))
        data.append(contentsOf: Array("WAVEfmt ".utf8))
        append(UInt32(16))
        append(UInt16(1)) // PCM
        append(UInt16(1)) // mono
        append(UInt32(targetRate))
        append(UInt32(targetRate * 2))
        append(UInt16(2))
        append(UInt16(16))
        data.append(contentsOf: Array("data".utf8))
        append(UInt32(count * 2))
        for index in 0 ..< count {
            let start = Int(Double(index) * ratio)
            let end = min(samples.count, Int(Double(index + 1) * ratio))
            let mean = end > start ? samples[start ..< end].reduce(0, +) / Float(end - start) : 0
            let sample = max(-1, min(1, mean))
            append(Int16(sample < 0 ? sample * 32768 : sample * 32767))
        }
        return data
    }
}

/// The microphone and the speaker for a call. The real one is `PhoneCallAudio`;
/// tests pass a fake.
protocol CallAudio: AnyObject, Sendable {
    func requestPermission() async -> Bool
    /// Starts listening. `onSpeechStart` says whether the agent was talking
    /// (a barge-in); `onUtterance` gets one finished utterance as WAV.
    func start(onSpeechStart: @escaping @Sendable (_ agentWasTalking: Bool) -> Void, onUtterance: @escaping @Sendable (Data) -> Void) throws
    /// Plays one clip; true only if it played to the end.
    func play(_ audio: Data, contentType: String?) async -> Bool
    func stopPlayback()
    /// While the agent talks only clearly louder speech counts.
    func setAgentTalking(_ talking: Bool)
    func setMuted(_ muted: Bool)
    func stop()
}

@MainActor
@Observable
final class VoiceCallEngine {
    enum Phase: Equatable { case idle, connecting, listening, hearing, thinking, speaking, ended, failed }

    private(set) var phase = Phase.idle
    /// What the agent is doing, such as "Checking tasks".
    private(set) var activity: String?
    private(set) var heard = ""
    private(set) var reply = ""
    private(set) var error: String?
    private(set) var muted = false
    private(set) var startedAt: Date?

    var isLive: Bool { ![.idle, .ended, .failed].contains(phase) }

    @ObservationIgnored let client: GSAMClient
    @ObservationIgnored let companyId: String
    @ObservationIgnored let agentId: String
    @ObservationIgnored private let audio: CallAudio
    @ObservationIgnored private(set) var callId: String?
    /// Turns still being answered; more than one when the person spoke while the agent thought.
    @ObservationIgnored private var turns: [UUID: Task<Void, Never>] = [:]
    /// Turns whose answer has started to play: the only ones a barge-in cancels.
    @ObservationIgnored private var speakingTurns: Set<UUID> = []
    @ObservationIgnored private var playQueue: Task<Void, Never>?
    @ObservationIgnored private var playGeneration = 0
    @ObservationIgnored private var pendingAudio = 0 {
        didSet { audio.setAgentTalking(pendingAudio > 0) }
    }
    /// "Played" confirmations still being sent; hanging up waits for them.
    @ObservationIgnored private var confirmations: [UUID: Task<Void, Never>] = [:]
    #if DEBUG
    /// A screenshot call: fixed state, nothing connects.
    @ObservationIgnored private var isDemo = false
    #endif

    /// The microphone level, 0...1, so the call screen shows it is hearing you.
    private(set) var micLevel: Float = 0
    @ObservationIgnored private var lastLevelAt = Date.distantPast

    init(client: GSAMClient, companyId: String, agentId: String, audio: CallAudio = PhoneCallAudio()) {
        self.client = client
        self.companyId = companyId
        self.agentId = agentId
        self.audio = audio
        (audio as? PhoneCallAudio)?.onLevel = { [weak self] level in
            Task { @MainActor in self?.showLevel(level) }
        }
    }

    /// At most 15 updates a second; speech sits around 0.02 to 0.1 RMS.
    private func showLevel(_ level: Float) {
        let now = Date()
        guard now.timeIntervalSince(lastLevelAt) > 1.0 / 15 else { return }
        lastLevelAt = now
        micLevel = muted ? 0 : min(1, (level * 10).squareRoot())
    }

    func start() async {
        #if DEBUG
        if isDemo { return }
        #endif
        guard !isLive else { return }
        BriefingPlayer.shared.giveWay()
        phase = .connecting
        error = nil
        heard = ""
        reply = ""
        activity = nil
        // Ask for the microphone first, so a refusal leaves no call open.
        guard await audio.requestPermission() else {
            fail("GSAM cannot use the microphone. Turn it on in Settings › GSAM, then call again.")
            return
        }
        do {
            let started = try await client.startVoiceCall(companyId: companyId, agentId: agentId)
            guard phase == .connecting else {
                // Hung up while connecting.
                try? await client.hangUpVoiceCall(callId: started.callId)
                return
            }
            callId = started.callId
            try audio.start(
                onSpeechStart: { [weak self] talking in Task { @MainActor in self?.speechStarted(agentWasTalking: talking) } },
                onUtterance: { [weak self] wav in Task { @MainActor in self?.runTurn(wav) } }
            )
            startedAt = Date()
            runTurn(nil)
        } catch {
            fail(error.localizedDescription)
        }
    }

    #if DEBUG
    /// `-GSAMDemo call`: Everest mid-answer, with a bit of transcript.
    static func demo() -> VoiceCallEngine {
        let engine = VoiceCallEngine(client: GSAMClient(baseURL: URL(string: "https://gsam.example.ts.net:3100")!), companyId: "c1", agentId: "ag1")
        engine.isDemo = true
        engine.phase = .speaking
        engine.startedAt = Date().addingTimeInterval(-94)
        engine.heard = "What's left before the December release can go out?"
        engine.reply = "Just your approval. All 412 checks passed on staging, and Mica finished the release notes this morning. Once you approve, I ship it at 8 PM."
        return engine
    }
    #endif

    func toggleMute() {
        muted.toggle()
        audio.setMuted(muted)
    }

    func hangUp() async {
        let callId = self.callId
        teardown()
        phase = .ended
        activity = nil
        guard let callId else { return }
        // An answer that played just before the hang-up must not be posted as unplayed.
        for confirmation in confirmations.values { await confirmation.value }
        try? await client.hangUpVoiceCall(callId: callId)
    }

    // MARK: Turns

    func speechStarted(agentWasTalking: Bool) {
        guard callId != nil else { return }
        // Barge-in: stop the agent at once, and its answer on the server.
        // Questions said earlier and not yet answered still get their answer:
        // cancelling every turn here lost them (John, 18 Dec 2026, GRE-9115).
        if agentWasTalking || pendingAudio > 0 {
            abortTurns(speakingTurns)
            stopPlayback()
        }
        phase = .hearing
        activity = nil
    }

    /// Sends one utterance, or asks for the greeting when `wav` is nil.
    func runTurn(_ wav: Data?) {
        guard let callId else { return }
        let id = UUID()
        phase = .thinking
        activity = wav == nil ? "Connecting" : nil
        reply = ""
        turns[id] = Task { [weak self] in await self?.turn(id, callId: callId, wav: wav) }
    }

    private func turn(_ id: UUID, callId: String, wav: Data?) async {
        var endAfter = false
        var answerId: String?
        var clips: [Task<Bool, Never>] = []
        // Clips play in `seq` order whatever order they arrive in.
        var waiting: [Int: VoiceCallEvent.Clip] = [:]
        var nextSeq = 0
        do {
            let events = try await client.voiceTurn(callId: callId, audio: wav)
            for try await event in events {
                if Task.isCancelled { break }
                switch event {
                case let .heard(text):
                    if !text.isEmpty { heard = text }
                case let .status(text):
                    activity = text
                case let .say(clip):
                    waiting[clip.seq] = clip
                    while let ready = waiting.removeValue(forKey: nextSeq) {
                        nextSeq += 1
                        reply = reply.isEmpty ? ready.text : "\(reply) \(ready.text)"
                        if let id = ready.answerId { answerId = id }
                        speakingTurns.insert(id)
                        // A sentence with no audio can never be heard.
                        clips.append(ready.audio.map { enqueue($0, contentType: ready.contentType) } ?? Task { false })
                    }
                case let .error(text):
                    error = text
                case .end:
                    endAfter = true
                case .done:
                    break
                }
            }
            turns[id] = nil
            speakingTurns.remove(id)
            if Task.isCancelled { return }
            if let answerId { confirmWhenPlayed(callId: callId, answerId: answerId, clips: clips) }
            if endAfter {
                // The agent hung up: let it finish its goodbye. The server has ended the call.
                await playQueue?.value
                teardown()
                phase = .ended
                return
            }
            if turns.isEmpty, pendingAudio == 0, phase == .thinking {
                phase = .listening
                activity = nil
            }
        } catch {
            turns[id] = nil
            speakingTurns.remove(id)
            if Task.isCancelled || error is CancellationError { return }
            fail(error.localizedDescription)
        }
    }

    // MARK: Playback

    /// Queues one clip; its task answers true only once it played to the end.
    private func enqueue(_ data: Data, contentType: String?) -> Task<Bool, Never> {
        let generation = playGeneration
        let previous = playQueue
        pendingAudio += 1
        let played = Task { @MainActor [weak self] () -> Bool in
            await previous?.value
            guard let self, generation == self.playGeneration, self.callId != nil else { return false }
            self.phase = .speaking
            self.activity = nil
            let finished = await self.audio.play(data, contentType: contentType)
            // Stopped part way (barge-in, hang-up) is not played.
            return finished && generation == self.playGeneration
        }
        playQueue = Task { @MainActor [weak self] in
            _ = await played.value
            guard let self, generation == self.playGeneration else { return }
            self.pendingAudio = max(0, self.pendingAudio - 1)
            if self.pendingAudio == 0, self.phase == .speaking { self.phase = .listening }
        }
        return played
    }

    private func stopPlayback() {
        playGeneration += 1
        pendingAudio = 0
        playQueue = nil
        audio.stopPlayback()
    }

    private func confirmWhenPlayed(callId: String, answerId: String, clips: [Task<Bool, Never>]) {
        let id = UUID()
        confirmations[id] = Task { [weak self, client] in
            var all = true
            for clip in clips where !(await clip.value) { all = false }
            if all { try? await client.markAnswerPlayed(callId: callId, answerId: answerId) }
            self?.confirmations[id] = nil
        }
    }

    // MARK: Ending

    /// Cancels the given turns, or every turn when `ids` is nil.
    private func abortTurns(_ ids: Set<UUID>? = nil) {
        for (id, turn) in turns where ids?.contains(id) ?? true {
            turn.cancel()
            turns[id] = nil
            speakingTurns.remove(id)
        }
    }

    private func teardown() {
        abortTurns()
        stopPlayback()
        audio.stop()
        callId = nil
    }

    private func fail(_ message: String) {
        let callId = self.callId
        teardown()
        phase = .failed
        activity = nil
        error = message
        if let callId { Task { [client] in try? await client.hangUpVoiceCall(callId: callId) } }
    }
}

/// The phone's microphone and speaker through one AVAudioEngine with voice
/// processing on, so the agent's own voice is cancelled from what the
/// microphone hears (the `.voiceChat` echo cancellation).
///
/// The graph is built once, before the engine starts, and never changes while
/// it runs: with voice processing on, reconnecting a node on a running engine
/// makes iOS reconfigure it and stop it, which left calls silent both ways
/// (John, 17 Dec 2026). Each clip is converted to the player's one format
/// instead, and the engine is started again after a configuration change or
/// an interruption.
final class PhoneCallAudio: CallAudio, @unchecked Sendable {
    private let lock = NSLock()
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    /// The player's only format: clips are converted to it.
    private let playFormat = AVAudioFormat(standardFormatWithSampleRate: 24_000, channels: 1)!
    private var detector = VoiceActivityDetector()
    private var preRoll: [[Float]] = []
    private var utterance: [[Float]]?
    private var clock: TimeInterval = 0
    private var agentTalking = false
    private var muted = false
    private var running = false
    private var playing: (id: UUID, continuation: CheckedContinuation<Bool, Never>)?
    private var onSpeechStart: (@Sendable (Bool) -> Void)?
    private var onUtterance: (@Sendable (Data) -> Void)?
    private var observers: [NSObjectProtocol] = []
    /// The microphone level, 0...1, for the call screen's meter.
    nonisolated(unsafe) var onLevel: (@Sendable (Float) -> Void)?

    /// Kept from before speech started, so the first word is not clipped.
    private static let preRollSeconds = 0.35
    /// While the agent speaks only clearly louder speech counts as an interruption.
    private static let bargeInFactor: Float = 2.5

    func requestPermission() async -> Bool {
        await AVAudioApplication.requestRecordPermission()
    }

    var isEngineRunning: Bool { engine.isRunning }

    func start(onSpeechStart: @escaping @Sendable (Bool) -> Void, onUtterance: @escaping @Sendable (Data) -> Void) throws {
        lock.withLock {
            self.onSpeechStart = onSpeechStart
            self.onUtterance = onUtterance
            running = true
        }
        let session = AVAudioSession.sharedInstance()
        // Heard in silent mode and through AirPods; echo-cancelled like a phone call.
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.defaultToSpeaker, .allowBluetoothHFP])
        try session.setActive(true)
        let input = engine.inputNode
        try input.setVoiceProcessingEnabled(true)
        // The whole graph, once: the player into the mixer in its one format.
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: playFormat)
        installTap()
        engine.prepare()
        try engine.start()
        observe()
    }

    private func installTap() {
        let input = engine.inputNode
        input.removeTap(onBus: 0)
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
            guard let channel = buffer.floatChannelData?[0] else { return }
            self?.hear(Array(UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))), rate: format.sampleRate)
        }
    }

    /// Starts the engine again when iOS stopped it (a route or configuration
    /// change, a phone call, Siri). Without this the call goes silent.
    private func observe() {
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
                self?.restart()
            },
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) { [weak self] note in
                let type = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
                if type == .ended { self?.restart() }
            },
        ]
    }

    private func restart() {
        guard lock.withLock({ running }) else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        installTap()
        if !engine.isRunning { try? engine.start() }
        if lock.withLock({ playing != nil }) { player.play() }
    }

    private func hear(_ samples: [Float], rate: Double) {
        var speechStarted: Bool?
        var finished: Data?
        let level = VoiceActivityDetector.rms(samples)
        onLevel?(level)
        let callbacks = lock.withLock { () -> ((@Sendable (Bool) -> Void)?, (@Sendable (Data) -> Void)?) in
            guard !muted else { return (nil, nil) }
            clock += Double(samples.count) / rate
            // The detector learns the room's level, so a quiet phone (voice
            // processing turns the level down) still hears speech.
            let event = detector.listen(level: level, at: clock, agentTalking: agentTalking, bargeInFactor: Self.bargeInFactor)
            if utterance != nil {
                utterance?.append(samples)
            } else {
                preRoll.append(samples)
                let keep = Int((Self.preRollSeconds * rate / Double(max(1, samples.count))).rounded(.up))
                if preRoll.count > keep { preRoll.removeFirst(preRoll.count - keep) }
            }
            switch event {
            case .start:
                speechStarted = agentTalking
                utterance = preRoll
                preRoll = []
            case .end:
                if let chunks = utterance { finished = WAV.encode(chunks.flatMap { $0 }, inputRate: rate) }
                utterance = nil
            case nil:
                break
            }
            return (onSpeechStart, onUtterance)
        }
        if let speechStarted { callbacks.0?(speechStarted) }
        if let finished { callbacks.1?(finished) }
    }

    func play(_ audio: Data, contentType: String?) async -> Bool {
        let type = contentType?.lowercased() ?? ""
        let suffix = type.contains("mpeg") ? "mp3" : type.contains("mp4") || type.contains("aac") ? "m4a" : type.contains("caf") ? "caf" : "wav"
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("call-\(UUID().uuidString).\(suffix)")
        defer { try? FileManager.default.removeItem(at: url) }
        guard (try? audio.write(to: url)) != nil, let file = try? AVAudioFile(forReading: url),
              let buffer = Self.read(file, as: playFormat)
        else { return false }
        let id = UUID()
        return await withCheckedContinuation { continuation in
            finishPlaying(nil, false)
            player.stop()
            lock.withLock { playing = (id, continuation) }
            if !engine.isRunning { try? engine.start() }
            // Also called when stopped: only the clip still playing finishes.
            player.scheduleBuffer(buffer, at: nil, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                self?.finishPlaying(id, true)
            }
            player.play()
        }
    }

    /// The whole file, converted to `format` (the player's one format).
    static func read(_ file: AVAudioFile, as format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let source = file.processingFormat
        guard let input = AVAudioPCMBuffer(pcmFormat: source, frameCapacity: AVAudioFrameCount(file.length)),
              (try? file.read(into: input)) != nil
        else { return nil }
        if source == format { return input }
        guard let converter = AVAudioConverter(from: source, to: format) else { return nil }
        let ratio = format.sampleRate / source.sampleRate
        let capacity = AVAudioFrameCount(Double(input.frameLength) * ratio) + 1024
        guard let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var consumed = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, inputStatus in
            if consumed {
                inputStatus.pointee = .endOfStream
                return nil
            }
            consumed = true
            inputStatus.pointee = .haveData
            return input
        }
        return status == .error ? nil : output
    }

    /// Resumes the clip that is playing (`id` nil: whichever it is).
    private func finishPlaying(_ id: UUID?, _ finished: Bool) {
        let continuation = lock.withLock { () -> CheckedContinuation<Bool, Never>? in
            guard let playing, id == nil || playing.id == id else { return nil }
            self.playing = nil
            return playing.continuation
        }
        continuation?.resume(returning: finished)
    }

    func stopPlayback() {
        finishPlaying(nil, false)
        player.stop()
    }

    func setAgentTalking(_ talking: Bool) {
        lock.withLock { agentTalking = talking }
    }

    func setMuted(_ muted: Bool) {
        lock.withLock {
            self.muted = muted
            if muted {
                utterance = nil
                detector.reset()
            }
        }
    }

    func stop() {
        lock.withLock { running = false }
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        stopPlayback()
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        lock.withLock {
            onSpeechStart = nil
            onUtterance = nil
            utterance = nil
            preRoll = []
            detector = VoiceActivityDetector()
        }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
