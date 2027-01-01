import SwiftUI

/// "Get started" on Today, for a brand-new company: four steps that tick
/// themselves off from the server. Dismiss hides it for the company.
struct FirstRunCard: View {
    let model: FirstRunModel
    /// Runs a step's action (the screen owns links, sheets and alerts).
    let perform: (FirstRunAction) -> Void
    @State private var dressing: Agent?
    @Environment(\.gsamClient) private var client
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            if model.phase == .allDone {
                setUp
            } else {
                progress
                VStack(spacing: 0) {
                    ForEach(FirstRunStep.allCases) { step in
                        if step == .lead, model.isDone(.lead), let lead = model.facts?.lead { leadRow(lead) } else { row(step) }
                        if step != FirstRunStep.allCases.last, !model.isDone(step) { Divider().overlay(GS.border).padding(.leading, 52) }
                    }
                }
            }
        }
        .padding(16)
        .gsClearCard(cornerRadius: 20, stroke: GS.primary.opacity(0.35))
        .animation(reduceMotion ? nil : .snappy, value: model.doneCount)
        .animation(reduceMotion ? nil : .snappy, value: model.phase)
        .sheet(item: $dressing) { lead in
            if let client, let company = model.company {
                LookSheet(agentId: lead.id, companyId: company.id, name: lead.name, picture: lead.avatarUrl, client: client) {}
            }
        }
        .alert("Could not start", isPresented: Binding(get: { model.startError != nil }, set: { if !$0 { model.startError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.startError ?? "")
        }
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 10) {
            GreatstoneMark(height: 22)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
                Text(model.phase == .allDone ? "You're set up" : "Get started")
                    .font(GS.font(.title3, .bold))
                    .foregroundStyle(GS.foreground)
                    .accessibilityAddTraits(.isHeader)
                if let name = model.company?.name {
                    Text(model.phase == .allDone ? name : "Set up \(name) in four steps.")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
            Spacer(minLength: 4)
            Menu {
                Button("Dismiss", systemImage: "xmark") { withAnimation(reduceMotion ? nil : .default) { model.dismiss() } }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .gsIconButton()
                    .contentShape(Rectangle())
            }
            .padding(.top, -10)
            .padding(.trailing, -10)
            .accessibilityLabel("More for Get started")
            .accessibilityInputLabels(["More", "More for Get started"])
        }
    }

    private var progress: some View {
        HStack(spacing: 10) {
            ProjectProgressBar(fraction: Double(model.doneCount) / Double(FirstRunStep.allCases.count))
                .frame(height: 6)
            Text("\(model.doneCount) of \(FirstRunStep.allCases.count)")
                .font(GS.font(.footnote, .semibold))
                .monospacedDigit()
                .foregroundStyle(GS.mutedForeground)
                .contentTransition(.numericText())
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(model.doneCount) of \(FirstRunStep.allCases.count) steps done")
    }

    /// The lead is there: meet it, and choose how it looks.
    private func leadRow(_ lead: Agent) -> some View {
        Button { dressing = lead } label: {
            HStack(spacing: 12) {
                Avatar(name: lead.name, imagePath: lead.avatarPath, size: 40)
                    .overlay(alignment: .bottomTrailing) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 15, weight: .bold))
                            .foregroundStyle(GS.primaryForeground, GS.primary)
                    }
                    .dynamicTypeSize(.large)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("\(lead.name) leads your team")
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.foreground)
                    Text("Choose how \(lead.name) looks")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 4)
                Image(systemName: "paintbrush.pointed")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(GS.primary)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityValue("Done")
    }

    private func row(_ step: FirstRunStep) -> some View {
        let done = model.isDone(step)
        let agents = model.facts?.liveAgents ?? 0
        let lead = model.facts?.lead
        let starting = step == .project && model.isStarting
        return Button { if !done, !starting { perform(step.action(liveAgents: agents, hasLead: lead != nil)) } } label: {
            HStack(spacing: 12) {
                ZStack {
                    Circle().fill(done ? GS.primary : GS.limeWash)
                    Image(systemName: done ? "checkmark" : step.symbol)
                        .font(.system(size: done ? 12 : 17, weight: .semibold))
                        .foregroundStyle(done ? GS.primaryForeground : GS.primary)
                        .contentTransition(.symbolEffect(.replace))
                }
                .frame(width: done ? 26 : 40, height: done ? 26 : 40)
                .frame(width: 40)
                .dynamicTypeSize(.large)
                .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(step.title(liveAgents: agents))
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(done ? GS.mutedForeground : GS.foreground)
                        .strikethrough(done, color: GS.mutedForeground)
                    if !done {
                        Text(step.detail(liveAgents: agents, lead: lead?.name))
                            .font(GS.font(.footnote))
                            .foregroundStyle(GS.mutedForeground)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 4)
                if starting {
                    ProgressView()
                } else if !done {
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                }
            }
            .padding(.vertical, done ? 4 : 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Not disabled: a done step stays full colour; it just does nothing.
        .allowsHitTesting(!done)
        .accessibilityElement(children: .combine)
        .accessibilityValue(done ? "Done" : "Not done")
        // A done step does nothing: not announced as a button.
        .accessibilityRemoveTraits(done ? .isButton : [])
        .accessibilityHint(done ? "" : "Opens it")
    }

    private var setUp: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                if let lead = model.facts?.lead {
                    Avatar(name: lead.name, imagePath: lead.avatarPath, size: 56, turns: true)
                } else {
                    Image(systemName: "checkmark.seal.fill")
                        .font(.title2)
                        .foregroundStyle(GS.primary)
                        .accessibilityHidden(true)
                }
                Text("Your agents have what they need. When they want a yes or an answer, it shows on Today and on your Desk.")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            Button { perform(.quickStarts) } label: { Text("Give them their first job").frame(maxWidth: .infinity) }
                .buttonStyle(GSPrimaryButtonStyle())
            Button { perform(.invite) } label: {
                Text("Invite a colleague").font(GS.font(.subheadline, .bold)).foregroundStyle(GS.primary)
                    .frame(maxWidth: .infinity, minHeight: GS.Size.control).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
        }
    }
}

/// Asks for alerts while the phone has not been asked: on Today, and in a
/// chat right after an answer, when the agent goes off to work.
struct AlertsPrompt: View {
    var title = "Know when you're needed"
    var message = "Approve from the alert, without opening the app."
    let onAsked: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let text = VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.foreground)
            Text(message)
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
        }
        let icon = Image(systemName: "bell.badge.fill")
            .font(.title3)
            .foregroundStyle(GS.primary)
            .symbolEffect(.wiggle, options: .nonRepeating)
            .accessibilityHidden(true)
        let button = Button {
            Task {
                _ = await DecisionAlerts.requestPermission()
                await RemotePush.start()
                withAnimation { onAsked() }
                await DecisionAlerts.check()
            }
        } label: {
            Text("Turn on").padding(.horizontal, 16).frame(minHeight: 44)
        }
        .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
        return Group {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) { icon; text }
                    button
                }
            } else {
                HStack(spacing: 12) {
                    icon
                    text
                    Spacer(minLength: 4)
                    button
                }
            }
        }
        .padding(14)
        .gsClearCard(cornerRadius: 20)
        .transition(.opacity.combined(with: .scale(scale: 0.95)))
    }
}
