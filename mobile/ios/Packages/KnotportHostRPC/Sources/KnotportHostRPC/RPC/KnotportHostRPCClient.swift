import Foundation

/// Typed async RPC client for Knotport Desktop's mobile Bot, Item, Worker, and File control plane.
///
/// Sits on top of `HostTransportSupervisor` and `PendingBotCommandQueue`, providing:
/// - Strongly typed Swift models matching Desktop's mobile RPC allowlist.
/// - Safe error mapping that never leaks internal dotted RPC method names in user-facing descriptions.
/// - Automatic offline command flushing whenever the paired Mac reconnects.
public actor KnotportHostRPCClient {
    public let supervisor: HostTransportSupervisor
    public let offlineQueue: PendingBotCommandQueue

    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    private var autoFlushTask: Task<Void, Never>?
    private var wasConnected = false

    public init(
        supervisor: HostTransportSupervisor,
        offlineQueue: PendingBotCommandQueue = PendingBotCommandQueue()
    ) {
        self.supervisor = supervisor
        self.offlineQueue = offlineQueue
        self.decoder = Self.makeDecoder()
        self.encoder = JSONEncoder()
    }

    /// Starts observing `supervisor.stateStream()` so queued offline messages flush automatically on reconnect.
    public func startAutoFlush() {
        guard autoFlushTask == nil else { return }
        autoFlushTask = Task { [weak self] in
            guard let self else { return }
            let stream = await self.supervisor.stateStream()
            for await snapshot in stream {
                await self.handleTransportSnapshot(snapshot)
            }
        }
    }

    /// Stops the background auto-flush observer.
    public func stopAutoFlush() {
        autoFlushTask?.cancel()
        autoFlushTask = nil
    }

    /// Explicitly flushes any queued offline commands over the currently active connection.
    @discardableResult
    public func flushPendingCommands() async -> PendingCommandFlushReport {
        await offlineQueue.flush { [weak self] command in
            guard let self else {
                throw HostRPCError.cancelled
            }
            try await self.executeQueuedCommand(command)
        }
    }

    // MARK: - Host Snapshot

    /// Fetches paired Mac status, capabilities, provider usage, and auto-failover state.
    public func fetchHostSnapshot() async throws -> HostSnapshot {
        let statusData = try await supervisor.sendRequest(method: "status.get")
        let status = try decode(RawHostStatusReply.self, from: statusData)
        let transportSnapshot = await supervisor.currentSnapshot()

        // Optionally fetch provider usage & failover metadata if the host supports `accounts.list`.
        var providers = status.providers ?? []
        var failover = status.autoFailover
        if providers.isEmpty || failover == nil {
            if let accountsData = try? await supervisor.sendRequest(method: "accounts.list"),
               let accounts = try? decode(RawAccountsListReply.self, from: accountsData)
            {
                if providers.isEmpty, let fetchedProviders = accounts.providers {
                    providers = fetchedProviders
                }
                if failover == nil {
                    failover = accounts.autoFailover
                }
            }
        }

        let resolvedHostId = status.hostDescriptor?.installationId ?? supervisor.hostId
        let resolvedName = status.machineName ?? status.hostMachine?.model ?? "Paired Mac"

        return HostSnapshot(
            hostId: resolvedHostId,
            machineName: resolvedName,
            platform: status.hostPlatform,
            appVersion: status.appVersion,
            protocolVersion: status.protocolVersion,
            capabilities: status.capabilities ?? [],
            providers: providers,
            autoFailover: failover,
            connectionPath: transportSnapshot.path
        )
    }

    // MARK: - Bots & Chat

    /// Lists all bots hosted on the paired Mac.
    public func listBots() async throws -> [BotSummary] {
        let data = try await supervisor.sendRequest(method: "bots.list")
        if let wrapped = try? decode(RawBotsListReply.self, from: data) {
            return wrapped.bots
        }
        return try decode([BotSummary].self, from: data)
    }

    /// Fetches a page of chat history for the given bot.
    public func fetchBotChatHistory(
        botId: String,
        cursor: String? = nil
    ) async throws -> BotChatHistoryPage {
        guard !botId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw HostRPCError.invalidRequest("Bot identifier is required.")
        }
        var params: [String: Any] = ["botId": botId]
        if let cursor, !cursor.isEmpty {
            params["cursor"] = cursor
        }
        let paramsData = try JSONSerialization.data(withJSONObject: params)
        let data = try await supervisor.sendRequest(method: "bots.chats", params: paramsData)
        let raw = try decode(RawBotChatHistoryReply.self, from: data)
        return BotChatHistoryPage(
            botId: raw.botId ?? botId,
            messages: raw.messages ?? [],
            nextCursor: raw.nextCursor,
            hasMore: raw.hasMore ?? (raw.nextCursor != nil)
        )
    }

    /// Sends a message to a bot. When `queueIfOffline` is `true` and the Mac is asleep/offline,
    /// the command is persisted to `offlineQueue` and automatically flushed upon reconnect.
    public func sendBotMessage(
        botId: String,
        text: String,
        attachments: [BotAttachment] = [],
        requestId: String = UUID().uuidString,
        queueIfOffline: Bool = true
    ) async throws -> BotMessageReceipt {
        let trimmedText = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !botId.isEmpty else {
            throw HostRPCError.invalidRequest("Bot identifier is required.")
        }
        guard !trimmedText.isEmpty || !attachments.isEmpty else {
            throw HostRPCError.invalidRequest("Enter a message or attach a file before sending.")
        }

        do {
            let messageId = try await sendBotMessageOverWire(
                botId: botId,
                text: trimmedText,
                attachments: attachments,
                requestId: requestId
            )
            return BotMessageReceipt(requestId: requestId, messageId: messageId, status: .sent)
        } catch let error as HostRPCError {
            if case .hostOffline = error, queueIfOffline {
                let queued = PendingBotCommand(
                    id: requestId,
                    hostId: supervisor.hostId,
                    kind: .sendBotMessage(botId: botId, text: trimmedText, attachments: attachments)
                )
                try await offlineQueue.enqueue(queued)
                return BotMessageReceipt(requestId: requestId, messageId: nil, status: .queuedOffline)
            }
            if error.isDeliveryAmbiguous {
                return BotMessageReceipt(requestId: requestId, messageId: nil, status: .deliveryAmbiguous)
            }
            throw error
        }
    }

    // MARK: - Bot Items & "Needs You" Decisions

    /// Lists open and closed items for a bot, including `Needs you` quick-reply prompts.
    public func listBotItems(botId: String) async throws -> BotItemListPage {
        guard !botId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw HostRPCError.invalidRequest("Bot identifier is required.")
        }
        let paramsData = try JSONSerialization.data(withJSONObject: ["botId": botId])
        let data = try await supervisor.sendRequest(method: "bots.items.owner.list", params: paramsData)
        let raw = try decode(RawBotItemsListReply.self, from: data)
        return BotItemListPage(
            botId: raw.botId ?? botId,
            openItems: raw.openItems ?? raw.items ?? [],
            closedItems: raw.closedItems ?? [],
            closedCursor: raw.closedCursor
        )
    }

    /// Submits an owner's decision on a `Needs you` item via quick-reply option index and/or custom reply text.
    public func submitItemDecision(
        itemId: String,
        optionIndex: Int? = nil,
        customReply: String? = nil,
        questionId: String? = nil,
        requestId: String = UUID().uuidString,
        queueIfOffline: Bool = true
    ) async throws -> ItemDecisionReceipt {
        guard !itemId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw HostRPCError.invalidRequest("Item identifier is required.")
        }
        let trimmedReply = customReply?.trimmingCharacters(in: .whitespacesAndNewlines)
        if optionIndex == nil && (trimmedReply == nil || trimmedReply?.isEmpty == true) {
            throw HostRPCError.invalidRequest("Choose an option or enter a reply before submitting.")
        }
        if let optionIndex, optionIndex < 0 {
            throw HostRPCError.invalidRequest("Selected option is out of range.")
        }

        do {
            let eventId = try await submitItemDecisionOverWire(
                itemId: itemId,
                optionIndex: optionIndex,
                customReply: trimmedReply,
                questionId: questionId,
                requestId: requestId
            )
            return ItemDecisionReceipt(
                requestId: requestId,
                itemId: itemId,
                eventId: eventId,
                status: .sent
            )
        } catch let error as HostRPCError {
            if case .hostOffline = error, queueIfOffline {
                let queued = PendingBotCommand(
                    id: requestId,
                    hostId: supervisor.hostId,
                    kind: .submitItemDecision(
                        itemId: itemId,
                        optionIndex: optionIndex,
                        customReply: trimmedReply,
                        questionId: questionId
                    )
                )
                try await offlineQueue.enqueue(queued)
                return ItemDecisionReceipt(
                    requestId: requestId,
                    itemId: itemId,
                    eventId: nil,
                    status: .queuedOffline
                )
            }
            if error.isDeliveryAmbiguous {
                return ItemDecisionReceipt(
                    requestId: requestId,
                    itemId: itemId,
                    eventId: nil,
                    status: .deliveryAmbiguous
                )
            }
            throw error
        }
    }

    // MARK: - Active Workers & Bot Files

    /// Lists currently active orchestrated workers for Live Activity and the Activity tab.
    public func listActiveWorkers(party: String? = nil) async throws -> [ActiveWorkerSummary] {
        var params: [String: Any] = ["includeRows": true, "currentOnly": true]
        if let party, !party.isEmpty {
            params["party"] = party
        }
        let paramsData = try JSONSerialization.data(withJSONObject: params)
        let data = try await supervisor.sendRequest(
            method: "orchestration.workerDockRead",
            params: paramsData
        )
        if let wrapped = try? decode(RawWorkersReply.self, from: data) {
            return wrapped.workers ?? wrapped.rows ?? []
        }
        return try decode([ActiveWorkerSummary].self, from: data)
    }

    /// Lists files inside a Bot's workspace folder for the iOS `Files` tab.
    public func listBotFiles(botId: String, path: String = "") async throws -> [BotFileEntry] {
        guard !botId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw HostRPCError.invalidRequest("Bot identifier is required.")
        }
        let params: [String: Any] = [
            "worktree": "id:folder:\(botId)",
            "relativePath": path
        ]
        let paramsData = try JSONSerialization.data(withJSONObject: params)
        let data = try await supervisor.sendRequest(method: "files.readDir", params: paramsData)
        if let wrapped = try? decode(RawFilesReply.self, from: data) {
            return wrapped.entries ?? wrapped.files ?? []
        }
        return try decode([BotFileEntry].self, from: data)
    }

    // MARK: - Live Event Stream

    /// Subscribes to real-time host events pushed by the paired Mac.
    public func subscribeEvents() async -> AsyncThrowingStream<HostRPCEvent, Error> {
        let rawStream = await supervisor.subscribe(
            method: "runtime.clientEvents.subscribe",
            unsubscribeMethod: "runtime.clientEvents.unsubscribe",
            params: nil
        )
        let eventDecoder = Self.makeDecoder()
        return AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    for try await chunk in rawStream {
                        let event = Self.parseEventChunk(chunk, decoder: eventDecoder)
                        continuation.yield(event)
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    // MARK: - Private Wire Helpers

    private func handleTransportSnapshot(_ snapshot: HostTransportSnapshot) async {
        let nowConnected = snapshot.isConnected
        if nowConnected && !wasConnected {
            wasConnected = true
            _ = await flushPendingCommands()
        } else if !nowConnected {
            wasConnected = false
        }
    }

    private func executeQueuedCommand(_ command: PendingBotCommand) async throws {
        switch command.kind {
        case .sendBotMessage(let botId, let text, let attachments):
            _ = try await sendBotMessageOverWire(
                botId: botId,
                text: text,
                attachments: attachments,
                requestId: command.id
            )
        case .submitItemDecision(let itemId, let optionIndex, let customReply, let questionId):
            _ = try await submitItemDecisionOverWire(
                itemId: itemId,
                optionIndex: optionIndex,
                customReply: customReply,
                questionId: questionId,
                requestId: command.id
            )
        }
    }

    private func sendBotMessageOverWire(
        botId: String,
        text: String,
        attachments: [BotAttachment],
        requestId: String
    ) async throws -> String? {
        let request = SendBotMessageWireParams(
            botId: botId,
            text: text,
            requestId: requestId,
            attachments: attachments.isEmpty ? nil : attachments
        )
        let paramsData = try encoder.encode(request)
        let data = try await supervisor.sendRequest(method: "agent.send", params: paramsData)
        if let reply = try? decode(RawSendMessageReply.self, from: data) {
            return reply.messageId ?? reply.id
        }
        return nil
    }

    private func submitItemDecisionOverWire(
        itemId: String,
        optionIndex: Int?,
        customReply: String?,
        questionId: String?,
        requestId: String
    ) async throws -> String? {
        let text: String
        if let customReply, !customReply.isEmpty {
            text = customReply
        } else if let optionIndex {
            text = "Option \(optionIndex + 1)"
        } else {
            text = ""
        }
        let request = SubmitItemDecisionWireParams(
            item: itemId,
            text: text,
            optionIndex: optionIndex,
            questionId: questionId,
            requestId: requestId
        )
        let paramsData = try encoder.encode(request)
        let data = try await supervisor.sendRequest(
            method: "bots.items.owner.comment",
            params: paramsData
        )
        if let reply = try? decode(RawItemDecisionReply.self, from: data) {
            return reply.eventId ?? reply.id
        }
        return nil
    }

    private func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        do {
            return try decoder.decode(type, from: data)
        } catch {
            throw HostRPCError.invalidResponse
        }
    }

    private static func makeDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { container in
            let single = try container.singleValueContainer()
            if let ms = try? single.decode(Double.self) {
                // Distinguish epoch milliseconds (> 1e11) from epoch seconds.
                return ms > 100_000_000_000
                    ? Date(timeIntervalSince1970: ms / 1000.0)
                    : Date(timeIntervalSince1970: ms)
            }
            if let iso = try? single.decode(String.self) {
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                if let date = formatter.date(from: iso) {
                    return date
                }
                formatter.formatOptions = [.withInternetDateTime]
                if let date = formatter.date(from: iso) {
                    return date
                }
            }
            throw DecodingError.dataCorruptedError(in: single, debugDescription: "Unsupported date value")
        }
        return decoder
    }

    private static func parseEventChunk(_ data: Data, decoder: JSONDecoder) -> HostRPCEvent {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = object["type"] as? String
        else {
            return .raw(type: "unknown", payload: data)
        }

        switch type {
        case "bot.activity":
            if let botId = object["botId"] as? String {
                return .botActivity(botId: botId, summary: object["summary"] as? String)
            }
        case "bot.item.updated", "item.updated":
            if let itemId = object["itemId"] as? String {
                return .itemUpdated(botId: object["botId"] as? String, itemId: itemId)
            }
        case "worker.updated":
            if let workerObj = object["worker"],
               let workerData = try? JSONSerialization.data(withJSONObject: workerObj),
               let worker = try? decoder.decode(ActiveWorkerSummary.self, from: workerData)
            {
                return .workerUpdated(worker)
            }
        case "bot.message", "chat.message":
            if let msgObj = object["message"],
               let msgData = try? JSONSerialization.data(withJSONObject: msgObj),
               let message = try? decoder.decode(BotChatMessage.self, from: msgData)
            {
                return .chatMessage(message)
            }
        default:
            break
        }
        return .raw(type: type, payload: data)
    }
}

// MARK: - Internal Wire Shapes

private struct RawHostStatusReply: Decodable {
    let protocolVersion: Int?
    let appVersion: String?
    let capabilities: [String]?
    let hostPlatform: String?
    let machineName: String?
    let hostMachine: RawHostMachine?
    let hostDescriptor: RawStatusHostDescriptor?
    let providers: [ProviderUsageSummary]?
    let autoFailover: AutoFailoverState?
}

private struct RawHostMachine: Decodable {
    let kind: String?
    let model: String?
}

private struct RawStatusHostDescriptor: Decodable {
    let installationId: String?
}

private struct RawAccountsListReply: Decodable {
    let providers: [ProviderUsageSummary]?
    let autoFailover: AutoFailoverState?
}

private struct RawBotsListReply: Decodable {
    let bots: [BotSummary]
}

private struct RawBotChatHistoryReply: Decodable {
    let botId: String?
    let messages: [BotChatMessage]?
    let nextCursor: String?
    let hasMore: Bool?
}

private struct RawBotItemsListReply: Decodable {
    let botId: String?
    let openItems: [BotItemSummary]?
    let items: [BotItemSummary]?
    let closedItems: [BotItemSummary]?
    let closedCursor: String?
}

private struct RawWorkersReply: Decodable {
    let workers: [ActiveWorkerSummary]?
    let rows: [ActiveWorkerSummary]?
}

private struct RawFilesReply: Decodable {
    let entries: [BotFileEntry]?
    let files: [BotFileEntry]?
}

private struct RawSendMessageReply: Decodable {
    let messageId: String?
    let id: String?
}

private struct RawItemDecisionReply: Decodable {
    let eventId: String?
    let id: String?
}

private struct SendBotMessageWireParams: Encodable {
    let botId: String
    let text: String
    let requestId: String
    let attachments: [BotAttachment]?
}

private struct SubmitItemDecisionWireParams: Encodable {
    let item: String
    let text: String
    let optionIndex: Int?
    let questionId: String?
    let requestId: String
}
