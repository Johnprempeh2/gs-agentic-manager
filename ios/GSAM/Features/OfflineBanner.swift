import SwiftUI

/// "Offline · updated 10:42" while the screens show saved answers, with
/// "2 waiting to send" while the outbox holds messages.
struct OfflineBanner: View {
    private var status = OfflineStatus.shared

    var body: some View {
        let waiting = Outbox.shared.waitingCount
        if status.updatedAt != nil || waiting > 0 {
            HStack(spacing: 8) {
                if let updatedAt = status.updatedAt {
                    Label("Offline · updated \(ChatTime.clock(updatedAt))", systemImage: "wifi.slash")
                        .accessibilityLabel("Offline. Showing what was loaded at \(ChatTime.clock(updatedAt)).")
                }
                if waiting > 0 { OutboxBadge(count: waiting) }
            }
            .font(GS.font(.caption, .semibold))
            .foregroundStyle(GS.mutedForeground)
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .frame(maxWidth: .infinity)
            .background(GS.muted.ignoresSafeArea(edges: .top))
            .accessibilityElement(children: .combine)
        }
    }
}
