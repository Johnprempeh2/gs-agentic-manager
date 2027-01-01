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

    @Test func everyShapeStyleAndSymbolDraws() {
        for shape in GemLook.Shape.allCases { #expect(GemArt.image(GemLook(palette: "gs-lime", shape: shape), side: 96)?.size.width == 96, "\(shape)") }
        for style in GemLook.Style.allCases { #expect(GemArt.image(GemLook(palette: "deep-tide", style: style), side: 96) != nil, "\(style)") }
        for face in GemLook.Face.allCases {
            #expect(GemArt.image(GemLook(palette: "gs-tide", front: .face(face)), side: 96) != nil, "\(face)")
            #expect(GemLook.Front(mark: face.rawValue) == .face(face))
        }
        for symbol in GemLook.symbols { #expect(UIImage(named: "GemSymbols/\(symbol)") != nil, "\(symbol)") }
        #expect(Set(GemLook.palettes.map(\.id)).count == 25 && GemLook.symbols.count == 41)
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
        let look = GemLook(palette: "gs-paper", style: .glass, shape: .pebble, front: .symbol("mail"))
        try await client.updateAgent(id: "iris", ["appearance": look.saved])
        client.agentsStore.clear()
        let iris = try await client.agents(companyId: "harbour").first { $0.id == "iris" }
        #expect(iris?.avatarPath.flatMap(GemLook.init(path:)) == look)
    }
}
