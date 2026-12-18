import Foundation
import ImageIO
import UIKit

// Compiled into both the share extension and the app (see the GSAMShare
// folder's membership exception in the project), so the tests can check what
// "Send to GSAM" sends. Data and logic only. The network calls take their
// sender, so the tests can fake them.

/// One thing from the share sheet.
enum SharedItem: Equatable, Sendable {
    case link(URL)
    case text(String)
    case file(SharedFile)
}

/// A photo or file to upload onto the message.
struct SharedFile: Equatable, Sendable {
    let data: Data
    let filename: String
    let contentType: String

    /// Pictures go as the app sends them (JPEG, 2048 px at most); the rest as they are.
    static func make(data: Data, filename: String, contentType: String) -> SharedFile {
        if contentType.hasPrefix("image/"), contentType != "image/gif", contentType != "image/svg+xml",
           let jpeg = ChatPhoto.jpeg(data) {
            let name = (filename as NSString).deletingPathExtension
            return SharedFile(data: jpeg, filename: "\(name.isEmpty ? "photo" : name).jpg", contentType: "image/jpeg")
        }
        return SharedFile(data: data, filename: filename, contentType: contentType)
    }
}

enum ChatPhoto {
    static let maxEdge: CGFloat = 2048

    /// The picture as JPEG, scaled down so its long edge is at most `maxEdge`,
    /// and turned upright. Decodes at the smaller size, so a 48 MP photo never
    /// fills the share extension's memory.
    static func jpeg(_ data: Data, maxEdge: CGFloat = maxEdge, quality: CGFloat = 0.8) -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
              let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue,
              width > 0, height > 0
        else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: min(maxEdge, max(width, height)),
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image).jpegData(compressionQuality: quality)
    }
}

/// The words of the message: the note, then the shared text and links.
enum ShareMessage {
    static func body(note: String, items: [SharedItem]) -> String {
        var parts = [note.trimmingCharacters(in: .whitespacesAndNewlines)]
        for item in items {
            let part: String
            switch item {
            case let .link(url): part = url.absoluteString
            case let .text(text): part = text.trimmingCharacters(in: .whitespacesAndNewlines)
            case .file: continue
            }
            // Safari often shares the link twice (as a URL and as text).
            if !part.isEmpty, !parts.contains(part) { parts.append(part) }
        }
        let text = parts.filter { !$0.isEmpty }.joined(separator: "\n\n")
        let files = items.compactMap { if case let .file(file) = $0 { file.filename } else { nil } }
        // As the app's chat does for files sent without words.
        return text.isEmpty && !files.isEmpty ? "📎 " + files.joined(separator: ", ") : text
    }
}

struct ShareCompany: Decodable, Sendable { let id: String; let name: String; var defaultChatAgentId: String? = nil }

/// An agent you can send to, in one company.
struct ShareTarget: Identifiable, Sendable {
    let company: ShareCompany
    let agent: WAgent
    let isLead: Bool

    var id: String { "\(company.id)/\(agent.id)" }

    /// Every live agent, each company's lead first (leads before everyone else).
    static func list(_ teams: [(company: ShareCompany, agents: [WAgent])]) -> [ShareTarget] {
        let all = teams.flatMap { team in
            let live = team.agents.filter { $0.status != "terminated" }
            let leadId = live.lead(preferring: team.company.defaultChatAgentId)?.id
            return live.map { ShareTarget(company: team.company, agent: $0, isLead: $0.id == leadId) }
        }
        return all.filter(\.isLead) + all.filter { !$0.isLead }
    }
}

struct ShareError: LocalizedError, Equatable {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

/// The few calls "Send to GSAM" makes, as the app makes them.
struct ShareAPI: Sendable {
    typealias Send = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    let server: URL
    let token: String
    let send: Send

    private struct Created: Decodable { let id: String }

    func targets() async throws -> [ShareTarget] {
        let companies: [ShareCompany] = try await call("GET", "/api/companies?scope=accessible")
        var teams: [(company: ShareCompany, agents: [WAgent])] = []
        for company in companies {
            teams.append((company, try await call("GET", "/api/companies/\(company.id)/agents")))
        }
        return ShareTarget.list(teams)
    }

    /// Opens the chat with the agent, posts the message, then uploads the files onto it.
    /// The same `requestId` on a retry gets the first message back, never a second one.
    func deliver(note: String, items: [SharedItem], to target: ShareTarget, requestId: String = UUID().uuidString) async throws {
        let chat: Created = try await call("POST", "/api/companies/\(target.company.id)/chats/\(target.agent.id)")
        let comment: Created = try await call("POST", "/api/issues/\(chat.id)/comments", json: [
            "body": ShareMessage.body(note: note, items: items),
            "clientRequestId": requestId,
        ])
        for case let .file(file) in items {
            let boundary = "gsam-\(UUID().uuidString)"
            var body = Data()
            func field(_ header: String, _ value: Data) {
                body.append(Data("--\(boundary)\r\n\(header)\r\n\r\n".utf8))
                body.append(value)
                body.append(Data("\r\n".utf8))
            }
            field("Content-Disposition: form-data; name=\"issueCommentId\"", Data(comment.id.utf8))
            let name = file.filename.replacingOccurrences(of: "\"", with: "")
            field("Content-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: \(file.contentType)", file.data)
            body.append(Data("--\(boundary)--\r\n".utf8))
            let _: Created = try await call(
                "POST", "/api/companies/\(target.company.id)/issues/\(chat.id)/attachments",
                raw: body, contentType: "multipart/form-data; boundary=\(boundary)"
            )
        }
    }

    private func call<T: Decodable>(
        _ method: String, _ path: String, json: [String: String]? = nil, raw: Data? = nil, contentType: String = "application/json"
    ) async throws -> T {
        guard let url = URL(string: server.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + path) else {
            throw ShareError("The GSAM address is not valid. Open GSAM and sign in again.")
        }
        var request = URLRequest(url: url, timeoutInterval: 60)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body = raw ?? (try? JSONEncoder().encode(json ?? [:])), method == "POST" {
            request.setValue(contentType, forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        let data: Data, response: URLResponse
        do {
            (data, response) = try await send(request)
        } catch {
            throw ShareError("Cannot reach GSAM. Check you're connected (and Tailscale is on, if your company uses it), then try again.")
        }
        switch (response as? HTTPURLResponse)?.statusCode ?? 0 {
        case 200 ..< 300: break
        case 401: throw ShareError("Your GSAM sign-in has ended. Open GSAM and sign in again.")
        case 403: throw ShareError("Your GSAM login cannot send to this agent.")
        case let status:
            let message = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
            throw ShareError(message.map { "GSAM said: \($0)" } ?? "GSAM answered with an error (\(status)). Try again.")
        }
        do {
            return try JSONDecoder().decode(T.self, from: data)
        } catch {
            throw ShareError("GSAM sent an answer the app cannot read. Update the app or the server.")
        }
    }
}
