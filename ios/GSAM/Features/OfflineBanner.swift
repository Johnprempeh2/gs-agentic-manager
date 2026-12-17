import SwiftUI

/// "Offline · updated 10:42" while the screens show saved answers.
struct OfflineBanner: View {
    private var status = OfflineStatus.shared

    var body: some View {
        if let updatedAt = status.updatedAt {
            Label("Offline · updated \(ChatTime.clock(updatedAt))", systemImage: "wifi.slash")
                .font(GS.font(.caption, .semibold))
                .foregroundStyle(GS.mutedForeground)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .background(GS.muted.ignoresSafeArea(edges: .top))
                .accessibilityLabel("Offline. Showing what was loaded at \(ChatTime.clock(updatedAt)).")
        }
    }
}
