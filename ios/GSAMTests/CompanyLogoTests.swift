import Foundation
import SwiftUI
import Testing
import UIKit
@testable import GSAM

@MainActor
struct CompanyLogoTests {
    private func logo(_ colour: UInt32, paper: UInt32? = nil, size: CGSize = CGSize(width: 300, height: 90)) -> UIImage {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = paper != nil
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            if let paper {
                UIColor(rgb: paper).setFill()
                context.fill(CGRect(origin: .zero, size: size))
            }
            UIColor(rgb: colour).setFill()
            context.fill(CGRect(x: size.width * 0.2, y: size.height * 0.2, width: size.width * 0.5, height: size.height * 0.5))
        }
    }

    @Test func aLogoStandsOnAGroundThatShowsIt() {
        #expect(LogoPicture.ground(logo(0x12305C)) == .light)
        #expect(LogoPicture.ground(logo(0xC8FF00)) == .dark)
        #expect(LogoPicture.ground(logo(0xFFFFFF)) == .dark)
        #expect(LogoPicture.ground(logo(0xFFFFFF, paper: 0x12305C)) == .own)
    }

    @Test func aLogoIsNeverCroppedOrStretched() {
        for image in [CGSize(width: 1200, height: 100), CGSize(width: 90, height: 90), CGSize(width: 40, height: 400)] {
            let size = LogoPicture.size(image, height: 50, inset: 8)
            #expect(size.width <= 50 * 3.4 - 16 + 0.01 && size.height <= 34.01)
            #expect(abs(size.width / size.height - image.width / image.height) < 0.01)
        }
    }

    @Test func aClearBackgroundStaysClear() throws {
        let png = try #require(logo(0x12305C, size: CGSize(width: 2400, height: 600)).pngData())
        let clear = try #require(ChatUpload.logo(png))
        #expect(clear.contentType == "image/png" && clear.filename == "logo.png")
        let kept = try #require(UIImage(data: clear.data))
        #expect(kept.size.width * kept.scale == 1024 && LogoPicture.ground(kept) == .light)
        let jpeg = try #require(logo(0x12305C, paper: 0xFFFFFF).jpegData(compressionQuality: 0.9))
        let filled = try #require(ChatUpload.logo(jpeg))
        #expect(filled.contentType == "image/jpeg")
        #expect(ChatUpload.logo(Data("no picture".utf8)) == nil)
    }

    @Test func aCompanyBringsItsLogoAndLosesItAgain() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/logo-c1", json: #"{"id":"logo-c1","name":"Fernway","logoUrl":null}"#)
        transport.on("GET /api/companies", json: #"[{"id":"logo-c1","name":"Fernway","issuePrefix":"FER","logoUrl":"/api/assets/l1/content"}]"#)
        let client = GSAMClient(baseURL: URL(string: "https://gsam.example")!, token: "t", transport: transport)
        #expect(try await client.companies().first?.logoUrl == "/api/assets/l1/content")
        #expect(Faces.shared.path("logo-c1") == "/api/assets/l1/content?as=png")
        _ = try await client.companyDetail(id: "logo-c1")
        #expect(Faces.shared.path("logo-c1") == nil)
        transport.on("PATCH /api/companies/logo-c1", json: #"{"id":"logo-c1","name":"Fernway Ltd","logoUrl":null}"#)
        _ = try await client.updateCompany(id: "logo-c1", ["name": .string("Fernway Ltd")])
        #expect(Faces.shared.name("logo-c1") == "Fernway Ltd")
    }

    @Test func aVisitorPutsTheirCompanyOnTheSample() async throws {
        let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }, logo: nil))
        #expect(try await sample.companies().first?.logoUrl == nil)
        let png = try #require(logo(0x12305C).pngData()), upload = try #require(ChatUpload.logo(png))
        try await sample.setCompanyLogo(id: "harbour", upload)
        let path = try #require(try await sample.companyDetail(id: "harbour").logoUrl)
        #expect(try await sample.imageData(path: path) == upload.data)
        #expect(try await sample.updateCompany(id: "harbour", ["name": .string("Fernway"), "logoAssetId": .null]).logoUrl == nil)
        #expect(try await sample.companies().first?.name == "Fernway")
        // The one from the first look is there from the start.
        let worn = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }, logo: upload.data))
        let first = try #require(try await worn.companies().first?.logoUrl)
        #expect(try await worn.imageData(path: first) == upload.data)
    }

    @Test func aNewNameShowsBeforeTheListIsReadAgain() {
        let company = Company(id: "logo-c2", name: "Old name", issuePrefix: "OLD")
        #expect(company.shownName == "Old name")
        Faces.shared.keep([("logo-c2", "New name", nil)])
        #expect(company.shownName == "New name")
    }

    /// The enquiry knows what they called the sample company, and its picture wears their logo.
    @Test func anEnquiryCarriesTheVisitorsOwnCompany() {
        Faces.shared.keep([(SampleCompany.id, "Harbour Studio", nil)])
        #expect(SampleCompany.ownName == nil)
        Faces.shared.keep([(SampleCompany.id, "Fernway", "/api/assets/l1/content")])
        #expect(SampleCompany.ownName == "Fernway")
        #expect(GSAMEnquiry.picture([.crm], company: "Fernway", logo: Faces.shared.path(SampleCompany.id)).logo == "/api/assets/l1/content")
        Faces.shared.keep([(SampleCompany.id, nil, nil)])
        #expect(SampleCompany.ownName == nil)
    }

    /// Both pictures people share, with the customer's own logo and without one.
    @Test func sharedPicturesDrawWithALogo() throws {
        let logo = logo(0xC8FF00)
        let team = TeamPicture(company: "Fernway", members: [.init(id: "a", name: "Mica", picture: "/api/agent-avatars/gem-v1/gs-emerald/refined.brilliant.rest.png")], logo: "/api/assets/l1/content")
        #expect(TeamPictureCard.image(team, images: [TeamPicture.logoKey: logo])?.cgImage?.width == 1170)
        #expect(TeamPictureCard.image(team, images: [:])?.cgImage?.width == 1170)
        let week = WeekRecap.stats(WeekInput(company: "Fernway"), now: .now, calendar: .current)
        for logo in [logo, nil] {
            let renderer = ImageRenderer(content: WeekShareCard(card: .shipped, stats: week, logo: logo))
            renderer.scale = 2
            #expect(renderer.uiImage?.cgImage?.width == 780)
        }
    }
}
