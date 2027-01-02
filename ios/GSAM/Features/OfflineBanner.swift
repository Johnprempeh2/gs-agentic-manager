import SwiftUI

/// "Offline · updated 10:42" while the screens show saved answers ("GSAM is
/// not answering" when the phone is online and the server is not), with
/// "2 waiting to send" while the outbox holds messages.
struct OfflineBanner: View {
    private var status = OfflineStatus.shared

    var body: some View {
        let waiting = Outbox.shared.waitingCount
        if status.updatedAt != nil || waiting > 0 {
            HStack(spacing: 8) {
                if let updatedAt = status.updatedAt {
                    let what = status.serverIsAway ? "GSAM is not answering" : "Offline"
                    let symbol = status.serverIsAway ? "exclamationmark.icloud" : "wifi.slash"
                    ViewThatFits(in: .horizontal) {
                        Label("\(what) · updated \(ChatTime.clock(updatedAt))", systemImage: symbol)
                        Label(what, systemImage: symbol)
                    }
                        .accessibilityLabel("\(what). Showing what was loaded at \(ChatTime.clock(updatedAt)).")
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
