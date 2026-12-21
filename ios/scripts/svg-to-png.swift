// Rasterises SVGs with WebKit, which draws masks, filters and gradients
// the way a browser does. Used by brand-logos.py for logos iOS's own SVG
// renderer gets wrong.
// Usage: swift svg-to-png.swift <in.svg> <out.png> <width> <height> [...]
import AppKit
import WebKit

let args = Array(CommandLine.arguments.dropFirst())
precondition(args.count % 4 == 0 && !args.isEmpty, "usage: in.svg out.png width height ...")

@MainActor
final class Renderer: NSObject, WKNavigationDelegate {
    var jobs: [(String, String, Int, Int)]
    let view = WKWebView(frame: .zero)
    var current: (String, String, Int, Int)?

    init(jobs: [(String, String, Int, Int)]) {
        self.jobs = jobs
        super.init()
        view.navigationDelegate = self
        view.setValue(false, forKey: "drawsBackground")
    }

    func next() {
        guard !jobs.isEmpty else { exit(0) }
        let job = jobs.removeFirst()
        current = job
        let svg = try! Data(contentsOf: URL(fileURLWithPath: job.0)).base64EncodedString()
        view.frame = NSRect(x: 0, y: 0, width: job.2, height: job.3)
        let html = """
        <html><body style="margin:0;background:transparent">
        <img src="data:image/svg+xml;base64,\(svg)" style="display:block;width:\(job.2)px;height:\(job.3)px;object-fit:contain">
        </body></html>
        """
        view.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let job = current else { return }
        // Give the image a moment to decode before the snapshot.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            let config = WKSnapshotConfiguration()
            config.rect = NSRect(x: 0, y: 0, width: job.2, height: job.3)
            config.snapshotWidth = NSNumber(value: job.2)
            webView.takeSnapshot(with: config) { image, error in
                // Exactly width x height pixels, whatever the screen's scale.
                guard let image, let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: job.2, pixelsHigh: job.3,
                                                             bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                                             colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
                else { fatalError("\(job.0): \(String(describing: error))") }
                rep.size = NSSize(width: job.2, height: job.3)
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
                image.draw(in: NSRect(x: 0, y: 0, width: job.2, height: job.3))
                NSGraphicsContext.restoreGraphicsState()
                guard let png = rep.representation(using: .png, properties: [:]) else { fatalError(job.0) }
                try! png.write(to: URL(fileURLWithPath: job.1))
                self.next()
            }
        }
    }
}

var jobs: [(String, String, Int, Int)] = []
for i in stride(from: 0, to: args.count, by: 4) {
    jobs.append((args[i], args[i + 1], Int(args[i + 2])!, Int(args[i + 3])!))
}
let app = NSApplication.shared
let renderer = MainActor.assumeIsolated { Renderer(jobs: jobs) }
MainActor.assumeIsolated { renderer.next() }
app.run()
