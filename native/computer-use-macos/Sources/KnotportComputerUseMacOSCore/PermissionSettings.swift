import Foundation

public enum PermissionKind: CaseIterable {
    case accessibility
    case screenshots

    public func openSettings(using open: (URL) -> Bool) -> Bool {
        let pane = self == .accessibility ? "Privacy_Accessibility" : "Privacy_ScreenCapture"
        let link = "x-apple.systempreferences:com.apple.preference.security?\(pane)"
        guard let url = URL(string: link) else { return false }
        return open(url)
    }
}

public struct PermissionSettingsWindow {
    public static let bundleIDs = ["com.apple.systempreferences", "com.apple.SystemSettings"]
    private var hasSeenWindow = false
    private var hiddenSince: TimeInterval?

    public init() {}

    public static func processIDs(forBundleID lookup: (String) -> [pid_t]) -> Set<pid_t> {
        Set(bundleIDs.flatMap(lookup))
    }

    /// A missing window (nil) after detection means Settings closed. Only targeted
    /// launches lack a setup window of their own to dismiss while Settings is hidden.
    public mutating func shouldTerminate(
        visible: Bool?, targeted: Bool, now: TimeInterval = ProcessInfo.processInfo.systemUptime
    ) -> Bool {
        if visible != nil {
            hasSeenWindow = true
        } else if hasSeenWindow {
            return true
        }
        guard targeted, visible != true else {
            hiddenSince = nil
            return false
        }
        guard let hiddenSince else {
            self.hiddenSince = now
            return false
        }
        return now - hiddenSince >= 15
    }
}
