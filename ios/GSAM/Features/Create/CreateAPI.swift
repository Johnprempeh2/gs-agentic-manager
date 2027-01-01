import Foundation

// Creating things from the phone, with the same requests the website's
// "New" dialogs send. Every create names the company the screen is in.

/// Required fields left blank, as one plain sentence.
enum CreateCheck {
    /// The first required field that is blank ("Add a title."); nil when ready.
    static func problem(_ required: [(label: String, value: String)]) -> String? {
        required.first { $0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }.map { "Add \($0.label)." }
    }

    /// Trimmed text, or nil when blank (optional fields are left out).
    static func optional(_ text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// Only what an edit changed, so nobody else's change is written over. A field made blank is null.
    static func changes(_ fields: [(key: String, old: String?, new: String)]) -> [String: JSONValue] {
        fields.reduce(into: [:]) { changed, field in
            let new = optional(field.new)
            if new != field.old.flatMap(optional) { changed[field.key] = new.map(JSONValue.string) ?? .null }
        }
    }
}

/// One answer of the website's batch deal import.
private struct WSIngestResult: Decodable {
    struct Failure: Decodable {
        let status: Int?
        let message: String?
    }

    let ok: Bool
    let `case`: WSCase?
    let error: Failure?
}

/// Where somebody is kept: at a client, or on one deal.
enum ContactHome {
    case client(WSLink<WSOrganisation>)
    case deal(id: String, title: String)

    var title: String {
        switch self {
        case let .client(link): link.item.name
        case let .deal(_, title): title
        }
    }

    var path: String {
        switch self {
        case let .client(link): "/api/companies/\(link.company.id)/organisations/\(link.item.id)/contacts"
        case let .deal(id, _): "/api/cases/\(id)/contacts"
        }
    }
}

extension GSAMClient {
    /// A project, planned, as the website's New project makes it.
    func createProject(companyId: String, name: String, description: String?, leadAgentId: String?) async throws -> WSProject {
        var body = ["name": name, "status": "planned"]
        body["description"] = description
        body["leadAgentId"] = leadAgentId
        return try await send("POST", "/api/companies/\(companyId)/projects", body: body)
    }

    func createGoal(companyId: String, title: String, description: String?, targetDate: String?) async throws -> WSGoal {
        var body = ["title": title]
        body["description"] = description
        body["targetDate"] = targetDate
        return try await send("POST", "/api/companies/\(companyId)/goals", body: body)
    }

    /// A client (CRM organisation). `status` is target, prospect, client or former.
    func createOrganisation(companyId: String, name: String, status: String, website: String?) async throws -> WSOrganisation {
        var body = ["name": name, "status": status]
        body["website"] = website
        return try await send("POST", "/api/companies/\(companyId)/organisations", body: body)
    }

    /// The people on one deal, in the order the website shows them.
    func dealContacts(_ id: String) async throws -> [WSContact] { try await send("GET", ContactHome.deal(id: id, title: "").path) }

    func createContact(_ contact: BusinessCard, at home: ContactHome) async throws -> WSContact {
        var body = ["name": contact.name.trimmingCharacters(in: .whitespacesAndNewlines)]
        body["role"] = CreateCheck.optional(contact.role)
        body["email"] = CreateCheck.optional(contact.email)
        body["phone"] = CreateCheck.optional(contact.phone)
        return try await send("POST", home.path, body: body)
    }

    func updateOrganisation(_ link: WSLink<WSOrganisation>, _ changes: [String: JSONValue]) async throws -> WSOrganisation {
        try await change("PATCH", "/api/companies/\(link.company.id)/organisations/\(link.item.id)", changes)
    }

    /// Archived things leave the lists; nothing is deleted. `false` brings one back.
    func archive(_ link: WSLink<WSOrganisation>, _ archived: Bool) async throws -> WSOrganisation {
        guard archived else { return try await updateOrganisation(link, ["archived": .bool(false)]) }
        return try await change("POST", "/api/companies/\(link.company.id)/organisations/\(link.item.id)/archive")
    }

    func archiveContact(_ id: String, at link: WSLink<WSOrganisation>, _ archived: Bool) async throws -> WSContact {
        guard archived else { return try await updateContact(id, at: .client(link), ["archived": .bool(false)]) }
        return try await change("POST", "\(ContactHome.client(link).path)/\(id)/archive")
    }

    /// For good: a deal keeps no archive. The client's own contacts stay as they are.
    func removeContact(_ id: String, fromDeal deal: String) async throws {
        struct Done: Decodable {}
        let _: Done = try await send("DELETE", "\(ContactHome.deal(id: deal, title: "").path)/\(id)")
    }

    func archiveProject(_ id: String, _ archived: Bool) async throws -> WSProject {
        try await updateProject(id, ["archivedAt": archived ? .string(Date.now.formatted(.iso8601)) : .null])
    }

    func updateProject(_ id: String, _ changes: [String: JSONValue]) async throws -> WSProject {
        try await change("PATCH", "/api/projects/\(id)", changes)
    }

    func updateGoal(_ id: String, _ changes: [String: JSONValue]) async throws -> WSGoal {
        try await change("PATCH", "/api/goals/\(id)", changes)
    }

    /// A KPI keeps every reading with its day; a plain goal holds only its latest number.
    func setNumber(_ value: Double, of goal: WSGoal, on day: String) async throws {
        if goal.kind == "kpi" {
            try await change("POST", "/api/goals/\(goal.id)/readings", ["value": .number(value), "readingDate": .string(day)])
        } else {
            _ = try await updateGoal(goal.id, ["currentValue": .number(value)])
        }
    }

    func checkIn(on goalId: String, _ note: String, blockers: [String]) async throws {
        try await change("POST", "/api/goals/\(goalId)/check-ins", ["body": .string(note), "blockers": .array(blockers.map(JSONValue.string))])
    }

    func updateContact(_ id: String, at home: ContactHome, _ changes: [String: JSONValue]) async throws -> WSContact {
        try await change("PATCH", "\(home.path)/\(id)", changes)
    }

    /// A deal in a pipeline, through the website's Add items (a batch of one).
    /// Every deal needs its client; with no stage it starts in the first one.
    func createDeal(pipelineId: String, _ item: [String: JSONValue]) async throws -> WSCase {
        let body = try JSONEncoder().encode(["items": [item]])
        let results: [WSIngestResult] = try await send("POST", "/api/pipelines/\(pipelineId)/cases/batch", rawBody: body)
        guard let result = results.first else { throw GSAMError.unreadableResponse }
        guard result.ok, let created = result.case else {
            throw GSAMError.server(status: result.error?.status ?? 422, message: result.error?.message ?? "The deal was not added.")
        }
        return created
    }
}
