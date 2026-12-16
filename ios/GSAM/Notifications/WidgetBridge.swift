import Foundation
import Security
import WidgetKit

/// Hands the widgets what they need to load on their own: the server address
/// and token, in the Keychain group the app and widgets share. Removed on
/// sign out so a widget never shows data after it.
enum WidgetBridge {
    static let service = "com.greatstone.gsam.widget"

    static func publish(server: URL?, token: String?) {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        SecItemDelete(base as CFDictionary)
        if let server, let token, let data = try? JSONEncoder().encode(["server": server.absoluteString, "token": token]) {
            var item = base
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(item as CFDictionary, nil)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    static func refresh() {
        WidgetCenter.shared.reloadAllTimelines()
    }
}
