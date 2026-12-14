import Foundation

struct CloudSyncBatch: Hashable, Sendable {
    let cursor: String
    let lastStreamSequence: Int64
    let hasMore: Bool
    let events: [WireSyncEventSnapshot]
    var isFullReload: Bool = false

    func markingFullReload() -> CloudSyncBatch {
        var copy = self
        copy.isFullReload = true
        return copy
    }
}

struct CloudSyncLoopState: Sendable {
    var nextCursor: String
    var lastStreamSequence: Int64 = 0
    var hasUnpersistedChanges: Bool = false
    var refillsOpenHistory: Bool = false
}

enum CloudSyncReloadPolicy {
    static let bootstrapRequiredCodes: Set<String> = [
        "SYNC_CURSOR_EXPIRED",
        "CHAT_SYNC_INVARIANT_VIOLATION",
    ]

    static func requiresFullReload(_ error: Error) -> Bool {
        guard let error = error as? CloudAPIError else { return false }
        return error.bootstrapRequired || bootstrapRequiredCodes.contains(error.code)
    }
}
