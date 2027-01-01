import Foundation
import Testing
@testable import GSAM

/// The numbers a Home Screen widget keeps for when GSAM cannot be reached.
struct WidgetKeptTests {
    private let folder = URL.temporaryDirectory.appending(path: "widget-kept-\(UUID().uuidString)")
    private let credential = WidgetCredential(server: Fixtures.baseURL, token: "t1")
    private static let offline = FakeTransport.Reply(error: URLError(.notConnectedToInternet))

    private func ask(_ path: String, _ transport: FakeTransport, now: Date = Date(), as credential: WidgetCredential? = nil) async throws -> String {
        let data = try await WidgetKept.answer(path, credential ?? self.credential, in: folder, now: now) { try await transport.send($0) }
        return String(decoding: data, as: UTF8.self)
    }

    @Test func theLastAnswersStandInWhileGSAMCannotBeReached() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let online = FakeTransport()
        online.on("GET /api/one", json: "1")
        online.on("GET /api/two", json: "2")
        let fresh = await WidgetKept.loading(token: "t1", in: folder) { [try? await ask("/api/one", online), try? await ask("/api/two", online)] }
        #expect(fresh.0 == ["1", "2"])
        #expect(fresh.1 == nil)

        let away = FakeTransport()
        away.on("GET", Self.offline)
        let kept = await WidgetKept.loading(token: "t1", in: folder) { [try? await ask("/api/one", away), try? await ask("/api/two", away), try? await ask("/api/new", away)] }
        #expect(kept.0 == ["1", "2", nil])
        #expect(kept.1 != nil)
        // One wait for GSAM, not one for each request.
        #expect(away.sent.count == 1)

        let late = Date().addingTimeInterval(WidgetKept.hours * 3600 + 60)
        let old = await WidgetKept.loading(token: "t1", in: folder) { try? await ask("/api/one", away, now: late) }
        #expect(old.0 == nil)
    }

    @Test func aNoFromGSAMIsNeverAnsweredFromWhatWasKept() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let transport = FakeTransport()
        transport.on("GET", .init(body: "1"), .init(status: 500), .init(status: 403), Self.offline, .init(body: "2"), .init(status: 401), Self.offline)
        func load() async -> String {
            await WidgetKept.loading(token: "t1", in: folder) {
                do { return try await ask("/api/one", transport) } catch {
                    return error.isSignedOut ? "signed out" : (error as? URLError)?.code == .resourceUnavailable ? "not offered" : "failed"
                }
            }.0
        }
        #expect(await load() == "1")
        // A fault on the server is not a no.
        #expect(await load() == "1")
        #expect(await load() == "not offered")
        // Without a connection the company that said no is still passed over.
        #expect(await load() == "not offered")
        #expect(await load() == "2")
        // Signed out on the server: what was kept is gone.
        #expect(await load() == "signed out")
        #expect(await load() == "failed")
    }

    @Test func nothingIsKeptForSomebodyElseOrOutsideAWidget() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let transport = FakeTransport()
        transport.on("GET", json: "1")
        _ = try await ask("/api/one", transport)
        #expect(!FileManager.default.fileExists(atPath: folder.path()))

        _ = await WidgetKept.loading(token: "t1", in: folder) { try? await ask("/api/one", transport) }
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path()).count == 1)
        // Signed out.
        _ = await WidgetKept.loading(token: nil, in: folder) { 0 }
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path()).isEmpty)

        _ = await WidgetKept.loading(token: "t1", in: folder) { try? await ask("/api/one", transport) }
        let other = WidgetCredential(server: Fixtures.baseURL, token: "t2")
        let away = FakeTransport()
        away.on("GET", Self.offline)
        let theirs = await WidgetKept.loading(token: "t2", in: folder) { try? await ask("/api/one", away, as: other) }
        #expect(theirs.0 == nil)
        #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path()).isEmpty)
    }
}
