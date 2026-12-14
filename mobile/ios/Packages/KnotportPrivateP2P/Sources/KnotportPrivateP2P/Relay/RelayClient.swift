import CryptoKit
import Foundation

/// Automatic reconnect backoff configuration for `RelayClient`.
public struct RelayReconnectPolicy: Sendable, Equatable {
    public let enabled: Bool
    public let initialDelay: Duration
    public let maxDelay: Duration
    public let multiplier: Double
    public let maxAttempts: Int?

    public init(
        enabled: Bool = true,
        initialDelay: Duration = .milliseconds(500),
        maxDelay: Duration = .seconds(30),
        multiplier: Double = 2.0,
        maxAttempts: Int? = nil
    ) {
        self.enabled = enabled
        self.initialDelay = initialDelay
        self.maxDelay = maxDelay
        self.multiplier = max(1.0, multiplier)
        self.maxAttempts = maxAttempts
    }

    public static let disabled = RelayReconnectPolicy(enabled: false)

    /// Deterministic exponential backoff delay for 1-based reconnect attempt `attempt`.
    public func delay(forAttempt attempt: Int) -> Duration {
        let clampedAttempt = max(1, attempt)
        let initialSeconds = Self.seconds(from: initialDelay)
        let maxSeconds = Self.seconds(from: maxDelay)
        let factor = pow(multiplier, Double(clampedAttempt - 1))
        let scaled = min(maxSeconds, initialSeconds * factor)
        return .nanoseconds(Int64((scaled * 1_000_000_000).rounded()))
    }

    private static func seconds(from duration: Duration) -> Double {
        let components = duration.components
        return Double(components.seconds) + Double(components.attoseconds) / 1e18
    }
}

/// Configuration for `RelayClient`.
public struct RelayClientConfiguration: Sendable, Equatable {
    public let relayURL: URL
    public let authTimeout: Duration
    public let keepaliveInterval: Duration?
    public let sendConfirmationTimeout: Duration
    public let peerCheckTimeout: Duration
    public let maxFrameBytes: Int
    public let reconnectPolicy: RelayReconnectPolicy

    public init(
        relayURL: URL,
        authTimeout: Duration = .seconds(10),
        keepaliveInterval: Duration? = .seconds(25),
        sendConfirmationTimeout: Duration = .seconds(5),
        peerCheckTimeout: Duration = .milliseconds(1500),
        maxFrameBytes: Int = RelayWireFrame.defaultMaxFrameBytes,
        reconnectPolicy: RelayReconnectPolicy = RelayReconnectPolicy()
    ) {
        self.relayURL = relayURL
        self.authTimeout = authTimeout
        self.keepaliveInterval = keepaliveInterval
        self.sendConfirmationTimeout = sendConfirmationTimeout
        self.peerCheckTimeout = peerCheckTimeout
        self.maxFrameBytes = maxFrameBytes
        self.reconnectPolicy = reconnectPolicy
    }
}

/// Connection lifecycle state of `RelayClient`.
public enum RelayConnectionState: Sendable, Equatable {
    case disconnected
    case connecting
    case authenticated(route: RelayRoute, maxFileTransferBytes: UInt64)
    case reconnecting(attempt: Int)
}

/// Explicit control error frames emitted by `knotport-relay`.
public enum RelayControlErrorEvent: Sendable, Equatable {
    case peerOffline(toRouteID: String)
    case relaySizeLimitExceeded(transferID: String, limitBytes: UInt64)
    case rateLimited(retryAfterMs: UInt64)
    case peerBackpressure(toRouteID: String)
    case invalidFrame(reason: String)
}

/// Asynchronous events streamed by `RelayClient`.
public enum RelayClientEvent: Sendable, Equatable {
    case connected(route: RelayRoute, maxFileTransferBytes: UInt64)
    case disconnected(reason: String?)
    case incomingRelayMessage(from: RelayRoute, to: RelayRoute, payload: Data)
    case incomingRelayFileChunk(from: RelayRoute, to: RelayRoute, transferID: Data, payload: Data)
    case incomingRelayControl(from: RelayRoute, to: RelayRoute, payload: Data)
    case peerStatus(toRouteID: String, online: Bool)
    case controlError(RelayControlErrorEvent)
}

/// Synchronous delivery outcome for a relayed frame when confirmation is awaited.
public enum RelayDeliveryResult: Sendable, Equatable {
    case delivered
    case peerOffline
    case rateLimited(retryAfterMs: UInt64)
    case peerBackpressure
    case sizeLimitExceeded(limitBytes: UInt64)
    case invalidFrame(reason: String)
    case disconnected
}

/// Errors thrown by `RelayClient` operations.
public enum RelayClientError: Error, Sendable, Equatable, LocalizedError {
    case notConnected
    case unexpectedHandshakeFrame(String)
    case authenticationFailed(String)
    case authenticationTimedOut
    case routeMismatch(expected: String, actual: String)
    case invalidChallengeNonce

    public var errorDescription: String? {
        switch self {
        case .notConnected:
            "Relay client is not connected and authenticated."
        case .unexpectedHandshakeFrame(let detail):
            "Unexpected frame during relay handshake: \(detail)"
        case .authenticationFailed(let reason):
            "Relay Ed25519 authentication failed: \(reason)"
        case .authenticationTimedOut:
            "Relay Ed25519 authentication timed out."
        case .routeMismatch(let expected, let actual):
            "Relay auth_ok route_id '\(actual)' did not match derived route '\(expected)'."
        case .invalidChallengeNonce:
            "Relay challenge nonce could not be decoded as 32 bytes."
        }
    }
}

/// Stateless `knotport-relay` WebSocket client (`ws_p2p_route`) implementing
/// Version `0x01` binary framing, Ed25519 challenge-response auth, keepalive,
/// peer reachability checks, and automatic reconnect with exponential backoff.
public actor RelayClient {
    public let configuration: RelayClientConfiguration
    public let endpointID: EndpointID
    public let localRoute: RelayRoute

    private let identityEd25519PrivateKey: Data
    private let identityEd25519PublicKey: Data
    private let transport: any RelayWebSocketTransport

    private var connection: (any RelayWebSocketConnection)?
    private var receiveTask: Task<Void, Never>?
    private var keepaliveTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var manuallyDisconnected = false
    private var connectionGeneration: UInt64 = 0

    public private(set) var state: RelayConnectionState = .disconnected
    private var watchedRoutes: Set<String> = []
    private var eventSubscribers: [UUID: AsyncStream<RelayClientEvent>.Continuation] = [:]

    private struct PendingSendSlot {
        let id: UUID
        let targetRouteHex: String
        let transferIDHex: String?
        var continuation: CheckedContinuation<RelayDeliveryResult, Never>?
        var timeoutTask: Task<Void, Never>?
    }

    private enum PendingPongEntry {
        case keepalive
        case sendConfirmation(PendingSendSlot)
    }

    private var pendingPongs: [PendingPongEntry] = []
    private var pendingPeerChecks: [String: [CheckedContinuation<Bool, Never>]] = [:]

    public init(
        configuration: RelayClientConfiguration,
        endpointID: EndpointID,
        identityEd25519PrivateKey: Curve25519.Signing.PrivateKey,
        transport: any RelayWebSocketTransport = URLSessionRelayWebSocketTransport()
    ) {
        self.configuration = configuration
        self.endpointID = endpointID
        self.localRoute = RelayRoute.derive(for: endpointID)
        self.identityEd25519PrivateKey = identityEd25519PrivateKey.rawRepresentation
        self.identityEd25519PublicKey = identityEd25519PrivateKey.publicKey.rawRepresentation
        self.transport = transport
    }

    /// Subscribes to relay lifecycle events, incoming opaque frames, peer status updates,
    /// and explicit control error frames.
    public func events() -> AsyncStream<RelayClientEvent> {
        let id = UUID()
        return AsyncStream { continuation in
            self.eventSubscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeSubscriber(id) }
            }
        }
    }

    /// Connects to `ws_p2p_route` and completes the Ed25519 challenge-response handshake.
    public func connect() async throws {
        manuallyDisconnected = false
        reconnectTask?.cancel()
        reconnectTask = nil

        if case .authenticated = state {
            return
        }
        try await establishAuthenticatedConnection()
    }

    /// Cleanly disconnects and suppresses automatic reconnection until `connect()` is called again.
    public func disconnect() async {
        manuallyDisconnected = true
        reconnectTask?.cancel()
        reconnectTask = nil
        await tearDownCurrentConnection(reason: "client_disconnected", shouldReconnect: false)
    }

    /// Sends an opaque `RelayMessage` (`0x02`) frame to `recipientRoute`.
    public func sendRelayMessage(
        to recipientRoute: RelayRoute,
        payload: Data,
        awaitDeliveryConfirmation: Bool = true
    ) async throws -> RelayDeliveryResult {
        try await sendDataFrame(
            .relayMessage(to: recipientRoute, from: localRoute, payload: payload),
            targetRouteHex: recipientRoute.hexString,
            transferIDHex: nil,
            awaitDeliveryConfirmation: awaitDeliveryConfirmation
        )
    }

    /// Sends an opaque `RelayFileChunk` (`0x03`) frame to `recipientRoute` with a 16-byte `transferID`.
    public func sendRelayFileChunk(
        to recipientRoute: RelayRoute,
        transferID: Data,
        payload: Data,
        awaitDeliveryConfirmation: Bool = true
    ) async throws -> RelayDeliveryResult {
        guard transferID.count == RelayWireFrame.transferIDByteCount else {
            throw RelayProtocolError.invalidTransferIDLength(transferID.count)
        }
        return try await sendDataFrame(
            .relayFileChunk(
                to: recipientRoute,
                from: localRoute,
                transferID: transferID,
                payload: payload
            ),
            targetRouteHex: recipientRoute.hexString,
            transferIDHex: P2PCrypto.encodeHex(transferID),
            awaitDeliveryConfirmation: awaitDeliveryConfirmation
        )
    }

    /// Sends an opaque `RelayControl` (`0x04`) frame to `recipientRoute`.
    public func sendRelayControl(
        to recipientRoute: RelayRoute,
        payload: Data
    ) async throws {
        let frame = RelayWireFrame.relayControl(to: recipientRoute, from: localRoute, payload: payload)
        let bytes = try frame.encode(maxFrameBytes: configuration.maxFrameBytes)
        guard case .authenticated = state, let activeConnection = connection else {
            throw RelayClientError.notConnected
        }
        try await activeConnection.send(.binary(bytes))
    }

    /// Queries and watches a peer's live online status on the relay via `Control(.checkPeer)`.
    public func checkPeerOnline(_ recipientRoute: RelayRoute) async throws -> Bool {
        watchedRoutes.insert(recipientRoute.hexString)
        guard case .authenticated = state, let activeConnection = connection else {
            return false
        }
        let encoded = try RelayWireFrame.control(.checkPeer(toRouteID: recipientRoute.hexString))
            .encode(maxFrameBytes: configuration.maxFrameBytes)

        return await withCheckedContinuation { continuation in
            var list = pendingPeerChecks[recipientRoute.hexString] ?? []
            list.append(continuation)
            pendingPeerChecks[recipientRoute.hexString] = list

            let timeout = configuration.peerCheckTimeout
            let routeHex = recipientRoute.hexString
            Task { [weak self] in
                try? await activeConnection.send(.binary(encoded))
                try? await Task.sleep(for: timeout)
                await self?.expirePeerChecks(for: routeHex)
            }
        }
    }

    /// Sends a keepalive `Control(.ping)` frame.
    public func sendPing() async throws {
        guard case .authenticated = state, let activeConnection = connection else {
            throw RelayClientError.notConnected
        }
        let encoded = try RelayWireFrame.control(.ping)
            .encode(maxFrameBytes: configuration.maxFrameBytes)
        pendingPongs.append(.keepalive)
        try await activeConnection.send(.binary(encoded))
    }

    // MARK: - Handshake & Connection Lifecycle

    private func establishAuthenticatedConnection() async throws {
        await tearDownCurrentConnection(reason: nil, shouldReconnect: false)
        state = .connecting

        let ws = try await transport.connect(url: configuration.relayURL)
        do {
            let (route, maxFileTransferBytes) = try await performChallengeResponseHandshake(over: ws)
            connectionGeneration &+= 1
            let generation = connectionGeneration
            connection = ws
            state = .authenticated(route: route, maxFileTransferBytes: maxFileTransferBytes)

            startReceiveLoop(connection: ws, generation: generation)
            startKeepaliveLoop(generation: generation)

            // Re-register peer presence watches after connect or reconnect.
            for watchedRouteHex in watchedRoutes {
                if let frame = try? RelayWireFrame.control(.checkPeer(toRouteID: watchedRouteHex))
                    .encode(maxFrameBytes: configuration.maxFrameBytes)
                {
                    try? await ws.send(.binary(frame))
                }
            }

            emit(.connected(route: route, maxFileTransferBytes: maxFileTransferBytes))
        } catch {
            await ws.close(code: 1008, reason: nil)
            state = .disconnected
            throw error
        }
    }

    private func performChallengeResponseHandshake(
        over ws: any RelayWebSocketConnection
    ) async throws -> (RelayRoute, UInt64) {
        let challengeMessage = try await receiveWithTimeout(
            from: ws,
            timeout: configuration.authTimeout
        )
        let challengeBytes = try extractBinaryData(challengeMessage, context: "challenge")
        let challengeFrame = try RelayWireFrame.decode(
            challengeBytes,
            maxFrameBytes: configuration.maxFrameBytes
        )
        guard case .control(.challenge(let nonceBase64)) = challengeFrame else {
            throw RelayClientError.unexpectedHandshakeFrame(
                "Expected control challenge frame, received \(challengeFrame)."
            )
        }
        let nonceBytes: Data
        do {
            nonceBytes = try P2PCrypto.decodeBase64(
                nonceBase64,
                expectedLength: 32,
                label: "challenge nonce"
            )
        } catch {
            throw RelayClientError.invalidChallengeNonce
        }

        let signingKey = try Curve25519.Signing.PrivateKey(
            rawRepresentation: identityEd25519PrivateKey
        )
        let signature = try P2PCrypto.signRelayAuth(
            identityEd25519PrivateKey: signingKey,
            nonce: nonceBytes,
            endpointID: endpointID
        )
        let authFrame = RelayWireFrame.control(
            .auth(
                endpointID: endpointID.canonical,
                identityEd25519Pub: P2PCrypto.encodeBase64(identityEd25519PublicKey),
                signature: P2PCrypto.encodeBase64(signature)
            )
        )
        let encodedAuth = try authFrame.encode(maxFrameBytes: configuration.maxFrameBytes)
        try await ws.send(.binary(encodedAuth))

        let authResultMessage = try await receiveWithTimeout(
            from: ws,
            timeout: configuration.authTimeout
        )
        let authResultBytes = try extractBinaryData(authResultMessage, context: "auth response")
        let authResultFrame = try RelayWireFrame.decode(
            authResultBytes,
            maxFrameBytes: configuration.maxFrameBytes
        )
        switch authResultFrame {
        case .control(.authOk(let routeHex, let maxFileTransferBytes)):
            let confirmedRoute = try RelayRoute(hex: routeHex)
            guard confirmedRoute == localRoute else {
                throw RelayClientError.routeMismatch(
                    expected: localRoute.hexString,
                    actual: confirmedRoute.hexString
                )
            }
            return (confirmedRoute, maxFileTransferBytes)
        case .control(.authFailed(let reason)):
            throw RelayClientError.authenticationFailed(reason)
        default:
            throw RelayClientError.unexpectedHandshakeFrame(
                "Expected auth_ok or auth_failed, received \(authResultFrame)."
            )
        }
    }

    private func receiveWithTimeout(
        from ws: any RelayWebSocketConnection,
        timeout: Duration
    ) async throws -> RelayWebSocketMessage {
        try await withThrowingTaskGroup(of: RelayWebSocketMessage.self) { group in
            group.addTask {
                try await ws.receive()
            }
            group.addTask {
                try await Task.sleep(for: timeout)
                throw RelayClientError.authenticationTimedOut
            }
            guard let first = try await group.next() else {
                throw RelayClientError.authenticationTimedOut
            }
            group.cancelAll()
            return first
        }
    }

    private func extractBinaryData(
        _ message: RelayWebSocketMessage,
        context: String
    ) throws -> Data {
        switch message {
        case .binary(let data):
            return data
        case .text:
            throw RelayClientError.unexpectedHandshakeFrame(
                "Expected binary WebSocket frame for \(context), received text."
            )
        }
    }

    private func sendDataFrame(
        _ frame: RelayWireFrame,
        targetRouteHex: String,
        transferIDHex: String?,
        awaitDeliveryConfirmation: Bool
    ) async throws -> RelayDeliveryResult {
        watchedRoutes.insert(targetRouteHex)
        let encodedFrame = try frame.encode(maxFrameBytes: configuration.maxFrameBytes)
        guard case .authenticated = state, let activeConnection = connection else {
            throw RelayClientError.notConnected
        }

        if !awaitDeliveryConfirmation {
            try await activeConnection.send(.binary(encodedFrame))
            return .delivered
        }

        let pingBytes = try RelayWireFrame.control(.ping)
            .encode(maxFrameBytes: configuration.maxFrameBytes)
        let sendID = UUID()

        let timeout = configuration.sendConfirmationTimeout
        return await withCheckedContinuation { continuation in
            let timeoutTask = Task { [weak self] in
                try? await Task.sleep(for: timeout)
                await self?.expirePendingSend(id: sendID)
            }
            let slot = PendingSendSlot(
                id: sendID,
                targetRouteHex: targetRouteHex,
                transferIDHex: transferIDHex,
                continuation: continuation,
                timeoutTask: timeoutTask
            )
            pendingPongs.append(.sendConfirmation(slot))

            Task { [weak self] in
                do {
                    try await activeConnection.send(.binary(encodedFrame))
                    try await activeConnection.send(.binary(pingBytes))
                } catch {
                    await self?.settlePendingSendByID(sendID, result: .disconnected)
                }
            }
        }
    }

    // MARK: - Receive & Keepalive Loops

    private func startReceiveLoop(
        connection ws: any RelayWebSocketConnection,
        generation: UInt64
    ) {
        receiveTask?.cancel()
        receiveTask = Task { [weak self] in
            var disconnectReason: String?
            while !Task.isCancelled {
                do {
                    let message = try await ws.receive()
                    guard let self else { return }
                    await self.handleIncomingWebSocketMessage(message, generation: generation)
                } catch {
                    disconnectReason = error.localizedDescription
                    break
                }
            }
            guard let self else { return }
            await self.handleReceiveLoopEnded(generation: generation, reason: disconnectReason)
        }
    }

    private func startKeepaliveLoop(generation: UInt64) {
        keepaliveTask?.cancel()
        guard let interval = configuration.keepaliveInterval else {
            keepaliveTask = nil
            return
        }
        keepaliveTask = Task { [weak self] in
            while !Task.isCancelled {
                do {
                    try await Task.sleep(for: interval)
                } catch {
                    break
                }
                guard let self else { return }
                await self.sendKeepaliveIfCurrent(generation: generation)
            }
        }
    }

    private func sendKeepaliveIfCurrent(generation: UInt64) async {
        guard generation == connectionGeneration, case .authenticated = state else {
            return
        }
        try? await sendPing()
    }

    private func handleIncomingWebSocketMessage(
        _ message: RelayWebSocketMessage,
        generation: UInt64
    ) {
        guard generation == connectionGeneration else { return }
        guard case .binary(let data) = message else {
            emit(.controlError(.invalidFrame(reason: "binary wire frames required")))
            return
        }
        let frame: RelayWireFrame
        do {
            frame = try RelayWireFrame.decode(data, maxFrameBytes: configuration.maxFrameBytes)
        } catch {
            emit(.controlError(.invalidFrame(reason: error.localizedDescription)))
            return
        }

        switch frame {
        case .control(let control):
            handleControlMessage(control)
        case .relayMessage(let to, let from, let payload):
            emit(.incomingRelayMessage(from: from, to: to, payload: payload))
        case .relayFileChunk(let to, let from, let transferID, let payload):
            emit(
                .incomingRelayFileChunk(
                    from: from,
                    to: to,
                    transferID: transferID,
                    payload: payload
                )
            )
        case .relayControl(let to, let from, let payload):
            emit(.incomingRelayControl(from: from, to: to, payload: payload))
        }
    }

    private func handleControlMessage(_ message: RelayControlMessage) {
        switch message {
        case .peerOffline(let toRouteID):
            emit(.controlError(.peerOffline(toRouteID: toRouteID)))
            emit(.peerStatus(toRouteID: toRouteID, online: false))
            settleFirstMatchingPendingSend(
                targetRouteHex: toRouteID,
                transferIDHex: nil,
                result: .peerOffline
            )

        case .relaySizeLimitExceeded(let transferID, let limitBytes):
            emit(.controlError(.relaySizeLimitExceeded(transferID: transferID, limitBytes: limitBytes)))
            settleFirstMatchingPendingSend(
                targetRouteHex: nil,
                transferIDHex: transferID,
                result: .sizeLimitExceeded(limitBytes: limitBytes)
            )

        case .rateLimited(let retryAfterMs):
            emit(.controlError(.rateLimited(retryAfterMs: retryAfterMs)))
            settleFirstMatchingPendingSend(
                targetRouteHex: nil,
                transferIDHex: nil,
                result: .rateLimited(retryAfterMs: retryAfterMs)
            )

        case .peerBackpressure(let toRouteID):
            emit(.controlError(.peerBackpressure(toRouteID: toRouteID)))
            settleFirstMatchingPendingSend(
                targetRouteHex: toRouteID,
                transferIDHex: nil,
                result: .peerBackpressure
            )

        case .invalidFrame(let reason):
            emit(.controlError(.invalidFrame(reason: reason)))
            settleFirstMatchingPendingSend(
                targetRouteHex: nil,
                transferIDHex: nil,
                result: .invalidFrame(reason: reason)
            )

        case .peerStatus(let toRouteID, let online):
            emit(.peerStatus(toRouteID: toRouteID, online: online))
            if let waiters = pendingPeerChecks.removeValue(forKey: toRouteID) {
                for waiter in waiters {
                    waiter.resume(returning: online)
                }
            }

        case .pong:
            guard !pendingPongs.isEmpty else { return }
            let next = pendingPongs.removeFirst()
            if case .sendConfirmation(var slot) = next {
                slot.timeoutTask?.cancel()
                if let continuation = slot.continuation {
                    slot.continuation = nil
                    continuation.resume(returning: .delivered)
                }
            }

        case .ping:
            if let activeConnection = connection,
                let pong = try? RelayWireFrame.control(.pong)
                    .encode(maxFrameBytes: configuration.maxFrameBytes)
            {
                Task { try? await activeConnection.send(.binary(pong)) }
            }

        case .challenge, .auth, .authOk, .authFailed, .checkPeer:
            break
        }
    }

    private func handleReceiveLoopEnded(generation: UInt64, reason: String?) async {
        guard generation == connectionGeneration else { return }
        await tearDownCurrentConnection(
            reason: reason,
            shouldReconnect: !manuallyDisconnected && configuration.reconnectPolicy.enabled
        )
    }

    private func tearDownCurrentConnection(reason: String?, shouldReconnect: Bool) async {
        let wasActive = connection != nil
        let existing = connection
        connection = nil
        receiveTask?.cancel()
        receiveTask = nil
        keepaliveTask?.cancel()
        keepaliveTask = nil

        if let existing {
            await existing.close(code: 1000, reason: nil)
        }

        // Settle all pending sends and peer checks on disconnect.
        let pending = pendingPongs
        pendingPongs.removeAll()
        for entry in pending {
            if case .sendConfirmation(let slot) = entry {
                slot.timeoutTask?.cancel()
                slot.continuation?.resume(returning: .disconnected)
            }
        }
        let checks = pendingPeerChecks
        pendingPeerChecks.removeAll()
        for waiters in checks.values {
            for waiter in waiters {
                waiter.resume(returning: false)
            }
        }

        state = .disconnected
        if wasActive {
            emit(.disconnected(reason: reason))
        }

        if shouldReconnect {
            scheduleReconnectLoop()
        }
    }

    private func scheduleReconnectLoop() {
        reconnectTask?.cancel()
        let policy = configuration.reconnectPolicy
        guard policy.enabled else { return }

        reconnectTask = Task { [weak self] in
            var attempt = 1
            while !Task.isCancelled {
                if let maxAttempts = policy.maxAttempts, attempt > maxAttempts {
                    break
                }
                guard let self else { return }
                await self.setReconnectingState(attempt: attempt)
                let delay = policy.delay(forAttempt: attempt)
                do {
                    try await Task.sleep(for: delay)
                } catch {
                    break
                }
                let succeeded = await self.attemptReconnectOnce()
                if succeeded {
                    break
                }
                attempt += 1
            }
        }
    }

    private func setReconnectingState(attempt: Int) {
        guard !manuallyDisconnected else { return }
        state = .reconnecting(attempt: attempt)
    }

    private func attemptReconnectOnce() async -> Bool {
        guard !manuallyDisconnected else { return true }
        do {
            try await establishAuthenticatedConnection()
            return true
        } catch {
            return false
        }
    }

    // MARK: - Pending Settlement Helpers

    private func settleFirstMatchingPendingSend(
        targetRouteHex: String?,
        transferIDHex: String?,
        result: RelayDeliveryResult
    ) {
        for index in pendingPongs.indices {
            guard case .sendConfirmation(var slot) = pendingPongs[index],
                let continuation = slot.continuation
            else {
                continue
            }
            if let targetRouteHex, slot.targetRouteHex != targetRouteHex {
                continue
            }
            if let transferIDHex, slot.transferIDHex != transferIDHex {
                continue
            }
            slot.timeoutTask?.cancel()
            slot.continuation = nil
            pendingPongs[index] = .sendConfirmation(slot)
            continuation.resume(returning: result)
            return
        }
    }

    private func settlePendingSendByID(_ id: UUID, result: RelayDeliveryResult) {
        for index in pendingPongs.indices {
            guard case .sendConfirmation(var slot) = pendingPongs[index],
                slot.id == id,
                let continuation = slot.continuation
            else {
                continue
            }
            slot.timeoutTask?.cancel()
            slot.continuation = nil
            pendingPongs[index] = .sendConfirmation(slot)
            continuation.resume(returning: result)
            return
        }
    }

    private func expirePendingSend(id: UUID) {
        settlePendingSendByID(id, result: .disconnected)
    }

    private func expirePeerChecks(for routeHex: String) {
        if let waiters = pendingPeerChecks.removeValue(forKey: routeHex) {
            for waiter in waiters {
                waiter.resume(returning: false)
            }
        }
    }

    private func removeSubscriber(_ id: UUID) {
        eventSubscribers.removeValue(forKey: id)
    }

    private func emit(_ event: RelayClientEvent) {
        for continuation in eventSubscribers.values {
            continuation.yield(event)
        }
    }
}
