import Foundation

/// A tool an agent uses, in plain words: "Running a command", then "Ran a command".
/// The wording is the website's (ui/src/components/task-chat/tool-taxonomy.ts).
struct ToolWords: Equatable {
    let doing: String
    let did: String

    init(_ name: String) {
        // "mcp__gmail__search_threads" or "mcp.gmail.search_threads": the connected app, then what it did there.
        let parts = name.hasPrefix("mcp__") ? name.dropFirst(5).components(separatedBy: "__")
            : name.hasPrefix("mcp.") ? name.dropFirst(4).components(separatedBy: ".") : []
        let app = parts.count > 1 ? Self.app(parts[0]) : nil
        var words = Self.words(parts.count > 1 ? parts.dropFirst().joined(separator: "_") : name)
        if words.count > 1, words[0] == "paperclip" { words.removeFirst() }
        let place = app.map { " in \($0)" } ?? ""
        if app == nil, let (doing, did) = Self.known[words.joined(separator: " ")] {
            (self.doing, self.did) = (doing, did)
        } else if words.count > 1, let (doing, did) = Self.verbs[words[0]] {
            let what = words.dropFirst().joined(separator: " ")
            (self.doing, self.did) = ("\(doing) \(what)\(place)", "\(did) \(what)\(place)")
        } else {
            let what = words.isEmpty ? "a tool" : words.joined(separator: " ")
            (self.doing, self.did) = ("Using \(what)\(place)", "Used \(what)\(place)")
        }
    }

    /// GSAM's own tools need no name of an app, and some connections are only called by an id.
    private static func app(_ name: String) -> String? {
        let words = words(name)
        guard !words.isEmpty, !["paperclip", "gsam"].contains(words[0]), !name.contains(where: \.isNumber) else { return nil }
        return words.map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
    }

    /// "WebFetch", "web_fetch" and "web-fetch" are all "web fetch".
    private static func words(_ name: String) -> [String] {
        name.replacing(/([a-z0-9])([A-Z])/) { "\($0.1) \($0.2)" }
            .split { !$0.isLetter && !$0.isNumber }.map { $0.lowercased() }
    }

    private static let known: [String: (String, String)] = {
        let command = ("Running a command", "Ran a command")
        let read = ("Reading a file", "Read a file"), write = ("Writing a file", "Wrote a file"), edit = ("Editing a file", "Edited a file")
        let files = ("Searching files", "Searched files"), web = ("Searching the web", "Searched the web"), page = ("Reading a web page", "Read a web page")
        let plan = ("Updating its plan", "Updated its plan"), helper = ("Starting a helper", "Started a helper"), asking = ("Asking a question", "Asked a question")
        return [
            "bash": command, "shell": command, "terminal": command, "command": command, "execute": command, "run": command,
            "exec command": command, "command execution": command, "local shell": command, "run shell command": command,
            "read": read, "read file": read, "write": write, "write file": write, "create file": write,
            "edit": edit, "multi edit": edit, "file change": edit, "apply patch": edit, "str replace": edit, "edit file": edit, "notebook edit": edit,
            "glob": files, "grep": files, "search files": files, "ls": ("Looking in a folder", "Looked in a folder"),
            "web search": web, "google web search": web, "web fetch": page,
            "research": ("Doing research", "Did research"),
            "todo write": plan, "update plan": plan, "todo list": plan,
            "agent": helper, "task": helper, "spawn agent": helper,
            "skill": ("Loading a skill", "Loaded a skill"), "tool search": ("Looking for a tool", "Looked for a tool"),
            "ask user question": asking, "request human input": asking,
            "view image": ("Viewing an image", "Viewed an image"), "image generation": ("Making an image", "Made an image"),
            "finish": ("Finishing", "Finished"), "finish task": ("Finishing", "Finished"), "block task": ("Reporting a blocker", "Reported a blocker"),
        ]
    }()

    private static let verbs: [String: (String, String)] = {
        let reading = ("Reading", "Read"), searching = ("Searching", "Searched"), updating = ("Updating", "Updated"), deleting = ("Deleting", "Deleted")
        return [
            "read": reading, "get": reading, "fetch": reading, "view": reading, "load": reading,
            "list": ("Listing", "Listed"), "search": searching, "find": searching, "query": searching,
            "create": ("Creating", "Created"), "add": ("Adding", "Added"), "write": ("Writing", "Wrote"),
            "update": updating, "edit": updating, "set": updating, "delete": deleting, "remove": deleting,
            "send": ("Sending", "Sent"), "post": ("Posting", "Posted"), "upload": ("Uploading", "Uploaded"), "download": ("Downloading", "Downloaded"),
            "move": ("Moving", "Moved"), "run": ("Running", "Ran"), "start": ("Starting", "Started"), "stop": ("Stopping", "Stopped"),
            "open": ("Opening", "Opened"), "close": ("Closing", "Closed"), "check": ("Checking", "Checked"), "request": ("Requesting", "Requested"),
        ]
    }()
}
