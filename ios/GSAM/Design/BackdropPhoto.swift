import SwiftUI
import UIKit

/// The person's own picture behind the pages. It stays on this device.
@MainActor @Observable final class BackdropPhoto {
    static let shared = BackdropPhoto(file: .applicationSupportDirectory.appending(path: "gsam-backdrop.jpg"))

    private(set) var image: UIImage?
    /// Its darkest and lightest colours, which decide how much page goes over it.
    private(set) var ends: (dark: SIMD3<Double>, light: SIMD3<Double>) = (.zero, .one)
    private let file: URL

    init(file: URL) {
        self.file = file
        show(try? Data(contentsOf: file))
    }

    /// False when the picture cannot be read or kept.
    func use(_ data: Data) -> Bool {
        guard let jpeg = ChatPhoto.jpeg(data) else { return false }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        guard (try? jpeg.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil else { return false }
        show(jpeg)
        return image != nil
    }

    func remove() {
        try? FileManager.default.removeItem(at: file)
        image = nil
    }

    private func show(_ data: Data?) {
        guard let picture = data.flatMap(UIImage.init(data:)) else { return }
        image = picture.preparingForDisplay() ?? picture
        ends = Self.ends(of: picture)
    }

    /// Read from a small copy without its last twentieth at each end: one dark rock
    /// does not fade the whole view.
    private static func ends(of picture: UIImage) -> (dark: SIMD3<Double>, light: SIMD3<Double>) {
        let side = 32
        var bytes = [UInt8](repeating: 0, count: side * side * 4)
        guard let small = picture.cgImage,
              let context = CGContext(data: &bytes, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { return (.zero, .one) }
        context.interpolationQuality = .medium
        context.draw(small, in: CGRect(x: 0, y: 0, width: side, height: side))
        let colours = stride(from: 0, to: bytes.count, by: 4).map { SIMD3(Double(bytes[$0]), Double(bytes[$0 + 1]), Double(bytes[$0 + 2])) / 255 }
            .sorted { Readable.light($0) < Readable.light($1) }
        return (colours[colours.count / 20], colours[colours.count - 1 - colours.count / 20])
    }
}

/// Contrast as the accessibility guidelines count it.
enum Readable {
    static func light(_ colour: SIMD3<Double>) -> Double {
        func part(_ v: Double) -> Double { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
        return 0.2126 * part(colour.x) + 0.7152 * part(colour.y) + 0.0722 * part(colour.z)
    }

    static func contrast(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
        let (x, y) = (light(a), light(b))
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    /// The least of a theme's page to lay over a picture, 0 to 1, so that every
    /// word on it can still be read.
    static func veil(_ shade: ThemeShade, over ends: (dark: SIMD3<Double>, light: SIMD3<Double>)) -> Double {
        let page = shade.page.parts
        return stride(from: 0.3, to: 1, by: 0.02).first { veil in
            [ends.dark, ends.light].allSatisfy { end in
                let under = end + (page - end) * veil
                return contrast(shade.ink.parts, under) >= 7 && contrast(shade.soft.parts, under) >= 4.5 && contrast(shade.accent.parts, under) >= 4.5
            }
        } ?? 1
    }
}

extension UInt32 {
    /// A colour's red, green and blue, 0 to 1.
    var parts: SIMD3<Double> { SIMD3(Double(self >> 16 & 0xFF), Double(self >> 8 & 0xFF), Double(self & 0xFF)) / 255 }
}
