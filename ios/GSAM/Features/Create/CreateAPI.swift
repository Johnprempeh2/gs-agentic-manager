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

extension GSAMClient {
    /// A project, planned, as the website's New project makes it.
    func createProject(companyId: String, name: String, description: String?, leadAgentId: String?) async throws -> WSProject {
        var body = ["name": name, "status": "planned"]
        body["description"] = description
        body["leadAgentId"] = leadAgentId
        return try await send("POST", "/api/companies/\(companyId)/projects", body: body)
    }

    func createGoal(companyId: String, title: String, description: String?) async throws -> WSGoal {
        var body = ["title": title]
        body["description"] = description
        return try await send("POST", "/api/companies/\(companyId)/goals", body: body)
    }

    /// A client (CRM organisation). `status` is target, prospect, client or former.
    func createOrganisation(companyId: String, name: String, status: String, website: String?) async throws -> WSOrganisation {
        var body = ["name": name, "status": status]
        body["website"] = website
        return try await send("POST", "/api/companies/\(companyId)/organisations", body: body)
    }

    /// Someone at a client.
    func createContact(companyId: String, organisationId: String, name: String, role: String?, email: String?, phone: String?) async throws -> WSContact {
        var body = ["name": name]
        body["role"] = role
        body["email"] = email
        body["phone"] = phone
        return try await send("POST", "/api/companies/\(companyId)/organisations/\(organisationId)/contacts", body: body)
    }

    /// A deal in a pipeline, through the website's Add items (a batch of one).
    /// Every deal needs its client; with no stage it starts in the first one.
    func createDeal(pipelineId: String, title: String, organisationId: String, stageKey: String?, summary: String?) async throws -> WSCase {
        var item: [String: JSONValue] = ["title": .string(title), "organisationId": .string(organisationId)]
        if let stageKey { item["stageKey"] = .string(stageKey) }
        if let summary { item["summary"] = .string(summary) }
        let body = try JSONEncoder().encode(["items": [item]])
        let results: [WSIngestResult] = try await send("POST", "/api/pipelines/\(pipelineId)/cases/batch", rawBody: body)
        guard let result = results.first else { throw GSAMError.unreadableResponse }
        guard result.ok, let created = result.case else {
            throw GSAMError.server(status: result.error?.status ?? 422, message: result.error?.message ?? "The deal was not added.")
        }
        return created
    }
}
