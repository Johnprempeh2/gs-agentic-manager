import SwiftUI

/// Over every screen of the sample company: says what it is, and the two ways on.
struct SampleBar: View {
    let leave: () -> Void
    @Bindable private var guide = SampleGuide.shared
    @AppStorage(GSAMEnquiry.askedKey) private var askedAt = 0.0

    var body: some View {
        HStack(spacing: GS.Space.s) {
            // The two ways on keep their words at any text size; the label gets shorter first.
            ViewThatFits(in: .horizontal) {
                if Faces.shared.path(SampleCompany.id) != nil {
                    marked("Sample company")
                    marked("Sample")
                }
                Label("Sample company", systemImage: "eye")
                Label("Sample", systemImage: "eye")
                Text("Sample")
            }
            .foregroundStyle(GS.mutedForeground)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Sample company")
            Spacer(minLength: 0)
            Button("Ask for your own") { guide.asksForOwn = true }.foregroundStyle(GS.primary).fixedSize()
            Button("Leave", action: leave).foregroundStyle(GS.foreground).fixedSize()
        }
        .font(GS.font(.footnote, .semibold))
        .lineLimit(1)
        .buttonStyle(.gsTap(inset: GS.Space.s))
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .padding(.horizontal, GS.Space.margin)
        .padding(.vertical, 6)
        .background(GS.muted.ignoresSafeArea(edges: .top))
        .sheet(isPresented: $guide.asksForOwn) { NewToGSAMView(asked: askedAt > 0) }
    }

    /// With the visitor's own logo.
    private func marked(_ words: String) -> some View {
        HStack(spacing: GS.Space.s) {
            CompanyLogo(id: SampleCompany.id, name: words, height: 24)
            Text(words)
        }
    }
}
