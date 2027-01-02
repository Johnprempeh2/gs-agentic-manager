import QuickLook
import SwiftUI
import UniformTypeIdentifiers
import WebKit

// Any GSAM file (a chat attachment, a decision's picture or deliverable):
// `FilePreviewCard(file:)` shows it, `.filePreview(item:)` opens it.
// Pictures, PDFs, Office files, text, video and audio open in Quick Look;
// HTML opens in `HTMLFileViewer` (no JavaScript, only its own folder).

/// How a file is shown and opened.
enum FilePreviewKind: Equatable, Sendable {
    case image, html, video, audio, document

    /// From the server's content type, or the file name when the type says nothing.
    static func of(contentType: String, filename: String?) -> FilePreviewKind {
        if contentType.lowercased().hasPrefix("application/xhtml+xml") { return .html }
        guard let type = FilePreviewKind.type(contentType: contentType, filename: filename) else { return .document }
        if type.conforms(to: .html) { return .html }
        // SVG would need a web view; Quick Look shows it as a document.
        if type.conforms(to: .image), !type.conforms(to: .svg) { return .image }
        if type.conforms(to: .movie) { return .video }
        if type.conforms(to: .audio) { return .audio }
        return .document
    }

    static func type(contentType: String, filename: String?) -> UTType? {
        let mime = contentType.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        let generic = ["", "application/octet-stream", "binary/octet-stream", "application/x-binary"].contains(mime)
        if !generic, let type = UTType(mimeType: mime) { return type }
        let ext = ((filename ?? "") as NSString).pathExtension
        return ext.isEmpty ? nil : UTType(filenameExtension: ext)
    }
}

extension ChatAttachment {
    var previewKind: FilePreviewKind { .of(contentType: contentType, filename: originalFilename) }
    var isImage: Bool { previewKind == .image }
    var displayName: String { originalFilename ?? "Attachment" }
    var fileType: UTType? { FilePreviewKind.type(contentType: contentType, filename: originalFilename) }

    /// "PDF document · 278 KB".
    var fileSummary: String {
        let what = previewKind == .html ? "Web page" : fileType?.localizedDescription ?? "File"
        guard let byteSize else { return what }
        return "\(what) · \(Int64(byteSize).formatted(.byteCount(style: .file)))"
    }

    var fileSymbol: String {
        switch previewKind {
        case .image: return "photo"
        case .html: return "globe"
        case .video: return "film"
        case .audio: return "waveform"
        case .document:
            guard let type = fileType else { return "doc" }
            if type.conforms(to: .pdf) { return "doc.richtext" }
            if type.conforms(to: .spreadsheet) || type.conforms(to: .commaSeparatedText) { return "tablecells" }
            if type.conforms(to: .presentation) { return "rectangle.on.rectangle" }
            if type.conforms(to: .text) { return "doc.text" }
            return "doc"
        }
    }
}

/// Files downloaded for preview, in `gsam-previews` (sign-out deletes the folder).
enum FilePreviewFiles {
    /// One folder per file, so an HTML page can read only itself. Names from
    /// the server never leave it: no "/" means no "../../".
    static func localURL(for file: ChatAttachment) -> URL {
        func flat(_ part: String) -> String {
            let part = part.replacingOccurrences(of: "/", with: "-")
            return part.isEmpty || part == "." || part == ".." ? "file" : part
        }
        var name = flat(file.displayName)
        if (name as NSString).pathExtension.isEmpty, let ext = file.fileType?.preferredFilenameExtension {
            name += ".\(ext)"
        }
        return PreviewFiles.folder.appending(path: "chat-files").appending(path: flat(file.id)).appending(path: name)
    }

    /// Fetches the file with the sign-in. `imageData` only asks the signed-in
    /// server (`SameServer`), so the token never goes anywhere else.
    static func download(_ file: ChatAttachment, client: GSAMClient) async throws -> URL {
        let url = localURL(for: file)
        if FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) { return url }
        let data = try await client.imageData(path: file.contentPath)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .atomic)
        return url
    }

    /// A page's `<title>`, if it has one.
    static func htmlTitle(_ data: Data) -> String? {
        let text = String(decoding: data.prefix(64_000), as: UTF8.self)
        guard let match = text.firstMatch(of: /<title[^>]*>(.*?)<\/title>/.ignoresCase().dotMatchesNewlines()) else { return nil }
        let title = String(match.1)
            .replacingOccurrences(of: "&amp;", with: "&")
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return title.isEmpty ? nil : title
    }
}

// MARK: Card

/// A file as a picture (pictures) or a card (the rest); a tap opens it.
struct FilePreviewCard: View {
    let file: ChatAttachment
    /// Inside your own bubble: the bubble's text colour.
    var fromMe = false
    /// A picture takes the width it is given (520 at most) instead of 220.
    var fullWidth = false
    /// A picture shows whole (a phone screenshot is tall) instead of filling the frame.
    var fits = false
    @Environment(\.gsamClient) private var client
    @State private var opening: ChatAttachment?
    @State private var page: URL?
    @State private var pageTitle: String?
    @State private var pageState = WebLoadState.loading

    private var ink: Color { fromMe ? GS.bubbleOutText : GS.foreground }

    var body: some View {
        Button { opening = file } label: { label }
            .buttonStyle(.plain)
            .accessibilityLabel(file.previewKind == .image ? "Photo, \(file.displayName)" : "\(pageTitle ?? file.displayName), \(file.fileSummary)")
            .accessibilityHint("Opens it")
            .filePreview(item: $opening)
            .task(id: file.id) {
                // HTML shows the page itself, so it downloads up front.
                guard file.previewKind == .html, page == nil, let client,
                      let url = try? await FilePreviewFiles.download(file, client: client) else { return }
                pageTitle = (try? Data(contentsOf: url)).flatMap(FilePreviewFiles.htmlTitle)
                page = url
            }
    }

    @ViewBuilder
    private var label: some View {
        switch file.previewKind {
        case .image:
            FileThumbnail(file: file, fullWidth: fullWidth, fits: fits)
                .overlay { if opening != nil { ProgressView() } }
        case .html:
            VStack(alignment: .leading, spacing: 0) {
                Rectangle().fill(GS.card)
                    .frame(height: 150)
                    .overlay {
                        // The globe stays until the page has drawn, then the page fades in;
                        // a page that fails keeps the globe (a tap still opens it).
                        if pageState != .loaded {
                            Image(systemName: "globe").font(.system(size: 28)).foregroundStyle(GS.mutedForeground)
                        }
                        if let page {
                            SafeHTMLView(file: page, interactive: false, state: $pageState)
                                .opacity(pageState == .loaded ? 1 : 0)
                                .animation(.easeOut(duration: 0.25), value: pageState)
                        }
                    }
                    .clipped()
                    .accessibilityHidden(true)
                row(title: pageTitle ?? file.displayName)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 8)
            }
            .frame(maxWidth: 300)
            .background(ink.opacity(0.08))
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(ink.opacity(0.15)))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        default:
            row(title: file.displayName)
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .frame(maxWidth: 300, minHeight: 44, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(ink.opacity(0.08)))
                .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private func row(title: String) -> some View {
        GSAdaptiveStack(spacing: 10) {
            Group {
                if opening != nil {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: file.fileSymbol).font(.system(size: 17, weight: .semibold))
                }
            }
            .foregroundStyle(fromMe ? ink : GS.primary)
            .frame(width: 34, height: 34)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(fromMe ? ink.opacity(0.12) : GS.limeWash))
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(GS.font(.subheadline, .semibold)).gsLineLimit(2)
                Text(file.fileSummary).font(GS.font(.caption2)).opacity(0.75).gsLineLimit(1)
            }
            .foregroundStyle(ink)
            Spacer(minLength: 0)
        }
    }
}

/// A picture, fetched with the sign-in and shrunk for the list.
struct FileThumbnail: View {
    let file: ChatAttachment
    var fullWidth = false
    var fits = false
    @Environment(\.gsamClient) private var client
    @State private var image: UIImage?

    var body: some View {
        Rectangle().fill(GS.muted)
            .aspectRatio(4 / 3, contentMode: .fit)
            .frame(maxWidth: fullWidth ? 520 : 220)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: fits ? .fit : .fill)
                } else {
                    ProgressView()
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .task(id: file.id) {
                guard image == nil, let client, let data = try? await client.imageData(path: file.contentPath) else { return }
                image = await UIImage(data: data)?.byPreparingThumbnail(ofSize: CGSize(width: 1_200, height: 900))
            }
    }
}

// MARK: Gallery

/// A task's pictures a swipe apart, each opening full screen on a tap,
/// with "3 of 8" on top; other files as cards below.
struct FileGallery: View {
    let files: [ChatAttachment]
    @State private var page: String?

    var body: some View {
        let images = files.filter(\.isImage)
        VStack(alignment: .leading, spacing: 8) {
            if images.count == 1 {
                FilePreviewCard(file: images[0], fullWidth: true, fits: true)
            } else if images.count > 1 {
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 0) {
                        ForEach(images) { file in
                            FilePreviewCard(file: file, fullWidth: true, fits: true)
                                .containerRelativeFrame(.horizontal)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollIndicators(.hidden)
                .scrollPosition(id: $page)
                .aspectRatio(4 / 3, contentMode: .fit)
                .frame(maxWidth: 520)
                .overlay(alignment: .topTrailing) {
                    let index = images.firstIndex { $0.id == page } ?? 0
                    Text("\(index + 1) of \(images.count)")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.foreground)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .gsGlass(cornerRadius: 12)
                        .padding(8)
                        .accessibilityHidden(true)
                }
            }
            ForEach(files.filter { !$0.isImage }) { FilePreviewCard(file: $0) }
        }
    }
}

// MARK: Opening

extension View {
    /// Opens `item` when set: HTML in the safe viewer, everything else in
    /// Quick Look (pictures zoom, PDFs and Office files page, video and audio play).
    /// `item` goes back to nil once it is open or has failed.
    func filePreview(item: Binding<ChatAttachment?>) -> some View {
        modifier(FilePreviewPresenter(item: item))
    }
}

private struct FilePreviewPresenter: ViewModifier {
    @Binding var item: ChatAttachment?
    @Environment(\.gsamClient) private var client
    @State private var quickLook: URL?
    @State private var page: HTMLPage?
    @State private var failed = false

    func body(content: Content) -> some View {
        content
            .quickLookPreview($quickLook)
            .fullScreenCover(item: $page) { HTMLFileViewer(page: $0) }
            .sensoryFeedback(.warning, trigger: failed) { _, new in new }
            .alert("Could not open it", isPresented: $failed) { Button("OK", role: .cancel) {} }
            .task(id: item?.id) {
                guard let file = item else { return }
                defer { item = nil }
                guard let client, let url = try? await FilePreviewFiles.download(file, client: client) else {
                    if !Task.isCancelled { failed = true }
                    return
                }
                if file.previewKind == .html {
                    let title = (try? Data(contentsOf: url)).flatMap(FilePreviewFiles.htmlTitle)
                    page = HTMLPage(file: url, title: title ?? file.displayName)
                } else {
                    quickLook = url
                }
            }
    }
}

// MARK: HTML

/// A web view's first load: the page shows only once it is `loaded`.
enum WebLoadState: Equatable {
    case loading, loaded, failed

    /// Only the first load counts; a later link or a stopped navigation changes nothing.
    mutating func end(ok: Bool) {
        if self == .loading { self = ok ? .loaded : .failed }
    }
}

struct HTMLPage: Identifiable, Equatable {
    let file: URL
    let title: String
    var id: URL { file }
}

/// A downloaded HTML deliverable, full screen.
struct HTMLFileViewer: View {
    let page: HTMLPage
    @Environment(\.dismiss) private var dismiss
    @State private var state = WebLoadState.loading

    var body: some View {
        NavigationStack {
            SafeHTMLView(file: page.file, state: $state)
                .opacity(state == .loaded ? 1 : 0)
                .animation(.easeOut(duration: 0.25), value: state)
                .overlay {
                    switch state {
                    case .loading: ProgressView()
                    case .failed: ContentUnavailableView("Could not show this page", systemImage: "globe",
                                                         description: Text("Share it to open it in another app."))
                    case .loaded: EmptyView()
                    }
                }
                .ignoresSafeArea(edges: .bottom)
                .navigationTitle(page.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } }
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: page.file) { Image(systemName: "square.and.arrow.up") }
                            .accessibilityLabel("Share")
                    }
                }
        }
    }
}

/// A local HTML file in a web view that runs no script, keeps nothing, reads
/// only its own folder and leaves it only for a link you tap (in Safari).
struct SafeHTMLView: UIViewRepresentable {
    let file: URL
    /// False for the small preview on a card: no taps, no scrolling.
    var interactive = true
    /// Loading until the first load ends; callers keep the page hidden till then
    /// (a web view is a blank box while it loads).
    var state: Binding<WebLoadState>?

    enum Policy: Equatable { case allow, openInSafari, block }

    static func configuration() -> WKWebViewConfiguration {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.dataDetectorTypes = []
        return configuration
    }

    /// Only the page's own folder loads here; a tapped web link goes to Safari;
    /// anything else (other files, other schemes, redirects) is stopped.
    static func policy(for url: URL?, folder: URL, tapped: Bool) -> Policy {
        guard let url else { return .block }
        if url.isFileURL {
            let path = url.standardizedFileURL.resolvingSymlinksInPath().path()
            var root = folder.standardizedFileURL.resolvingSymlinksInPath().path()
            if !root.hasSuffix("/") { root += "/" }
            return path.hasPrefix(root) ? .allow : .block
        }
        if url.absoluteString == "about:blank" { return .allow }
        if tapped, ["http", "https"].contains(url.scheme?.lowercased() ?? "") { return .openInSafari }
        return .block
    }

    func makeCoordinator() -> Coordinator { Coordinator(folder: file.deletingLastPathComponent()) }

    func makeUIView(context: Context) -> WKWebView {
        context.coordinator.state = state
        let view = WKWebView(frame: .zero, configuration: Self.configuration())
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        if !interactive {
            view.isUserInteractionEnabled = false
            view.scrollView.isScrollEnabled = false
        }
        view.loadFileURL(file, allowingReadAccessTo: context.coordinator.folder)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) { context.coordinator.state = state }

    final class Coordinator: NSObject, WKNavigationDelegate {
        let folder: URL
        var state: Binding<WebLoadState>?
        init(folder: URL) { self.folder = folder }

        private func ended(ok: Bool) {
            guard var value = state?.wrappedValue else { return }
            value.end(ok: ok)
            state?.wrappedValue = value
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { ended(ok: true) }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { ended(ok: false) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { ended(ok: false) }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
            switch SafeHTMLView.policy(for: action.request.url, folder: folder, tapped: action.navigationType == .linkActivated) {
            case .allow:
                decisionHandler(.allow)
            case .openInSafari:
                if let url = action.request.url { UIApplication.shared.open(url) }
                decisionHandler(.cancel)
            case .block:
                decisionHandler(.cancel)
            }
        }
    }
}
