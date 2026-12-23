import Foundation
import zlib

/// A company as files: what the server hands over for an export and reads back
/// for an import. Only the parts these pages show are read.
struct CompanyPackage: Decodable, Sendable {
    struct Manifest: Decodable, Equatable, Sendable {
        struct Company: Decodable, Equatable, Sendable { let name: String }
        struct Agent: Decodable, Equatable, Sendable { let slug: String; let name: String; var adapterType: String? = nil }
        struct Skill: Decodable, Equatable, Sendable { let slug: String; let key: String; var name: String? = nil }
        struct Project: Decodable, Equatable, Sendable { let slug: String; let name: String }
        struct Attachment: Decodable, Equatable, Sendable { let sha256: String }
        struct Task: Decodable, Equatable, Sendable {
            let slug: String
            let title: String
            let path: String
            var recurring: Bool? = nil
            var attachments: [Attachment]? = nil
        }
        struct Picture: Decodable, Equatable, Sendable { let sha256: String; var ownedBy: [String]? = nil }

        var company: Company? = nil
        var agents: [Agent] = []
        var skills: [Skill]? = nil
        var projects: [Project]? = nil
        var issues: [Task]? = nil
        var embeddedAssets: [Picture]? = nil
        var envInputs: [Input]? = nil
    }

    /// A setting an agent or project runs with. The server never sends a
    /// secret's value, only its name.
    struct Input: Decodable, Equatable, Sendable {
        let key: String
        var agentSlug: String? = nil
        var projectSlug: String? = nil
        var kind: String? = nil
        var defaultValue: String? = nil

        var hasValue: Bool { !(defaultValue ?? "").isEmpty }
        var label: String { (agentSlug ?? projectSlug).map { "\(key) (\($0))" } ?? key }
    }

    enum File: Decodable, Sendable {
        case text(String), base64(String)

        init(from decoder: Decoder) throws {
            struct Encoded: Decodable { let data: String }
            if let text = try? decoder.singleValueContainer().decode(String.self) { self = .text(text) }
            else { self = .base64(try Encoded(from: decoder).data) }
        }

        var data: Data? {
            switch self {
            case let .text(text): Data(text.utf8)
            case let .base64(text): Data(base64Encoded: text)
            }
        }
    }

    let rootPath: String
    let manifest: Manifest
    let files: [String: File]
    var warnings: [String] = []
    /// The file that holds everything that is not plain text, `.paperclip.yaml`.
    var paperclipExtensionPath: String? = nil
}

/// What an export can hold, as on the website. The company's own page, logo
/// and settings always go.
enum PackagePart: String, CaseIterable, Identifiable, Sendable {
    case agents, projects, skills, routines, tasks, attachments
    var id: String { rawValue }
    var title: String { rawValue.capitalized }

    /// Task history can be large and private, so it starts off.
    static let usual: Set<PackagePart> = [.agents, .projects, .skills]
}

extension CompanyPackage {
    /// The part each file belongs to; nil always goes.
    func part(of path: String) -> PackagePart? {
        part(of: path, routines: routineFolders)
    }

    private var routineFolders: Set<String> {
        Set((manifest.issues ?? []).filter { $0.recurring == true }.compactMap { Self.taskFolder($0.path) })
    }

    private static func taskFolder(_ path: String) -> String? {
        let parts = path.split(separator: "/")
        return parts.count > 1 && parts[0] == "tasks" ? String(parts[1]) : nil
    }

    private func part(of path: String, routines: Set<String>) -> PackagePart? {
        switch path.split(separator: "/").first {
        case "agents": .agents
        case "projects": .projects
        case "skills": .skills
        case "blobs": .attachments
        case "tasks": Self.taskFolder(path).map(routines.contains) == true ? .routines : .tasks
        default: nil
        }
    }

    func count(_ part: PackagePart) -> Int {
        switch part {
        case .agents: manifest.agents.count
        case .projects: manifest.projects?.count ?? 0
        case .skills: manifest.skills?.count ?? 0
        case .routines: (manifest.issues ?? []).filter { $0.recurring == true }.count
        case .tasks: (manifest.issues ?? []).filter { $0.recurring != true }.count
        case .attachments: files.keys.filter { $0.hasPrefix("blobs/") }.count
        }
    }

    /// The files that go when only `parts` are chosen: the website's rules, so
    /// an attachment never travels without the task it belongs to, and a
    /// picture inside a text goes with that text.
    func paths(for parts: Set<PackagePart>) -> [String] {
        let routines = routineFolders
        var tasksWith: [String: Set<PackagePart>] = [:]
        for task in manifest.issues ?? [] {
            for file in task.attachments ?? [] { tasksWith[file.sha256.lowercased(), default: []].insert(task.recurring == true ? .routines : .tasks) }
        }
        var textsWith: [String: Set<String>] = [:]
        for picture in manifest.embeddedAssets ?? [] {
            let owners = picture.ownedBy ?? []
            textsWith[picture.sha256.lowercased(), default: []].formUnion(owners.isEmpty ? ["always"] : owners)
        }
        return files.keys.filter { path in
            guard let part = part(of: path, routines: routines) else { return true }
            guard part == .attachments else { return parts.contains(part) }
            let sha = path.dropFirst("blobs/".count).lowercased()
            // An owner this app does not know keeps the picture rather than losing it.
            if let owners = textsWith[sha], owners.contains(where: { PackagePart(rawValue: $0).map(parts.contains) ?? true }) { return true }
            guard parts.contains(.attachments), !parts.isDisjoint(with: [.tasks, .routines]) else { return false }
            if let owners = tasksWith[sha] { return !owners.isDisjoint(with: parts) }
            return textsWith[sha] == nil
        }.sorted()
    }

    /// The package as a zip. Secret-looking values are taken out of the
    /// settings file, and so are other settings' values unless asked for.
    func zipped(includingValues: Bool) throws -> Data {
        var contents: [(String, Data)] = []
        for (path, file) in files.sorted(by: { $0.key < $1.key }) {
            guard var data = file.data else { throw GSAMError.unreadableResponse }
            if path == paperclipExtensionPath ?? ".paperclip.yaml" {
                data = Data(PackageScrub.settings(String(decoding: data, as: UTF8.self), includingValues: includingValues).utf8)
            }
            contents.append((path, data))
        }
        return try StoredZip.archive(contents, folder: rootPath)
    }
}

/// The server blanks secrets it knows by name. A password pasted into an
/// ordinary setting (`DATABASE_URL`) or a connection's header is not one of
/// those, so the phone takes those out as well.
enum PackageScrub {
    static func settings(_ yaml: String, includingValues: Bool) -> String {
        // The server writes one value to a line, strings as JSON.
        nonisolated(unsafe) let secretKey = /(?i)^\s*"?[\w.\-]*(api[_\-]?key|private[_\-]?key|secret[_\-]?key|access[_\-]?key|signing[_\-]?key|token|secret|passwo?r?d|passphrase|credentials?|authorization|bearer|jwt|cookie|connection[_\-]?string)"?: "/
        nonisolated(unsafe) let signInInLink = /:\/\/[^\/\s:@"\\]*:[^@\/\s"\\]+@/
        var env: Int?
        var before = ""
        return yaml.components(separatedBy: "\n").map { line in
            let text = line.trimmingCharacters(in: .whitespaces)
            let indent = line.prefix { $0 == " " }.count
            defer { before = text }
            if let level = env, indent <= level { env = nil }
            if env == nil, text == "env:", before == "inputs:" { env = indent }
            if env != nil, !includingValues, text.hasPrefix("default: ") { return line.prefix(indent) + #"default: """# }
            if line.prefixMatch(of: secretKey) != nil, let colon = line.range(of: ": \"") { return line[..<colon.lowerBound] + #": """# }
            return line.replacing(signInInLink, with: "://")
        }.joined(separator: "\n")
    }
}

/// A plain, uncompressed zip: the only kind the server is sure to read back
/// (it refuses what `NSFileCoordinator` makes).
enum StoredZip {
    static func archive(_ files: [(path: String, data: Data)], folder: String) throws -> Data {
        var body = Data(), index = Data()
        func append(_ values: [Int], to data: inout Data, bytes: Int) {
            for value in values { for shift in 0 ..< bytes { data.append(UInt8(truncatingIfNeeded: value >> (8 * shift))) } }
        }
        let day = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day, .hour, .minute, .second], from: .now)
        let time = day.hour! << 11 | day.minute! << 5 | day.second! / 2
        let date = max(0, day.year! - 1980) << 9 | day.month! << 5 | day.day!
        for (path, data) in files {
            let name = Data("\(folder)/\(path)".utf8)
            let start = body.count
            guard start + data.count < Int(UInt32.max), files.count < Int(UInt16.max) else {
                throw GSAMError.server(status: 0, message: "This is too much for one file. Leave out attachments or tasks.")
            }
            let sum = data.withUnsafeBytes { Int(crc32_z(0, $0.bindMemory(to: UInt8.self).baseAddress, data.count)) }
            // Version, UTF-8 names, stored, when, sum, sizes, name.
            func header(_ into: inout Data) {
                append([20, 0x0800, 0, time, date], to: &into, bytes: 2)
                append([sum, data.count, data.count], to: &into, bytes: 4)
                append([name.count, 0], to: &into, bytes: 2)
            }
            append([0x0403_4B50], to: &body, bytes: 4)
            header(&body)
            body += name + data
            append([0x0201_4B50], to: &index, bytes: 4)
            append([20], to: &index, bytes: 2)
            header(&index)
            append([0, 0, 0], to: &index, bytes: 2)
            append([0, start], to: &index, bytes: 4)
            index += name
        }
        let start = body.count
        body += index
        append([0x0605_4B50], to: &body, bytes: 4)
        append([0, 0, files.count, files.count], to: &body, bytes: 2)
        append([index.count, start], to: &body, bytes: 4)
        append([0], to: &body, bytes: 2)
        return body
    }
}
