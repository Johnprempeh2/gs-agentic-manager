import SwiftUI
import WidgetKit

// The widgets' Greatstone look. Also built into the app (see the GSAMWidgets
// folder's membership exceptions), so its tests can render the widgets.

enum W {
    static let lime = Color(red: 200 / 255, green: 1, blue: 0)
    static let emerald = Color(red: 27 / 255, green: 80 / 255, blue: 57 / 255)
    static func font(_ size: CGFloat, _ weight: String = "Montserrat-Bold") -> Font { .custom(weight, size: size) }
    /// Every widget reloads about every 15 minutes.
    static var refresh: TimelineReloadPolicy { .after(Date().addingTimeInterval(15 * 60)) }
}

struct WidgetBackground: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View {
        if scheme == .dark {
            LinearGradient(colors: [Color(red: 0.05, green: 0.17, blue: 0.12), Color(red: 0.07, green: 0.07, blue: 0.07)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        } else {
            LinearGradient(colors: [Color(red: 0.85, green: 0.95, blue: 0.86), Color(red: 0.91, green: 0.93, blue: 0.89)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
}
