import AVFoundation
import Foundation
import SwiftUI
import Testing
@testable import GSAM

@Suite struct VoiceCallStreamTests {
    @Test func parsesEveryLineOfTheAnswerStream() {
        #expect(VoiceCallEvent.parse(#"{"type":"heard","text":"What is on today?","unsure":[]}"#) == .heard("What is on today?"))
        #expect(VoiceCallEvent.parse(#"{"type":"heard","text":""}"#) == .heard(""))
        #expect(VoiceCallEvent.parse(#"{"type":"status","text":"Checking tasks"}"#) == .status("Checking tasks"))
        #expect(VoiceCallEvent.parse(#"{"type":"say","seq":2,"text":"Two tasks.","audio":"AAEC","contentType":"audio/wav","answerId":"a1"}"#)
            == .say(.init(seq: 2, text: "Two tasks.", audio: Data([0, 1, 2]), contentType: "audio/wav", answerId: "a1")))
        // Speech failed: the text still shows. The greeting has no answer id.
        #expect(VoiceCallEvent.parse(#"{"type":"say","seq":0,"text":"Hello John.","audio":null,"contentType":null,"answerId":null}"#)
            == .say(.init(seq: 0, text: "Hello John.", audio: nil, contentType: nil, answerId: nil)))
        #expect(VoiceCallEvent.parse(#"{"type":"error","text":"The agent could not answer"}"#) == .error("The agent could not answer"))
        #expect(VoiceCallEvent.parse(#"{"type":"end"}"#) == .end)
        #expect(VoiceCallEvent.parse(#"{"type":"done"}"#) == .done)
        #expect(VoiceCallEvent.parse("") == nil)
        #expect(VoiceCallEvent.parse(#"{"type":"something-new"}"#) == nil)
        #expect(VoiceCallEvent.parse("not json") == nil)
    }

    @Test func voiceActivityStartsAfterSpeechAndEndsAfterAPause() {
        var detector = VoiceActivityDetector()
        #expect(detector.step(level: 0.1, at: 0) == nil)
        #expect(detector.step(level: 0.1, at: 0.13) == .start)
        #expect(detector.step(level: 0.001, at: 0.2) == nil)
        #expect(detector.step(level: 0.001, at: 0.8) == nil)
        #expect(detector.step(level: 0.001, at: 0.86) == .end)
        // While the agent talks, normal speech is not an interruption.
        #expect(detector.step(level: 0.03, at: 1, threshold: 0.05) == nil)
        #expect(detector.step(level: 0.03, at: 1.2, threshold: 0.05) == nil)
    }

    /// John's call, 18 Dec 2026 (GRE-9115): after he spoke, steady room noise
    /// above the old fixed quiet level kept the utterance open for good, so
    /// nothing was sent for 36 s while the meter moved.
    @Test func steadyNoiseAfterSpeechStillEndsTheUtterance() {
        var detector = VoiceActivityDetector()
        var clock: TimeInterval = 0
        var events: [VoiceActivityDetector.Event] = []
        func feed(seconds: TimeInterval, _ level: (Int) -> Float) {
            let block = 2048.0 / 48_000
            for index in 0 ..< Int(seconds / block) {
                clock += block
                if let event = detector.listen(level: level(index), at: clock, agentTalking: false, bargeInFactor: 2.5) { events.append(event) }
            }
        }
        feed(seconds: 2) { _ in 0.003 }
        // Words with short gaps between them: one utterance, not cut early.
        feed(seconds: 4) { $0 % 5 == 4 ? 0.005 : 0.08 }
        #expect(events == [.start])
        // A street or a car: louder than a quiet room, quieter than speech.
        feed(seconds: 8) { _ in 0.03 }
        #expect(events == [.start, .end])
        #expect(detector.threshold > 0.03)
    }

    @Test func anUtteranceIsSentAfterFifteenSecondsWhateverTheRoom() {
        var detector = VoiceActivityDetector()
        #expect(detector.step(level: 0.2, at: 0) == nil)
        #expect(detector.step(level: 0.2, at: 0.2) == .start)
        #expect(detector.step(level: 0.2, at: 15) == nil)
        #expect(detector.step(level: 0.2, at: 15.2) == .end)
    }

    /// The agent's own echo or a cough must not cut it off (GRE-9115).
    @Test func talkingOverTheAgentNeedsAFewHundredMilliseconds() {
        var detector = VoiceActivityDetector()
        _ = detector.listen(level: 0.003, at: 0, agentTalking: true, bargeInFactor: 2.5)
        #expect(detector.listen(level: 0.2, at: 0.1, agentTalking: true, bargeInFactor: 2.5) == nil)
        #expect(detector.listen(level: 0.2, at: 0.3, agentTalking: true, bargeInFactor: 2.5) == nil)
        #expect(detector.listen(level: 0.2, at: 0.41, agentTalking: true, bargeInFactor: 2.5) == .start)
    }

    @Test func encodesSixteenKilohertzMonoWav() {
        let wav = WAV.encode([Float](repeating: 0.5, count: 48_000), inputRate: 48_000)
        #expect(wav.count == 44 + 16_000 * 2)
        #expect(String(decoding: wav.prefix(4), as: UTF8.self) == "RIFF")
        #expect(wav[24 ..< 28].withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) } == 16_000)
        #expect(wav[44 ..< 46].withUnsafeBytes { $0.loadUnaligned(as: Int16.self) } == 16_383)
    }
}

/// The calls wait for what they expect with `waitFor`, however slow the
/// runner; the time limit (about three times the slowest test seen on a
/// stalled CI run, 104 s in run 50823277415) only stops a hang (GRE-9516).
@MainActor
@Suite(.timeLimit(.minutes(5))) struct VoiceCallRequestTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    @Test func statusStartAndHangUpFollowTheContract() async throws {
        transport.on("GET /api/companies/c1/voice-calls/status", json: #"{"enabled":false,"detail":"Calls are off in Settings","speech":"off","model":null,"maxMinutes":30}"#)
        transport.on("POST /api/companies/c1/voice-calls", json: #"{"callId":"call1","agentName":"Everest","maxMinutes":30}"#, status: 201)
        transport.on("DELETE /api/voice-calls/call1", .init(status: 204, body: ""))
        transport.on("DELETE /api/voice-calls/gone", json: #"{"error":"This call has ended"}"#, status: 404)

        let status = try await client.voiceCallStatus(companyId: "c1")
        #expect(status == VoiceCallStatus(enabled: false, detail: "Calls are off in Settings", maxMinutes: 30))
        let started = try await client.startVoiceCall(companyId: "c1", agentId: "ag1")
        #expect(started.callId == "call1")
        try await client.hangUpVoiceCall(callId: "call1")
        // Already ended is not an error.
        try await client.hangUpVoiceCall(callId: "gone")

        let start = transport.sent[1]
        #expect(start.value(forHTTPHeaderField: "Authorization") == "Bearer board-token")
        #expect(try JSONSerialization.jsonObject(with: start.httpBody ?? Data()) as? [String: String] == ["agentId": "ag1"])
        #expect(transport.sent[2].httpMethod == "DELETE")
    }

    @Test func turnsSendTheAudioAndStreamTheAnswer() async throws {
        transport.on("POST /api/voice-calls/call1/turns", json: """
        {"type":"heard","text":"Hi"}
        {"type":"say","seq":0,"text":"Hello.","audio":null,"contentType":null,"answerId":"a1"}
        {"type":"done"}
        """)
        let wav = Data(repeating: 1, count: 2000)
        var events: [VoiceCallEvent] = []
        for try await event in try await client.voiceTurn(callId: "call1", audio: wav) { events.append(event) }
        _ = try await client.voiceTurn(callId: "call1", audio: nil)

        #expect(events.count == 3)
        #expect(events.last == .done)
        let turn = transport.sent[0]
        #expect(turn.httpBody == wav)
        #expect(turn.value(forHTTPHeaderField: "Content-Type") == "audio/wav")
        #expect(turn.url?.query() == nil)
        let greeting = transport.sent[1]
        #expect(greeting.url?.query() == "greet=1")
        #expect(greeting.httpBody?.isEmpty == true)
    }

    @Test func aCallGreetsPlaysInOrderConfirmsAndEndsWhenTheAgentHangsUp() async throws {
        transport.on("POST /api/companies/c1/voice-calls", json: #"{"callId":"call1","agentName":"Everest","maxMinutes":30}"#, status: 201)
        transport.on("POST /api/voice-calls/call1/turns",
            .init(body: """
            {"type":"say","seq":0,"text":"Hello John.","audio":"AAEC","contentType":"audio/wav","answerId":null}
            {"type":"done"}
            """),
            .init(body: """
            {"type":"heard","text":"Bye"}
            {"type":"status","text":"Checking tasks"}
            {"type":"say","seq":1,"text":"Speak soon.","audio":"AAEC","contentType":"audio/wav","answerId":"a1"}
            {"type":"say","seq":0,"text":"All done.","audio":"AAEC","contentType":"audio/wav","answerId":"a1"}
            {"type":"end"}
            {"type":"done"}
            """))
        transport.on("POST /api/voice-calls/call1/answers/a1/played", .init(status: 204, body: ""))
        let audio = FakeCallAudio()
        let engine = VoiceCallEngine(client: client, companyId: "c1", agentId: "ag1", audio: audio)

        await engine.start()
        try await waitUntil { engine.phase == .listening }
        #expect(engine.reply == "Hello John.")

        engine.runTurn(Data(repeating: 1, count: 2000))
        try await waitUntil { engine.phase == .ended }
        try await waitUntil { transport.sent.contains { $0.url?.path().hasSuffix("/answers/a1/played") == true } }

        #expect(engine.heard == "Bye")
        #expect(engine.reply == "All done. Speak soon.")
        #expect(audio.played == 3)
        #expect(audio.stopped)
        // The greeting is never confirmed; the server ended the call itself.
        #expect(!transport.sent.contains { $0.httpMethod == "DELETE" })
    }

    @Test func talkingOverTheAgentStopsItsVoice() async throws {
        transport.on("POST /api/companies/c1/voice-calls", json: #"{"callId":"call1"}"#)
        transport.on("POST /api/voice-calls/call1/turns", json: #"{"type":"done"}"#)
        transport.on("DELETE /api/voice-calls/call1", .init(status: 204, body: ""))
        let audio = FakeCallAudio()
        let engine = VoiceCallEngine(client: client, companyId: "c1", agentId: "ag1", audio: audio)
        await engine.start()
        try await waitUntil { engine.phase == .listening }

        engine.speechStarted(agentWasTalking: true)
        #expect(audio.playbackStops == 1)
        #expect(engine.phase == .hearing)

        await engine.hangUp()
        #expect(engine.phase == .ended)
        #expect(transport.sent.last?.httpMethod == "DELETE")
    }

    /// John, 18 Dec 2026 (GRE-9115): one barge-in cancelled three turns, so
    /// questions he had already asked were never answered.
    @Test func talkingOverAnAnswerKeepsTheQuestionsNotYetAnswered() async throws {
        transport.on("POST /api/companies/c1/voice-calls", json: #"{"callId":"call1"}"#, status: 201)
        transport.on("POST /api/voice-calls/call1/turns",
            .init(body: #"{"type":"done"}"#),
            .init(body: """
            {"type":"heard","text":"What is Dave's project?"}
            {"type":"say","seq":0,"text":"Let me look.","audio":"AAEC","contentType":"audio/wav","answerId":"a1"}
            {"type":"done"}
            """),
            .init(body: """
            {"type":"heard","text":"Can you hear me?"}
            {"type":"say","seq":0,"text":"Yes, I can.","audio":"AAEC","contentType":"audio/wav","answerId":"a2"}
            {"type":"done"}
            """))
        transport.on("/played", .init(status: 204, body: ""))
        transport.on("DELETE /api/voice-calls/call1", .init(status: 204, body: ""))
        let audio = FakeCallAudio()
        audio.holdPlays = 1
        let engine = VoiceCallEngine(client: client, companyId: "c1", agentId: "ag1", audio: audio)
        await engine.start()
        try await waitUntil { engine.phase == .listening }

        engine.runTurn(Data(repeating: 1, count: 2000))
        try await waitUntil { audio.holding }
        // Asked while the first answer plays; the server answers it next.
        engine.runTurn(Data(repeating: 2, count: 2000))
        engine.speechStarted(agentWasTalking: true)
        #expect(audio.playbackStops == 1)

        try await waitUntil { engine.reply == "Yes, I can." && engine.phase == .listening }
        #expect(engine.heard == "Can you hear me?")
        #expect(audio.played == 2)
        await engine.hangUp()
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async throws {
        await waitFor { condition() }
        #expect(condition())
    }
}

final class FakeCallAudio: CallAudio, @unchecked Sendable {
    private let lock = NSLock()
    private var _played = 0
    private var _stops = 0
    private var _stopped = false
    var played: Int { lock.withLock { _played } }
    var playbackStops: Int { lock.withLock { _stops } }
    var stopped: Bool { lock.withLock { _stopped } }
    /// The first this many clips play until playback is stopped.
    var holdPlays: Int {
        get { lock.withLock { _holdPlays } }
        set { lock.withLock { _holdPlays = newValue } }
    }
    var holding: Bool { lock.withLock { held != nil } }
    private var _holdPlays = 0
    private var held: CheckedContinuation<Bool, Never>?

    func requestPermission() async -> Bool { true }
    func start(onSpeechStart: @escaping @Sendable (Bool) -> Void, onUtterance: @escaping @Sendable (Data) -> Void) throws {}
    func play(_ audio: Data, contentType: String?) async -> Bool {
        let hold = lock.withLock { () -> Bool in
            _played += 1
            guard _holdPlays > 0 else { return false }
            _holdPlays -= 1
            return true
        }
        guard hold else { return true }
        return await withCheckedContinuation { continuation in lock.withLock { held = continuation } }
    }
    func stopPlayback() {
        let continuation = lock.withLock { () -> CheckedContinuation<Bool, Never>? in
            _stops += 1
            defer { held = nil }
            return held
        }
        continuation?.resume(returning: false)
    }
    func setAgentTalking(_ talking: Bool) {}
    func setMuted(_ muted: Bool) {}
    func stop() { lock.withLock { _stopped = true } }
}

@MainActor
@Suite struct VoiceNoteTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    func chat() -> ChatModel {
        let conversation = Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: ["ag1": "Everest"]
        )
        return ChatModel(conversation: conversation, session: session, outbox: .fresh)
    }

    @Test func detectsAudioAttachments() throws {
        let rows = try GSAMClient.decoder.decode([ChatAttachment].self, from: Data("""
        [{"id":"1","issueCommentId":"m1","contentType":"audio/x-caf","byteSize":10,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/1/content"},
         {"id":"2","issueCommentId":null,"contentType":"audio/mp4","byteSize":10,"originalFilename":null,"contentPath":"/api/attachments/2/content"},
         {"id":"3","issueCommentId":null,"contentType":"application/octet-stream","byteSize":10,"originalFilename":"memo.WAV","contentPath":"/x"},
         {"id":"4","issueCommentId":"m2","contentType":"image/png","byteSize":10,"originalFilename":"shot.png","contentPath":"/y"}]
        """.utf8))
        #expect(rows.map(\.isAudio) == [true, true, true, false])
    }

    @Test func agentVoiceNotesJoinTheirMessages() async {
        transport.on("GET /api/issues/chat1/comments", json: """
        [{"id":"m2","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"body":"The deck is ready.","createdAt":"2026-12-15T12:01:00.000Z"},
         {"id":"m1","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"body":"Morning.","createdAt":"2026-12-15T12:00:00.000Z"}]
        """)
        transport.on("GET /api/issues/chat1/attachments", json: """
        [{"id":"shot","issueCommentId":"m2","contentType":"image/png","byteSize":10,"originalFilename":"shot.png","contentPath":"/api/attachments/shot/content"},
         {"id":"vn","issueCommentId":"m2","contentType":"audio/x-caf","byteSize":10,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/vn/content"}]
        """)
        transport.on("/read", json: "{}")
        let model = chat()

        await model.loadLatest()

        #expect(model.messages.map(\.voiceNote?.id) == [nil, "vn"])
    }

    @Test func sendsTheTranscriptThenTheRecordingOnThatMessage() async throws {
        transport.on("POST /api/issues/chat1/comments", json: """
        {"id":"m9","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"🎤 Ship it tonight","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
        transport.on("POST /api/companies/c1/issues/chat1/attachments", json: """
        {"id":"att9","issueCommentId":"m9","contentType":"audio/mp4","byteSize":3,"originalFilename":"voice-note.m4a","contentPath":"/api/attachments/att9/content"}
        """, status: 201)
        let model = chat()

        let sent = await model.sendVoiceNote(audio: Data("m4a".utf8), transcript: " Ship it tonight ")

        #expect(sent)
        #expect(model.messages.map(\.body) == ["🎤 Ship it tonight"])
        #expect(model.messages.first?.voiceNote?.id == "att9")
        let comment = try #require(transport.sent.first)
        #expect((try JSONSerialization.jsonObject(with: comment.httpBody ?? Data()) as? [String: String])?["body"] == "🎤 Ship it tonight")
        let upload = try #require(transport.sent.last)
        #expect(upload.url?.path() == "/api/companies/c1/issues/chat1/attachments")
        #expect(upload.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
        let body = String(decoding: upload.httpBody ?? Data(), as: UTF8.self)
        #expect(body.contains("name=\"issueCommentId\"\r\n\r\nm9\r\n"))
        #expect(body.contains("name=\"file\"; filename=\"voice-note.m4a\"\r\nContent-Type: audio/mp4\r\n\r\nm4a\r\n"))
        #expect(ChatModel.voiceNoteBody(transcript: "  ") == "🎤 Voice note")
    }
}

/// The phone call's audio fixes (John, 17 Dec 2026: silent both ways).
@Suite struct PhoneCallAudioTests {
    @Test func clipsAreConvertedToThePlayersOneFormat() throws {
        // A 44.1 kHz WAV clip, as some voices send, becomes 24 kHz mono for the player.
        let samples = (0 ..< 44_100).map { Float(sin(Double($0) / 20)) * 0.3 }
        let wav = WAV.encode(samples, inputRate: 44_100, targetRate: 44_100)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("clip-\(UUID().uuidString).wav")
        try wav.write(to: url)
        defer { try? FileManager.default.removeItem(at: url) }
        let file = try AVAudioFile(forReading: url)
        let format = try #require(AVAudioFormat(standardFormatWithSampleRate: 24_000, channels: 1))
        let buffer = try #require(PhoneCallAudio.read(file, as: format))
        #expect(buffer.format == format)
        #expect(abs(Int(buffer.frameLength) - 24_000) < 1_200)
    }

    @Test func thresholdFollowsTheRoomWithinLimits() {
        #expect(VoiceActivityDetector.threshold(noiseFloor: 0) == 0.006)
        #expect(abs(VoiceActivityDetector.threshold(noiseFloor: 0.003) - 0.0105) < 0.0001)
        #expect(VoiceActivityDetector.threshold(noiseFloor: 0.01) == 0.02)
        // A loud room: above the noise, so a pause can end a turn.
        #expect(abs(VoiceActivityDetector.threshold(noiseFloor: 0.05) - 0.08) < 0.0001)
    }

    /// The real engine on the simulator: two clips back to back both play to
    /// the end, and the engine is still running after them. Before the fix the
    /// player was reconnected per clip, which stopped the voice-processing engine.
    /// The limit only stops a hang: a stalled CI run took over 60 s here (GRE-9516).
    @Test(.timeLimit(.minutes(5)), .realAudio) func realEnginePlaysClipsAndKeepsRunning() async throws {
        let audio = PhoneCallAudio()
        try audio.start(onSpeechStart: { _ in }, onUtterance: { _ in })
        defer { audio.stop() }
        let tone = (0 ..< 12_000).map { Float(sin(Double($0) / 8)) * 0.2 }
        let clip = WAV.encode(tone, inputRate: 24_000, targetRate: 24_000)
        #expect(await audio.play(clip, contentType: "audio/wav"))
        #expect(await audio.play(clip, contentType: "audio/wav"))
        #expect(audio.isEngineRunning)
    }
}

/// GRE-9426 (21 Dec 2026): the simulator has one audio session for the whole
/// test run. On main, the real voice-processing engine above started while
/// VoiceNotePlaybackTests set the session to playback; AudioToolbox logged
/// "Start: RPC timeout. Apparently deadlocked. Aborting now." and the abort
/// failed every test that was running. Tests that use the real audio session
/// now take turns, one test case at a time.
struct RealAudio: SuiteTrait, TestTrait, TestScoping {
    var isRecursive: Bool { true }

    func scopeProvider(for test: Test, testCase: Test.Case?) -> RealAudio? {
        testCase == nil ? nil : self
    }

    func provideScope(for test: Test, testCase: Test.Case?, performing function: @Sendable () async throws -> Void) async throws {
        try await Self.turns.run(function)
    }

    private static let turns = Turns()

    private actor Turns {
        private var busy = false
        private var waiting: [CheckedContinuation<Void, Never>] = []

        func run(_ body: @Sendable () async throws -> Void) async throws {
            // A waiter is handed the turn directly, so busy stays true for it.
            if busy { await withCheckedContinuation { waiting.append($0) } } else { busy = true }
            defer { if waiting.isEmpty { busy = false } else { waiting.removeFirst().resume() } }
            try await body()
        }
    }
}

extension Trait where Self == RealAudio {
    static var realAudio: Self { Self() }
}

/// GRE-9362 (20 Dec 2026): Everest's long morning summary showed "Could not
/// load the recording" over its words, a length of "-:--", and play did
/// nothing. Its recording would not decode; now the words are read aloud in
/// pieces, and a failure gets its own "Couldn't play · Retry" row.
@MainActor
@Suite(.realAudio) struct VoiceNotePlaybackTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    /// Over 2,000 characters of Markdown, with links, as Everest writes a
    /// summary; more than one read-aloud piece once cleaned.
    static let summary: String = {
        var lines = ["# Morning summary", "Good morning John. Here is where things stand at **09:00**.", "", "## Needs you today"]
        for item in 1 ... 12 {
            lines.append("\(item). **Item \(item)**: the venue hold for room \(item) ends at noon, so [confirm it here](https://gsam.example.ts.net:3100/GRE/issues/GRE-42\(item)) or see https://gsam.example.ts.net:3100/GRE/deliverables/d\(item) for `GRE-42\(item)`. Atlas has the details and will chase it before lunch.")
        }
        lines += ["", "| Agent | Doing |", "|---|---|", "| Atlas | Speaker notes |", "> That's everything for now."]
        return lines.joined(separator: "\n")
    }()

    let attachment = ChatAttachment(id: "vn", issueCommentId: "m1", contentType: "audio/x-caf", byteSize: 212,
                                    originalFilename: "voice-note.caf", contentPath: "/api/attachments/vn/content")

    var source: VoiceNotePlayer.Source { .init(path: attachment.contentPath, text: Self.summary, companyId: "c1") }

    /// A tone of `seconds`, as the server's read-aloud WAV.
    static func wav(seconds: Double) -> Data {
        WAV.encode((0 ..< Int(8_000 * seconds)).map { Float(0.2 * sin(Double($0) * 0.3)) }, inputRate: 8_000, targetRate: 8_000)
    }

    /// A real recording file: CAF as agents send, m4a as the app records.
    static func recording(_ ext: String, format: AudioFormatID, rate: Double = 16_000, seconds: Double = 1.5) throws -> Data {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("note-\(UUID().uuidString).\(ext)")
        defer { try? FileManager.default.removeItem(at: url) }
        var settings: [String: Any] = [AVFormatIDKey: format, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1]
        if format == kAudioFormatLinearPCM {
            settings[AVLinearPCMBitDepthKey] = 16
            settings[AVLinearPCMIsFloatKey] = false
            settings[AVLinearPCMIsBigEndianKey] = false
        }
        do {
            let file = try AVAudioFile(forWriting: url, settings: settings)
            let frames = AVAudioFrameCount(rate * seconds)
            let buffer = try #require(AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frames))
            buffer.frameLength = frames
            let samples = try #require(buffer.floatChannelData?[0])
            for index in 0 ..< Int(frames) { samples[index] = Float(0.2 * sin(2 * .pi * 220 * Double(index) / rate)) }
            try file.write(from: buffer)
        }
        return try Data(contentsOf: url)
    }

    @Test func longMarkdownIsReadCleanInPiecesTheServerTakes() {
        let chunks = SpokenText.chunks(Self.summary)
        #expect(Self.summary.count >= 2_000)
        #expect(chunks.count >= 2)
        for chunk in chunks {
            #expect(chunk.count <= SpokenText.chunkLimit)
            for mark in ["http", "**", "](", "#", "`", "|", "gsam.example"] { #expect(!chunk.contains(mark), "\(mark) in \(chunk)") }
        }
        #expect(chunks.joined(separator: " ") == SpokenText.clean(Self.summary))
        #expect(chunks.first?.hasPrefix("Morning summary. Good morning John.") == true)
        #expect(SpokenText.clean("## Plan\n- **Ship** [the deck](https://x.example/z) today\n- see https://a.example/c\n|---|---|\n🎤 Done") == "Plan. Ship the deck today. see. Done.")
        #expect(SpokenText.chunks("  \n**  **\nhttps://only.example/a").isEmpty)
    }

    @Test func aRecordingThatWillNotDecodeReadsTheWordsAloudAndShowsNoLengthUntilKnown() async {
        transport.on("GET /api/attachments/vn/content", FakeTransport.Reply(body: #"{"error":"A voice note can hold about 2000 characters"}"#))
        let player = VoiceNotePlayer()

        await player.load(source, client: client)

        #expect(player.readsAloud)
        #expect(!player.failed)
        #expect(player.canPlay)
        #expect(player.duration == nil)
        #expect(VoiceNoteRow.clock(player.duration) == "—")
    }

    @Test func piecesAreFetchedAndPlayedInOrderWithTheirTotalLength() async throws {
        transport.on("GET /api/attachments/vn/content", FakeTransport.Reply(status: 404, body: "{}"))
        transport.on("POST /api/companies/c1/speech",
                     FakeTransport.Reply(headers: ["X-Speech-Truncated": "0"], data: Self.wav(seconds: 1)),
                     FakeTransport.Reply(headers: ["X-Speech-Truncated": "0"], data: Self.wav(seconds: 2)),
                     FakeTransport.Reply(headers: ["X-Speech-Truncated": "0"], data: Self.wav(seconds: 3)))
        let player = VoiceNotePlayer()
        await player.load(source, client: client)

        await player.speak(client: client)

        let chunks = SpokenText.chunks(Self.summary)
        let spoken = transport.sent.filter { $0.url?.path() == "/api/companies/c1/speech" }
            .compactMap { ($0.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: String])?["text"] }
        #expect(spoken == chunks)
        let lengths = player.clipDurations.map { $0.rounded() }
        #expect(lengths == Array([1.0, 2, 3, 3, 3].prefix(chunks.count)))
        #expect(player.duration?.rounded() == lengths.reduce(0, +))

        player.play()
        #expect(player.clip == 0)
        #expect(player.isPlaying)
        for next in 1 ..< chunks.count {
            player.clipFinished()
            #expect(player.clip == next)
            #expect(player.isPlaying)
        }
        player.clipFinished()
        #expect(player.clip == 0)
        #expect(!player.isPlaying)
    }

    @Test func aFailingReadAloudShowsRetryUnderTheBubbleNotOverTheWords() async throws {
        transport.on("GET /api/attachments/vn/content", FakeTransport.Reply(body: "not audio"))
        transport.on("POST /api/companies/c1/speech", FakeTransport.Reply(status: 413, body: #"{"error":"Payload too large"}"#))
        let failed = VoiceNotePlayer()
        await failed.load(source, client: client)

        await failed.speak(client: client)

        #expect(failed.failed)
        #expect(!failed.isPlaying)
        // The failure takes its own row: the bubble grows rather than
        // something being drawn over its text.
        let message = ChatModel.Message(id: "m1", body: Self.summary, createdAt: ISO8601.parse("2026-12-15T12:00:00Z")!, fromMe: false, author: "Everest", voiceNote: attachment)
        func height(_ player: VoiceNotePlayer) -> CGFloat {
            let bubble = MessageBubble(message: message, showsAuthor: true, endsRun: true, maxWidth: 320, onRetry: {}, voice: player)
            return UIHostingController(rootView: bubble).sizeThatFits(in: CGSize(width: 390, height: 10_000)).height
        }
        #expect(height(failed) >= height(VoiceNotePlayer()) + 40)
    }

    @Test func retryReadsItAloudAgainAndPlays() async {
        transport.on("GET /api/attachments/vn/content", FakeTransport.Reply(body: "not audio"))
        transport.on("POST /api/companies/c1/speech",
                     FakeTransport.Reply(status: 413, body: #"{"error":"Payload too large"}"#),
                     FakeTransport.Reply(headers: ["X-Speech-Truncated": "0"], data: Self.wav(seconds: 1)))
        let player = VoiceNotePlayer()
        await player.load(source, client: client)
        await player.speak(client: client)
        #expect(player.failed)

        await player.retry(client: client)

        #expect(!player.failed)
        #expect(player.clipDurations.count == SpokenText.chunks(Self.summary).count)
        #expect(player.isPlaying)
        player.stop()
    }

    @Test(arguments: [("caf", kAudioFormatLinearPCM), ("caf", kAudioFormatOpus), ("m4a", kAudioFormatMPEG4AAC)])
    func realVoiceNotesStillPlayEvenWhenTheDownloadIsSlow(ext: String, format: AudioFormatID) async throws {
        let audio = try Self.recording(ext, format: format, rate: format == kAudioFormatOpus ? 48_000 : 16_000)
        transport.on("GET /api/attachments/vn/content", FakeTransport.Reply(delay: .milliseconds(400), data: audio))
        let player = VoiceNotePlayer()

        await player.load(source, client: client)

        #expect(!player.failed)
        #expect(!player.readsAloud)
        #expect(abs((player.duration ?? 0) - 1.5) < 0.2)
        #expect(transport.sent.count == 1)
        #expect(transport.sent.first?.timeoutInterval == VoiceNotePlayer.downloadTimeout)
        player.play()
        #expect(player.isPlaying)
        player.stop()
    }
}
