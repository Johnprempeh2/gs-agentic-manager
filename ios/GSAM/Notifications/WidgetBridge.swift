import Foundation
import Security
import WidgetKit

/// Hands the widgets what they need, in the Keychain group the app and
/// widgets share: the server address and token (the widgets load on their
/// own), and the Projects widget's snapshot. Both removed on sign out so a
/// widget never shows data after it.
enum WidgetBridge {
    static let service = "com.greatstone.gsam.widget"

    static func publish(server: URL?, token: String?) {
        #if DEBUG
        // `-GSAMWidgetServer http://127.0.0.1:8787`: the widgets load from a test server on the Mac.
        let test = UserDefaults.standard.string(forKey: "GSAMWidgetServer").flatMap(URL.init(string:))
        let (server, token) = test.map { ($0, "widget-test") } ?? (server, token)
        #endif
        let data = server.flatMap { server in token.flatMap { try? JSONEncoder().encode(["server": server.absoluteString, "token": $0]) } }
        store(data, service: service)
        if data == nil {
            store(nil, service: ProjectsSnapshot.service)
            store(nil, service: WorkerFaces.service)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// The widgets wear the person's theme. Not removed on sign out: it says nothing about anyone.
    static func publish(theme: ThemeChoice) {
        guard theme.worn != ThemeChoice.shared else { return }
        store(Data(theme.worn.utf8), service: ThemeChoice.service)
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func refresh() {
        WidgetCenter.shared.reloadAllTimelines()
    }

    /// The Lock Screen activity's pictures. False when nothing changed.
    static func publish(faces: [String: Data]) -> Bool {
        guard faces != WorkerFaces.read() else { return false }
        store(faces.isEmpty ? nil : try? JSONEncoder().encode(faces), service: WorkerFaces.service)
        return true
    }

    /// The Projects widget's snapshot (no server address, no token), then its reload.
    static func publishProjects(_ snapshot: ProjectsSnapshot) {
        guard !SampleCompany.isOpen else { return }
        store(try? JSONEncoder().encode(snapshot), service: ProjectsSnapshot.service)
        WidgetCenter.shared.reloadTimelines(ofKind: "Projects")
    }

    /// Replaces the item, or removes it when `data` is nil. Readable after first unlock, this device only.
    private static func store(_ data: Data?, service: String) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(base as CFDictionary)
        guard let data else { return }
        var item = base
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}
