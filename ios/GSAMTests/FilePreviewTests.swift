import Foundation
import Testing
import WebKit
@testable import GSAM

/// APP-21: screenshots, documents and HTML in messages and decisions.
@MainActor
@Suite struct FilePreviewTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    static func file(_ type: String, _ name: String?, path: String = "/api/attachments/a1/content", id: String = UUID().uuidString) -> ChatAttachment {
        ChatAttachment(id: id, issueCommentId: nil, contentType: type, byteSize: 1_024, originalFilename: name, contentPath: path)
    }

    // MARK: Content type to preview

    @Test(arguments: [
        ("image/png", "shot.png", FilePreviewKind.image),
        ("image/jpeg", nil, .image),
        ("image/heic", "IMG_1.heic", .image),
        ("image/svg+xml", "logo.svg", .document),
        ("application/pdf", "report.pdf", .document),
        ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "brief.docx", .document),
        ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "numbers.xlsx", .document),
        ("text/markdown", "notes.md", .document),
        ("text/plain", "log.txt", .document),
        ("text/html", "page.html", .html),
        ("text/html; charset=utf-8", nil, .html),
        ("application/xhtml+xml", "page.xhtml", .html),
        ("application/octet-stream", "page.html", .html),
        ("application/octet-stream", "shot.png", .image),
        ("application/octet-stream", nil, .document),
        ("video/mp4", "demo.mp4", .video),
        ("video/quicktime", "demo.mov", .video),
        ("audio/mpeg", "call.mp3", .audio),
    ] as [(String, String?, FilePreviewKind)])
    func contentTypeMapsToAPreview(type: String, name: String?, kind: FilePreviewKind) {
        #expect(Self.file(type, name).previewKind == kind)
    }

    @Test func documentsShowTheirTypeIcon() {
        #expect(Self.file("application/pdf", "r.pdf").fileSymbol == "doc.richtext")
        #expect(Self.file("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "n.xlsx").fileSymbol == "tablecells")
        #expect(Self.file("application/vnd.openxmlformats-officedocument.presentationml.presentation", "d.pptx").fileSymbol == "rectangle.on.rectangle")
        #expect(Self.file("text/html", "p.html").fileSymbol == "globe")
        #expect(Self.file("text/html", "p.html").fileSummary.hasPrefix("Web page · "))
    }

    @Test func aPageTitleIsRead() {
        #expect(FilePreviewFiles.htmlTitle(Data("<html><head><TITLE>\n Q4 &amp; plan </TITLE></head>".utf8)) == "Q4 & plan")
        #expect(FilePreviewFiles.htmlTitle(Data("<p>no title</p>".utf8)) == nil)
    }

    // MARK: The HTML viewer

    @Test func theHTMLViewerRunsNoScriptAndKeepsNothing() {
        let configuration = SafeHTMLView.configuration()
        #expect(configuration.defaultWebpagePreferences.allowsContentJavaScript == false)
        #expect(configuration.preferences.javaScriptCanOpenWindowsAutomatically == false)
        #expect(configuration.websiteDataStore.isPersistent == false)
    }

    @Test func theHTMLViewerStaysInItsFolder() {
        let folder = FilePreviewFiles.localURL(for: Self.file("text/html", "page.html", id: "h1")).deletingLastPathComponent()
        let page = folder.appending(path: "page.html")
        func policy(_ url: URL?, tapped: Bool = true) -> SafeHTMLView.Policy { SafeHTMLView.policy(for: url, folder: folder, tapped: tapped) }

        #expect(policy(page) == .allow)
        #expect(policy(URL(string: page.absoluteString + "#agenda")) == .allow)
        #expect(policy(folder.appending(path: "img/logo.png")) == .allow)
        #expect(policy(URL(string: "about:blank")) == .allow)
        // Other files on the phone: the outbox, a sibling folder, a way out.
        #expect(policy(URL(fileURLWithPath: NSHomeDirectory()).appending(path: "Library/Application Support/gsam-outbox/outbox.json")) == .block)
        #expect(policy(folder.deletingLastPathComponent().appending(path: "h1x/page.html")) == .block)
        #expect(policy(URL(string: folder.absoluteString + "../other/secret.html")) == .block)
        // The web: a tapped link goes to Safari; nothing loads by itself.
        #expect(policy(URL(string: "https://example.com/register")) == .openInSafari)
        #expect(policy(URL(string: "https://example.com/pixel"), tapped: false) == .block)
        #expect(policy(URL(string: "javascript:alert(1)")) == .block)
        #expect(policy(URL(string: "data:text/html,<p>x</p>")) == .block)
        #expect(policy(URL(string: "gsam://decision/k1?action=approve")) == .block)
        #expect(policy(nil) == .block)
    }

    // MARK: The sign-in goes only to GSAM

    @Test func aFileIsFetchedWithTheSignInFromGSAM() async throws {
        transport.on("GET /api/attachments/", Reply(body: "<title>T</title>"))
        let url = try await FilePreviewFiles.download(Self.file("text/html", "page.html"), client: client)

        #expect(url.lastPathComponent == "page.html")
        #expect(url.standardizedFileURL.path().hasPrefix(PreviewFiles.folder.standardizedFileURL.path()))
        let sent = try #require(transport.sent.first)
        #expect(sent.url?.host() == Fixtures.baseURL.host())
        #expect(sent.value(forHTTPHeaderField: "Authorization") == "Bearer board-token")
    }

    @Test(arguments: ["https://evil.example.com/a.html", "//evil.example.com/a.html", "http://gsam.example.ts.net:3100/api/x", "https://gsam.example.ts.net.evil.com/api/x"])
    func noTokenGoesToAnotherHost(path: String) async {
        await #expect(throws: (any Error).self) {
            _ = try await FilePreviewFiles.download(Self.file("text/html", "a.html", path: path), client: client)
        }
        #expect(transport.sent.isEmpty)
    }

    @Test func aFileNameFromTheServerStaysInItsFolder() {
        let folder = PreviewFiles.folder.standardizedFileURL.path()
        for name in ["../../Library/x.html", "..", ""] {
            let url = FilePreviewFiles.localURL(for: Self.file("text/html", name, id: "../w1"))
            #expect(url.standardizedFileURL.path().hasPrefix(folder), "\(name)")
        }
        // A name with no extension gets one, so Quick Look and the web view know the type.
        #expect(FilePreviewFiles.localURL(for: Self.file("application/pdf", "Report")).lastPathComponent == "Report.pdf")
    }

    @Test func signOutDeletesDownloadedFiles() async throws {
        transport.on("GET /api/attachments/", Reply(body: "%PDF-1.4"))
        // Other suites sign out in parallel, so only the end state is checked.
        let url = try await FilePreviewFiles.download(Self.file("application/pdf", "r.pdf"), client: client)
        let store = SessionStore(tokenStore: InMemoryTokenStore(token: "t"), transport: transport, defaults: .fresh, outbox: .fresh, sleep: { _ in })

        store.sessionEnded()

        #expect(!FileManager.default.fileExists(atPath: url.path(percentEncoded: false)))
    }

    // MARK: Decisions

    @Test func decisionCardsListTheirAttachments() throws {
        let items = #"[{"sourceKind":"approval","subject":{"id":"ap1","metadata":null},"relatedIssue":null,"detail":{"kind":"approval","summaryExcerpt":null,"images":[{"assetId":"x1","alt":"Release dashboard"}],"deliverables":[{"id":"d1","title":"Landing page","contentType":"text/html","contentPath":"/api/attachments/d1/content","originalFilename":"landing.html"},{"id":"d2","title":"Brief","contentType":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","contentPath":"/api/attachments/d2/content","originalFilename":null}]}}]"#
        let files = try ChatActionsTests.decision(ChatActionsTests.card("a", items: items)).card.previewAttachments

        #expect(files.map(\.previewKind) == [.image, .html, .document])
        #expect(files.map(\.displayName) == ["Release dashboard.png", "landing.html", "Brief"])
        #expect(FilePreviewFiles.localURL(for: files[2]).pathExtension == "docx")
    }

    // MARK: Web page loading

    @Test func aPageShowsOnlyOnceItsFirstLoadEnds() {
        var state = WebLoadState.loading
        state.end(ok: true)
        #expect(state == .loaded)
        state.end(ok: false) // a later stopped navigation keeps the page
        #expect(state == .loaded)

        var broken = WebLoadState.loading
        broken.end(ok: false)
        #expect(broken == .failed)
        broken.end(ok: true)
        #expect(broken == .failed)
    }

    // MARK: Sending

    @Test(arguments: [
        ("page.html", "text/html"),
        ("report.pdf", "application/pdf"),
        ("brief.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ])
    func documentsAndPagesGoAsTheyAre(name: String, type: String) throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "upload-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let url = folder.appending(path: name)
        try Data("x".utf8).write(to: url)

        let upload = try ChatUpload.file(at: url)

        #expect(upload.filename == name)
        #expect(upload.contentType == type)
        #expect(upload.data == Data("x".utf8))
    }
}

private typealias Reply = FakeTransport.Reply
