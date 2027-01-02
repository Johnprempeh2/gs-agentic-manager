import LocalAuthentication
import Observation
import SwiftUI

/// What the iPhone said when asked whether its owner is holding it.
enum DeviceAuthResult: Sendable {
    case approved
    /// John backed out: nothing happens, nothing is said.
    case cancelled
    case failed
    /// No passcode on this iPhone, so there is nothing to ask with.
    case unavailable
}

/// Face ID, Touch ID or the passcode. Tests hand in a fake.
protocol DeviceAuthenticator: Sendable {
    func authenticate(reason: String) async -> DeviceAuthResult
}

struct SystemAuthenticator: DeviceAuthenticator {
    /// System prompts on screen now. The app lock keeps its cover down while
    /// one shows, so a Face ID sheet never flashes the cover.
    @MainActor static var showing = 0
    /// Every LAContext the app makes, counted, so tests can prove demo mode makes none.
    nonisolated(unsafe) static var contextsMade = 0

    static func makeContext() -> LAContext {
        contextsMade += 1
        return LAContext()
    }

    func authenticate(reason: String) async -> DeviceAuthResult {
        await MainActor.run { Self.showing += 1 }
        let result = await evaluate(reason: reason)
        await MainActor.run { Self.showing -= 1 }
        return result
    }

    private func evaluate(reason: String) async -> DeviceAuthResult {
        let context = Self.makeContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else { return .unavailable }
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) ? .approved : .failed
        } catch let error as LAError {
            switch error.code {
            case .userCancel, .systemCancel, .appCancel, .userFallback: return .cancelled
            default: return .failed
            }
        } catch {
            return .failed
        }
    }
}

/// The one way a decision is taken on the phone: high and critical yeses ask
/// for Face ID (or the passcode) first, and "are you sure" only on an iPhone
/// with no passcode. Everything else runs at once.
@MainActor
@Observable
final class DecisionGate {
    struct Confirming: Identifiable {
        let decision: CompanyDecision
        let action: DecisionCardAction
        let run: @MainActor () -> Void
        var id: String { decision.id + action.id }
    }

    /// The "are you sure" fallback, waiting for an answer.
    var confirming: Confirming?
    /// Authentication failed (not cancelled): a short note.
    var notApproved = false
    @ObservationIgnored let authenticator: any DeviceAuthenticator

    init(authenticator: any DeviceAuthenticator = SystemAuthenticator()) {
        self.authenticator = authenticator
    }

    /// Runs `run` now, or once the iPhone's owner says yes. Returns the
    /// asking, so tests can wait for it.
    @discardableResult
    func ask(_ action: DecisionCardAction, on decision: CompanyDecision, run: @escaping @MainActor () -> Void) -> Task<Void, Never>? {
        guard decision.card.needsConfirmation(action) else {
            run()
            return nil
        }
        let reason = "Approve \"\(decision.card.title)\""
        return Task {
            switch await authenticator.authenticate(reason: reason) {
            case .approved: run()
            case .cancelled: break
            case .failed: notApproved = true
            case .unavailable: confirming = Confirming(decision: decision, action: action, run: run)
            }
        }
    }
}

extension View {
    /// The gate's "are you sure" fallback and its "Not approved" note.
    func decisionGate(_ gate: DecisionGate) -> some View {
        modifier(DecisionGateDialogs(gate: gate))
    }
}

private struct DecisionGateDialogs: ViewModifier {
    @Bindable var gate: DecisionGate

    func body(content: Content) -> some View {
        content
            .confirmationDialog(
                gate.confirming.map { "\($0.action.label): \($0.decision.card.title)?" } ?? "",
                isPresented: Binding(get: { gate.confirming != nil }, set: { if !$0 { gate.confirming = nil } }),
                titleVisibility: .visible,
                presenting: gate.confirming
            ) { pending in
                Button(pending.action.label) { pending.run() }
                Button("Cancel", role: .cancel) {}
            } message: { pending in
                Text([pending.decision.card.ask, pending.action.description].compactMap { $0 }.joined(separator: "\n\n"))
            }
            .sensoryFeedback(.warning, trigger: gate.notApproved) { _, new in new }
            .alert("Not approved", isPresented: $gate.notApproved) {
                Button("OK", role: .cancel) {}
            }
    }
}
