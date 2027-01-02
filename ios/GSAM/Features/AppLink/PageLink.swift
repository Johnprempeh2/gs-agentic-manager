import LinkPresentation
import SwiftUI

/// The open page's web address. Handoff offers it to the person's own nearby
/// devices (GSAM on an iPad, the browser on a computer), and Share link sends it.
enum PageLink {
    /// Also in `NSUserActivityTypes` (GSAM-Info.plist), or iOS never hands it over.
    static let activityType = "com.greatstone.gsam.page"

    /// `issues/GRE-12` as `https://server/GRE/issues/GRE-12`. The website finds the company itself without a prefix.
    static func url(_ page: String?, company: Company?, client: GSAMClient?) -> URL? {
        guard let page, let url = client?.webURL(for: "/" + [company?.issuePrefix, page].compactMap(\.self).joined(separator: "/")),
              // Handoff ends the app over any other kind of address.
              url.scheme == "https" || url.scheme == "http" else { return nil }
        return url
    }

    /// The stone for the share sheet's white tile, the same by day and night (the asset takes the text's colour).
    @MainActor static let tile = UIGraphicsImageRenderer(size: CGSize(width: 120, height: 120)).image { context in
        UIColor(rgb: 0xF4F1EA).setFill()
        context.fill(CGRect(x: 0, y: 0, width: 120, height: 120))
        guard let mark = UIImage(named: "GreatstoneMark")?.withTintColor(UIColor(rgb: 0x1C5139), renderingMode: .alwaysOriginal) else { return }
        let width = 84 * mark.size.width / mark.size.height
        mark.draw(in: CGRect(x: (120 - width) / 2, y: 18, width: width, height: 84))
    }

    /// The page another device handed over; one on another server opens in the browser, like any link.
    static func link(from activity: NSUserActivity) -> DeepLink? {
        activity.activityType == activityType ? activity.webpageURL.map { .open($0.absoluteString) } : nil
    }
}

extension View {
    /// Hands this page off, and puts Share link in the bar unless `shares` is false.
    func pageLink(_ title: String, _ page: String?, company: Company?, shares: Bool = true) -> some View {
        modifier(PageLinkModifier(title: title, page: page, company: company, shares: shares))
    }
}

private struct PageLinkModifier: ViewModifier {
    let title: String
    let page: String?
    let company: Company?
    let shares: Bool
    @Environment(\.gsamClient) private var client
    @State private var sharing = false

    func body(content: Content) -> some View {
        let url = PageLink.url(page, company: company, client: client)
        content
            .userActivity(PageLink.activityType, isActive: url != nil) { activity in
                activity.title = title
                activity.webpageURL = url
                activity.isEligibleForHandoff = true
            }
            .toolbar {
                if shares, url != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        // Not `ShareLink`: a crowded bar folds its buttons into a … menu,
                        // and iOS 27 ends the app when a `ShareLink` is tapped there.
                        Button("Share link", systemImage: "square.and.arrow.up") { sharing = true }
                    }
                }
            }
            .sheet(isPresented: $sharing) {
                if let url { ShareSheet(items: [SharedPage(url: url, title: title)]) { _ in sharing = false }.presentationDetents([.medium, .large]) }
            }
    }
}

/// A page's link for the share sheet, under its title; a message or an email says the title too.
private final class SharedPage: NSObject, UIActivityItemSource {
    let url: URL
    let title: String

    init(url: URL, title: String) {
        self.url = url
        self.title = title
    }

    func activityViewControllerPlaceholderItem(_: UIActivityViewController) -> Any { url }
    func activityViewController(_: UIActivityViewController, subjectForActivityType _: UIActivity.ActivityType?) -> String { title }
    func activityViewController(_: UIActivityViewController, itemForActivityType type: UIActivity.ActivityType?) -> Any? {
        type == .message || type == .mail ? "\(title)\n\(url.absoluteString)" : url
    }

    func activityViewControllerLinkMetadata(_: UIActivityViewController) -> LPLinkMetadata? {
        let preview = LPLinkMetadata()
        preview.originalURL = url
        preview.title = title
        preview.iconProvider = NSItemProvider(object: PageLink.tile)
        return preview
    }
}
