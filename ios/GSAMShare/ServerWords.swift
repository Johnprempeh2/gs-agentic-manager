import Foundation

/// What a fault from the server says to a person. Sentences the server wrote for people stay as they are;
/// names of parts of the code ("Issue not found", "Pipeline case version conflict", "decision_already_resolved") do not.
enum ServerWords {
    /// What stands in front of a server that is down or starting answers for it.
    static let away: Set<Int> = [502, 503, 504]
    static let unreadable = "The app could not read GSAM's answer. Check for an app update, then try again."

    static func say(_ message: String?, status: Int) -> String {
        let said = (message ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = said.lowercased()
        func has(_ parts: String...) -> Bool { parts.contains { lower.contains($0) } }

        if said.isEmpty { return fallback(status) }
        if has("route not found") { return "Your GSAM does not have this yet. It needs an update first." }
        if let missing = missing(said) { return missing }
        if has("rate limit exceeded", "too many requests", "too many concurrent") { return "That was too much at once. Wait a minute, then try again." }
        if has("unresolved blocker") { return "This task waits for other tasks that are not done yet." }
        if has("issues require an assignee") { return "A task in progress needs someone to do it. Choose who first." }
        if has("version conflict", "stale", "lease is held", "ownership conflict", "changed since", "changed in another session", "no longer pending") { return changed }
        if has("internal server error", "validation error") || isForProgrammers(said) { return fallback(status) }
        var text = said
        for (pattern, words) in swaps { text = text.replacingOccurrences(of: pattern, with: words, options: .regularExpression) }
        return "GSAM said: \(text)"
    }

    private static let changed = "This changed while you had it open. Open it again to see how it is now, then try again."
    private static let gone = "It may have been deleted, or your login cannot see it."

    /// The number is for whoever helps; the sentence has to do without it.
    private static func fallback(_ status: Int) -> String {
        switch status {
        case _ where away.contains(status): "GSAM is not answering. It may be starting again after an update. Try again in a minute."
        case 500...: "Something went wrong in GSAM. Try again in a minute. (Error \(status))"
        case 404: "This was not found. \(gone)"
        case 409: changed
        case 400, 422: "GSAM did not accept this. If you typed something, check it, then try again. (Error \(status))"
        default: "GSAM could not do this. Try again. (Error \(status))"
        }
    }

    /// "Pipeline case not found" → "This deal was not found. …"
    private static func missing(_ said: String) -> String? {
        guard let end = said.range(of: #" not found\.?$"#, options: .regularExpression) else { return nil }
        let words = said[..<end.lowerBound].lowercased().split(separator: " ")
        // A longer one is a sentence of its own, or names something: it stays.
        guard let last = words.last, words.count <= 4, words.allSatisfy({ $0.allSatisfy { $0.isLetter || $0 == "-" } }), last != "was" else { return nil }
        let noun = ["issue": "task", "case": "deal", "organisation": "client"][last] ?? String(last)
        return nouns.contains(noun) ? "This \(noun) was not found. \(gone)" : "This was not found. \(gone)"
    }

    private static let nouns: Set<String> = [
        "task", "deal", "client", "agent", "company", "project", "goal", "chat", "message", "comment", "document", "deliverable", "file", "image",
        "member", "invite", "contact", "routine", "pipeline", "stage", "approval", "decision", "skill", "plugin", "app", "connection", "mailbox",
        "secret", "key", "label", "link", "team", "run", "session", "subscription", "folder",
    ]

    /// A bare code, or a sentence with a name from the code in it ("limit must be a positive integer", "assigneeAgentId must be …").
    /// A file's name ("plan_final.pdf") and a setting's name in capitals are not.
    private static func isForProgrammers(_ said: String) -> Bool {
        if !said.contains(" ") { return said.contains("_") }
        return said.range(of: #"\b[a-z]{2,}[A-Z][a-z]|(?<![\w."'“/-])[a-z]+(?:_[a-z]+)+(?![\w."'”/-])|\bUUID\b|\bISO\b|\b(?:positive|non-negative|single) integer\b|\bJSON\b"#,
                          options: .regularExpression) != nil
    }

    /// The website's old names for what the app calls a task and a deal.
    private static let swaps = [
        (#"^Issue\b"#, "Task"), (#"\b([Tt]his|closed|parent|source) issue\b"#, "$1 task"),
        (#"^Pipeline case\b"#, "Deal"), (#"\b[Pp]ipeline case\b"#, "deal"), (#"\bheartbeat run\b"#, "run"), (#"\bboard users?\b"#, "people"),
    ]
}
