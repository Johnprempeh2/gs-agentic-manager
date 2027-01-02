import ImageIO
import SwiftUI
import UIKit

/// A gem that turns as a real stone: under a finger, and once by itself when it comes up.
/// It shows the still picture until its turned views are ready, and whenever it faces front.
struct TurningGem: View {
    let look: GemLook
    let still: UIImage?
    @State private var views: GemArt.Turned?
    @State private var angle = 0.0
    @State private var held = false
    @State private var blinks = false
    @Environment(\.motion) private var motion
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            if let views, views.look == look {
                TurnedGem(views: views, still: blinks ? views.blink ?? still : still, angle: angle)
            } else if let still {
                Image(uiImage: still).resizable()
            }
        }
        .contentShape(.circle)
        .gesture(SidewaysPan { pan in
            switch pan {
            case let .moved(x):
                held = true
                // Slower towards the end, where there is nothing more to see.
                withAnimation(.interactiveSpring) { angle = GemArt.Turned.limit * tanh(x / 110) }
            case .ended:
                held = false
                withAnimation(reduceMotion ? .easeOut(duration: 0.2) : .spring(duration: 0.9, bounce: 0.5)) { angle = 0 }
            }
        })
        .task(id: look) {
            let first = views == nil
            // Scrolling through looks: only the one they stay on.
            if !first { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled, let turned = await GemArt.turned(look), !Task.isCancelled else { return }
            views = turned
            guard motion.allows(visible: true), !UIAccessibility.isVoiceOverRunning else { return }
            for (to, time) in first ? [(-24, 0.6), (20, 0.9), (0, 0.8)] : [(16, 0.35), (0, 0.6)] as [(Double, Double)] {
                guard !Task.isCancelled else { return }
                if held { break }
                withAnimation(.easeInOut(duration: time)) { angle = to }
                try? await Task.sleep(for: .seconds(time))
            }
            guard turned.blink != nil else { return }
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(.random(in: 2.5...6)))
                guard !Task.isCancelled else { return }
                guard motion.allows(visible: true), !held else { continue }
                blinks = true
                try? await Task.sleep(for: .milliseconds(130))
                blinks = false
            }
        }
    }
}

/// One moment of a turn. Between two views it mixes them; the face moves with the stone.
private struct TurnedGem: View, Animatable {
    let views: GemArt.Turned
    let still: UIImage?
    var angle: Double

    nonisolated var animatableData: Double {
        get { angle }
        set { angle = newValue }
    }

    var body: some View {
        let limit = GemArt.Turned.limit, turn = min(limit, max(-limit, angle))
        if abs(turn) < 0.05, let still {
            Image(uiImage: still).resizable()
        } else {
            Canvas { context, size in
                let all = CGRect(origin: .zero, size: size), unit = size.width / 100
                context.draw(Image(uiImage: views.behind), in: all)
                if views.look.style == .badge {
                    let (scale, middle) = GemArt.badge(views.look)
                    context.translateBy(x: 50 * unit, y: 50 * unit)
                    context.scaleBy(x: scale, y: scale)
                    context.translateBy(x: -50 * unit, y: -middle * unit)
                }
                let place = (turn + limit) / GemArt.Turned.step, low = min(Int(place), views.stones.count - 2), part = place - Double(low)
                context.drawLayer { layer in
                    layer.opacity = 1 - part
                    layer.draw(Image(decorative: views.stones[low], scale: 1), in: all)
                    layer.blendMode = .plusLighter
                    layer.opacity = part
                    layer.draw(Image(decorative: views.stones[low + 1], scale: 1), in: all)
                }
                // The front sits on the stone's table, in front of the line it turns on.
                let radians = turn * .pi / 180, wide = size.width * cos(radians)
                context.draw(Image(uiImage: views.front), in: CGRect(x: (size.width - wide) / 2 + 19 * unit * sin(radians), y: 0, width: wide, height: size.height))
            }
        }
    }
}

extension GemArt {
    /// A gem seen from the side, a little further each time.
    struct Turned: Sendable {
        static let limit = 32.0, step = 4.0
        let look: GemLook
        let behind: UIImage
        let stones: [CGImage]
        let front: UIImage
        /// With its eyes shut; nil for a face without open eyes, and for a symbol.
        let blink: UIImage?
    }

    @concurrent static func turned(_ look: GemLook) async -> Turned? { makeTurned(look) }

    static func makeTurned(_ look: GemLook) -> Turned? {
        guard let colours = GemLook.colours(look.palette), let shape = views(map(look), planes: 4) else { return nil }
        let outside = outside(look).flatMap { views($0, planes: 4) }
        let hats = look.wears.flatMap { views("wear-\($0)", planes: 5) }
        let stones = shape.views.enumerated().compactMap { view, planes -> CGImage? in
            let degrees = Double(view) * Turned.step - Turned.limit
            guard let stone = Self.stone(look, a: colours.a, b: colours.b, planes: planes, outside: outside?.views[view], full: shape.side, half: false, turned: Float(degrees * .pi / 180)) else { return nil }
            guard let hats, let worn = Self.worn(look, planes: hats.views[view], full: hats.side) else { return stone }
            return dressed(stone, look, worn)
        }
        guard stones.count == shape.views.count else { return nil }
        return Turned(look: look, behind: behind(look), stones: stones, front: front(look), blink: look.canBlink ? image(look, side: 512, blinks: true) : nil)
    }

    /// `<name>-turn.heic` has a column for each view and a row for each plane.
    private static func views(_ name: String, planes: Int) -> (side: Int, views: [[UInt8]])? {
        guard let url = Bundle.main.url(forResource: "\(name)-turn", withExtension: "heic"), let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let sheet = CGImageSourceCreateImageAtIndex(source, 0, nil), let space = sheet.colorSpace else { return nil }
        let side = sheet.height / planes, count = sheet.width / side, width = sheet.width
        guard count == Int(Turned.limit * 2 / Turned.step) + 1 else { return nil }
        var grey = [UInt8](repeating: 0, count: width * sheet.height)
        // The same colour space in and out: the numbers stay as they were written.
        guard space.model == .monochrome, let canvas = CGContext(data: &grey, width: width, height: sheet.height, bitsPerComponent: 8, bytesPerRow: width, space: space, bitmapInfo: 0) else { return nil }
        canvas.draw(sheet, in: CGRect(x: 0, y: 0, width: width, height: sheet.height))
        return (side, (0..<count).map { view in
            var all = [UInt8]()
            all.reserveCapacity(side * side * planes)
            for row in 0..<side * planes {
                let start: Int = row * width + view * side
                all += grey[start..<start + side]
            }
            return all
        })
    }
}

/// A sideways drag only, so that a page under it still scrolls.
private struct SidewaysPan: UIGestureRecognizerRepresentable {
    enum Change { case moved(CGFloat), ended }
    let report: (Change) -> Void

    final class Judge: NSObject, UIGestureRecognizerDelegate {
        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return true }
            let speed = pan.velocity(in: pan.view)
            return abs(speed.x) > abs(speed.y)
        }
    }

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge() }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ recognizer: UIPanGestureRecognizer, context: Context) {
        switch recognizer.state {
        case .began, .changed: report(.moved(recognizer.translation(in: recognizer.view).x))
        case .ended, .cancelled, .failed: report(.ended)
        default: break
        }
    }
}
