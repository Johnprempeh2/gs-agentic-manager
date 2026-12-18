import SwiftUI

/// The phone in an agent chat's header. Hidden when the server has no voice
/// calls; greyed, with the reason on tap, when they are turned off.
struct VoiceCallButton: View {
    let session: Session
    let conversation: Conversation
    @State private var status: VoiceCallStatus?
    @State private var showsReason = false
    @State private var calling = false

    private var enabled: Bool { status?.enabled == true }

    var body: some View {
        Button {
            if enabled { calling = true } else { showsReason = true }
        } label: {
            Image(systemName: "phone.fill")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(enabled ? GS.primary : GS.mutedForeground)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        // Laid out from the start so the status check runs; shown once it answers.
        .opacity(status == nil ? 0 : 1)
        .disabled(status == nil || conversation.agentId == nil)
        .accessibilityHidden(status == nil)
        .accessibilityLabel("Call \(conversation.name)")
        .accessibilityHint(enabled ? "Starts a voice call" : (status?.detail ?? "Calls are off"))
        .sensoryFeedback(.warning, trigger: showsReason) { _, new in new }
        .alert("Calls are off", isPresented: $showsReason) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(status?.detail ?? "Voice calls are not available on this GSAM.")
        }
        .fullScreenCover(isPresented: $calling) {
            VoiceCallView(
                engine: VoiceCallEngine(client: session.client, companyId: conversation.company.id, agentId: conversation.agentId ?? ""),
                name: conversation.name,
                avatarPath: conversation.avatarPath
            )
            .environment(\.gsamClient, session.client)
        }
        .task(id: conversation.company.id) {
            status = try? await session.client.voiceCallStatus(companyId: conversation.company.id)
        }
    }
}

/// A call with an agent, full screen like the Phone app: its gem, what it is
/// doing, the last thing heard and said, Mute and End.
struct VoiceCallView: View {
    @State private var engine: VoiceCallEngine
    let name: String
    let avatarPath: String?
    @Environment(\.dismiss) private var dismiss

    init(engine: VoiceCallEngine, name: String, avatarPath: String?) {
        _engine = State(initialValue: engine)
        self.name = name
        self.avatarPath = avatarPath
    }

    // The body is split into parts so the compiler can type-check it in
    // reasonable time (Xcode 26 gave up on it as one expression).
    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(GS.background.ignoresSafeArea())
            .task { await engine.start() }
            // A soft tap when the call connects and when it ends.
            .sensoryFeedback(.impact(flexibility: .soft), trigger: engine.startedAt) { (old: Date?, new: Date?) -> Bool in
                old == nil && new != nil
            }
            .sensoryFeedback(.impact(flexibility: .soft), trigger: engine.phase) { (_: VoiceCallEngine.Phase, new: VoiceCallEngine.Phase) -> Bool in
                new == .ended
            }
            .onChange(of: engine.phase) { (_: VoiceCallEngine.Phase, phase: VoiceCallEngine.Phase) in
                // The agent hung up: show "Call ended" for a moment, then close.
                guard phase == .ended else { return }
                Task {
                    try? await Task.sleep(for: .seconds(1.2))
                    dismiss()
                }
            }
            .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
            .onDisappear(perform: leave)
    }

    private var content: some View {
        VStack(spacing: 18) {
            Spacer(minLength: 24)
            header
            if engine.isLive {
                MicLevelMeter(level: engine.micLevel, muted: engine.muted)
            }
            transcript
            Spacer(minLength: 24)
            controls
        }
    }

    private var header: some View {
        VStack(spacing: 18) {
            Avatar(name: name, imagePath: avatarPath, size: 160, live: engine.phase == .speaking)
                .dynamicTypeSize(.large)
                .accessibilityHidden(true)
            VStack(spacing: 6) {
                Text(name)
                    .font(GS.font(.title, .bold))
                    .foregroundStyle(GS.foreground)
                HStack(spacing: 6) {
                    Text(statusLine)
                    if let startedAt = engine.startedAt, engine.isLive {
                        Text("·")
                        Text(startedAt, style: .timer).monospacedDigit()
                    }
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(engine.phase == .failed ? GS.destructive : GS.mutedForeground)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private var transcript: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !engine.heard.isEmpty {
                line(label: "You", text: engine.heard)
            }
            if !engine.reply.isEmpty {
                line(label: name, text: engine.reply)
            }
            if let error = engine.error, engine.phase != .failed {
                Text(error)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.destructive)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        // Lines of a readable length on iPad.
        .frame(maxWidth: 560)
        .padding(.horizontal, 28)
        .animation(.snappy, value: engine.reply)
    }

    private var controls: some View {
        HStack(spacing: 56) {
            control(
                engine.muted ? "Unmute" : "Mute",
                symbol: engine.muted ? "mic.slash.fill" : "mic.fill",
                fill: engine.muted ? GS.foreground : nil,
                ink: engine.muted ? GS.background : GS.foreground
            ) { engine.toggleMute() }
            .disabled(!engine.isLive)
            control("End", symbol: "phone.down.fill", fill: GS.destructive, ink: .white) {
                Task {
                    await engine.hangUp()
                    dismiss()
                }
            }
        }
        .padding(.bottom, 32)
    }

    private func leave() {
        UIApplication.shared.isIdleTimerDisabled = false
        if engine.isLive { Task { await engine.hangUp() } }
    }

    private var statusLine: String {
        switch engine.phase {
        case .idle, .connecting: "Calling…"
        case .listening, .hearing: "Listening…"
        case .thinking: engine.activity ?? "Thinking"
        case .speaking: "Speaking"
        case .ended: "Call ended"
        case .failed: engine.error ?? "The call stopped"
        }
    }

    private func line(label: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label)
                .font(GS.font(.caption, .semibold))
                .foregroundStyle(GS.mutedForeground)
            Text(text)
                .font(GS.font(.body))
                .foregroundStyle(GS.foreground)
                .lineLimit(4)
        }
        .accessibilityElement(children: .combine)
    }

    private func control(_ title: String, symbol: String, fill: Color?, ink: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.system(size: 26, weight: .semibold))
                    .foregroundStyle(ink)
                    .frame(width: 72, height: 72)
                    .background {
                        if let fill { Circle().fill(fill) } else { Circle().fill(.clear).gsGlass(cornerRadius: 36, interactive: true) }
                    }
                Text(title)
                    .font(GS.font(.footnote, .semibold))
                    .foregroundStyle(GS.foreground)
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
    }
}

/// Five bars that rise with your voice, so you can see the call hears you.
struct MicLevelMeter: View {
    let level: Float
    let muted: Bool

    var body: some View {
        HStack(spacing: 4) {
            ForEach(0 ..< 5, id: \.self) { index in
                let lit = !muted && level > Float(index) / 5 + 0.04
                Capsule()
                    .fill(lit ? GS.primary : GS.muted)
                    .frame(width: 5, height: 8 + CGFloat(index) * 4)
            }
        }
        .frame(height: 26, alignment: .bottom)
        .animation(.easeOut(duration: 0.12), value: level)
        .accessibilityElement()
        .accessibilityLabel(muted ? "Microphone muted" : level > 0.2 ? "Hearing you" : "Listening")
    }
}
