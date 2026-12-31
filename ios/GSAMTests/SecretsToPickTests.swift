import Foundation
import Testing
@testable import GSAM

@Suite struct SecretsToPickTests {
    /// Someone who may not see secrets gets a page without them; a lost connection
    /// is an error, or a saved secret would read as removed.
    @Test func onlyARefusalReadsAsNone() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/secrets", .init(status: 403, body: "{}"), .init(status: 500, body: "{}"))
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)
        #expect(try await client.secretsToPick(companyId: "c1").isEmpty)
        await #expect(throws: GSAMError.self) { try await client.secretsToPick(companyId: "c1") }
    }
}
