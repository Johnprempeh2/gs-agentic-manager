import Foundation
import Observation
import UniformTypeIdentifiers

// A task's deliverables (work products, documents and files) and the fields
// the Edit task sheet reads and writes. Shapes follow the server's
// IssueWorkProduct, IssueDocumentSummary and IssueAttachment; everything but
// the id is optional so a server that adds or drops a field never breaks it.

struct TaskWorkProduct: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    /// preview_url, runtime_service, pull_request, branch, commit, artifact, document, deliverable.
    let type: String
    let provider: String?
    let title: String
    let url: String?
    let status: String?
    let summary: String?
    let metadata: [String: JSONValue]?
    let createdAt: Date?
    let updatedAt: Date?

    func meta(_ key: String) -> String? {
        if case let .string(value)? = metadata?[key] { return value }
        return nil
    }
}

struct TaskDocument: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let key: String
    let title: String?
    let format: String?
    /// The list sends it; older servers may not.
    let body: String?
    let latestRevisionNumber: Int?
    let createdByAgentId: String?
    let createdByUserId: String?
    let updatedByAgentId: String?
    let updatedByUserId: String?
    let updatedAt: Date?
}

extension TaskDocument {
    /// Only its key: the sheet that shows it loads the rest.
    init(key: String, title: String? = nil) {
        self.init(id: key, key: key, title: title, format: nil, body: nil, latestRevisionNumber: nil, createdByAgentId: nil,
                  createdByUserId: nil, updatedByAgentId: nil, updatedByUserId: nil, updatedAt: nil)
    }
}

struct TaskAttachment: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let contentType: String?
    let byteSize: Int?
    let originalFilename: String?
    let contentPath: String
    let createdByAgentId: String?
    let createdByUserId: String?
    let createdAt: Date?
}

/// One row of the task's Deliverables, whatever it came from.
struct TaskDeliverable: Equatable, Identifiable, Sendable {
    enum Source: Equatable, Sendable {
        case workProduct(TaskWorkProduct)
        case document(TaskDocument)
        case file(TaskAttachment)
    }

    let source: Source
    let id: String
    let title: String
    let kind: String
    let agentId: String?
    let userId: String?
    let date: Date?

    init(_ product: TaskWorkProduct) {
        source = .workProduct(product)
        id = "wp:\(product.id)"
        title = product.title
        kind = Self.workProductKind(product.type)
        agentId = nil
        userId = nil
        date = product.updatedAt ?? product.createdAt
    }

    init(_ document: TaskDocument) {
        source = .document(document)
        id = "doc:\(document.id)"
        title = document.title.flatMap { $0.isEmpty ? nil : $0 } ?? document.key.capitalized
        kind = document.key == "plan" ? "Plan" : "Document"
        agentId = document.updatedByAgentId ?? document.createdByAgentId
        userId = agentId == nil ? (document.updatedByUserId ?? document.createdByUserId) : nil
        date = document.updatedAt
    }

    init(_ file: TaskAttachment) {
        source = .file(file)
        id = "file:\(file.id)"
        title = file.originalFilename ?? "File"
        kind = Self.fileKind(Self.type(contentType: file.contentType, name: file.originalFilename))
        agentId = file.createdByAgentId
        userId = agentId == nil ? file.createdByUserId : nil
        date = file.createdAt
    }

    /// What the file is, for its icon and how it opens.
    var fileType: UTType? {
        switch source {
        case let .file(file): Self.type(contentType: file.contentType, name: file.originalFilename)
        case let .workProduct(product): Self.type(contentType: product.meta("contentType"), name: product.meta("originalFilename"))
        case .document: .text
        }
    }

    /// A GSAM path to the file's bytes, for Quick Look and thumbnails.
    var filePath: String? {
        switch source {
        case let .file(file): file.contentPath
        case let .workProduct(product): product.meta("contentPath") ?? product.meta("openPath")
        case .document: nil
        }
    }

    var isImage: Bool { filePath != nil && fileType?.conforms(to: .image) == true }

    var symbol: String {
        if case let .workProduct(product) = source {
            switch product.type {
            case "pull_request": return "arrow.triangle.pull"
            case "branch": return "arrow.triangle.branch"
            case "commit": return "smallcircle.filled.circle"
            case "preview_url", "runtime_service": return "globe"
            default: break
            }
        }
        if case let .document(document) = source { return document.key == "plan" ? "list.bullet.clipboard" : "doc.text" }
        guard let type = fileType else { return "doc" }
        if type.conforms(to: .pdf) { return "doc.richtext" }
        if type.conforms(to: .html) { return "chevron.left.forwardslash.chevron.right" }
        if type.conforms(to: .image) { return "photo" }
        if type.conforms(to: .movie) { return "film" }
        if type.conforms(to: .spreadsheet) || type.conforms(to: .commaSeparatedText) { return "tablecells" }
        if type.conforms(to: .presentation) { return "rectangle.on.rectangle" }
        return "doc"
    }

    static func type(contentType: String?, name: String?) -> UTType? {
        contentType.flatMap { UTType(mimeType: $0.split(separator: ";").first.map(String.init) ?? $0) }
            ?? name.flatMap { UTType(filenameExtension: ($0 as NSString).pathExtension) }
    }

    static func workProductKind(_ type: String) -> String {
        switch type {
        case "pull_request": "Pull request"
        case "preview_url": "Preview"
        case "runtime_service": "Service"
        case "branch": "Branch"
        case "commit": "Commit"
        case "artifact": "File"
        case "document": "Document"
        case "deliverable": "Deliverable"
        default: type.replacingOccurrences(of: "_", with: " ").capitalized
        }
    }

    static func fileKind(_ type: UTType?) -> String {
        guard let type else { return "File" }
        if type.conforms(to: .pdf) { return "PDF" }
        if type.conforms(to: .html) { return "HTML" }
        if type.conforms(to: .image) { return "Image" }
        if type.conforms(to: .movie) { return "Video" }
        return type.preferredFilenameExtension?.uppercased() ?? "File"
    }

    /// Work products first (the things the task made), then documents, then
    /// files. A file a work product already points at shows once.
    static func merge(products: [TaskWorkProduct], documents: [TaskDocument], files: [TaskAttachment]) -> [TaskDeliverable] {
        let covered = Set(products.compactMap { $0.meta("attachmentId") })
        return products.map(TaskDeliverable.init)
            + documents.map(TaskDeliverable.init)
            + files.filter { !covered.contains($0.id) }.map(TaskDeliverable.init)
    }
}

/// The parts of a task the Edit sheet needs that the list leaves out.
struct TaskDetails: Decodable, Equatable, Sendable {
    struct Ref: Decodable, Equatable, Sendable {
        let id: String
        let identifier: String?
        let title: String
    }

    let id: String
    let title: String
    let description: String?
    let status: String
    let priority: String?
    let assigneeAgentId: String?
    let assigneeUserId: String?
    let projectId: String?
    let goalId: String?
    let parentId: String?
    let dueDate: String?
    let labelIds: [String]?
    let blockedBy: [Ref]?
    let ancestors: [Ref]?
    let updatedAt: Date
}

struct TaskLabel: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let color: String?
}

extension GSAMClient {
    func taskWorkProducts(issueId: String) async throws -> [TaskWorkProduct] {
        try await send("GET", "/api/issues/\(issueId)/work-products")
    }

    func taskDocuments(issueId: String) async throws -> [TaskDocument] {
        try await send("GET", "/api/issues/\(issueId)/documents")
    }

    func taskDocument(issueId: String, key: String) async throws -> TaskDocument {
        try await send("GET", "/api/issues/\(issueId)/documents/\(key)")
    }

    /// One saved version of a document, or nil when the server no longer has it. Never the newest in its place.
    func taskDocumentText(issueId: String, key: String, revisionId: String) async throws -> String? {
        struct Revision: Decodable { let id: String; let body: String? }
        let all: [Revision] = try await send("GET", "/api/issues/\(issueId)/documents/\(key)/revisions")
        return all.first { $0.id == revisionId }.map { $0.body ?? "" }
    }

    func taskAttachments(issueId: String) async throws -> [TaskAttachment] {
        try await send("GET", "/api/issues/\(issueId)/attachments")
    }

    func taskDetails(id: String) async throws -> TaskDetails {
        try await send("GET", "/api/issues/\(id)")
    }

    func labels(companyId: String) async throws -> [TaskLabel] {
        try await send("GET", "/api/companies/\(companyId)/labels")
    }

    /// PATCH /api/issues/:id with only the fields given; answers with the task.
    func editTask(id: String, fields: [String: JSONValue]) async throws -> TaskItem {
        let task: TaskItem = try await send("PATCH", "/api/issues/\(id)", rawBody: try JSONEncoder().encode(fields))
        taskTitles.keep([task])
        return task
    }
}

/// A task's deliverables, from three lists. One that fails still shows the
/// others, with what went wrong.
@MainActor
@Observable
final class TaskDeliverablesModel {
    private(set) var items: [TaskDeliverable] = []
    /// Every file on the task, also one a deliverable already shows.
    private(set) var files: [TaskAttachment] = []
    private(set) var isLoading = true
    private(set) var problem: String?

    @ObservationIgnored let issueId: String
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(issueId: String, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.issueId = issueId
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    func load() async {
        let client = session.client
        let id = issueId
        async let products = attempt { try await client.taskWorkProducts(issueId: id) }
        async let documents = attempt { try await client.taskDocuments(issueId: id) }
        async let files = attempt { try await client.taskAttachments(issueId: id) }
        let results = await (products, documents, files)
        let errors: [Error] = [results.0.failure, results.1.failure, results.2.failure].compactMap { $0 }
        if errors.contains(where: { ($0 as? GSAMError) == .signedOut }) { onSessionEnded(); return }
        if errors.contains(where: { $0 is CancellationError }) { return }
        if let fresh = try? results.2.get() { self.files = fresh }
        items = TaskDeliverable.merge(
            products: (try? results.0.get()) ?? [],
            documents: (try? results.1.get()) ?? [],
            files: (try? results.2.get()) ?? []
        )
        problem = errors.first.map { "Some deliverables could not load. \($0.localizedDescription)" }
        isLoading = false
    }
}

private func attempt<T: Sendable>(_ body: () async throws -> T) async -> Result<T, Error> {
    do { return .success(try await body()) } catch { return .failure(error) }
}

private extension Result {
    var failure: Failure? {
        if case let .failure(error) = self { return error }
        return nil
    }
}

/// What the Edit sheet edits, as plain values ("" means none).
struct TaskDraft: Equatable, Sendable {
    var title = ""
    var description = ""
    var status = "todo"
    var priority = "medium"
    /// "agent:<id>", "user:<id>" or "".
    var assignee = ""
    var projectId = ""
    var goalId = ""
    var parentId = ""
    /// "YYYY-MM-DD" or "".
    var dueDate = ""
    var labelIds: Set<String> = []
    var blockedByIds: Set<String> = []

    init() {}

    init(_ task: TaskDetails) {
        title = task.title
        description = task.description ?? ""
        status = task.status
        priority = task.priority ?? "medium"
        assignee = task.assigneeAgentId.map { "agent:\($0)" } ?? task.assigneeUserId.map { "user:\($0)" } ?? ""
        projectId = task.projectId ?? ""
        goalId = task.goalId ?? ""
        parentId = task.parentId ?? ""
        dueDate = task.dueDate ?? ""
        labelIds = Set(task.labelIds ?? [])
        blockedByIds = Set((task.blockedBy ?? []).map(\.id))
    }

    var canSave: Bool { !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    /// Only what changed since `original`, with updateIssueSchema's names.
    /// Empty optional fields clear on the server (null).
    func changes(from original: TaskDraft) -> [String: JSONValue] {
        var fields: [String: JSONValue] = [:]
        func optional(_ value: String) -> JSONValue { value.isEmpty ? .null : .string(value) }
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if title != original.title.trimmingCharacters(in: .whitespacesAndNewlines) { fields["title"] = .string(title) }
        let description = description.trimmingCharacters(in: .whitespacesAndNewlines)
        if description != original.description.trimmingCharacters(in: .whitespacesAndNewlines) { fields["description"] = optional(description) }
        if status != original.status { fields["status"] = .string(status) }
        if priority != original.priority { fields["priority"] = .string(priority) }
        if assignee != original.assignee {
            // One assignee: setting one side clears the other.
            fields["assigneeAgentId"] = assignee.hasPrefix("agent:") ? .string(String(assignee.dropFirst(6))) : .null
            fields["assigneeUserId"] = assignee.hasPrefix("user:") ? .string(String(assignee.dropFirst(5))) : .null
        }
        if projectId != original.projectId { fields["projectId"] = optional(projectId) }
        if goalId != original.goalId { fields["goalId"] = optional(goalId) }
        if parentId != original.parentId { fields["parentId"] = optional(parentId) }
        if dueDate != original.dueDate { fields["dueDate"] = optional(dueDate) }
        if labelIds != original.labelIds { fields["labelIds"] = .array(labelIds.sorted().map(JSONValue.string)) }
        if blockedByIds != original.blockedByIds { fields["blockedByIssueIds"] = .array(blockedByIds.sorted().map(JSONValue.string)) }
        return fields
    }

    /// Someone else saved first: take their task, keeping only what was edited here.
    func rebased(from original: TaskDraft, onto latest: TaskDraft) -> TaskDraft {
        var out = latest
        func keep<T: Equatable>(_ field: WritableKeyPath<TaskDraft, T>) {
            if self[keyPath: field] != original[keyPath: field] { out[keyPath: field] = self[keyPath: field] }
        }
        keep(\.title); keep(\.description); keep(\.status); keep(\.priority); keep(\.assignee)
        keep(\.projectId); keep(\.goalId); keep(\.parentId); keep(\.dueDate); keep(\.labelIds); keep(\.blockedByIds)
        return out
    }
}
