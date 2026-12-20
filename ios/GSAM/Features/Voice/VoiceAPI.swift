import Foundation

// Voice notes (audio attachments on chat messages) and voice calls with an
// agent. Shapes follow server/src/routes/issues.ts (attachments) and
// server/src/routes/voice-calls.ts; the call contract is the "Voice call from
// the app" section of doc/VOICE-CALLS.md.

/// A file attached to a chat's task, optionally on one message.
struct ChatAttachment: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let issueCommentId: String?
    let contentType: String
    let byteSize: Int?
    let originalFilename: String?
    let contentPath: String
    /// The stored file behind it; the same picture on a decision card has this id.
    var assetId: String? = nil

    /// Voice notes: agents send CAF, the app sends m4a, browsers WAV.
    var isAudio: Bool {
        if contentType.lowercased().hasPrefix("audio/") { return true }
        let name = originalFilename?.lowercased() ?? ""
        return [".caf", ".m4a", ".wav", ".mp3", ".aac"].contains { name.hasSuffix($0) }
    }
}

struct VoiceCallStatus: Decodable, Equatable, Sendable {
    let enabled: Bool
    let detail: String?
    let maxMinutes: Int?
}

struct VoiceCallStarted: Decodable, Equatable, Sendable {
    let callId: String
    let agentName: String?
    let maxMinutes: Int?
}

/// One line of a turn's answer stream.
enum VoiceCallEvent: Equatable, Sendable {
    struct Clip: Equatable, Sendable {
        let seq: Int
        let text: String
        /// Nil when the server could not speak this sentence: show the text.
        let audio: Data?
        let contentType: String?
        /// Nil for the greeting.
        let answerId: String?
    }

    case heard(String)
    case status(String)
    case say(Clip)
    case error(String)
    case end
    case done

    private struct Line: Decodable {
        let type: String
        let text: String?
        let seq: Int?
        let audio: String?
        let contentType: String?
        let answerId: String?
    }

    /// Nil for a blank line or a type this app does not know yet.
    static func parse(_ line: String) -> VoiceCallEvent? {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let parsed = try? JSONDecoder().decode(Line.self, from: Data(trimmed.utf8)) else { return nil }
        switch parsed.type {
        case "heard": return .heard(parsed.text ?? "")
        case "status": return .status(parsed.text ?? "")
        case "say":
            return .say(Clip(
                seq: parsed.seq ?? 0,
                text: parsed.text ?? "",
                audio: parsed.audio.flatMap { Data(base64Encoded: $0) },
                contentType: parsed.contentType,
                answerId: parsed.answerId
            ))
        case "error": return .error(parsed.text ?? "Something went wrong on the call.")
        case "end": return .end
        case "done": return .done
        default: return nil
        }
    }
}

extension GSAMClient {
    // MARK: Voice notes

    func attachments(issueId: String) async throws -> [ChatAttachment] {
        try await send("GET", "/api/issues/\(issueId)/attachments")
    }

    /// Uploads a file to a chat's task, on one message when `commentId` is set.
    func uploadAttachment(
        companyId: String,
        issueId: String,
        commentId: String?,
        data: Data,
        filename: String,
        contentType: String
    ) async throws -> ChatAttachment {
        let boundary = "gsam-\(UUID().uuidString)"
        var body = Data()
        func field(_ header: String, _ value: Data) {
            body.append(Data("--\(boundary)\r\n\(header)\r\n\r\n".utf8))
            body.append(value)
            body.append(Data("\r\n".utf8))
        }
        if let commentId {
            field("Content-Disposition: form-data; name=\"issueCommentId\"", Data(commentId.utf8))
        }
        field("Content-Disposition: form-data; name=\"file\"; filename=\"\(filename)\"\r\nContent-Type: \(contentType)", data)
        body.append(Data("--\(boundary)--\r\n".utf8))
        return try await send(
            "POST",
            "/api/companies/\(companyId)/issues/\(issueId)/attachments",
            rawBody: body,
            contentType: "multipart/form-data; boundary=\(boundary)"
        )
    }

    // MARK: Voice calls

    func voiceCallStatus(companyId: String) async throws -> VoiceCallStatus {
        try await send("GET", "/api/companies/\(companyId)/voice-calls/status")
    }

    /// Starts a call; it ends the person's other open call.
    func startVoiceCall(companyId: String, agentId: String) async throws -> VoiceCallStarted {
        try await send("POST", "/api/companies/\(companyId)/voice-calls", body: ["agentId": agentId])
    }

    /// One turn: the greeting when `audio` is nil, else one utterance. The
    /// stream ends with the answer; cancel the reading task to cancel the turn.
    func voiceTurn(callId: String, audio: Data?, contentType: String = "audio/wav") async throws -> AsyncThrowingStream<VoiceCallEvent, Error> {
        var request = try makeRequest(
            "POST",
            "/api/voice-calls/\(callId)/turns",
            query: audio == nil ? ["greet": "1"] : [:],
            rawBody: audio ?? Data(),
            contentType: audio == nil ? "application/octet-stream" : contentType
        )
        request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        // The agent may use tools before it speaks.
        request.timeoutInterval = 120
        let lines: AsyncThrowingStream<String, Error>
        let response: URLResponse
        do {
            (lines, response) = try await transport.lines(request)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw GSAMError.cannotReach
        }
        guard let http = response as? HTTPURLResponse else { throw GSAMError.unreadableResponse }
        if !(200 ..< 300).contains(http.statusCode) {
            var text = ""
            for try await line in lines { text += line }
            try Self.check(http, data: Data(text.utf8))
        }
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await line in lines {
                        if let event = VoiceCallEvent.parse(line) { continuation.yield(event) }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// Every clip of one answer played to the end, so the server does not post it on the chat.
    func markAnswerPlayed(callId: String, answerId: String) async throws {
        // URLComponents escapes the path itself.
        let _: Ignored = try await send("POST", "/api/voice-calls/\(callId)/answers/\(answerId)/played")
    }

    /// Hangs up. A 404 means the call had already ended, which is fine.
    func hangUpVoiceCall(callId: String) async throws {
        do {
            let _: Ignored = try await send("DELETE", "/api/voice-calls/\(callId)")
        } catch GSAMError.server(status: 404, _) {
            return
        }
    }
}
