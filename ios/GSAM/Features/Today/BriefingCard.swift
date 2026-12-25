import SwiftUI

/// "Play your briefing" at the top of Today: the lead's face with a soft
/// audio ring while it reads, the time, a progress bar, and the sentence
/// being read as a caption.
struct BriefingCard: View {
    let session: Session
    let agents: AgentsModel
    /// One row (play, "Your briefing · about a minute") until it plays; Today's way.
    var compact = false
    private let player = BriefingPlayer.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize

    /// The lead before the briefing loads, from Today's agents.
    private var lead: Agent? {
        if let lead = player.lead { return lead }
        guard case let .loaded(rows) = agents.state else { return nil }
        return rows.first(where: \.isLead)?.agent
    }

    var body: some View {
        Group {
            if compact, !player.isActive { row } else { card }
        }
        .task {
            #if DEBUG
            if DemoMode.playsBriefing { DemoMode.playsBriefing = false; player.start(client: session.client) }
            #endif
        }
    }

    /// The briefing as one line: the play button and what it is.
    private var row: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 12) {
                playButton
                Text(player.phase == .preparing ? "Getting your briefing ready…" : "Your briefing · about a minute")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityLabel(player.phase == .preparing ? "Getting your briefing ready" : "Your briefing, about a minute")
                Spacer(minLength: 0)
            }
            if case let .failed(message) = player.phase {
                Text(message)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.destructive)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .gsClearCard(cornerRadius: 20)
    }

    private var card: some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: player.phase != .playing)) { context in
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    // At the largest sizes the words need the face's room.
                    if !typeSize.isAccessibilitySize { face(at: context.date) }
                    VStack(alignment: .leading, spacing: 3) {
                        Text((player.isActive ? player.title : BriefingPlayer.briefingTitle).uppercased())
                            .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                            .font(GS.font(.caption2, .bold))
                            .kerning(1.1)
                            .foregroundStyle(GS.mutedForeground)
                        Text(title)
                            .font(GS.font(.headline, .bold))
                            .foregroundStyle(GS.foreground)
                            .lineLimit(typeSize.isAccessibilitySize ? 4 : 2)
                        Text(subtitle)
                            .font(GS.font(.footnote, .medium))
                            .monospacedDigit()
                            .foregroundStyle(GS.mutedForeground)
                            .contentTransition(.numericText())
                            // The clock goes in the value: a label that changes every second is noise.
                            .accessibilityLabel(subtitleLabel)
                            .accessibilityValue(player.isActive ? Spoken.clock(player.elapsed) : "")
                    }
                    Spacer(minLength: 4)
                    playButton
                }
                if player.isActive {
                    HStack(spacing: 10) {
                        Button { player.skipBack() } label: {
                            Image(systemName: "gobackward.15")
                                .font(.system(size: 17, weight: .semibold))
                                .foregroundStyle(GS.foreground)
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Back 15 seconds")
                        ProgressBar(value: player.progress)
                            .accessibilityHidden(true)
                        Text(VoiceNoteRow.clock(max(0, player.duration - player.elapsed)))
                            .font(GS.font(size: 13, .semibold, relativeTo: .caption))
                            .monospacedDigit()
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityLabel("Time left")
                            .accessibilityValue(Spoken.clock(max(0, player.duration - player.elapsed)))
                    }
                    if let caption = player.caption {
                        Text(caption)
                            .font(GS.font(.title3, .semibold))
                            .foregroundStyle(GS.foreground)
                            .fixedSize(horizontal: false, vertical: true)
                            .id(caption)
                            .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 6)), removal: .opacity))
                            .animation(reduceMotion ? nil : .easeOut(duration: 0.35), value: caption)
                            .accessibilityLabel("Now reading: \(caption)")
                    }
                } else if case let .failed(message) = player.phase {
                    Text(message)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.destructive)
                }
            }
        }
        .padding(16)
        .gsClearCard(cornerRadius: 22, tint: player.isActive ? GS.primary.opacity(0.08) : nil)
        .animation(.snappy, value: player.isActive)
    }

    private var title: String {
        let name = lead?.name
        switch player.phase {
        case .preparing: return "Getting your briefing ready…"
        case .playing, .paused: return name ?? "Your briefing"
        default: return "Play your briefing"
        }
    }

    /// The player also reads Intelligence and agents' answers.
    private var reading: String { player.title == BriefingPlayer.briefingTitle ? "Reading your day" : "Reading" }

    private var subtitle: String {
        switch player.phase {
        case .playing: return "\(reading) · \(VoiceNoteRow.clock(player.elapsed))"
        case .paused: return "Paused · \(VoiceNoteRow.clock(player.elapsed))"
        default: break
        }
        if let name = lead?.name { return "About a minute, read by \(name)" }
        return "Your day in about a minute"
    }

    private var subtitleLabel: String {
        switch player.phase {
        case .playing: reading
        case .paused: "Paused"
        default: subtitle
        }
    }

    private var playButton: some View {
        Button { player.toggle(client: session.client) } label: {
            ZStack {
                Circle().fill(GS.primary)
                if player.phase == .preparing {
                    ProgressView().tint(GS.primaryForeground)
                } else {
                    Image(systemName: player.phase == .playing ? "pause.fill" : "play.fill")
                        .font(.system(size: 18, weight: .bold))
                        .foregroundStyle(GS.primaryForeground)
                        .contentTransition(.symbolEffect(.replace))
                }
            }
            .frame(width: 48, height: 48)
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .disabled(player.phase == .preparing)
        .accessibilityLabel(player.phase == .playing ? "Pause your briefing" : "Play your briefing")
    }

    /// The lead's gem with rings that breathe outwards while it speaks.
    private func face(at date: Date) -> some View {
        let size: CGFloat = 52
        let playing = player.phase == .playing
        let time = date.timeIntervalSinceReferenceDate
        return ZStack {
            if player.isActive {
                ForEach(0 ..< 3, id: \.self) { ring in
                    let phase = reduceMotion || !playing ? 0.35 : (time / 2.2 + Double(ring) / 3).truncatingRemainder(dividingBy: 1)
                    Circle()
                        .stroke(GS.primary.opacity(0.55 * (1 - phase)), lineWidth: 2)
                        .frame(width: size, height: size)
                        .scaleEffect(1 + phase * 0.55)
                        .opacity(reduceMotion && ring > 0 ? 0 : 1)
                }
            }
            if let lead {
                Avatar(name: lead.name, imagePath: lead.avatarPath, size: size)
            } else {
                Avatar(name: "?", symbol: "waveform", size: size)
            }
        }
        .frame(width: size + 18, height: size + 18)
        .accessibilityHidden(true)
    }
}

struct ProgressBar: View {
    let value: Double

    var body: some View {
        GeometryReader { geometry in
            ZStack(alignment: .leading) {
                Capsule().fill(GS.foreground.opacity(0.12))
                Capsule().fill(GS.primary).frame(width: max(4, geometry.size.width * value))
            }
        }
        .frame(height: 4)
    }
}
