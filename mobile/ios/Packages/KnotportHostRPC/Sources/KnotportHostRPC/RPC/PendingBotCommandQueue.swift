import Foundation

/// An outbound bot command queued while the paired Mac is asleep or unreachable.
public enum PendingBotCommandKind: Codable, Equatable, Sendable {
    case sendBotMessage(botId: String, text: String, attachments: [BotAttachment])
    case submitItemDecision(
        itemId: String,
        optionIndex: Int?,
        customReply: String?,
        questionId: String?
    )
}

/// Persisted entry inside `PendingBotCommandQueue`.
public struct PendingBotCommand: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let hostId: String
    public let kind: PendingBotCommandKind
    public let createdAt: Date
    public var attempts: Int
    public var lastError: String?

    public init(
        id: String = UUID().uuidString,
        hostId: String,
        kind: PendingBotCommandKind,
        createdAt: Date = Date(),
        attempts: Int = 0,
        lastError: String? = nil
    ) {
        self.id = id
        self.hostId = hostId
        self.kind = kind
        self.createdAt = createdAt
        self.attempts = attempts
        self.lastError = lastError
    }
}

/// Outcome summary of a `PendingBotCommandQueue.flush` pass.
public struct PendingCommandFlushReport: Equatable, Sendable {
    public let flushedIds: [String]
    public let droppedIds: [String]
    public let ambiguousIds: [String]
    public let remainingCount: Int

    public init(
        flushedIds: [String] = [],
        droppedIds: [String] = [],
        ambiguousIds: [String] = [],
        remainingCount: Int = 0
    ) {
        self.flushedIds = flushedIds
        self.droppedIds = droppedIds
        self.ambiguousIds = ambiguousIds
        self.remainingCount = remainingCount
    }
}

/// Persistence backend for `PendingBotCommandQueue`.
public protocol PendingBotCommandStore: Sendable {
    func loadCommands() async throws -> [PendingBotCommand]
    func saveCommands(_ commands: [PendingBotCommand]) async throws
}

/// In-memory queue store for tests and SwiftUI previews.
public actor InMemoryPendingBotCommandStore: PendingBotCommandStore {
    private var commands: [PendingBotCommand]

    public init(initial: [PendingBotCommand] = []) {
        self.commands = initial
    }

    public func loadCommands() async throws -> [PendingBotCommand] {
        commands
    }

    public func saveCommands(_ commands: [PendingBotCommand]) async throws {
        self.commands = commands
    }
}

/// File-backed JSON store so offline bot messages survive iOS app suspension and relaunch.
public actor FilePendingBotCommandStore: PendingBotCommandStore {
    private let fileURL: URL
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public func loadCommands() async throws -> [PendingBotCommand] {
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return []
        }
        let data = try Data(contentsOf: fileURL)
        return try decoder.decode([PendingBotCommand].self, from: data)
    }

    public func saveCommands(_ commands: [PendingBotCommand]) async throws {
        let directory = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let data = try encoder.encode(commands)
        try data.write(to: fileURL, options: .atomic)
    }
}

/// FIFO offline command queue that buffers bot messages and item decisions while the Mac is asleep
/// and flushes them in order once the host reconnects.
public actor PendingBotCommandQueue {
    private let store: any PendingBotCommandStore
    private var commands: [PendingBotCommand] = []
    private var loaded = false
    private var isFlushing = false

    public init(store: any PendingBotCommandStore = InMemoryPendingBotCommandStore()) {
        self.store = store
    }

    public func pendingCommands() async -> [PendingBotCommand] {
        await ensureLoaded()
        return commands
    }

    public func count() async -> Int {
        await ensureLoaded()
        return commands.count
    }

    @discardableResult
    public func enqueue(_ command: PendingBotCommand) async throws -> Bool {
        await ensureLoaded()
        guard !commands.contains(where: { $0.id == command.id }) else {
            return false
        }
        commands.append(command)
        try await store.saveCommands(commands)
        return true
    }

    public func remove(id: String) async throws {
        await ensureLoaded()
        commands.removeAll { $0.id == id }
        try await store.saveCommands(commands)
    }

    public func clear() async throws {
        await ensureLoaded()
        commands.removeAll()
        try await store.saveCommands(commands)
    }

    /// Flushes queued commands in FIFO order.
    /// - Removes each command immediately after `executor` succeeds.
    /// - Halts on offline/transient failures so later messages stay in order.
    /// - Removes permanently refused or delivery-ambiguous commands so they do not duplicate on reconnect.
    public func flush(
        using executor: @Sendable (PendingBotCommand) async throws -> Void
    ) async -> PendingCommandFlushReport {
        await ensureLoaded()
        guard !isFlushing, !commands.isEmpty else {
            return PendingCommandFlushReport(remainingCount: commands.count)
        }
        isFlushing = true
        defer { isFlushing = false }

        var flushedIds: [String] = []
        var droppedIds: [String] = []
        var ambiguousIds: [String] = []

        while let next = commands.first {
            do {
                try await executor(next)
                commands.removeAll { $0.id == next.id }
                flushedIds.append(next.id)
                try? await store.saveCommands(commands)
            } catch let error as HostRPCError {
                if error.isDeliveryAmbiguous {
                    // Do not blindly auto-retry after wire write; remove and report ambiguity.
                    commands.removeAll { $0.id == next.id }
                    ambiguousIds.append(next.id)
                    try? await store.saveCommands(commands)
                } else if error.isOfflineOrTransient {
                    if let index = commands.firstIndex(where: { $0.id == next.id }) {
                        commands[index].attempts += 1
                        commands[index].lastError = error.errorDescription
                    }
                    try? await store.saveCommands(commands)
                    break
                } else {
                    // Permanent refusal (e.g. not_found, invalid_params, unauthorized).
                    commands.removeAll { $0.id == next.id }
                    droppedIds.append(next.id)
                    try? await store.saveCommands(commands)
                }
            } catch {
                if let index = commands.firstIndex(where: { $0.id == next.id }) {
                    commands[index].attempts += 1
                    commands[index].lastError = error.localizedDescription
                }
                try? await store.saveCommands(commands)
                break
            }
        }

        return PendingCommandFlushReport(
            flushedIds: flushedIds,
            droppedIds: droppedIds,
            ambiguousIds: ambiguousIds,
            remainingCount: commands.count
        )
    }

    private func ensureLoaded() async {
        guard !loaded else { return }
        loaded = true
        if let stored = try? await store.loadCommands() {
            commands = stored
        }
    }
}
