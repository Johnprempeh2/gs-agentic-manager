import Foundation
import Testing
import UIKit
@testable import GSAM

/// An agent's look, read from its picture's address and drawn on the phone.
@MainActor
struct GemLookTests {
    @Test func aPictureAddressSaysWhichGem() {
        let old = GemLook(path: "/api/agent-avatars/gem-v1/gs-lime/refined.heart.rest.png?size=96&scale=2")
        #expect(old == GemLook(palette: "gs-lime", style: .refined, shape: .heart))
        let new = GemLook(path: "/api/agent-avatars/gem-v2/gs-tide/glass.stack.microscope.working.png")
        #expect(new == GemLook(palette: "gs-tide", style: .glass, shape: .stack, front: .symbol("microscope")))
        // The server's own drawing is used for anything else.
        for path in ["/api/agent-avatars/gem-v1/gs-lime/flat.heart.rest.png", "/api/agent-avatars/gem-v1/new-colour/refined.heart.rest.png",
                     "/api/agent-avatars/gem-v3/gs-lime/refined.heart.rest.png", "/api/agent-avatars/a1.png", "/api/assets/a1/content", ""] {
            #expect(GemLook(path: path) == nil, "\(path)")
        }
    }

    @Test func aLookOlderServersKnowIsSavedTheirWay() {
        let known = GemLook(palette: "gs-void", style: .obsidian, shape: .oval)
        #expect(known.saved == .object(["schemaVersion": .number(1), "characterVersion": .string("gem-v1"), "paletteId": .string("gs-void"), "gemStyle": .string("obsidian"), "gemCut": .string("oval")]))
        #expect(GemLook(path: known.path) == known)
        let newer = GemLook(palette: "gs-void", shape: .crystal, front: .plain)
        #expect(newer.saved == .object(["schemaVersion": .number(1), "characterVersion": .string("gem-v2"), "paletteId": .string("gs-void"), "gemStyle": .string("refined"), "gemCut": .string("crystal"), "mark": .string("none")]))
        #expect(GemLook(path: newer.path) == newer)
    }

    @Test func whatAGemWearsIsReadAndSaved() {
        let plain = GemLook(palette: "gs-tide", shape: .round), look = GemLook(palette: "gs-tide", shape: .round, wears: .crown)
        #expect(look.path == "/api/agent-avatars/gem-v2/gs-tide/refined.round.face.crown.rest.png" && look.isNew && look.summary.hasSuffix(", crown"))
        #expect(look.saved == .object(["schemaVersion": .number(1), "characterVersion": .string("gem-v2"), "paletteId": .string("gs-tide"), "gemStyle": .string("refined"), "gemCut": .string("round"), "mark": .string("face"), "wears": .string("crown")]))
        #expect(plain.path.contains("/gem-v1/") && plain.wears == nil)
        for wears in GemLook.Wear.allCases {
            let look = GemLook(palette: "gs-tide", style: .opal, shape: .cat, front: .symbol("mail"), wears: wears)
            #expect(GemLook(path: look.path) == look, "\(wears)")
        }
        for wrong in ["gem-v2/gs-tide/refined.round.face.teapot.rest.png", "gem-v1/gs-tide/refined.round.crown.rest.png", "gem-v2/gs-tide/refined.round.face.crown.crown.rest.png"] {
            #expect(GemLook(path: "/api/agent-avatars/" + wrong) == nil, "\(wrong)")
        }
        #expect((0..<60).allSatisfy { _ in GemLook.random(newer: false, not: plain).wears == nil && GemLook.random(newer: true, not: nil).wears == nil })
        #expect(Set((0..<300).map { _ in GemLook.random(newer: true, not: plain).wears }).count == GemLook.Wear.allCases.count + 1)
    }

    /// It is on the picture, inside it, and turns with the stone.
    @Test func everythingToWearDrawsAndTurns() throws {
        func pixels(_ image: CGImage) -> [UInt8] {
            var all = [UInt8](repeating: 0, count: image.width * image.height * 4)
            CGContext(data: &all, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?
                .draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
            return all
        }
        var seen: Set<[UInt8]> = []
        for (index, wears) in GemLook.Wear.allCases.enumerated() {
            for shape in GemLook.Shape.allCases {
                let drawn = pixels(try #require(GemArt.image(GemLook(palette: "gs-lime", shape: shape, wears: wears), side: 96)?.cgImage, "\(wears) \(shape)"))
                #expect((0..<96).allSatisfy { drawn[$0 * 96 * 4 + 3] == 0 && drawn[($0 * 96 + 95) * 4 + 3] == 0 }, "\(wears) \(shape) touches the side")
                if shape == .round { seen.insert(drawn) }
            }
            let look = GemLook(palette: "gs-lime", shape: GemLook.Shape.allCases[index * 2], wears: wears), turned = try #require(GemArt.makeTurned(look), "\(wears)")
            #expect(turned.stones.count == 17 && pixels(turned.stones[0]) != pixels(turned.stones[16]), "\(wears)")
            #expect(pixels(turned.stones[8]) != pixels(try #require(GemArt.makeTurned(GemLook(palette: "gs-lime", shape: look.shape))).stones[8]), "\(wears)")
        }
        #expect(seen.count == GemLook.Wear.allCases.count)
    }

    @Test func aSurpriseIsSomethingTheServerKnows() {
        let old = GemLook(palette: "gs-lime")
        for _ in 0..<60 {
            let look = GemLook.random(newer: false, not: old)
            #expect(look != old && GemLook.Shape.first.contains(look.shape) && GemLook.Style.first.contains(look.style))
            #expect(GemLook.random(newer: true, not: nil).style == .refined)
        }
        let surprises = (0..<300).map { _ in GemLook.random(newer: true, not: old) }
        #expect(Set(surprises.map(\.style)).count > GemLook.Style.first.count && Set(surprises.map(\.front)).count > 12)
        #expect(GemLook.random(newer: false, not: old).front == old.front)
        let marked = GemLook(palette: "gs-lime", front: .symbol("brain"))
        #expect(GemLook.random(newer: true, not: marked).front == marked.front)
    }

    @Test func anOlderServersRefusalIsExplained() {
        let refused = GSAMError.server(status: 400, message: "Validation error")
        #expect(LookSheet.reason(refused, for: GemLook(palette: "gs-lime", style: .opal)).contains("does not know this look yet"))
        #expect(LookSheet.reason(refused, for: GemLook(palette: "gs-lime", front: .face(.visor))).contains("does not know this look yet"))
        #expect(LookSheet.reason(refused, for: GemLook(palette: "gs-lime")) == settingsReason(refused))
        #expect(LookSheet.reason(refused, for: nil) == settingsReason(refused))
        #expect(LookSheet.reason(GSAMError.forbidden, for: GemLook(palette: "gs-lime", style: .opal)) == settingsReason(GSAMError.forbidden))
    }

    @Test func everyShapeTurns() throws {
        for shape in GemLook.Shape.allCases {
            let turned = try #require(GemArt.makeTurned(GemLook(palette: "gs-lime", shape: shape)), "\(shape)")
            #expect(turned.stones.count == 17 && turned.stones.allSatisfy { $0.width == 320 && $0.height == 320 }, "\(shape)")
            // Seen from the front it is the stone people know: the middle has the same colour.
            let still = try #require(GemArt.image(GemLook(palette: "gs-lime", shape: shape, front: .plain), side: 512)?.cgImage)
            let (a, b) = (Self.middle(still), Self.middle(turned.stones[8]))
            #expect(zip(a, b).allSatisfy { abs(Int($0) - Int($1)) < 14 }, "\(shape) \(a) \(b)")
            #expect(Bundle.main.url(forResource: "\(shape)-solid-turn", withExtension: "heic") != nil, "\(shape)")
        }
        for style in [GemLook.Style.metal, .marble, .agate, .glass, .candy] {
            let look = GemLook(palette: "gs-lime", style: style, shape: .cloud, front: .plain)
            let still = try #require(GemArt.image(look, side: 512)?.cgImage), turned = try #require(GemArt.makeTurned(look))
            #expect(zip(Self.middle(still), Self.middle(turned.stones[8])).allSatisfy { abs(Int($0) - Int($1)) < 14 }, "\(style)")
        }
    }

    /// Glass shows what is behind it, and hides more of it behind the face, so that the eyes are easy to see. No other stone does.
    @Test func onlyGlassShowsWhatIsBehindIt() throws {
        for style in GemLook.Style.allCases where style != .badge {
            let stone = try #require(GemArt.image(GemLook(palette: "gs-tide", style: style, shape: .round, front: .plain), side: 512)?.cgImage)
            let hides = Self.middle(stone)[3]
            #expect(style == .glass ? (150..<235).contains(hides) : hides > 250, "\(style) \(hides)")
        }
    }

    /// The colour of the middle of a picture.
    private static func middle(_ image: CGImage) -> [UInt8] {
        var pixel = [UInt8](repeating: 0, count: 4)
        let canvas = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        let part = CGFloat(image.width) * 0.3
        if let centre = image.cropping(to: CGRect(x: part, y: part, width: part * 4 / 3, height: part * 4 / 3)) { canvas?.draw(centre, in: CGRect(x: 0, y: 0, width: 1, height: 1)) }
        return pixel
    }

    @Test func everyShapeStyleAndSymbolDraws() {
        for shape in GemLook.Shape.allCases {
            #expect(GemArt.image(GemLook(palette: "gs-lime", shape: shape), side: 96)?.size.width == 96, "\(shape)")
            #expect(GemArt.image(GemLook(palette: "gs-lime", style: .metal, shape: shape), side: 96)?.size.width == 96, "\(shape)") // it has maps of its own
        }
        for style in GemLook.Style.allCases { #expect(GemArt.image(GemLook(palette: "deep-tide", style: style), side: 96) != nil, "\(style)") }
        // Each style is its own stone; marble and opal are pale ones, and so is agate in the middle. A galaxy and obsidian are dark.
        let middles = GemLook.Style.allCases.filter { ![.playful, .badge].contains($0) }.compactMap { style in
            GemArt.image(GemLook(palette: "gs-emerald", style: style, front: .plain), side: 512)?.cgImage.map { (style, Self.middle($0)) }
        }
        #expect(middles.count == 9 && Set(middles.map(\.1)).count == 9, "\(middles)")
        for (style, colour) in middles where [.marble, .opal, .agate].contains(style) { #expect(colour.prefix(3).allSatisfy { $0 > 110 }, "\(style) \(colour)") }
        for (style, colour) in middles where style.glows { #expect(colour.prefix(3).allSatisfy { $0 < 110 }, "\(colour)") }
        for face in GemLook.Face.allCases {
            #expect(GemArt.image(GemLook(palette: "gs-tide", front: .face(face)), side: 96) != nil, "\(face)")
            #expect(GemLook.Front(mark: face.rawValue) == .face(face))
        }
        // A blink changes every face with open eyes, and no other.
        for face in GemLook.Face.allCases {
            let look = GemLook(palette: "gs-tide", front: .face(face))
            #expect((GemArt.image(look, side: 96)?.pngData() != GemArt.image(look, side: 96, blinks: true)?.pngData()) == look.canBlink, "\(face)")
        }
        #expect(!GemLook(palette: "gs-tide", front: .symbol("brain")).canBlink && !GemLook(palette: "gs-tide", front: .plain).canBlink)
        for symbol in GemLook.symbols { #expect(UIImage(named: "GemSymbols/\(symbol)") != nil, "\(symbol)") }
        #expect(Set(GemLook.palettes.map(\.id)).count == 25 && GemLook.symbols.count == 41)
    }

    /// Only a face can sleep, and the look it was given is kept for the picker and for shared pictures.
    @Test func aPausedAgentSleeps() {
        func agent(_ status: String, _ url: String) -> Agent { Agent(id: "a", name: "A", title: nil, role: nil, status: status, reportsTo: nil, avatarUrl: url) }
        func shown(_ agent: Agent) -> GemLook? { agent.avatarPath.flatMap(GemLook.init(path:)) }
        let smiling = GemLook(palette: "gs-lime", shape: .heart), mail = GemLook(palette: "gs-lime", shape: .heart, front: .symbol("mail"))
        #expect(shown(agent("idle", smiling.path)) == smiling)
        #expect(shown(agent("paused", smiling.path)) == GemLook(palette: "gs-lime", shape: .heart, front: .face(.sleepy)))
        #expect(shown(agent("error", smiling.path)) == GemLook(palette: "gs-lime", shape: .heart, front: .face(.worried)))
        // At work the plain smile concentrates; a face someone chose stays.
        #expect(shown(agent("running", smiling.path)) == GemLook(palette: "gs-lime", shape: .heart, front: .face(.focused)))
        let winking = GemLook(palette: "gs-lime", front: .face(.wink))
        #expect(shown(agent("running", winking.path)) == winking)
        #expect(shown(agent("error", winking.path))?.front == .face(.worried))
        // Watching a run: glad when it is done, worried when it failed, as usual when someone stopped it.
        func after(_ run: String, _ look: GemLook) -> GemLook? { agent("idle", look.path).picture(run).flatMap(GemLook.init(path:)) }
        #expect(after("succeeded", smiling)?.front == .face(.grin) && after("succeeded", winking) == winking)
        #expect(after("failed", winking)?.front == .face(.worried) && after("timed_out", smiling)?.front == .face(.worried))
        #expect(after("cancelled", smiling) == smiling && after("queued", smiling) == smiling)
        #expect(!GemLook.Face.picks.contains(.worried) && !GemLook.surprises.contains(.worried))
        #expect(agent("paused", smiling.path).awakePath.flatMap(GemLook.init(path:)) == smiling)
        #expect(shown(agent("paused", mail.path)) == mail)
        #expect(agent("paused", "/api/assets/1/content").avatarPath?.hasPrefix("/api/assets/1/content") == true)
    }

    /// Two looks must not share a picture, and the same look is drawn once.
    @Test func eachLookIsKeptOnce() async {
        let cache = AvatarCache(), heart = GemLook(palette: "gs-lime", shape: .heart), oval = GemLook(palette: "gs-lime", shape: .oval)
        #expect(cache.drawn(heart, pixels: 90) == nil)
        let first = await cache.draw(heart, pixels: 90)
        #expect(first != nil && cache.drawn(heart, pixels: 60) === first && cache.drawn(heart, pixels: 300) == nil)
        #expect(await cache.draw(oval, pixels: 90) !== first)
    }

    @Test func aNewLookShowsInTheSampleCompany() async throws {
        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let before = try await client.agents(companyId: "harbour")
        #expect(before.allSatisfy { $0.avatarPath.flatMap(GemLook.init(path:)) != nil })
        let look = GemLook(palette: "gs-paper", style: .glass, shape: .pebble, front: .symbol("mail"), wears: .hardhat)
        try await client.updateAgent(id: "iris", ["appearance": look.saved])
        client.agentsStore.clear()
        let iris = try await client.agents(companyId: "harbour").first { $0.id == "iris" }
        #expect(iris?.avatarPath.flatMap(GemLook.init(path:)) == look)
    }

    /// A person's gem is a photo everywhere, so nothing of it may be see-through.
    @Test func aPersonsGemIsAWholePicture() throws {
        for look in [GemLook(palette: "gs-void", style: .obsidian, shape: .star), GemLook(palette: "gs-paper", style: .badge)] {
            let picture = try #require(GemArt.portrait(look)?.cgImage)
            #expect(picture.width == 512 && picture.height == 512)
            for corner in [CGPoint(x: 0, y: 0), CGPoint(x: 511, y: 511)] {
                var pixel = [UInt8](repeating: 0, count: 4)
                let canvas = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
                canvas?.draw(try #require(picture.cropping(to: CGRect(origin: corner, size: CGSize(width: 1, height: 1)))), in: CGRect(x: 0, y: 0, width: 1, height: 1))
                #expect(pixel[3] == 255 && pixel[1] > 150, "\(look) \(pixel)")
            }
        }
    }

    /// The sample keeps the photo like a server does, and still knows the gem under it.
    @Test func aPhotoGoesOverTheGemAndTheGemComesBack() async throws {
        let gem = GemLook(palette: "gs-tide", style: .glass, shape: .heart), crowned = GemLook(palette: "gs-tide", style: .glass, shape: .heart, wears: .crown)
        #expect(gem.saved(photo: "p1") == .object(["schemaVersion": .number(1), "characterVersion": .string("gem-v2"), "paletteId": .string("gs-tide"), "gemStyle": .string("glass"), "gemCut": .string("heart"), "mark": .string("face"), "photo": .string("p1")]))

        let wide = UIGraphicsImageRenderer(size: CGSize(width: 300, height: 100)).image { context in
            UIColor.red.setFill(); context.fill(CGRect(x: 0, y: 0, width: 300, height: 100))
        }
        let square = try #require(wide.pngData().flatMap { LookSheet.square($0) })
        #expect(square.size == CGSize(width: 512, height: 512) && square.scale == 1)
        #expect(LookSheet.square(Data("words".utf8)) == nil)

        let client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))
        let photo = try await client.keepPhoto(square, companyId: "harbour")
        try await client.updateAgent(id: "iris", ["appearance": gem.saved(photo: photo)])
        let iris = try await client.agents(companyId: "harbour").first { $0.id == "iris" }
        let path = try #require(iris?.avatarPath)
        #expect(path.hasPrefix("/api/assets/\(photo)/content")) // the size asked for follows
        #expect(await AvatarCache().image(path: path, client: client)?.size.width == 512)
        #expect(try await client.gem(agentId: "iris", companyId: "harbour") == gem)
        try await client.updateAgent(id: "iris", ["appearance": crowned.saved(photo: photo)])
        #expect(try await client.gem(agentId: "iris", companyId: "harbour") == crowned)
    }
}
