import simd
import SwiftUI

/// Draws a `GemLook`. The light in each shape was traced once by `ios/scripts/bake-gems.swift`; here it only gets its colours.
enum GemArt {
    private static let full = 512

    /// Four planes: light through the stone, which way it leans, the shine on top, and the shape.
    private static func planes(_ look: GemLook) -> [UInt8]? { planes(map(look), "gem", count: 4) }
    /// A solid stone has a map of its own: what metal and glass mirror, the light on its surface, gloss, and shape.
    static func map(_ look: GemLook) -> String { look.shape.rawValue + (look.style.isSolid ? "-solid" : "") }
    /// A cut stone is lit by both: the light inside it from its own map, and the light on its outside from the solid one.
    static func outside(_ look: GemLook) -> String? { look.style.isSolid ? nil : look.shape.rawValue + "-solid" }

    static func planes(_ name: String, _ kind: String, count: Int) -> [UInt8]? {
        guard let url = Bundle.main.url(forResource: name, withExtension: kind), let packed = try? Data(contentsOf: url),
              let data = try? (packed as NSData).decompressed(using: .zlib), data.length == full * full * count else { return nil }
        return [UInt8](data as Data)
    }

    /// `blinks`: with its eyes shut, for a moment.
    static func image(_ look: GemLook, side: Int, blinks: Bool = false) -> UIImage? {
        guard let colours = GemLook.colours(look.palette), let planes = planes(look),
              let stone = stone(look, a: colours.a, b: colours.b, planes: planes, outside: outside(look).flatMap { Self.planes($0, "gem", count: 4) },
                                full: full, half: side <= full / 2) else { return nil }
        let bright = luminance(colours.a) >= luminance(colours.b) ? colours.a : colours.b
        let worn = look.wears.flatMap { Self.planes("wear-\($0)", "hat", count: 5) }.flatMap { Self.worn(look, planes: $0, full: full) }
        return draw(side) { canvas in
            behind(canvas, look, bright: bright)
            if look.style == .badge {
                let (scale, middle) = badge(look)
                canvas.translateBy(x: 50, y: 50)
                canvas.scaleBy(x: scale, y: scale)
                canvas.translateBy(x: -50, y: -middle)
            }
            dress(canvas, stone, look, worn)
            front(canvas, look, colours, bright: bright, blinks: blinks)
            twinkle(canvas, look)
        }
    }

    /// A gem as a person's picture, for the places that show a photo: on a soft ground of its own colours.
    static func portrait(_ look: GemLook) -> UIImage? {
        guard let gem = image(look, side: full) else { return nil }
        return draw(full) { canvas in
            let colours = groundColours(look).map(\.cgColor)
            if let gradient = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colours as CFArray, locations: nil) {
                canvas.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 100, y: 100), options: [])
            }
            gem.draw(in: CGRect(x: 5, y: 5, width: 90, height: 90))
        }
    }

    static func ground(_ look: GemLook) -> LinearGradient {
        LinearGradient(colors: groundColours(look).map { Color(uiColor: $0) }, startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    /// The gem's two colours, mostly white, the brighter one first.
    private static func groundColours(_ look: GemLook) -> [UIColor] {
        let white = SIMD3<Float>(repeating: 1), share = SIMD3<Float>(repeating: 0.3)
        let (a, b) = GemLook.colours(look.palette) ?? (white, white)
        let pair: [SIMD3<Float>] = luminance(a) >= luminance(b) ? [a, b] : [b, a]
        return pair.map { colour(simd_mix(white, $0, share)) }
    }

    /// What stays where it is while the stone turns (GemTurn.swift), and what is on the stone.
    static func behind(_ look: GemLook) -> UIImage {
        let (a, b) = GemLook.colours(look.palette) ?? (.zero, .zero)
        return draw(full) { canvas in
            behind(canvas, look, bright: luminance(a) >= luminance(b) ? a : b)
            twinkle(canvas, look)
        }
    }

    /// How much smaller a stone is in its badge, and what comes in the middle.
    static func badge(_ look: GemLook) -> (scale: CGFloat, middle: CGFloat) { look.wears == nil ? (0.72, 53) : (0.8, 50) }

    static func front(_ look: GemLook) -> UIImage {
        let (a, b) = GemLook.colours(look.palette) ?? (.zero, .zero)
        return draw(full) { front($0, look, (a, b), bright: luminance(a) >= luminance(b) ? a : b) }
    }

    /// A square picture, 100 by 100 to draw on.
    static func draw(_ side: Int, _ work: (CGContext) -> Void) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            let canvas = context.cgContext
            canvas.scaleBy(x: CGFloat(side) / 100, y: CGFloat(side) / 100)
            canvas.interpolationQuality = .high
            work(canvas)
        }
    }

    private static func behind(_ canvas: CGContext, _ look: GemLook, bright: SIMD3<Float>) {
        guard look.style == .badge else { return shadow(canvas) }
        fill(canvas, CGRect(x: 2, y: 2, width: 96, height: 96), UIColor(white: 0.165, alpha: 1))
        canvas.setStrokeColor(colour(bright, 0.75).cgColor)
        canvas.setLineWidth(2.2)
        canvas.strokeEllipse(in: CGRect(x: 4.5, y: 4.5, width: 91, height: 91))
    }

    private static func front(_ canvas: CGContext, _ look: GemLook, _ colours: (a: SIMD3<Float>, b: SIMD3<Float>), bright: SIMD3<Float>, blinks: Bool = false) {
        canvas.saveGState()
        defer { canvas.restoreGState() }
        if look.wears != nil {
            canvas.translateBy(x: wearing.minX, y: wearing.minY)
            canvas.scaleBy(x: wearing.width / 100, y: wearing.height / 100)
        }
        switch look.front {
        case let .face(chosen): face(canvas, chosen, look, bright: bright, blinks: blinks)
        case let .symbol(name): symbol(canvas, name, look, on: (colours.a + colours.b) / 2, bright: bright)
        case .plain: break
        }
    }

    // MARK: Stone

    /// `turned` is how far the stone has turned, in radians.
    static func stone(_ look: GemLook, a: SIMD3<Float>, b: SIMD3<Float>, planes source: [UInt8], outside: [UInt8]? = nil, full: Int, half: Bool, turned: Float = 0) -> CGImage? {
        let step = half ? 2 : 1, side = full / step, plane = full * full
        let white = SIMD3<Float>(repeating: 1), obsidian = look.style == .obsidian
        let bright = luminance(a) >= luminance(b) ? a : b
        // The other colour, as bright as it gets: most of them are dark.
        let second = luminance(a) >= luminance(b) ? b : a, ember = saturate(simd_mix(bright, second / max(second.max(), 0.01), SIMD3(repeating: 0.6)), 1.35)
        let shine = obsidian ? simd_min(bright * 0.3 + SIMD3(repeating: 0.7), white) : white

        // Everything that depends on one value only is worked out once.
        let metal = look.style == .metal, glass = look.style == .glass, solid = look.style.isSolid, polish: Float = metal ? 0 : look.style == .lava ? 0.4 : 0.85
        let low = (0..<256).map { metal ? ease(0.05, 0.60, Float($0) / 255) : ease(0.03, 0.50, Float($0) / 255) }
        let high = (0..<256).map { metal ? ease(0.55, 0.95, Float($0) / 255) : ease(0.50, 1, Float($0) / 255) * 0.72 }
        let blend = (0..<256).map { step -> (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>) in
            let colour = a + (b - a) * (Float(step) / 255)
            if metal {
                return (saturate(colour * 0.16, 1.2), saturate(colour * 0.86, 1.08), simd_min(colour * 0.34 + SIMD3(repeating: 0.68), white))
            }
            if glass { return (saturate(colour * 0.30, 1.3), saturate(simd_min(colour * 1.15, white), 1.45), saturate(colour, 1.25) * 0.80 + SIMD3(repeating: 0.20)) }
            if look.style == .candy {
                // Nearer to the brighter of its two colours: a sweet is never dark.
                let sweet = simd_min(saturate(simd_mix(colour, bright, SIMD3(repeating: 0.35)), 1.15) + SIMD3(repeating: 0.04), white)
                return (saturate(sweet * 0.52, 1.35), sweet, simd_min(sweet * 0.6 + SIMD3(repeating: 0.45), white))
            }
            if look.style == .fizz {
                let drink = saturate(colour, 1.3)
                return (saturate(drink * 0.3, 1.5), drink, simd_min(saturate(bright, 1.5) * 0.82 + SIMD3(repeating: 0.2), white))
            }
            if look.style == .tiger {
                let silk = saturate(colour, 1.3)
                return (saturate(silk * 0.2, 1.5), silk, simd_min(saturate(bright, 1.25) * 0.55 + SIMD3(repeating: 0.5), white))
            }
            // Black, whatever its colours: the brighter one glows in its edges.
            if obsidian { return (saturate(bright * 0.6, 1.25), saturate(bright, 1.15), simd_min(bright * 0.5 + SIMD3(repeating: 0.5), white)) }
            if look.style == .lava { return (ember, saturate(bright, 1.35), simd_min(bright * 0.4 + SIMD3(repeating: 0.66), white)) }
            if look.style == .marble { return (.zero, saturate(colour * 0.85, 1.25), white) }
            if look.style == .galaxy { return (saturate(bright, 1.2), colour, simd_min(bright * 0.5 + SIMD3(repeating: 0.5), white)) }
            if [.opal, .agate].contains(look.style) { return (.zero, colour, white) }
            return (saturate(colour * 0.26, 1.35), saturate(colour, 1.12), simd_min(colour * 0.35 + SIMD3(repeating: 0.68), white))
        }
        let slide: Float = 0.19 * sin(turned), narrow = cos(turned)
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        source.withUnsafeBufferPointer { source in (outside ?? []).withUnsafeBufferPointer { outside in
            var lean = 0, count = 0
            for i in stride(from: 0, to: plane, by: 7) where source[3 * plane + i] > 200 { lean += Int(source[plane + i]); count += 1 }
            let middle = Float(lean) / Float(max(count, 1)) / 255
            func value(_ source: UnsafeBufferPointer<UInt8>, _ channel: Int, _ x: Int, _ y: Int) -> Int {
                let i = channel * plane + y * step * full + x * step
                return half ? (Int(source[i]) + Int(source[i + 1]) + Int(source[i + full]) + Int(source[i + full + 1])) / 4 : Int(source[i])
            }
            pixels.withUnsafeMutableBufferPointer { out in
                for y in 0..<side {
                    for x in 0..<side {
                        let alpha = value(source, 3, x, y)
                        guard alpha > 0 else { continue }
                        let light = value(source, 0, x, y), turn = Float(value(source, 1, x, y)) / 255, top = Float(value(source, 2, x, y)) / 255 * polish
                        let u = Float(x) / Float(side), v = Float(y) / Float(side)
                        let across = ((u - 0.27) * 0.6 + v - 0.17) / 0.976
                        let mix = blend[Int(min(1, max(0, across * 0.92 + (solid ? 0 : turn - middle) * 0.7 + 0.04)) * 255)]
                        // Where on the stone this is, while it turns.
                        let on = 0.5 + (u - 0.5 - slide) / narrow
                        let i = (y * side + x) * 4
                        if glass {
                            let gloss = Float(value(source, 2, x, y)) / 255
                            let seen = Self.glass(mix, mirror: Float(light) / 255, face: turn, gloss: gloss, across: across, middle: Self.middle(on, v)) * Float(alpha)
                            for part in 0..<4 { out[i + part] = UInt8(min(255, max(0, seen[part]))) }
                            continue
                        }
                        var colour: SIMD3<Float>
                        switch look.style {
                        case .candy: colour = candy(mix, mirror: Float(light) / 255, face: turn, across: across)
                        case .marble: colour = marble(mix.lit, face: turn, on, v)
                        case .agate: colour = agate(mix.lit, face: turn, on, v)
                        case .galaxy: colour = galaxy(mix, mirror: Float(light) / 255, face: turn, across: across, on: on, u, v)
                        case .opal: colour = opal(mix.lit, mirror: Float(light) / 255, face: turn, across: across, turned: turned, on, v)
                        case .lava: colour = lava(mix, mirror: Float(light) / 255, face: turn, across: across, on, v)
                        case .tiger: colour = tiger(mix, mirror: Float(light) / 255, face: turn, turned: turned, on, v)
                        case .fizz: colour = fizz(mix, mirror: Float(light) / 255, face: turn, across: across, on, v)
                        case .obsidian: colour = Self.obsidian(mix, mirror: Float(light) / 255, face: turn, across: across)
                        default:
                            colour = mix.deep + (mix.lit - mix.deep) * low[light]
                            colour += (mix.glow - colour) * high[light]
                            if !outside.isEmpty {
                                colour = lit(colour, glow: mix.glow, mirror: Float(value(outside, 0, x, y)) / 255, face: Float(value(outside, 1, x, y)) / 255, across: across)
                            }
                        }
                        colour += (shine - colour) * top
                        let strength = Float(alpha)
                        out[i] = UInt8(min(1, max(0, colour.x)) * strength)
                        out[i + 1] = UInt8(min(1, max(0, colour.y)) * strength)
                        out[i + 2] = UInt8(min(1, max(0, colour.z)) * strength)
                        out[i + 3] = UInt8(alpha)
                    }
                }
            }
        } }
        return picture(pixels, side: side)
    }

    static func picture(_ pixels: [UInt8], side: Int) -> CGImage? {
        guard let data = CGDataProvider(data: Data(pixels) as CFData), let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        return CGImage(width: side, height: side, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: side * 4, space: space,
                       bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: data, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    }

    /// 1 where the face is, 0 a little way from it.
    private static func middle(_ u: Float, _ v: Float) -> Float { 1 - ease(0.06, 0.30, hypot(u - 0.5, (v - 0.56) * 1.15)) }

    /// Each vein: its line across the stone (x, y, where), how much it wanders, how wide and how strong it is, and its own start.
    private static let veins: [(x: Float, y: Float, at: Float, wander: Float, width: Float, start: Float, strength: Float)] = [
        (0.80, -0.60, 0.02, 0.055, 0.030, 1.0, 0.9), (0.70, -0.71, -0.27, 0.045, 0.016, 2.3, 0.6),
        (0.86, -0.50, 0.33, 0.050, 0.020, 4.1, 0.7), (0.30, 0.95, 0.86, 0.050, 0.011, 5.2, 0.4),
    ]

    /// Clear glass over whatever is behind it, as a colour and how much it hides. From the back: its tint, its dark edges,
    /// the light it gathers at the far side, a soft light behind the face so that eyes show on a dark page, and the room it mirrors.
    private static func glass(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, gloss: Float,
                              across: Float, middle: Float) -> SIMD4<Float> {
        let white = SIMD3<Float>(repeating: 1)
        var seen = SIMD4<Float>(tint.lit, 1) * (0.62 - 0.24 * ease(0.35, 1, across))
        func over(_ colour: SIMD3<Float>, _ share: Float) { seen = SIMD4(colour, 1) * share + seen * (1 - share) }
        over(tint.deep, 0.34 * (1 - ease(0.10, 0.55, mirror)))
        over(tint.glow, 0.40 * ease(0.45, 1, across) * ease(0.2, 0.6, face))
        over(tint.glow, 0.46 * middle)
        over(white, 0.70 * ease(0.55, 0.98, mirror))
        over(white, gloss)
        return seen
    }

    /// A cut stone's shape in the light: bright where it faces the lamp, dark where it turns away, light gathered
    /// at its far side, and the lamps again in its edges.
    private static func lit(_ stone: SIMD3<Float>, glow: SIMD3<Float>, mirror: Float, face: Float, across: Float) -> SIMD3<Float> {
        let white = SIMD3<Float>(repeating: 1), light: Float = 0.46 + 0.70 * ease(0.1, 0.85, face)
        var colour = saturate(simd_min(stone * light, white), 1.16)
        colour += (glow - colour) * 0.42 * ease(0.62, 1, across) * (1 - 0.5 * face)
        return colour + (white - colour) * 0.35 * ease(0.8, 1, mirror)
    }

    /// A boiled sweet: smooth colour with shadows as strong as itself, light coming through at the far side, and lamps in its polish.
    private static func candy(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, across: Float) -> SIMD3<Float> {
        let light: Float = ease(0.05, 0.75, face), through: Float = 0.35 * ease(0.5, 1, across) * (1 - 0.4 * light)
        var colour = tint.deep + (tint.lit - tint.deep) * light
        colour += (tint.glow - colour) * through
        return colour + (SIMD3(repeating: 1) - colour) * 0.55 * ease(0.62, 1, mirror)
    }

    /// A solid stone in the light: its shadows are a little cool.
    private static func shaded(_ stone: SIMD3<Float>, _ face: Float) -> SIMD3<Float> {
        let light: Float = min(0.94, 0.47 + 0.64 * face), dark: Float = 1 - ease(0.35, 0.85, face)
        return simd_min(stone * (SIMD3<Float>(0, 0.012, 0.035) * dark + light), SIMD3(repeating: 1))
    }

    /// White stone with veins in the gem's colours. They run over its edges, for they go right through it.
    private static func marble(_ vein: SIMD3<Float>, face: Float, _ u: Float, _ v: Float) -> SIMD3<Float> {
        var line: Float = 0
        for each in veins {
            var wave: Float = sin(u * 5.3 + v * 2.1 + each.start)
            wave += 0.55 * sin(u * 3.1 - v * 12.7 + each.start * 2.1)
            wave += 0.3 * sin(u * 23 + v * 19 + each.start * 3.3)
            let away = abs(each.x * u + each.y * v - each.at + each.wander * wave)
            let sharp: Float = 1 - ease(0, each.width, away), soft: Float = (1 - ease(0, each.width * 6, away)) * 0.38
            line = max(line, max(sharp, soft) * each.strength)
        }
        line *= 1 - 0.5 * middle(u, v)
        let stone = SIMD3<Float>(0.985, 0.978, 0.965)
        return shaded(stone + (vein - stone) * line, face)
    }

    /// Milky, with every colour in it: which one depends on how the stone turns away from the light,
    /// and they all move on as it is turned.
    private static func opal(_ own: SIMD3<Float>, mirror: Float, face: Float, across: Float, turned: Float, _ u: Float, _ v: Float) -> SIMD3<Float> {
        let white = SIMD3<Float>(repeating: 1), light: Float = ease(0.05, 0.8, face)
        let wave: Float = 0.06 * sin(u * 8 + 2 * sin(v * 6)), start: Float = 0.1 + turned * 0.9
        let hue: Float = start + face * 1.1 + mirror * 0.5 + across * 0.7 + wave
        let rainbow = SIMD3<Float>(0.5 + 0.5 * cos(2 * .pi * hue), 0.5 + 0.5 * cos(2 * .pi * (hue + 0.33)), 0.5 + 0.5 * cos(2 * .pi * (hue + 0.67)))
        let colour = saturate(own, 1.15) * 0.42 + (rainbow * 0.42 + 0.58) * 0.58
        let shade = saturate(colour * 0.66, 1.45)
        var stone = shade + (simd_min(colour * 0.8 + 0.2, white) - shade) * light
        stone += (simd_min(rainbow * 0.35 + 0.65, white) - stone) * 0.45 * ease(0.5, 1, across) * (1 - 0.4 * light)
        return stone + (rainbow * 0.2 + 0.8 - stone) * 0.6 * ease(0.6, 1, mirror)
    }

    /// Black volcanic glass: the gem's colour glows in its edges and a little at the far side.
    private static func obsidian(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, across: Float) -> SIMD3<Float> {
        var stone = SIMD3<Float>(0.05, 0.053, 0.055) + SIMD3<Float>(0.1, 0.103, 0.1) * ease(0.1, 0.9, face)
        stone += (tint.deep - stone) * 0.6 * ease(0.55, 1.05, across) * (1 - 0.6 * ease(0.1, 0.8, face))
        stone += (tint.lit - stone) * 0.9 * ease(0.52, 0.95, mirror)
        return stone + (tint.glow - stone) * 0.4 * ease(0.86, 1, mirror)
    }

    /// Black rock, cracked, with the gem's brighter colour glowing in the cracks and the other one on the rock beside them:
    /// hottest low down, and quiet behind the face.
    /// The pieces are the cells round points scattered over a grid; a crack is where two cells are as near.
    private static func lava(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, across: Float,
                             _ u: Float, _ v: Float) -> SIMD3<Float> {
        let x: Float = u + 0.018 * sin(v * 23 + 2 * sin(u * 17)), y: Float = v + 0.018 * sin(u * 19 + 2 * sin(v * 21))
        let piece = cell(x * 5, y * 5, 4), fine = cell(x * 11.5, y * 11.5, 7), wide: Float = 0.085 * (0.6 + 0.7 * piece.own), middle = middle(u, v)
        let rough: Float = sin(u * 61 + 3 * sin(v * 47)) * sin(v * 53 + 3 * sin(u * 39))
        let heat: Float = (0.45 + 0.55 * ease(0.15, 0.85, v)) * (1 - 0.9 * ease(0.1, 0.6, middle))
        let light: Float = 0.35 + 2.2 * ease(0.05, 0.9, face) + 0.3 * piece.own + 0.12 * rough
        var stone = SIMD3<Float>(0.125, 0.115, 0.12) * light
        stone += (tint.deep - stone) * (1 - ease(0, wide * 4, piece.edge)) * 0.5 * heat
        stone += (tint.lit - stone) * (1 - ease(wide * 0.5, wide, piece.edge)) * (0.18 + 0.82 * heat) * (1 - 0.55 * middle)
        stone += (tint.glow - stone) * (1 - ease(0, wide * 0.6, piece.edge)) * heat
        stone += (tint.deep - stone) * (1 - ease(0, 0.1, fine.edge)) * 0.25 * heat
        stone += (tint.deep - stone) * 0.5 * ease(0.55, 1, across) * (1 - ease(0.1, 0.75, face))
        return stone + (SIMD3(repeating: 0.82) - stone) * 0.45 * ease(0.6, 1, mirror)
    }

    /// Tiger's eye: dark and silky stripes, each of many fine threads, and one band of light across them that slides over as the stone
    /// turns. The stripes are fainter behind the face.
    private static func tiger(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, turned: Float,
                              _ u: Float, _ v: Float) -> SIMD3<Float> {
        let down: Float = u * 0.35 + v * 0.94 + 0.035 * sin(u * 7 + 1) + 0.02 * sin(u * 15 + v * 5)
        let stripe: Float = ease(0.15, 0.85, 0.5 + 0.5 * sin(down * 31.4 + 1.4 * sin(down * 9)))
        let silk: Float = stripe + (0.5 - stripe) * 0.7 * middle(u, v), light: Float = ease(0.05, 0.85, face)
        let fine: Float = 0.5 + 0.5 * sin(down * 190 + 6 * sin(u * 4)), thread: Float = 0.5 + 0.5 * sin(down * 97 + 3 * sin(u * 6))
        let away: Float = (u * 0.94 - v * 0.35 - 0.1 - 0.9 * turned + 0.05 * sin(down * 22)) / 0.15
        let shown: Float = silk * (0.45 + 0.55 * light) * (0.72 + 0.28 * fine)
        let band: Float = (0.1 + 0.9 * exp(-away * away)) * (0.2 + 0.8 * silk) * (0.5 + 0.5 * thread)
        var stone = tint.deep + (tint.lit - tint.deep) * shown
        stone += (tint.glow - stone) * 0.9 * band * (0.3 + 0.7 * light)
        return stone + (SIMD3(repeating: 1) - stone) * 0.6 * ease(0.6, 1, mirror)
    }

    /// How much nearer the nearest scattered point is than the next one, and a number between 0 and 1 of its own.
    private static func cell(_ across: Float, _ down: Float, _ start: Int) -> (edge: Float, own: Float) {
        let column = Int(across.rounded(.down)), row = Int(down.rounded(.down))
        var first: Float = 9, second: Float = 9, own: Float = 0
        for c in column - 1 ... column + 1 {
            for r in row - 1 ... row + 1 {
                let n = scatter(c + start, r)
                let right: Float = across - Float(c) - 0.15 - 0.7 * Float(n) / 1009
                let below: Float = down - Float(r) - 0.15 - 0.7 * Float(n * 37 % 1009) / 1009
                let away = hypot(right, below)
                if away < first { (second, first, own) = (first, away, Float(n) / 1009) } else if away < second { second = away }
            }
        }
        return (second - first, own)
    }

    /// A number under 1009 for each square of a grid, the same on every phone and server.
    private static func scatter(_ c: Int, _ r: Int) -> Int { abs(c * c * 131 + c * 977 + r * r * 211 + r * 523 + c * r * 67) % 1009 }

    /// Cut through a geode: rings in light and dark of the gem's colours, pale in the middle, where the face is.
    private static func agate(_ own: SIMD3<Float>, face: Float, _ u: Float, _ v: Float) -> SIMD3<Float> {
        let white = SIMD3<Float>(repeating: 1), x = u - 0.5, y = (v - 0.56) * 1.12, turn = atan2(y, x)
        let out: Float = hypot(x, y) + 0.016 * sin(3 * turn + 1) + 0.007 * sin(5 * turn + 2)
        let ring: Float = out * 104 + 1.3 * sin(out * 21)
        let strong = saturate(own, 1.35), pale = simd_mix(strong, white, SIMD3(repeating: 0.76)), deep = saturate(strong * 0.6, 1.3)
        var colour = pale + (strong - pale) * ease(0.15, 0.85, 0.5 + 0.5 * sin(ring))
        colour += (deep - colour) * ease(0.1, 0.8, sin(ring * 0.29 + 4.4)) * 0.85
        colour += (white - colour) * ease(0.75, 1, sin(ring * 0.43 + 5.2)) * 0.9
        colour += (pale - colour) * (1 - ease(0.185, 0.2, out))
        return shaded(colour, face)
    }

    /// A night sky inside a polished stone: a bright band of the gem's colours across it, and stars near and far.
    /// While the stone turns the band goes with it (`on`), and the stars stay where they are: they are far away.
    private static func galaxy(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, across: Float,
                               on: Float, _ u: Float, _ v: Float) -> SIMD3<Float> {
        let white = SIMD3<Float>(repeating: 1), light: Float = ease(0.05, 0.85, face)
        let inner: Float = sin(v * 5.3 + 0.8 * sin(on * 9.7 - v * 4.1)), other: Float = sin(on * 11 + v * 8)
        let swirl: Float = sin(on * 7.1 + 1.9 * inner) + 0.5 * sin(on * 17 - v * 13 + 1.4 * other)
        let away: Float = abs(0.62 * on + 0.78 * v - 0.70 + 0.05 * swirl)
        let band: Float = (1 - ease(0, 0.34, away)) * (0.62 + 0.25 * swirl)
        let colour = saturate(tint.lit, 1.4), night = SIMD3<Float>(0.03, 0.03, 0.085)
        var sky = night + (colour - night) * (min(1, max(0, band)) * 0.95 + 0.06)
        sky += (colour + (white - colour) * 0.7 - sky) * ease(0.5, 1, band) * 0.7
        sky *= 0.5 + 0.62 * light
        // None over the face.
        let clear: Float = 1 - 0.85 * middle(on, v)
        sky += (white - sky) * star(u * 24, v * 24, 5) * 0.55 * clear
        sky += (white - sky) * star(u * 14, v * 14, 0) * clear
        sky += (tint.deep - sky) * 0.7 * ease(0.5, 1, across) * (1 - ease(0.1, 0.75, face))
        return sky + (tint.glow - sky) * 0.55 * ease(0.6, 1, mirror)
    }

    /// One star at most in each square of a grid: 1 in its middle, 0 outside it.
    private static func star(_ across: Float, _ down: Float, _ start: Int) -> Float {
        let column = Int(across.rounded(.down)), row = Int(down.rounded(.down)), n = scatter(column + start, row)
        guard n % 7 < 4 else { return 0 }
        let part = Float(n * 71 % 1009) / 1009, size: Float = 0.07 + 0.2 * part * part * part
        let right: Float = across - Float(column) - 0.12 - 0.76 * Float(n) / 1009
        let below: Float = down - Float(row) - 0.12 - 0.76 * Float(n * 37 % 1009) / 1009
        return 1 - ease(size * 0.4, size, hypot(right, below))
    }

    /// The bubbles' grids, how many squares across and where they start: small ones at the back, big ones in front.
    private static let fizzes: [(grid: Float, start: Int)] = [(14, 5), (9, 11), (6, 2)]

    /// A fizzy drink set hard: deep where the light goes in, bright where it comes out, and full of bubbles, but for a few near the face.
    private static func fizz(_ tint: (deep: SIMD3<Float>, lit: SIMD3<Float>, glow: SIMD3<Float>), mirror: Float, face: Float, across: Float,
                             _ u: Float, _ v: Float) -> SIMD3<Float> {
        let white = SIMD3<Float>(repeating: 1), middle = middle(u, v), clear: Float = 1 - 0.95 * middle
        let light: Float = ease(0, 0.7, face), seen: Float = clear * ease(0.2, 0.5, face)
        let stream: Float = ease(0.1, 1, sin(v * 9 - u * 6 + 1.6 * sin(u * 9)))
        var stone = tint.deep + (tint.lit - tint.deep) * light
        stone += (tint.glow - stone) * 0.9 * ease(0.35, 1, across) * (0.45 + 0.55 * light)
        stone += (tint.deep - stone) * 0.42 * (1 - ease(0.05, 0.55, across)) * (1 - 0.6 * middle)
        stone += (tint.glow - stone) * 0.22 * stream * clear * light
        for each in fizzes {
            let bubble = bubble(u * each.grid, v * each.grid, each.start)
            stone += (tint.deep - stone) * bubble.rim * seen
            stone += (tint.glow - stone) * bubble.low * seen
            stone += (white - stone) * bubble.lamp * seen
        }
        return stone + (white - stone) * 0.6 * ease(0.6, 1, mirror)
    }

    /// One bubble at most in each square of a grid: its dark rim, the light it gathers low down, and the lamp in it.
    private static func bubble(_ across: Float, _ down: Float, _ start: Int) -> (rim: Float, low: Float, lamp: Float) {
        let column = Int(across.rounded(.down)), row = Int(down.rounded(.down)), n = scatter(column + start, row)
        guard n % 7 < 4 else { return (0, 0, 0) }
        let part = Float(n * 71 % 1009) / 1009, size: Float = 0.09 + 0.2 * part * part
        let x: Float = (across - Float(column) - 0.3 - 0.4 * Float(n) / 1009) / size
        let y: Float = (down - Float(row) - 0.3 - 0.4 * Float(n * 37 % 1009) / 1009) / size, out = hypot(x, y)
        let rim: Float = 0.55 * ease(0.55, 0.95, out) * (1 - ease(0.95, 1.03, out))
        let low: Float = 0.45 * (1 - ease(0.2, 0.8, hypot(x - 0.25, y - 0.4)))
        return (rim, low, 0.75 * (1 - ease(0.25, 0.9, hypot(x + 0.3, y + 0.35))))
    }

    static func luminance(_ c: SIMD3<Float>) -> Float { 0.3 * c.x + 0.59 * c.y + 0.11 * c.z }
    private static func saturate(_ c: SIMD3<Float>, _ amount: Float) -> SIMD3<Float> {
        let grey = SIMD3<Float>(repeating: luminance(c))
        return simd_clamp(grey + (c - grey) * amount, SIMD3(repeating: 0), SIMD3(repeating: 1))
    }
    private static func ease(_ from: Float, _ to: Float, _ x: Float) -> Float {
        let t = min(1, max(0, (x - from) / (to - from)))
        return t * t * (3 - 2 * t)
    }

    // MARK: Front

    private static let ink = UIColor(red: 0.106, green: 0.086, blue: 0.133, alpha: 1)

    private static func colour(_ c: SIMD3<Float>, _ alpha: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat(c.x), green: CGFloat(c.y), blue: CGFloat(c.z), alpha: alpha)
    }

    /// Where the front's middle is, and how far apart the eyes can be.
    private static func place(_ shape: GemLook.Shape) -> (y: CGFloat, width: CGFloat) {
        switch shape {
        case .brilliant: (50, 1)
        case .heart: (52, 1)
        case .pear: (59, 0.95)
        case .trillion: (60, 1)
        case .crystal: (61, 0.85)
        case .pebble: (53, 1)
        case .stack: (55, 0.95)
        case .oval: (54, 0.9)
        case .cat: (58, 1)
        case .cloud: (60, 1)
        case .flower: (53, 1)
        case .mountain: (67, 0.85)
        default: (54, 1)
        }
    }

    private static func fill(_ canvas: CGContext, _ rect: CGRect, _ colour: UIColor) {
        canvas.setFillColor(colour.cgColor)
        canvas.fillEllipse(in: rect)
    }

    private static func around(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) -> CGRect {
        CGRect(x: x - width, y: y - height, width: width * 2, height: height * 2)
    }

    private static func face(_ canvas: CGContext, _ face: GemLook.Face, _ look: GemLook, bright: SIMD3<Float>, blinks: Bool) {
        let (y, width) = place(look.shape)
        let glows = look.style.glows, playful = look.style == .playful, size: CGFloat = playful ? 1.25 : 1
        let gap = 11.5 * width, ink = glows ? colour(bright) : ink, rose = UIColor(red: 1, green: 0.42, blue: 0.52, alpha: 1)
        canvas.setLineCap(.round)
        canvas.setLineJoin(.round)

        /// A line set into the stone: light under dark.
        func line(_ thick: CGFloat = 2, _ draw: (CGMutablePath) -> Void) {
            let path = CGMutablePath()
            draw(path)
            canvas.setLineWidth(playful ? thick * 1.2 : thick)
            if !glows {
                canvas.saveGState()
                canvas.translateBy(x: 0, y: 0.8)
                canvas.setStrokeColor(UIColor(white: 1, alpha: 0.35).cgColor)
                canvas.addPath(path)
                canvas.strokePath()
                canvas.restoreGState()
            }
            canvas.setStrokeColor(ink.cgColor)
            canvas.addPath(path)
            canvas.strokePath()
        }
        func curve(_ x: CGFloat, _ y: CGFloat, _ reach: CGFloat, _ bend: CGFloat, _ thick: CGFloat = 2) {
            line(thick) { $0.move(to: CGPoint(x: x - reach, y: y)); $0.addQuadCurve(to: CGPoint(x: x + reach, y: y), control: CGPoint(x: x, y: y + bend)) }
        }
        func eye(_ x: CGFloat, _ y: CGFloat, _ scale: CGFloat = 1, look: CGPoint = .zero) {
            let size = size * scale
            if blinks { return curve(x, y + 0.8, 3.9 * size, 1.6, 2.2) }
            if glows {
                fill(canvas, around(x, y, 3.7 * size + 3.2, 4.5 * size + 3.2), colour(bright, 0.22))
                fill(canvas, around(x, y, 3.7 * size, 4.5 * size), ink)
                fill(canvas, around(x, y - 1, 1.7, 1.8), UIColor(white: 1, alpha: 0.7))
            } else {
                // A dark glossy dome with a light lower lip.
                fill(canvas, around(x, y + 1, 4.1 * size, 4.9 * size), UIColor(white: 1, alpha: 0.28))
                fill(canvas, around(x, y, 3.7 * size, 4.5 * size), ink)
                fill(canvas, around(x - 1, y + 2.4 * size, 1.5 * size, 0.8 * size), UIColor(white: 1, alpha: 0.28))
                fill(canvas, around(x + 1.3 * size + look.x, y - 1.9 * size + look.y, 1.3 * size, 1.4 * size), .white)
            }
        }
        func blush(_ strength: CGFloat = 0.5) {
            for side in [-1, 1] as [CGFloat] { fill(canvas, around(50 + side * (gap + 6.5), y + 8, 4.6, 2.8), UIColor(red: 1, green: 0.42, blue: 0.52, alpha: strength)) }
        }
        func smile(_ reach: CGFloat = 3.7) { if look.style != .glass { curve(50, y + 7, playful ? reach * 1.2 : reach, reach * 0.9, 1.9) } }
        /// An open laugh: the mouth itself, with a tongue.
        func laugh(_ reach: CGFloat) {
            let path = CGMutablePath()
            path.move(to: CGPoint(x: 50 - reach, y: y + 6))
            path.addQuadCurve(to: CGPoint(x: 50 + reach, y: y + 6), control: CGPoint(x: 50, y: y + 7.2))
            path.addQuadCurve(to: CGPoint(x: 50 - reach, y: y + 6), control: CGPoint(x: 50, y: y + 6 + reach * 2.5))
            canvas.setFillColor(ink.cgColor)
            canvas.addPath(path)
            canvas.fillPath()
            guard !glows else { return }
            canvas.saveGState()
            canvas.addPath(path)
            canvas.clip()
            fill(canvas, around(50, y + 7 + reach * 1.25, reach * 0.6, reach * 0.45), UIColor(red: 1, green: 0.45, blue: 0.5, alpha: 1))
            canvas.restoreGState()
        }
        func lens(_ x: CGFloat) -> CGPath { CGPath(roundedRect: around(x, y + 0.4, 7.6 * width, 6.4), cornerWidth: 4.2, cornerHeight: 4.2, transform: nil) }

        if playful, face != .shy { blush() }
        let left = 50 - gap, right = 50 + gap
        switch face {
        case .smile:
            eye(left, y); eye(right, y); smile()
        case .grin:
            eye(left, y - 0.5); eye(right, y - 0.5); laugh(6)
        case .laughing:
            for (x, side) in [(left, 1), (right, -1)] as [(CGFloat, CGFloat)] {
                line(2.3) { $0.addLines(between: [CGPoint(x: x - side * 3.6, y: y - 3.6), CGPoint(x: x + side * 3.2, y: y), CGPoint(x: x - side * 3.6, y: y + 3.6)]) }
            }
            laugh(6.4)
        case .cheeky:
            eye(left, y - 0.5); eye(right, y - 0.5)
            let tongue = CGMutablePath()
            tongue.move(to: CGPoint(x: 49.6, y: y + 8.2)); tongue.addLine(to: CGPoint(x: 55.2, y: y + 7)); tongue.addLine(to: CGPoint(x: 55.2, y: y + 11))
            tongue.addArc(center: CGPoint(x: 52.4, y: y + 11), radius: 2.8, startAngle: 0, endAngle: .pi, clockwise: false)
            tongue.closeSubpath()
            canvas.setFillColor(rose.cgColor)
            canvas.setStrokeColor(ink.cgColor)
            canvas.setLineWidth(1.2)
            canvas.addPath(tongue)
            canvas.drawPath(using: .fillStroke)
            curve(50, y + 6.2, 5.4, 4.4, 1.9)
        case .wow:
            for x in [left, right] { eye(x, y, 1.16, look: CGPoint(x: -1.1, y: 0.4)); curve(x, y - 8.6, 3.8, -2.8, 1.8) }
            fill(canvas, around(50, y + 10, 3.1, 4), ink)
            if !glows { fill(canvas, around(50, y + 12.2, 1.9, 1.4), rose) }
        case .love:
            for x in [left, right] {
                let heart = CGMutablePath()
                heart.move(to: CGPoint(x: x, y: y + 5.6))
                for side in [-1, 1] as [CGFloat] {
                    // Down the left from the bottom and over the top, then the same on the right.
                    let points = [CGPoint(x: x + side * 8, y: y + 0.8), CGPoint(x: x + side * 6, y: y - 5.6), CGPoint(x: x + side * 2.8, y: y - 5.2),
                                  CGPoint(x: x + side * 1.2, y: y - 5), CGPoint(x: x, y: y - 3.8), CGPoint(x: x, y: y - 2.6)]
                    if side < 0 {
                        heart.addCurve(to: points[2], control1: points[0], control2: points[1])
                        heart.addCurve(to: points[5], control1: points[3], control2: points[4])
                    } else {
                        heart.addCurve(to: points[2], control1: points[4], control2: points[3])
                        heart.addCurve(to: CGPoint(x: x, y: y + 5.6), control1: points[1], control2: points[0])
                    }
                }
                heart.closeSubpath()
                line(1.8) { $0.addPath(heart) }
                canvas.setFillColor((glows ? ink : UIColor(red: 1, green: 0.23, blue: 0.37, alpha: 1)).cgColor)
                canvas.addPath(heart)
                canvas.fillPath()
                fill(canvas, around(x + 2.5, y - 2.5, 1.2, 1.1), UIColor(white: 1, alpha: 0.85))
            }
            laugh(5)
        case .monocle:
            eye(left, y); eye(right, y, 0.9)
            let glass = around(right, y, 7.4 * width, 7.4 * width)
            fill(canvas, glass, UIColor(white: 1, alpha: glows ? 0.06 : 0.16))
            line(1.7) { $0.addEllipse(in: glass) }
            line(1.1) { $0.move(to: CGPoint(x: right + 5.4 * width, y: y + 5.2)); $0.addQuadCurve(to: CGPoint(x: right + 3.4, y: y + 14), control: CGPoint(x: right + 7, y: y + 9)) }
            curve(left - 0.4, y - 8.4, 3.8, -2.2, 1.8)
            curve(49, y + 8.2, 3.4, 2.6, 1.9)
        case .visor:
            let band = CGPath(roundedRect: CGRect(x: left - 10, y: y - 6, width: gap * 2 + 20, height: 11.6), cornerWidth: 5.8, cornerHeight: 5.8, transform: nil)
            line(1.6) { $0.addPath(band) }
            canvas.setFillColor((glows ? UIColor(white: 0.05, alpha: 1) : self.ink).cgColor)
            canvas.addPath(band)
            canvas.fillPath()
            for x in [left, right] {
                fill(canvas, around(x, y - 0.2, 4.4, 4), colour(bright, 0.28))
                fill(canvas, around(x, y - 0.2, 2.5, 2.7), colour(bright))
            }
            canvas.setStrokeColor(UIColor(white: 1, alpha: 0.3).cgColor)
            canvas.setLineWidth(1.1)
            canvas.strokeLineSegments(between: [CGPoint(x: left - 4, y: y - 4.2), CGPoint(x: 50 + gap * 0.3, y: y - 4.2)])
            curve(50, y + 10, 3.4, 2.8, 1.9)
        case .moustache:
            eye(left, y - 1); eye(right, y - 1)
            let hair = CGMutablePath()
            hair.move(to: CGPoint(x: 50, y: y + 5.4))
            hair.addCurve(to: CGPoint(x: 41, y: y + 7), control1: CGPoint(x: 47.2, y: y + 3.2), control2: CGPoint(x: 43, y: y + 4))
            hair.addCurve(to: CGPoint(x: 37, y: y + 7.8), control1: CGPoint(x: 40, y: y + 8.5), control2: CGPoint(x: 38.4, y: y + 8.8))
            hair.addCurve(to: CGPoint(x: 50, y: y + 8.6), control1: CGPoint(x: 38.4, y: y + 12), control2: CGPoint(x: 45, y: y + 12.4))
            hair.addCurve(to: CGPoint(x: 63, y: y + 7.8), control1: CGPoint(x: 55, y: y + 12.4), control2: CGPoint(x: 61.6, y: y + 12))
            hair.addCurve(to: CGPoint(x: 59, y: y + 7), control1: CGPoint(x: 61.6, y: y + 8.8), control2: CGPoint(x: 60, y: y + 8.5))
            hair.addCurve(to: CGPoint(x: 50, y: y + 5.4), control1: CGPoint(x: 57, y: y + 4), control2: CGPoint(x: 52.8, y: y + 3.2))
            hair.closeSubpath()
            canvas.setFillColor(ink.cgColor)
            canvas.setStrokeColor(UIColor(white: 1, alpha: glows ? 0 : 0.3).cgColor)
            canvas.setLineWidth(0.7)
            canvas.addPath(hair)
            canvas.drawPath(using: .fillStroke)
        case .wink:
            eye(left, y); curve(right, y + 1, 4.4, -5, 2.3); smile(4.2)
        case .calm:
            curve(left, y - 0.5, 4.4, 4.6, 2.3); curve(right, y - 0.5, 4.4, 4.6, 2.3); smile()
        case .curious:
            eye(left, y - 0.5, 1.22, look: CGPoint(x: 0, y: -0.4)); eye(right, y - 0.5, 1.22, look: CGPoint(x: 0, y: -0.4))
            curve(right, y - 9.5, 3.6, -2.4, 1.8)
            canvas.setFillColor(ink.cgColor)
            canvas.fillEllipse(in: around(50, y + 8.6, 1.9, 2.3))
        case .focused:
            eye(left, y + 0.6); eye(right, y + 0.6)
            line(2.3) { $0.move(to: CGPoint(x: left - 4.4, y: y - 8)); $0.addLine(to: CGPoint(x: left + 4, y: y - 5.4)) }
            line(2.3) { $0.move(to: CGPoint(x: right + 4.4, y: y - 8)); $0.addLine(to: CGPoint(x: right - 4, y: y - 5.4)) }
            curve(50, y + 8.6, 3.2, 0.6, 1.9)
        case .shy:
            blush(0.75)
            curve(left, y + 1.2, 4.2, -5.4, 2.3); curve(right, y + 1.2, 4.2, -5.4, 2.3); smile(3)
        case .glasses:
            eye(left, y + 0.4, 0.86); eye(right, y + 0.4, 0.86)
            for x in [left, right] {
                canvas.setFillColor(UIColor(white: 1, alpha: glows ? 0.06 : 0.16).cgColor)
                canvas.addPath(lens(x))
                canvas.fillPath()
                line(1.7) { $0.addPath(lens(x)) }
            }
            curve(50, y - 0.6, max(gap - 7.6 * width, 1.6), -1.6, 1.7)
            curve(50, y + 9.6, 3.4, 3, 1.9)
        case .shades:
            curve(50, y - 2.6, max(gap - 7.6 * width, 1.6) + 1, -0.8, 2.6)
            for x in [left, right] {
                let shape = CGMutablePath()
                shape.move(to: CGPoint(x: x - 8 * width, y: y - 5))
                shape.addLine(to: CGPoint(x: x + 8 * width, y: y - 5))
                shape.addQuadCurve(to: CGPoint(x: x, y: y + 6.4), control: CGPoint(x: x + 7.6 * width, y: y + 6))
                shape.addQuadCurve(to: CGPoint(x: x - 8 * width, y: y - 5), control: CGPoint(x: x - 7.6 * width, y: y + 6))
                line(1.6) { $0.addPath(shape) }
                canvas.saveGState()
                canvas.setFillColor((glows ? UIColor(white: 0.05, alpha: 1) : self.ink).cgColor)
                canvas.addPath(shape)
                canvas.fillPath()
                canvas.addPath(shape)
                canvas.clip()
                // The window, as on the stone.
                canvas.setFillColor(UIColor(white: 1, alpha: 0.34).cgColor)
                canvas.move(to: CGPoint(x: x - 5, y: y - 6)); canvas.addLine(to: CGPoint(x: x - 1, y: y - 6)); canvas.addLine(to: CGPoint(x: x - 5.4, y: y + 6)); canvas.addLine(to: CGPoint(x: x - 9.4, y: y + 6))
                canvas.fillPath()
                canvas.restoreGState()
            }
            line(1.9) { $0.move(to: CGPoint(x: 46.8, y: y + 9.6)); $0.addQuadCurve(to: CGPoint(x: 54, y: y + 8.4), control: CGPoint(x: 51.5, y: y + 11.4)) }
        case .starry:
            for x in [left, right] {
                let star = CGMutablePath()
                for i in 0..<10 {
                    let angle = -CGFloat.pi / 2 + CGFloat(i) * .pi / 5, reach: CGFloat = i % 2 == 0 ? 6 * size : 2.9 * size
                    let point = CGPoint(x: x + cos(angle) * reach, y: y + sin(angle) * reach)
                    if i == 0 { star.move(to: point) } else { star.addLine(to: point) }
                }
                star.closeSubpath()
                line(1.4) { $0.addPath(star) }
                canvas.setFillColor(ink.cgColor)
                canvas.addPath(star)
                canvas.fillPath()
                if !glows { fill(canvas, around(x + 1, y - 1.2, 1.2, 1.2), .white) }
            }
            laugh(5)
        case .sleepy:
            curve(left, y, 4.2, 2.2, 2.3); curve(right, y, 4.2, 2.2, 2.3)
            canvas.setFillColor(ink.cgColor)
            canvas.fillEllipse(in: around(50, y + 8.4, 2.1, 1.6))
        case .worried:
            eye(left, y + 0.8, 1.06); eye(right, y + 0.8, 1.06)
            line(2) { $0.move(to: CGPoint(x: left - 4.6, y: y - 6)); $0.addLine(to: CGPoint(x: left + 3.4, y: y - 9)) }
            line(2) { $0.move(to: CGPoint(x: right + 4.6, y: y - 6)); $0.addLine(to: CGPoint(x: right - 3.4, y: y - 9)) }
            curve(50, y + 10.4, 3.9, -3.8, 1.9)
            let drop = CGMutablePath(), x = right + 9.4 * width
            drop.move(to: CGPoint(x: x, y: y - 9.6))
            drop.addCurve(to: CGPoint(x: x, y: y - 1.6), control1: CGPoint(x: x + 1.4, y: y - 6.8), control2: CGPoint(x: x + 5, y: y - 1.6))
            drop.addCurve(to: CGPoint(x: x, y: y - 9.6), control1: CGPoint(x: x - 5, y: y - 1.6), control2: CGPoint(x: x - 1.4, y: y - 6.8))
            drop.closeSubpath()
            canvas.setFillColor((glows ? ink : UIColor(red: 0.6, green: 0.86, blue: 1, alpha: 0.95)).cgColor)
            canvas.setStrokeColor(UIColor(white: 0, alpha: 0.35).cgColor)
            canvas.setLineWidth(0.8)
            canvas.addPath(drop)
            canvas.drawPath(using: .fillStroke)
        case .happy:
            curve(left, y + 1.4, 4.6, -7, 2.5); curve(right, y + 1.4, 4.6, -7, 2.5); laugh(6.2)
        case .fangs:
            eye(left, y - 0.5); eye(right, y - 0.5); curve(50, y + 6.4, 6.2, 5, 1.9)
            for x in [46.8, 53.2] as [CGFloat] {
                let tooth = CGMutablePath()
                tooth.addLines(between: [CGPoint(x: x - 1.5, y: y + 8.2), CGPoint(x: x + 1.5, y: y + 8.2), CGPoint(x: x, y: y + 12.6)])
                tooth.closeSubpath()
                canvas.setFillColor(UIColor.white.cgColor)
                canvas.setStrokeColor(ink.cgColor)
                canvas.setLineWidth(0.9)
                canvas.addPath(tooth)
                canvas.drawPath(using: glows ? .fill : .fillStroke)
            }
        case .pirate:
            eye(left, y)
            line(1.7) { $0.move(to: CGPoint(x: right - 6, y: y - 4.8)); $0.addLine(to: CGPoint(x: left - 5, y: y - 11.6)) }
            line(1.7) { $0.move(to: CGPoint(x: right + 6, y: y - 4.8)); $0.addLine(to: CGPoint(x: right + 9.5 * width, y: y - 6.6)) }
            let patch = CGMutablePath()
            patch.move(to: CGPoint(x: right - 6.6, y: y - 5.2))
            patch.addQuadCurve(to: CGPoint(x: right + 6.6, y: y - 5.2), control: CGPoint(x: right, y: y - 7.6))
            patch.addQuadCurve(to: CGPoint(x: right, y: y + 6.6), control: CGPoint(x: right + 6.4, y: y + 5.6))
            patch.addQuadCurve(to: CGPoint(x: right - 6.6, y: y - 5.2), control: CGPoint(x: right - 6.4, y: y + 5.6))
            patch.closeSubpath()
            line(1.6) { $0.addPath(patch) }
            canvas.setFillColor((glows ? UIColor(white: 0.05, alpha: 1) : self.ink).cgColor)
            canvas.addPath(patch)
            canvas.fillPath()
            line(1.9) { $0.move(to: CGPoint(x: 45.6, y: y + 8.6)); $0.addQuadCurve(to: CGPoint(x: 55, y: y + 7), control: CGPoint(x: 51, y: y + 12)) }
        case .hero:
            let mask = CGMutablePath()
            for side in [-1, 1] as [CGFloat] {
                /// A point this far from the middle, on this side.
                func at(_ out: CGFloat, _ down: CGFloat) -> CGPoint { CGPoint(x: 50 + side * out, y: y + down) }
                mask.move(to: at(0, -3.6))
                mask.addCurve(to: at(gap + 10.5, -7.4), control1: at(4, -7.4), control2: at(gap + 3, -9))
                mask.addCurve(to: at(gap - 1, 6.2), control1: at(gap + 9.6, 1), control2: at(gap + 5.5, 6.6))
                mask.addCurve(to: at(0, 1.8), control1: at(gap - 6, 5.8), control2: at(2.4, 3.2))
                mask.closeSubpath()
            }
            line(1.4) { $0.addPath(mask) }
            canvas.setFillColor((glows ? UIColor(white: 0.05, alpha: 1) : self.ink).cgColor)
            canvas.addPath(mask)
            canvas.fillPath()
            for x in [left, right] {
                if glows {
                    fill(canvas, around(x, y - 0.6, 4.6, 4.4), colour(bright, 0.28))
                    fill(canvas, around(x, y - 0.6, 3, 3), ink)
                } else {
                    fill(canvas, around(x, y - 0.6, 4.3, 4.1), .white)
                    fill(canvas, around(x + 0.3, y - 0.4, 2.5, 2.9), ink)
                    fill(canvas, around(x + 1.1, y - 1.7, 0.9, 0.9), .white)
                }
            }
            curve(50, y + 10, 4.2, 3.6, 1.9)
        case .goggles:
            let reach = 8 * width
            for side in [-1, 1] as [CGFloat] {
                let strap = gap + reach
                line(3.4) { $0.move(to: CGPoint(x: 50 + side * strap, y: y - 1)); $0.addLine(to: CGPoint(x: 50 + side * (strap + 4.5), y: y - 2.6)) }
            }
            for x in [left, right] {
                fill(canvas, around(x, y, reach, reach), UIColor(red: 0.75, green: 0.92, blue: 1, alpha: glows ? 0.12 : 0.5))
                eye(x, y + 0.4, 0.84)
                line(2.7) { $0.addEllipse(in: around(x, y, reach, reach)) }
                let shine = CGMutablePath()
                shine.move(to: CGPoint(x: x - 5 * width, y: y - 1))
                shine.addQuadCurve(to: CGPoint(x: x - 1.4, y: y - 5.2), control: CGPoint(x: x - 4.6 * width, y: y - 4.6))
                canvas.setStrokeColor(UIColor(white: 1, alpha: 0.85).cgColor)
                canvas.setLineWidth(1.3)
                canvas.addPath(shine)
                canvas.strokePath()
            }
            curve(50, y + 10.4, 3.8, 3.2, 1.9)
        case .cat:
            eye(left, y); eye(right, y)
            line(1.9) {
                $0.move(to: CGPoint(x: 44.6, y: y + 6.6)); $0.addQuadCurve(to: CGPoint(x: 50, y: y + 6.6), control: CGPoint(x: 47.4, y: y + 11))
                $0.addQuadCurve(to: CGPoint(x: 55.4, y: y + 6.6), control: CGPoint(x: 52.6, y: y + 11))
            }
            for side in [-1, 1] as [CGFloat] {
                for (rise, slope) in [(4.6, -0.8), (7.6, 0.8)] as [(CGFloat, CGFloat)] {
                    line(1.2) { $0.move(to: CGPoint(x: 50 + side * (gap + 5), y: y + rise)); $0.addLine(to: CGPoint(x: 50 + side * (gap + 10.5), y: y + rise + slope)) }
                }
            }
        }
    }

    /// Cut into the stone: dark on a pale gem, white on the rest.
    private static func symbol(_ canvas: CGContext, _ name: String, _ look: GemLook, on stone: SIMD3<Float>, bright: SIMD3<Float>) {
        guard let image = UIImage(named: "GemSymbols/\(name)") else { return }
        let (y, width) = place(look.shape), side: CGFloat = (look.shape == .stack ? 17 : 27) * width
        func put(_ tint: UIColor, _ drop: CGFloat) {
            image.withTintColor(tint, renderingMode: .alwaysOriginal).draw(in: CGRect(x: 50 - side / 2, y: y + 1 - side / 2 + drop, width: side, height: side))
        }
        if look.style.glows { return put(colour(bright), 0) }
        let pale = luminance(stone) > 0.72 || [.marble, .opal].contains(look.style)
        put(pale ? UIColor(white: 1, alpha: 0.5) : UIColor(white: 0, alpha: 0.35), 1)
        put(pale ? ink : .white, 0)
    }

    private static func shadow(_ canvas: CGContext) {
        guard let gradient = CGGradient(colorsSpace: nil, colors: [UIColor(white: 0, alpha: 0.34).cgColor, UIColor(white: 0, alpha: 0).cgColor] as CFArray, locations: nil) else { return }
        canvas.saveGState()
        canvas.translateBy(x: 50, y: 94)
        canvas.scaleBy(x: 27, y: 4.2)
        canvas.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
        canvas.restoreGState()
    }

    private static func twinkle(_ canvas: CGContext, _ look: GemLook) {
        guard look.style != .badge, !look.style.glows, look.wears != .headphones else { return }
        let c = switch look.shape { // clear of the stone's own corner and its hat, and inside a round frame
        case _ where look.wears != nil && look.shape != .shield: CGPoint(x: 87, y: 30)
        case .brilliant: CGPoint(x: 76, y: 20)
        case .cat: CGPoint(x: 86, y: 25)
        case .shield: CGPoint(x: 80, y: 78)
        default: CGPoint(x: 80, y: 20)
        }
        let r: CGFloat = 5.5, path = CGMutablePath()
        path.move(to: CGPoint(x: c.x, y: c.y - r))
        for end in [CGPoint(x: c.x + r, y: c.y), CGPoint(x: c.x, y: c.y + r), CGPoint(x: c.x - r, y: c.y), CGPoint(x: c.x, y: c.y - r)] { path.addQuadCurve(to: end, control: c) }
        canvas.addPath(path)
        canvas.setFillColor(UIColor.white.cgColor)
        canvas.setStrokeColor(UIColor(white: 0, alpha: 0.18).cgColor)
        canvas.setLineWidth(0.5)
        canvas.drawPath(using: .fillStroke)
    }
}
