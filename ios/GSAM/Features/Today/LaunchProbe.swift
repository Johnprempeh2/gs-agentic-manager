#if DEBUG
import Foundation
import os

/// Debug-only launch timing and body counts. The launch log reads
/// `Today shown <seconds>` (seconds since the process started), for
/// `log show --predicate 'subsystem == "com.greatstone.gsam" AND category == "launch"'`.
/// The counts let a test see that Home's body settles instead of looping.
@MainActor
enum LaunchProbe {
    static let log = Logger(subsystem: "com.greatstone.gsam", category: "launch")
    private(set) static var homeBodies = 0
    private(set) static var todayBodies = 0
    private static var todayShown = false

    static func homeBody() { homeBodies += 1 }
    static func todayBody() { todayBodies += 1 }

    static func todayAppeared() {
        guard !todayShown else { return }
        todayShown = true
        log.notice("Today shown \(sinceProcessStart(), format: .fixed(precision: 3), privacy: .public)")
    }

    /// Seconds since the kernel started this process.
    nonisolated static func sinceProcessStart() -> Double {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return -1 }
        let start = info.kp_proc.p_un.__p_starttime
        return Date().timeIntervalSince1970 - (Double(start.tv_sec) + Double(start.tv_usec) / 1_000_000)
    }
}
#endif
