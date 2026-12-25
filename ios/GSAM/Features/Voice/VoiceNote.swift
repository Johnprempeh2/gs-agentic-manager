import AVFoundation
import Observation
import Speech
import SwiftUI

// MARK: Playing

/// What a voice reads from a message: no Markdown, links or code, with a
/// pause after each line, in pieces the server's read-aloud takes quickly.
enum SpokenText {
    /// Well under the server's 4,000 spoken characters a request
    /// (MAX_READ_ALOUD_CHARS), so each piece comes back in seconds.
    static let chunkLimit = 1_500

    static func clean(_ text: String) -> String {
        var text = text
        text = text.replacing(/```[\s\S]*?```/, with: " ")
        text = text.replacing(/`([^`]*)`/) { String($0.1) }
        text = text.replacing(/!?\[([^\]]*)\]\([^)]*\)/) { String($0.1) }
        text = text.replacing(/(?:https?|gsam):\/\/\S+/, with: "")
        text = text.replacing(/\(\s*\)/, with: "")
        text = text.replacing("🎤", with: "")
        let lines = text.split(whereSeparator: \.isNewline).compactMap { raw -> String? in
            var line = String(raw).trimmingCharacters(in: .whitespaces)
            // A table's rule row says nothing.
            if line.hasPrefix("|"), line.allSatisfy({ "|-: ".contains($0) }) { return nil }
            line = line.replacing(/^(?:#{1,6}|>|[-*•+])\s+/, with: "")
            line = line.replacing(/[*_~#|>]+/, with: " ")
                .replacing(/\s+/, with: " ")
                .trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { return nil }
            // Each line ends in a stop, so a list is read with pauses.
            return line.last.map { ".!?:;,".contains($0) } == true ? line : line + "."
        }
        return lines.joined(separator: " ")
    }

    /// The cleaned text in pieces of at most `limit` characters, cut at
    /// sentence ends (at spaces inside a very long sentence).
    static func chunks(_ text: String, limit: Int = chunkLimit) -> [String] {
        let spoken = clean(text)
        var chunks: [String] = []
        var current = ""
        func push() {
            let piece = current.trimmingCharacters(in: .whitespaces)
            if !piece.isEmpty { chunks.append(piece) }
            current = ""
        }
        for match in spoken.matches(of: /[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/) {
            let sentence = String(match.output)
            if current.count + sentence.count > limit { push() }
            if sentence.count > limit {
                for word in sentence.split(separator: " ") {
                    if current.count + word.count + 1 > limit { push() }
                    current += word + " "
                }
            } else {
                current += sentence
            }
        }
        push()
        return chunks
    }
}

/// Plays one voice note. Downloads it with the app's sign-in on first show,
/// so the length is known before it plays. When the recording will not load
/// or decode, the message's words are read aloud by the server instead, in
/// pieces played one after another (GRE-9362).
@MainActor
@Observable
final class VoiceNotePlayer: NSObject, AVAudioPlayerDelegate {
    struct Source: Equatable {
        var path: String
        /// The words, read aloud when the recording cannot play.
        var text: String
        var companyId: String?
    }

    /// Nil until known; the sum of every piece when read aloud.
    private(set) var duration: TimeInterval?
    private(set) var isPlaying = false
    private(set) var isLoading = false
    /// Neither the recording nor the read-aloud would play: "Couldn't play · Retry".
    private(set) var failed = false
    /// The recording would not load, so play reads the words instead.
    private(set) var readsAloud = false
    /// The piece playing now.
    private(set) var clip = 0
    @ObservationIgnored private var clips: [AVAudioPlayer] = []
    @ObservationIgnored private var source: Source?
    /// One note plays at a time, as in Messages.
    @ObservationIgnored private static weak var current: VoiceNotePlayer?
    /// A long note is several megabytes: give a slow connection time.
    static let downloadTimeout: TimeInterval = 120

    var clipDurations: [TimeInterval] { clips.map(\.duration) }
    var canPlay: Bool { !isLoading && (!clips.isEmpty || readsAloud) }

    var elapsed: TimeInterval {
        guard clips.indices.contains(clip) else { return 0 }
        return clips[..<clip].reduce(0) { $0 + $1.duration } + clips[clip].currentTime
    }

    var progress: Double {
        guard let duration, duration > 0 else { return 0 }
        return min(1, elapsed / duration)
    }

    func load(_ source: Source, client: GSAMClient) async {
        guard clips.isEmpty, !readsAloud, !failed, !isLoading else { return }
        self.source = source
        isLoading = true
        defer { isLoading = false }
        do {
            let data = try await client.imageData(path: source.path, timeout: Self.downloadTimeout)
            use([try AVAudioPlayer(data: data)])
        } catch is CancellationError {
            return
        } catch {
            let speakable = source.companyId != nil && !SpokenText.clean(source.text).isEmpty
            if speakable { readsAloud = true } else { failed = true }
        }
    }

    /// Fetches the read-aloud, piece by piece in order.
    func speak(client: GSAMClient) async {
        guard let source, let companyId = source.companyId, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            // ponytail: fetched one after another before playing, so the total length is known; stream them if the wait bites.
            var players: [AVAudioPlayer] = []
            for piece in SpokenText.chunks(source.text) {
                players.append(try AVAudioPlayer(data: try await client.speech(companyId: companyId, text: piece).audio))
            }
            guard !players.isEmpty else { throw GSAMError.unreadableResponse }
            use(players)
        } catch is CancellationError {
            return
        } catch {
            failed = true
        }
    }

    func toggle(client: GSAMClient?) {
        if isPlaying {
            clips[clip].pause()
            isPlaying = false
        } else if !clips.isEmpty {
            play()
        } else if readsAloud, let client {
            Task {
                await speak(client: client)
                if !clips.isEmpty { play() }
            }
        }
    }

    /// "Retry": the recording again, or the read-aloud again and play it.
    func retry(client: GSAMClient) async {
        guard failed, let source else { return }
        failed = false
        if readsAloud {
            await speak(client: client)
            if !clips.isEmpty { play() }
        } else {
            await load(source, client: client)
        }
    }

    func play() {
        guard clips.indices.contains(clip) else { return }
        if Self.current !== self { Self.current?.stop() }
        Self.current = self
        BriefingPlayer.shared.giveWay()
        // Plays out loud in silent mode, as a voice message should.
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        isPlaying = clips[clip].play()
    }

    /// The headphones came out, or something else plays.
    static func pauseCurrent() {
        if let current, current.isPlaying { current.toggle(client: nil) }
    }

    func stop() {
        for player in clips {
            player.stop()
            player.currentTime = 0
        }
        clip = 0
        isPlaying = false
    }

    /// A piece ended: the next one starts, or the note is over.
    func clipFinished() {
        guard isPlaying else { return }
        if clip + 1 < clips.count {
            clip += 1
            isPlaying = clips[clip].play()
        } else {
            stop()
        }
    }

    private func use(_ players: [AVAudioPlayer]) {
        for player in players {
            player.delegate = self
            player.prepareToPlay()
        }
        clips = players
        clip = 0
        duration = players.reduce(0) { $0 + $1.duration }
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in self.clipFinished() }
    }
}

/// Play, a waveform that fills as it plays, and the length. Sits at the top
/// of a message bubble; the bubble's text is the transcript. A failure shows
/// under the bubble (MessageBubble), never over the words.
struct VoiceNoteRow: View {
    let attachment: ChatAttachment
    let fromMe: Bool
    let player: VoiceNotePlayer
    /// The words to read aloud if the recording cannot play.
    var text = ""
    var companyId: String?
    @Environment(\.gsamClient) private var client

    private var ink: Color { fromMe ? GS.bubbleOutText : GS.foreground }

    var body: some View {
        HStack(spacing: 10) {
            Button { player.toggle(client: client) } label: {
                Group {
                    if player.isLoading {
                        ProgressView().tint(fromMe ? GS.bubbleOut : GS.primaryForeground)
                    } else {
                        Image(systemName: player.isPlaying ? "pause.fill" : "play.fill")
                            .font(.system(size: 16, weight: .bold))
                            .foregroundStyle(fromMe ? GS.bubbleOut : GS.primaryForeground)
                    }
                }
                .frame(width: 36, height: 36)
                .background(Circle().fill(fromMe ? GS.bubbleOutText : GS.primary))
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!player.canPlay && !player.isPlaying)
            .accessibilityLabel(player.isPlaying ? "Pause voice note" : "Play voice note")

            TimelineView(.animation(minimumInterval: 0.05, paused: !player.isPlaying)) { _ in
                HStack(spacing: 8) {
                    Waveform(seed: attachment.id, progress: player.progress, ink: ink)
                        .frame(height: 26)
                    Text(Self.clock(player.isPlaying ? player.elapsed : player.duration))
                        .font(GS.font(size: 13, .medium, relativeTo: .caption))
                        .monospacedDigit()
                        .foregroundStyle(ink.opacity(0.75))
                }
            }
            .accessibilityHidden(true)
        }
        .frame(minWidth: 200)
        .task(id: attachment.id) {
            guard let client else { return }
            await player.load(.init(path: attachment.contentPath, text: text, companyId: companyId), client: client)
        }
        .onDisappear { player.stop() }
    }

    /// "1:05"; a dash until the length is known.
    static func clock(_ seconds: TimeInterval?) -> String {
        guard let seconds, seconds.isFinite else { return "—" }
        let total = Int(seconds.rounded())
        return "\(total / 60):" + String(format: "%02d", total % 60)
    }
}

/// Bars that look like speech. The real levels are not decoded: the shape
/// comes from the note's id, so a note always looks the same.
private struct Waveform: View {
    let seed: String
    let progress: Double
    let ink: Color

    private var heights: [CGFloat] {
        var value = seed.unicodeScalars.reduce(UInt32(2166136261)) { ($0 ^ $1.value) &* 16777619 }
        return (0 ..< 28).map { index in
            value = value &* 1664525 &+ 1013904223
            let wave = 0.55 + 0.45 * sin(Double(index) / 2.6)
            return CGFloat(0.2 + 0.8 * wave * Double(value % 1000) / 1000)
        }
    }

    var body: some View {
        GeometryReader { geometry in
            let bars = heights
            HStack(alignment: .center, spacing: 2) {
                ForEach(bars.indices, id: \.self) { index in
                    Capsule()
                        .fill(ink.opacity(Double(index) / Double(bars.count) < progress ? 1 : 0.35))
                        .frame(height: max(3, geometry.size.height * bars[index]))
                }
            }
            .frame(maxHeight: .infinity)
        }
    }
}

// MARK: Recording

/// Records a voice note as AAC m4a, then writes down what was said on the
/// phone (no server transcribes uploads) so the agent can read it.
@MainActor
@Observable
final class VoiceNoteRecorder {
    enum State: Equatable {
        case idle
        case recording(since: Date)
        case transcribing
    }

    private(set) var state = State.idle
    var error: String?
    @ObservationIgnored private var recorder: AVAudioRecorder?

    var isActive: Bool { state != .idle }

    func start() async {
        guard state == .idle else { return }
        guard await AVAudioApplication.requestRecordPermission() else {
            error = "GSAM cannot use the microphone. Turn it on in Settings › GSAM."
            return
        }
        BriefingPlayer.shared.giveWay()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetoothHFP])
            try session.setActive(true)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("voice-note-\(UUID().uuidString).m4a")
            let recorder = try AVAudioRecorder(url: url, settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 22_050,
                AVNumberOfChannelsKey: 1,
                AVEncoderAudioQualityKey: AVAudioQuality.medium.rawValue,
            ])
            guard recorder.record() else { throw GSAMError.unreadableResponse }
            self.recorder = recorder
            state = .recording(since: Date())
        } catch {
            self.error = "Could not start recording. Try again."
        }
    }

    func cancel() {
        recorder?.stop()
        recorder?.deleteRecording()
        recorder = nil
        state = .idle
    }

    /// Stops and answers the audio and its transcript; nil when too short to send.
    func finish() async -> (audio: Data, transcript: String)? {
        guard let recorder, case .recording = state else { return nil }
        let length = recorder.currentTime
        recorder.stop()
        self.recorder = nil
        defer { try? FileManager.default.removeItem(at: recorder.url) }
        guard length >= 0.5, let audio = try? Data(contentsOf: recorder.url) else {
            state = .idle
            return nil
        }
        state = .transcribing
        let transcript = await VoiceTranscriber.transcribe(recorder.url)
        state = .idle
        return (audio, transcript)
    }
}

/// Speech to text on the phone (on the device when it can), so nothing but
/// the transcript and the audio leave it.
enum VoiceTranscriber {
    static func transcribe(_ url: URL) async -> String {
        let status = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard status == .authorized, let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else { return "" }
        let request = SFSpeechURLRecognitionRequest(url: url)
        request.shouldReportPartialResults = false
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let once = Once()
        return await withCheckedContinuation { continuation in
            recognizer.recognitionTask(with: request) { result, error in
                if let result, result.isFinal {
                    let text = result.bestTranscription.formattedString
                    once.run { continuation.resume(returning: text) }
                } else if error != nil {
                    once.run { continuation.resume(returning: "") }
                }
            }
        }
    }

    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var done = false
        func run(_ body: () -> Void) {
            let first = lock.withLock { () -> Bool in
                defer { done = true }
                return !done
            }
            if first { body() }
        }
    }
}

/// The composer while recording: cancel, a live timer, and send.
struct VoiceRecordingBar: View {
    let recorder: VoiceNoteRecorder
    let onSend: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button { recorder.cancel() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(GS.mutedForeground)
                    .frame(width: 44, height: 44)
            }
            .disabled(recorder.state == .transcribing)
            .accessibilityLabel("Cancel recording")

            switch recorder.state {
            case let .recording(since):
                Circle().fill(GS.destructive).frame(width: 10, height: 10)
                TimelineView(.periodic(from: since, by: 1)) { context in
                    Text(VoiceNoteRow.clock(context.date.timeIntervalSince(since)))
                        .font(GS.font(.body, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(GS.foreground)
                }
                Text("Recording")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
            case .transcribing:
                ProgressView()
                Text("Writing it down…")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
            case .idle:
                EmptyView()
            }
            Spacer(minLength: 0)
            Button(action: onSend) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(GS.primaryForeground)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(GS.primary))
            }
            .disabled(recorder.state == .transcribing)
            .accessibilityLabel("Send voice note")
        }
        .frame(minHeight: 46)
        .accessibilityElement(children: .contain)
    }
}

// MARK: Dictating

/// Everything heard in one listen. After a pause the recognizer starts a
/// new run of words, either with a final result or with partials that
/// begin again, so earlier runs are kept rather than replaced (GRE-9114).
struct DictationTranscript: Equatable {
    /// Runs that have ended.
    private(set) var kept = ""
    /// The run still being heard; the recognizer may still revise it.
    private(set) var current = ""

    var text: String { Dictation.merge(kept, current) }

    /// The recognizer's latest words for the current run.
    mutating func heard(_ words: String) {
        if Self.beginsAgain(from: current, to: words) { settle() }
        current = words
    }

    /// The current run has ended; the next words start a new one.
    mutating func settle() {
        kept = text
        current = ""
    }

    /// A revision keeps the start of the run; new words after a pause do not.
    static func beginsAgain(from old: String, to new: String) -> Bool {
        guard !old.isEmpty, !new.isEmpty else { return false }
        let shared = zip(old.lowercased(), new.lowercased()).prefix { $0 == $1 }.count
        return shared < max(1, min(old.count, new.count) / 2)
    }
}

/// Speech to text into a composer as John speaks, on the device when it
/// can. The words land after whatever was already typed, and it keeps
/// listening across pauses until John taps stop.
@MainActor
@Observable
final class Dictation {
    private(set) var isListening = false
    var error: String?
    /// Made on first listen: every chat (and Review) builds a Dictation in
    /// its init, which SwiftUI calls on every redraw of the screen under it.
    @ObservationIgnored private lazy var engine = AVAudioEngine()
    @ObservationIgnored private let feed = AudioFeed()
    @ObservationIgnored private var recognizer: SFSpeechRecognizer?
    @ObservationIgnored private var request: SFSpeechAudioBufferRecognitionRequest?
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    @ObservationIgnored private var transcript = DictationTranscript()
    /// Runs in a row that ended in an error with no words; three ends the listen.
    @ObservationIgnored private var silentFailures = 0
    @ObservationIgnored private var heardWords = false
    /// Words from an earlier run that arrive late are dropped.
    @ObservationIgnored private var run: UUID?

    /// The draft with the spoken words after it, one space between.
    nonisolated static func merge(_ draft: String, _ spoken: String) -> String {
        guard !spoken.isEmpty else { return draft }
        guard let last = draft.last, !last.isWhitespace else { return draft + spoken }
        return draft + " " + spoken
    }

    /// Listens, handing `onText` the draft so far after each word.
    func start(after draft: String, onText: @escaping @MainActor @Sendable (String) -> Void) async {
        guard !isListening else { return }
        guard await AVAudioApplication.requestRecordPermission() else {
            error = "GSAM cannot use the microphone. Turn it on in Settings › GSAM."
            return
        }
        let status = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
        }
        guard status == .authorized else {
            error = "GSAM cannot use speech recognition. Turn it on in Settings › GSAM."
            return
        }
        guard let recognizer = SFSpeechRecognizer(), recognizer.isAvailable else {
            error = "Dictation is not available right now. Try again later."
            return
        }
        BriefingPlayer.shared.giveWay()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            try Self.startMicrophone(engine: engine, feed: feed)
        } catch {
            engine.inputNode.removeTap(onBus: 0)
            self.error = "Could not start listening. Try again."
            return
        }
        self.recognizer = recognizer
        transcript = DictationTranscript()
        silentFailures = 0
        isListening = true
        listenAgain(after: draft, onText: onText)
    }

    func stop() {
        guard isListening else { return }
        run = nil
        isListening = false
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        endRun()
        recognizer = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// One run of recognition. The microphone keeps going between runs.
    private func listenAgain(after draft: String, onText: @escaping @MainActor @Sendable (String) -> Void) {
        guard let recognizer else { return }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
        let id = UUID()
        run = id
        heardWords = false
        self.request = request
        feed.send(to: request)
        task = Self.recognize(recognizer: recognizer, request: request) { [weak self] text, ended, failed in
            Task { @MainActor in
                guard let self, self.run == id else { return }
                if let text, !text.isEmpty {
                    self.heardWords = true
                    self.transcript.heard(text)
                    onText(Self.merge(draft, self.transcript.text))
                }
                guard ended else { return }
                // A pause ends the run; keep its words and listen on.
                self.transcript.settle()
                self.endRun()
                self.silentFailures = failed && !self.heardWords ? self.silentFailures + 1 : 0
                if self.silentFailures >= 3 {
                    self.stop()
                } else {
                    self.listenAgain(after: draft, onText: onText)
                }
            }
        }
    }

    private func endRun() {
        feed.send(to: nil)
        request?.endAudio()
        task?.cancel()
        request = nil
        task = nil
    }

    /// Off the main actor: the tap comes on an audio thread.
    nonisolated private static func startMicrophone(engine: AVAudioEngine, feed: AudioFeed) throws {
        let input = engine.inputNode
        input.installTap(onBus: 0, bufferSize: 1024, format: input.outputFormat(forBus: 0)) { buffer, _ in
            feed.append(buffer)
        }
        engine.prepare()
        try engine.start()
    }

    /// Off the main actor: the results come on a background queue.
    nonisolated private static func recognize(
        recognizer: SFSpeechRecognizer,
        request: SFSpeechAudioBufferRecognitionRequest,
        update: @escaping @Sendable (String?, Bool, Bool) -> Void
    ) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { result, error in
            update(result?.bestTranscription.formattedString, error != nil || result?.isFinal == true, error != nil)
        }
    }
}

/// Hands the microphone's audio to whichever run is listening now.
private final class AudioFeed: @unchecked Sendable {
    private let lock = NSLock()
    private var request: SFSpeechAudioBufferRecognitionRequest?

    func send(to request: SFSpeechAudioBufferRecognitionRequest?) {
        lock.withLock { self.request = request }
    }

    func append(_ buffer: AVAudioPCMBuffer) {
        lock.withLock { request }?.append(buffer)
    }
}
