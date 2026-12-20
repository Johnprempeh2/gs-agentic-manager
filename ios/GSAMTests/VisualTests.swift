import Foundation
import Testing
@testable import GSAM

@Suite struct VisualTests {
    @MainActor @Test func disabledPrimaryButtonIsMutedNotFaded() {
        // APP-15: disabled swaps to muted tokens instead of fading the lime to 0.4.
        let on = GSPrimaryButtonStyle.colors(enabled: true)
        let off = GSPrimaryButtonStyle.colors(enabled: false)
        #expect(on.fill == GS.primary && on.text == GS.primaryForeground)
        #expect(off.fill == GS.muted && off.text == GS.mutedForeground)
        #expect(off.fill != on.fill && off.text != on.text)
    }

    @Test func avatarTintIsStableAndSpread() {
        // Pinned: a change would recolour every client on everyone's phone.
        #expect(AvatarTint.index(for: "Harbour Business School") == AvatarTint.index(for: "harbour business school"))
        #expect(AvatarTint.index(for: "Harbour Business School") == 0)
        #expect(AvatarTint.index(for: "Meridian") == 4)
        let names = ["Harbour Business School", "Meridian", "Lumen Events", "Northwind Logistics", "Ashford Capital", "Sarah Okafor", "Daniel Mensah", "John"]
        let used = Set(names.map(AvatarTint.index(for:)))
        #expect(used.count >= 4)
        #expect(used.allSatisfy { AvatarTint.palette.indices.contains($0) })
        #expect(AvatarTint.palette.indices.contains(AvatarTint.index(for: "")))
    }

    @Test func deliverableSymbolFollowsFileType() throws {
        func deliverable(_ fields: String) throws -> WSDeliverable {
            try GSAMClient.decoder.decode(WSDeliverable.self, from: Data(#"{"id":"w1","title":"T","kind":"report",\#(fields)}"#.utf8))
        }
        #expect(try deliverable(#""contentType":"application/pdf""#).fileSymbol == "doc.richtext")
        #expect(try deliverable(#""originalFilename":"spend.xlsx""#).fileSymbol == "tablecells")
        #expect(try deliverable(#""originalFilename":"deck.pptx""#).fileSymbol == "rectangle.on.rectangle")
        #expect(try deliverable(#""contentType":"video/mp4""#).fileSymbol == "film")
        #expect(try deliverable(#""url":"https://example.com""#).fileSymbol == "link")
        #expect(try deliverable(#""openPath":"/api/x""#).fileSymbol == "doc.text")

        let picture = try deliverable(#""openPath":"/api/x","contentType":"image/webp""#)
        #expect(picture.isImage)
        #expect(try deliverable(#""openPath":"/api/x","originalFilename":"a.HEIC""#).isImage)
        #expect(try !deliverable(#""openPath":"/api/x","contentType":"application/pdf""#).isImage)
        #expect(picture.localFile.lastPathComponent == "T.webp")
    }
}
