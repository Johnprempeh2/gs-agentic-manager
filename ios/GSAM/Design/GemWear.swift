import simd
import UIKit

/// What a gem wears. Traced once by `ios/scripts/bake-hats.swift`, in the same light as the stones. The server draws
/// the same (`SEATS` and `MADE` in packages/shared/src/gem-art.ts): keep the two alike.
extension GemArt {
    /// Where the stone is, in hundredths of the picture: a little smaller, so that a hat fits over it.
    static let wearing = CGRect(x: 5, y: 9, width: 90, height: 90)

    /// How high a hat sits on a shape and its size; then how high the ears are, and how wide and high headphones are there.
    private static func seat(_ shape: GemLook.Shape) -> (hat: CGFloat, size: CGFloat, ears: CGFloat, wide: CGFloat, high: CGFloat) {
        switch shape {
        case .brilliant: (21, 1.1, 48, 0.95, 0.87)
        case .round: (22.5, 1.1, 54, 1.07, 0.99)
        case .cushion: (22.5, 1.1, 54, 1.09, 1.01)
        case .emerald: (23, 1.1, 54, 1.07, 0.98)
        case .oval: (21.5, 1, 54, 0.86, 0.9)
        case .heart: (30, 1.1, 50, 0.99, 0.91)
        case .hexagon: (24, 1.1, 54, 1.17, 1.08)
        case .pear: (26.5, 0.9, 58, 0.9, 1.05)
        case .trillion: (25, 0.95, 58, 1.02, 1.01)
        case .star: (26.5, 0.9, 50, 1.04, 0.96)
        case .crystal: (20.5, 0.9, 58, 0.82, 0.98)
        case .pebble: (25.5, 1.1, 54, 1.19, 1.1)
        case .stack: (16, 0.8, 56, 0.9, 1.08)
        case .cat: (28, 0.95, 56, 1.12, 1.03)
        case .cloud: (25, 1, 58, 1.25, 1.15)
        case .flower: (21.5, 0.9, 50, 0.93, 0.86)
        case .mountain: (24, 0.8, 62, 1.11, 1.18)
        case .shield: (20, 1.1, 50, 1.02, 0.94)
        }
    }

    private static func box(_ wears: GemLook.Wear, on shape: GemLook.Shape) -> CGRect {
        let seat = Self.seat(shape)
        guard wears == .headphones else {
            let side = 45 * seat.size
            return CGRect(x: 50 - side / 2, y: wearing.minY + 0.9 * seat.hat - 0.78 * side, width: side, height: side)
        }
        let width = 78 * seat.wide, height = 78 * seat.high
        return CGRect(x: 50 - width / 2, y: wearing.minY + 0.9 * seat.ears - 0.646 * height, width: width, height: height)
    }

    /// What it is made of: its own colour and its second one. Dark things are graphite, or they are lost on a dark page.
    private static func made(_ wears: GemLook.Wear, bright: SIMD3<Float>, deep: SIMD3<Float>) -> (own: SIMD3<Float>, second: SIMD3<Float>) {
        let gold = SIMD3<Float>(1, 0.76, 0.3), cream = SIMD3<Float>(0.96, 0.93, 0.85)
        return switch wears {
        case .headphones: (SIMD3(0.38, 0.4, 0.44), bright)
        case .beanie: (deep, cream)
        case .cap: (deep, bright)
        case .hardhat: (SIMD3(1, 0.75, 0.1), dark)
        case .graduation: (SIMD3(0.25, 0.32, 0.52), gold)
        case .tophat: (SIMD3(0.28, 0.29, 0.33), bright)
        case .crown: (gold, bright)
        case .party: (bright, cream)
        }
    }
    private static let dark = SIMD3<Float>(0.24, 0.25, 0.28)

    /// In its colours, and its shadow on the stone. Five planes: light, what it is made of, shine, shape, and shadow.
    static func worn(_ look: GemLook, planes: [UInt8], full: Int) -> (wear: CGImage, shadow: CGImage)? {
        guard let wears = look.wears, let (a, b) = GemLook.colours(look.palette) else { return nil }
        let plane = full * full, swapped = luminance(a) < luminance(b), parts = Self.made(wears, bright: swapped ? b : a, deep: swapped ? a : b)
        let made = (0..<256).map { step -> SIMD3<Float> in
            let first = step < 128, part = first ? Float(step) / 128 : Float(step - 128) / 127
            return first ? parts.own + (dark - parts.own) * part : dark + (parts.second - dark) * part
        }
        var wear = [UInt8](repeating: 0, count: plane * 4), shadow = wear
        planes.withUnsafeBufferPointer { planes in
            for i in 0..<plane {
                shadow[i * 4 + 3] = planes[4 * plane + i] / 2
                let alpha = planes[3 * plane + i]
                guard alpha > 0 else { continue }
                let lit = Float(planes[i]) / 255 * 1.5, shine = Float(planes[2 * plane + i]) / 255
                var colour = simd_min(made[Int(planes[plane + i])] * lit, SIMD3(repeating: 1))
                colour += (1 - colour) * shine
                colour *= Float(alpha)
                wear[i * 4] = UInt8(colour.x)
                wear[i * 4 + 1] = UInt8(colour.y)
                wear[i * 4 + 2] = UInt8(colour.z)
                wear[i * 4 + 3] = alpha
            }
        }
        guard let wear = Self.picture(wear, side: full), let shadow = Self.picture(shadow, side: full) else { return nil }
        return (wear, shadow)
    }

    /// The stone, with what it wears on it.
    static func dress(_ canvas: CGContext, _ stone: CGImage, _ look: GemLook, _ worn: (wear: CGImage, shadow: CGImage)?) {
        guard let wears = look.wears, let worn else { return UIImage(cgImage: stone).draw(in: CGRect(x: 0, y: 0, width: 100, height: 100)) }
        let box = Self.box(wears, on: look.shape)
        // A layer of its own: the shadow falls on the stone only.
        canvas.beginTransparencyLayer(auxiliaryInfo: nil)
        UIImage(cgImage: stone).draw(in: wearing)
        UIImage(cgImage: worn.shadow).draw(in: box, blendMode: .sourceAtop, alpha: 1)
        UIImage(cgImage: worn.wear).draw(in: box)
        canvas.endTransparencyLayer()
    }

    static func dressed(_ stone: CGImage, _ look: GemLook, _ worn: (wear: CGImage, shadow: CGImage)) -> CGImage? {
        draw(stone.width) { dress($0, stone, look, worn) }.cgImage
    }
}
