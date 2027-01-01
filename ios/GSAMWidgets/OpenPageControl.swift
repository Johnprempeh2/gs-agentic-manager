import AppIntents
import SwiftUI
import WidgetKit

// Compiled into the app too: a control's button runs there.

/// Opens GSAM on one of its links. A control needs an intent of the app's own: iOS refuses Apple's `OpenURLIntent`
/// on a control's button ("Encountered action intent without linkAction"), and nothing happens.
struct OpenLinkIntent: AppIntent {
    static let title: LocalizedStringResource = "Open GSAM"
    static let isDiscoverable = false
    static let openAppWhenRun = true
    /// Set by the app as it starts.
    @MainActor static var open: @MainActor (DeepLink) -> Void = { _ in }

    @Parameter(title: "Link") var link: String

    init() {}
    init(_ link: DeepLink) { self.link = link.url.absoluteString }

    @MainActor
    func perform() async throws -> some IntentResult {
        if let url = URL(string: link) { Self.open(DeepLink(url: url)) }
        return .result()
    }
}

/// What the "Open a page" control can open. Apple reads the names from the source, so they are written out here.
enum ControlPage: String, AppEnum {
    case newTask, search, updates, intelligence, clients, recentContact, sales, dealWatch, goalWatch

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Page"
    static let caseDisplayRepresentations: [ControlPage: DisplayRepresentation] = [
        .newTask: "New task", .search: "Search", .updates: "Updates", .intelligence: "Intelligence", .clients: "Clients",
        .recentContact: "Recent contact", .sales: "Your sales", .dealWatch: "Deals to look after", .goalWatch: "Goals to look after",
    ]

    var title: LocalizedStringResource { Self.caseDisplayRepresentations[self]?.title ?? "GSAM" }

    var symbol: String {
        switch self {
        case .newTask: "square.and.pencil"
        case .search: "magnifyingglass"
        case .updates: "tray"
        case .intelligence: "newspaper"
        case .clients: "building.2"
        case .recentContact: "bubble.left.and.bubble.right"
        case .sales: "chart.bar"
        case .dealWatch: "briefcase"
        case .goalWatch: "target"
        }
    }

    var link: DeepLink {
        switch self {
        case .newTask: .newTask
        case .search: .search
        case .updates: .inbox
        case .intelligence: .intelligence
        default: .open("gsam://page/\(rawValue)")
        }
    }
}

struct ControlPageIntent: ControlConfigurationIntent {
    static let title: LocalizedStringResource = "Open a page"
    @Parameter(title: "Page", default: .newTask) var page: ControlPage
}

/// One page of GSAM in Control Center, on the Lock Screen or the Action button. Which one is the person's choice.
struct OpenPageControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        AppIntentControlConfiguration(kind: "OpenPage", intent: ControlPageIntent.self) { choice in
            ControlWidgetButton(action: OpenLinkIntent(choice.page.link)) {
                Label { Text(choice.page.title) } icon: { Image(systemName: choice.page.symbol) }
            }
        }
        .displayName("Open a page")
        .description("Opens the page of GSAM you choose, such as New task or Your sales.")
        // Ask which page as it is added; otherwise it opens New task and nothing says it can change.
        .promptsForUserConfiguration()
    }
}
