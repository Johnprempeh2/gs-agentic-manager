import Foundation

/// The server's own notes about a run, in words for a person.
enum RunWords {
    /// The start of a note (server/src/services/heartbeat.ts) and what to say. Nil: housekeeping, not shown.
    /// "$1" and on stand for what the brackets found.
    private static let notes: [(String, String?)] = [
        ("run started$", "Started"),
        ("run succeeded", "Finished"),
        ("run failed", "Stopped because something went wrong"),
        ("run timed[_ ]out", "Ran out of time"),
        ("run (?:cancelled|interrupted)", "Stopped"),
        ("adapter invocation", nil),
        ("prestart ", nil),
        ("run scratch ", nil),
        (#"stopped \d+ leftover process"#, nil),
        ("adopted child was still running", nil),
        ("background job wake skipped", nil),
        ("detached child process reported activity", nil),
        ("missing-comment retry suppressed", nil),
        ("lost in-memory process handle", "Still working in the background"),
        ("run ended without an issue comment; queued", "Ended without a report, so it is asked for one"),
        ("run ended without an issue comment", "Ended without a report"),
        ("hot restart requested", "The server restarts. The work goes on."),
        ("adopted live child process", "Carried on after the server restarted"),
        ("finished from captured output", "Finished while the server restarted"),
        (#"scheduled bounded retry (\d+)/(\d+) for (\S+)"#, "Tries again on $3 (try $1 of $2)"),
        (#"reused existing continuation retry (\d+)/(\d+)"#, "Tries again soon (try $1 of $2)"),
        ("bounded retry exhausted", "Tried enough times. It does not try again by itself."),
        ("scheduled retry was requested to run now", "Tries again now"),
        ("scheduled retry suppressed because the agent", "Does not try again, because the agent cannot start now"),
        ("scheduled retry cancelled because issue was cancelled", "Does not try again, because the task was cancelled"),
        ("scheduled retry cancelled because issue ownership", "Does not try again, because someone else has the task now"),
        ("max-turn continuation suppressed", "Reached its step limit"),
        (#"deferred: .*no retry could be scheduled"#, "Could not start, because its place to work is in use"),
        ("deferred: ", "Waits until its place to work is free"),
        ("queued messages were discarded", "Some waiting messages did not reach it"),
        ("native execution ownership could not be verified", "It is not clear whether the work stopped, so it does not restart by itself"),
        ("provider turn completed without a semantic result", "It did not say how it ended, so it is asked again"),
        ("native session transport interrupted", "Lost the connection, and carries on"),
        ("native result is durable, but", "Finished, but some files could not be saved"),
        ("native result is durable", "Finished. Its files are still being saved."),
        ("run was stopped during workspace setup", "Stopped before it began"),
        ("new conversation session", "Started a new conversation"),
    ]

    /// Nil when there is nothing in it for a person. A note not in the list loses only its code and ids.
    static func note(_ message: String) -> String? {
        for (start, words) in notes {
            guard let match = message.range(of: "(?i)^" + start, options: .regularExpression) else { continue }
            guard let words else { return nil }
            let found = String(message[match]).replacingOccurrences(of: "(?i)^" + start + "$", with: words, options: .regularExpression)
            return RichText.readableTimes(found)
        }
        return sentence(CatchUp.gist(message))
    }

    /// "review_handoff.created" as "Review handoff created".
    static func kind(_ type: String) -> String {
        sentence(type.replacingOccurrences(of: "[._-]+", with: " ", options: .regularExpression)) ?? type
    }

    private static func sentence(_ text: String) -> String? {
        text.isEmpty ? nil : text.prefix(1).uppercased() + text.dropFirst()
    }
}
