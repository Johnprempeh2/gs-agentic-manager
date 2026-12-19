#if DEBUG
import UIKit

/// The demo's files (APP-21): an HTML deliverable and a one-page PDF report,
/// served for `/api/attachments/html…` and `/api/attachments/pdf…`.
enum DemoFiles {
    static func content(path: String) -> Data? {
        guard path.hasSuffix("/content") else { return nil }
        if path.hasPrefix("/api/attachments/html") { return Data(html.utf8) }
        if path.hasPrefix("/api/attachments/pdf") { return pdf }
        return nil
    }

    /// The HTML deliverable as a chat file, and open in the viewer for `-GSAMDemo htmlviewer`.
    static let htmlFile = ChatAttachment(id: "html1", issueCommentId: "f3", contentType: "text/html", byteSize: html.utf8.count,
                                         originalFilename: "innovation-day.html", contentPath: "/api/attachments/html1/content")

    static var htmlPage: HTMLPage {
        let url = FilePreviewFiles.localURL(for: htmlFile)
        try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data(html.utf8).write(to: url)
        return HTMLPage(file: url, title: FilePreviewFiles.htmlTitle(Data(html.utf8)) ?? htmlFile.displayName)
    }

    static let html = """
    <!doctype html>
    <html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Innovation Day 2027 landing page</title>
    <style>
      body { margin: 0; font: 16px -apple-system, system-ui, sans-serif; color: #0E1A14; background: #F4F6F0; }
      header { background: linear-gradient(135deg, #0E3B2A, #1B5039 60%, #3E7A2A); color: #fff; padding: 40px 24px 32px; }
      header small { color: #C8FF00; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
      h1 { font-size: 30px; margin: 8px 0 10px; line-height: 1.1; }
      header p { opacity: .85; margin: 0 0 20px; }
      .cta { display: inline-block; background: #C8FF00; color: #0E3B2A; padding: 12px 18px; border-radius: 999px; font-weight: 700; text-decoration: none; }
      main { padding: 20px 24px 40px; }
      .card { background: #fff; border-radius: 14px; padding: 16px; margin-bottom: 12px; box-shadow: 0 1px 2px rgba(0,0,0,.06); }
      .card b { display: block; margin-bottom: 4px; }
      .row { display: flex; gap: 12px; }
      .row .card { flex: 1; text-align: center; }
      .num { font-size: 26px; font-weight: 800; color: #1B5039; }
    </style></head>
    <body>
    <header><small>Greatstone · 12 March 2027</small>
      <h1>Innovation Day 2027</h1>
      <p>One day of live demos from the agent teams, for clients and partners.</p>
      <a class="cta" href="https://example.com/register">Save your seat</a></header>
    <main>
      <div class="row"><div class="card"><div class="num">14</div>demos</div><div class="card"><div class="num">220</div>seats</div><div class="card"><div class="num">6</div>talks</div></div>
      <div class="card"><b>Morning</b>Keynote, then the agent teams show what they shipped this year.</div>
      <div class="card"><b>Afternoon</b>Hands-on sessions: build your first agent company in an hour.</div>
      <div class="card"><b>Evening</b>Drinks on the roof terrace.</div>
    </main>
    </body></html>
    """

    /// A one-page report, drawn on the phone.
    static var pdf: Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 595, height: 842)).pdfData { context in
            context.beginPage()
            UIColor(red: 0.106, green: 0.314, blue: 0.224, alpha: 1).setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: 595, height: 110))
            ("November numbers check" as NSString).draw(at: CGPoint(x: 40, y: 40), withAttributes: [
                .font: UIFont.boldSystemFont(ofSize: 28), .foregroundColor: UIColor.white,
            ])
            let lines = [
                "Revenue matches the November report: £182,400.",
                "Two invoices were booked in December; moved back.",
                "Costs are 3% under budget.",
                "Nothing needs your action.",
            ]
            for (index, line) in lines.enumerated() {
                ("• " + line as NSString).draw(at: CGPoint(x: 40, y: 150 + index * 34), withAttributes: [.font: UIFont.systemFont(ofSize: 17)])
            }
        }
    }
}
#endif
