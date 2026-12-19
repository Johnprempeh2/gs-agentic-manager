import SwiftUI
import WidgetKit

// The widgets' Greatstone look. Also built into the app (see the GSAMWidgets
// folder's membership exceptions), so its tests can render the widgets.

enum W {
    static let lime = Color(red: 200 / 255, green: 1, blue: 0)
    static let emerald = Color(red: 27 / 255, green: 80 / 255, blue: 57 / 255)
    /// The app's blocked and amber status tokens (GS.status "blocked" and "todo"):
    /// system red and orange fall to 3:1 and 1.9:1 on the light widget.
    static let blocked = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 240 / 255, green: 72 / 255, blue: 62 / 255, alpha: 1) : UIColor(red: 192 / 255, green: 32 / 255, blue: 47 / 255, alpha: 1) })
    static let amber = Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 251 / 255, green: 191 / 255, blue: 36 / 255, alpha: 1) : UIColor(red: 143 / 255, green: 84 / 255, blue: 0, alpha: 1) })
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
