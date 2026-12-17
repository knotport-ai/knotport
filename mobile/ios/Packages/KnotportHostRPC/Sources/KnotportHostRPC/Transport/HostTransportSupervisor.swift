import CryptoKit
import Foundation
import Observation
import OSLog

/// Manages the encrypted dual-path (LAN direct + stateless `knotport-relay`) connection to a paired Mac host.
///
/// Features:
/// - Probes LAN direct endpoints first and falls back seamlessly to `knotport-relay`.
/// - Periodically attempts verified direct-LAN upgrades while connected over Relay.
/// - Implements foreground wake hedging (`onAppDidBecomeActive()`), heartbeat/liveness watchdog
///   (25s ping / 60s silence cutoff by default), and full-jitter exponential reconnect backoff.
/// - Tracks request correlation, cooperative cancellation, and post-wire-write delivery ambiguity.
public actor HostTransportSupervisor {
    private static let logger = Logger(subsystem: "com.knotport.ios.host-rpc", category: "TransportSupervisor")

    private struct RelayTunnelContext: Sendable {
        let hostRouteId: Data
        let clientRouteId: Data
    }

    private final class ActiveSession: @unchecked Sendable {
        let id = UUID()
        let path: HostConnectionPath
        let connection: any WebSocketConnection
        let e2ee: MobileE2EESession
        let relayTunnel: RelayTunnelContext?
        var readTask: Task<Void, Never>?
        var livenessTask: Task<Void, Never>?
        var lastInboundAt: Date

        init(
            path: HostConnectionPath,
            connection: any WebSocketConnection,
            e2ee: MobileE2EESession,
            relayTunnel: RelayTunnelContext?,
            now: Date
        ) {
            self.path = path
            self.connection = connection
            self.e2ee = e2ee
            self.relayTunnel = relayTunnel
            self.lastInboundAt = now
        }
    }

    private struct PendingRequest {
        let id: String
        var dispatchedToWire: Bool
        let continuation: CheckedContinuation<Data, Error>
        var timeoutTask: Task<Void, Never>?
    }

    private struct StreamSubscriber {
        let id: String
        let method: String
        let unsubscribeMethod: String?
        let continuation: AsyncThrowingStream<Data, Error>.Continuation
    }

    private let profile: PairedHostProfile
    private let transport: any WebSocketTransport
    private let configuration: HostTransportConfiguration
    private let backoff: ReconnectBackoffPolicy
    private let clockNow: @Sendable () -> Date

    private var authSession: DeviceKeyAuthSession
    private var activeSession: ActiveSession?
    private var isRunning = false
    private var isConnecting = false
    private var phase: HostConnectionPhase = .disconnected
    private var currentPath: HostConnectionPath = .offline(reason: nil)
    private var reconnectAttempt = 0
    private var lastActivityAt: Date?

    private var requestSequence: UInt64 = 0
    private var pendingRequests: [String: PendingRequest] = [:]
    private var livenessWaiters: [String: CheckedContinuation<Bool, Never>] = [:]
    private var streamSubscribers: [String: StreamSubscriber] = [:]
    private var stateContinuations: [UUID: AsyncStream<HostTransportSnapshot>.Continuation] = [:]

    private var reconnectTask: Task<Void, Never>?
    private var directUpgradeTask: Task<Void, Never>?
    private var connectWaiters: [CheckedContinuation<Void, Error>] = []

    public init(
        profile: PairedHostProfile,
        transport: any WebSocketTransport = URLSessionWebSocketTransport(),
        configuration: HostTransportConfiguration = HostTransportConfiguration(),
        registeringDeviceKey: Bool = false,
        backoff: ReconnectBackoffPolicy? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.profile = profile
        self.transport = transport
        self.configuration = configuration
        self.backoff = backoff ?? ReconnectBackoffPolicy(
            base: configuration.backoffBase,
            floor: configuration.backoffFloor,
            ceiling: configuration.backoffCeiling
        )
        self.clockNow = now
        self.authSession = DeviceKeyAuthSession(
            profile: profile,
            clientCapabilities: configuration.clientCapabilities,
            bearerFallbackLatched: registeringDeviceKey
        )
    }

    public nonisolated var hostId: String {
        profile.id
    }

    /// Returns the current transport state snapshot.
    public func currentSnapshot() -> HostTransportSnapshot {
        HostTransportSnapshot(
            hostId: profile.id,
            phase: phase,
            path: currentPath,
            lastActivityAt: lastActivityAt,
            reconnectAttempt: reconnectAttempt,
            pendingRequestCount: pendingRequests.count
        )
    }

    /// Subscribes to live transport state snapshots. Immediately emits the current snapshot.
    public func stateStream() -> AsyncStream<HostTransportSnapshot> {
        let subscriberId = UUID()
        let initial = currentSnapshot()
        return AsyncStream { continuation in
            continuation.yield(initial)
            self.stateContinuations[subscriberId] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeStateSubscriber(subscriberId) }
            }
        }
    }

    /// Starts the supervisor and attempts an immediate LAN-preferred connection (with Relay fallback).
    public func start() async {
        guard !isRunning else { return }
        isRunning = true
        await performConnectCycle(preferDirect: true, triggerReason: nil)
    }

    /// Cleanly disconnects the active session and cancels background reconnect/upgrade loops.
    public func stop() async {
        isRunning = false
        reconnectTask?.cancel()
        reconnectTask = nil
        directUpgradeTask?.cancel()
        directUpgradeTask = nil

        if let session = activeSession {
            activeSession = nil
            session.readTask?.cancel()
            session.livenessTask?.cancel()
            await session.connection.close(code: .normalClosure, reason: "client stopped")
        }

        failAllPendingRequests(reason: "Connection closed.")
        failAllConnectWaiters(with: HostRPCError.cancelled)
        finishAllStreams(with: HostRPCError.cancelled)

        phase = .disconnected
        currentPath = .offline(reason: nil)
        reconnectAttempt = 0
        publishSnapshot()
    }

    /// Foreground wake hedge: called when the iOS app returns to the foreground (`scenePhase == .active`).
    ///
    /// - If connected: runs an immediate decisive liveness probe; if dead, tears down and reconnects.
    ///   If connected on Relay and LAN endpoints exist, also probes LAN immediately for an upgrade.
    /// - If reconnecting or offline: cancels pending backoff sleep and dials immediately.
    public func onAppDidBecomeActive() async {
        guard isRunning else { return }

        if let session = activeSession {
            let alive = await runDecisiveLivenessProbe(on: session, timeout: configuration.foregroundProbeTimeout)
            if !alive {
                await handleSessionDrop(
                    sessionId: session.id,
                    reason: "Connection did not respond after app resume."
                )
                return
            }
            if session.path.isRelay && !profile.lanEndpoints.isEmpty {
                _ = await attemptDirectUpgradeOnce()
            }
            return
        }

        // Cancel backoff sleep and reconnect immediately.
        reconnectTask?.cancel()
        reconnectTask = nil
        reconnectAttempt = 0
        if !isConnecting {
            await performConnectCycle(preferDirect: true, triggerReason: "App returned to foreground")
        }
    }

    /// Manually triggers a verified direct-LAN upgrade check while connected on Relay.
    @discardableResult
    public func triggerDirectUpgradeProbe() async -> Bool {
        await attemptDirectUpgradeOnce()
    }

    /// Sends a typed JSON RPC request over the encrypted channel and returns the raw JSON `result` bytes.
    public func sendRequest(
        method: String,
        params: Data? = nil,
        timeout: Duration? = nil
    ) async throws -> Data {
        guard let session = activeSession else {
            throw HostRPCError.hostOffline(reason: currentOfflineReason())
        }

        requestSequence &+= 1
        let requestId = "ios-rpc-\(requestSequence)"
        let frameJSON = try encodeWireRequest(id: requestId, method: method, paramsData: params)
        let effectiveTimeout = timeout ?? configuration.requestTimeout

        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let timeoutTask = Task { [weak self] in
                    try? await Task.sleep(for: effectiveTimeout)
                    await self?.expirePendingRequest(id: requestId)
                }
                pendingRequests[requestId] = PendingRequest(
                    id: requestId,
                    dispatchedToWire: false,
                    continuation: continuation,
                    timeoutTask: timeoutTask
                )
                publishSnapshot()

                Task { [weak self] in
                    await self?.dispatchWireRequest(
                        requestId: requestId,
                        plaintextJSON: frameJSON,
                        session: session
                    )
                }
            }
        } onCancel: {
            Task { [weak self] in
                await self?.cancelPendingRequest(id: requestId)
            }
        }
    }

    /// Registers the installation key on the authenticated pairing connection.
    public func registerPairedDeviceKey(label: String) async throws -> String {
        guard let session = activeSession, let transcript = await session.e2ee.transcriptHash else {
            throw HostRPCError.hostOffline(reason: currentOfflineReason())
        }
        struct Registration: Encodable {
            let devicePublicKeyB64: String
            let deviceProofB64: String
            let deviceLabel: String
        }
        struct RegisteredDevice: Decodable { let deviceId: String }
        let input = Registration(
            devicePublicKeyB64: profile.deviceIdentityPublicKeyB64,
            deviceProofB64: try DeviceKeyProof.sign(
                privateKey: profile.signingPrivateKey(), purpose: .register, transcriptHash: transcript
            ),
            deviceLabel: label
        )
        let reply = try await sendRequest(method: "pairing.registerDeviceKey", params: JSONEncoder().encode(input))
        return try JSONDecoder().decode(RegisteredDevice.self, from: reply).deviceId
    }

    /// Opens a streaming RPC subscription yielding raw JSON result chunks until terminated or cancelled.
    public func subscribe(
        method: String,
        unsubscribeMethod: String? = nil,
        params: Data? = nil
    ) -> AsyncThrowingStream<Data, Error> {
        AsyncThrowingStream { continuation in
            Task { [weak self] in
                guard let self else {
                    continuation.finish()
                    return
                }
                await self.registerStreamSubscription(
                    method: method,
                    unsubscribeMethod: unsubscribeMethod,
                    params: params,
                    continuation: continuation
                )
            }
        }
    }

    // MARK: - Connection & Failover State Machine

    private func performConnectCycle(preferDirect: Bool, triggerReason: String?) async {
        guard isRunning, !isConnecting else { return }
        isConnecting = true
        defer { isConnecting = false }

        var lastErrorDescription = triggerReason

        if preferDirect && !profile.lanEndpoints.isEmpty {
            for directURL in profile.lanEndpoints {
                guard isRunning else { return }
                let path = HostConnectionPath.direct(for: directURL)
                setPhase(.connecting(path), path: path)
                do {
                    let session = try await establishSession(
                        path: path,
                        timeout: configuration.directProbeTimeout
                    )
                    guard isRunning, !Task.isCancelled else {
                        await session.connection.close(code: .normalClosure, reason: "connection canceled")
                        return
                    }
                    activateSession(session)
                    return
                } catch let error as HostRPCError {
                    if case .unauthorized(let revoked) = error, revoked {
                        handlePermanentAuthRevocation()
                        return
                    }
                    lastErrorDescription = error.errorDescription
                } catch {
                    lastErrorDescription = error.localizedDescription
                }
            }
        }

        // Seamless fallback to stateless knotport-relay.
        if let relay = profile.relay {
            guard isRunning else { return }
            let relayPath = HostConnectionPath.relay(relay.relayURL, routeId: relay.routeId)
            setPhase(.connecting(relayPath), path: relayPath)
            do {
                let session = try await establishSession(
                    path: relayPath,
                    timeout: configuration.relayConnectTimeout
                )
                guard isRunning, !Task.isCancelled else {
                    await session.connection.close(code: .normalClosure, reason: "connection canceled")
                    return
                }
                activateSession(session)
                return
            } catch let error as HostRPCError {
                if case .unauthorized(let revoked) = error, revoked {
                    handlePermanentAuthRevocation()
                    return
                }
                lastErrorDescription = error.errorDescription
            } catch let error as KnotportRelayError {
                lastErrorDescription = error.errorDescription
            } catch {
                lastErrorDescription = error.localizedDescription
            }
        }

        // Both LAN and Relay failed -> enter offline/reconnecting with full-jitter exponential backoff.
        guard isRunning else { return }
        scheduleReconnect(lastReason: lastErrorDescription ?? "Your Mac is currently offline.")
    }

    private enum AuthRetrySignal: Error {
        case retryWithFallbackCredential
    }

    private func establishSession(
        path: HostConnectionPath,
        timeout: Duration
    ) async throws -> ActiveSession {
        try await withTimeout(timeout) {
            for attempt in 0..<2 {
                do {
                    switch path {
                    case .directLAN(let url), .tailscale(let url):
                        return try await self.establishDirectSession(url: url, path: path)
                    case .relay(let url, let routeIdHex):
                        return try await self.establishRelaySession(url: url, routeIdHex: routeIdHex, path: path)
                    case .offline(let reason):
                        throw HostRPCError.hostOffline(reason: reason)
                    }
                } catch AuthRetrySignal.retryWithFallbackCredential where attempt == 0 {
                    continue
                }
            }
            throw HostRPCError.unauthorized(revoked: false)
        }
    }

    private func establishDirectSession(
        url: URL,
        path: HostConnectionPath
    ) async throws -> ActiveSession {
        let connection = try await transport.connect(to: url)
        do {
            let e2ee = try MobileE2EESession.makeClientSession(
                pinnedDesktopPublicKey: profile.serverPublicKey,
                transport: .direct,
                relayHostId: nil
            )
            try await e2ee.precomputeSharedSecret()

            // 1. Send plaintext e2ee_hello
            let helloString = try await e2ee.helloJSONString()
            try await connection.send(.text(helloString))

            // 2. Receive plaintext e2ee_ready
            let readyMsg = try await connection.receive()
            guard case .text(let readyText) = readyMsg,
                  let readyData = readyText.data(using: .utf8)
            else {
                throw HostRPCError.transportFailure("Expected plaintext E2EE ready frame.")
            }
            try await e2ee.acceptReady(readyData)

            // 3. Send encrypted e2ee_auth
            guard let transcriptHash = await e2ee.transcriptHash,
                  let transcriptHashB64 = await e2ee.transcriptHashB64
            else {
                throw HostRPCError.transportFailure("Missing E2EE transcript hash.")
            }
            let authPlaintext = try authSession.makeAuthPayloadJSON(
                transcriptHash: transcriptHash,
                includeCapabilitiesForToken: true
            )
            let sealedAuth = try await e2ee.sealText(authPlaintext)
            try await connection.send(.text(sealedAuth))

            // 4. Receive encrypted e2ee_authenticated
            let authReplyMsg = try await connection.receive()
            guard case .text(let sealedReply) = authReplyMsg else {
                throw HostRPCError.transportFailure("Expected encrypted authentication reply.")
            }
            let replyPlaintext = try await e2ee.openText(sealedReply)
            try handleAuthReply(replyPlaintext, expectedTranscriptHashB64: transcriptHashB64)

            return ActiveSession(
                path: path,
                connection: connection,
                e2ee: e2ee,
                relayTunnel: nil,
                now: clockNow()
            )
        } catch {
            await connection.close(code: .abnormalClosure, reason: "handshake failed")
            throw error
        }
    }

    private func establishRelaySession(
        url: URL,
        routeIdHex: String,
        path: HostConnectionPath
    ) async throws -> ActiveSession {
        let connection = try await transport.connect(to: url)
        do {
            let tunnel: RelayTunnelContext?
            if let relay = profile.relay, relay.isMobileRelay {
                try await relay.authenticateMobileSocket(connection)
                tunnel = nil
            } else if configuration.useRelayV1Framing {
                tunnel = try await performRelayV1Handshake(
                    connection: connection,
                    hostRouteIdHex: routeIdHex
                )
            } else {
                tunnel = nil
            }

            // Use `.relay` E2EE context when a 16-char Desktop relayHostId is present; otherwise `.direct`.
            let relayHostId = profile.relay?.relayHostId
            let e2eeTransport: MobileE2EETransport = (relayHostId != nil) ? .relay : .direct
            let e2ee = try MobileE2EESession.makeClientSession(
                pinnedDesktopPublicKey: profile.serverPublicKey,
                transport: e2eeTransport,
                relayHostId: relayHostId
            )
            try await e2ee.precomputeSharedSecret()

            // 1. Send e2ee_hello through relay tunnel
            let helloString = try await e2ee.helloJSONString()
            try await sendTunneledText(helloString, over: connection, tunnel: tunnel)

            // 2. Receive e2ee_ready through relay tunnel
            let readyText = try await receiveTunneledText(from: connection, tunnel: tunnel)
            guard let readyData = readyText.data(using: .utf8) else {
                throw HostRPCError.transportFailure("Invalid E2EE ready encoding.")
            }
            try await e2ee.acceptReady(readyData)

            // 3. Send encrypted e2ee_auth
            guard let transcriptHash = await e2ee.transcriptHash,
                  let transcriptHashB64 = await e2ee.transcriptHashB64
            else {
                throw HostRPCError.transportFailure("Missing E2EE transcript hash.")
            }
            let authPlaintext = try authSession.makeAuthPayloadJSON(
                transcriptHash: transcriptHash,
                includeCapabilitiesForToken: false
            )
            let sealedAuth = try await e2ee.sealText(authPlaintext)
            try await sendTunneledText(sealedAuth, over: connection, tunnel: tunnel)

            // 4. Receive encrypted e2ee_authenticated
            let sealedReply = try await receiveTunneledText(from: connection, tunnel: tunnel)
            let replyPlaintext = try await e2ee.openText(sealedReply)
            try handleAuthReply(replyPlaintext, expectedTranscriptHashB64: transcriptHashB64)

            return ActiveSession(
                path: path,
                connection: connection,
                e2ee: e2ee,
                relayTunnel: tunnel,
                now: clockNow()
            )
        } catch {
            await connection.close(code: .abnormalClosure, reason: "relay handshake failed")
            throw error
        }
    }

    private func performRelayV1Handshake(
        connection: any WebSocketConnection,
        hostRouteIdHex: String
    ) async throws -> RelayTunnelContext {
        guard let hostRouteId = KnotportRelayRoute.routeIdData(fromHex: hostRouteIdHex) else {
            throw HostRPCError.invalidRequest("Invalid relay route identifier.")
        }

        // 1. Expect Control(.challenge(nonce))
        let challengeMsg = try await connection.receive()
        guard case .binary(let challengeData) = challengeMsg,
              case .control(.challenge(let nonce)) = try KnotportRelayCodec.decode(challengeData)
        else {
            throw KnotportRelayError.invalidControlPayload
        }

        // 2. Sign challenge with device Ed25519 key
        let privateKey = try profile.signingPrivateKey()
        let signatureB64 = try KnotportRelayCodec.signChallenge(
            nonce: nonce,
            endpointId: profile.clientEndpointId,
            privateKey: privateKey
        )
        let authFrame = try KnotportRelayCodec.encode(
            .control(
                .auth(
                    endpointId: profile.clientEndpointId,
                    identityEd25519PubB64: profile.deviceIdentityPublicKeyB64,
                    signatureB64: signatureB64
                )
            )
        )
        try await connection.send(.binary(authFrame))

        // 3. Expect Control(.authOK)
        let replyMsg = try await connection.receive()
        guard case .binary(let replyData) = replyMsg else {
            throw KnotportRelayError.invalidControlPayload
        }
        let decoded = try KnotportRelayCodec.decode(replyData)
        switch decoded {
        case .control(.authOK(let clientRouteIdHex, _)):
            guard let clientRouteId = KnotportRelayRoute.routeIdData(fromHex: clientRouteIdHex) else {
                throw KnotportRelayError.invalidRouteIdLength
            }
            return RelayTunnelContext(hostRouteId: hostRouteId, clientRouteId: clientRouteId)
        case .control(.authFailed(let reason)):
            throw KnotportRelayError.authenticationFailed(reason)
        case .control(.peerOffline):
            throw KnotportRelayError.peerOffline
        case .control(.rateLimited):
            throw KnotportRelayError.rateLimited
        default:
            throw KnotportRelayError.invalidControlPayload
        }
    }

    private func handleAuthReply(_ plaintext: String, expectedTranscriptHashB64: String) throws {
        let reply = authSession.classifyAuthReply(
            plaintext,
            expectedTranscriptHashB64: expectedTranscriptHashB64
        )
        switch reply {
        case .authenticated:
            return
        case .rejected(let code, let deviceId):
            let disposition = authSession.handleAuthRejection(code: code, rejectedDeviceId: deviceId)
            switch disposition {
            case .revoked:
                throw HostRPCError.unauthorized(revoked: true)
            case .fallbackToToken:
                throw AuthRetrySignal.retryWithFallbackCredential
            case .retry:
                throw HostRPCError.transportFailure("Retrying host authentication.")
            case .reject:
                throw HostRPCError.unauthorized(revoked: false)
            }
        case .invalid:
            throw HostRPCError.unauthorized(revoked: false)
        }
    }

    private func activateSession(_ session: ActiveSession, replacing previousSession: ActiveSession? = nil) {
        reconnectTask?.cancel()
        reconnectTask = nil
        directUpgradeTask?.cancel()
        directUpgradeTask = nil

        activeSession = session
        reconnectAttempt = 0
        lastActivityAt = session.lastInboundAt
        phase = .connected(session.path)
        currentPath = session.path

        if let previous = previousSession {
            previous.readTask?.cancel()
            previous.livenessTask?.cancel()
            Task {
                await previous.connection.close(code: .normalClosure, reason: "upgraded to direct connection")
            }
        }

        let sessionId = session.id
        session.readTask = Task { [weak self] in
            await self?.runReadLoop(for: session)
        }
        session.livenessTask = Task { [weak self] in
            await self?.runLivenessWatchdog(for: sessionId)
        }

        if session.path.isRelay && !profile.lanEndpoints.isEmpty {
            directUpgradeTask = Task { [weak self] in
                await self?.runDirectUpgradeLoop(whileSessionId: sessionId)
            }
        }

        resumeAllConnectWaiters()
        publishSnapshot()
    }

    private func handlePermanentAuthRevocation() {
        isRunning = false
        reconnectTask?.cancel()
        reconnectTask = nil
        directUpgradeTask?.cancel()
        directUpgradeTask = nil
        phase = .offline(reason: "This iPhone was unpaired from your Mac.")
        currentPath = .offline(reason: "This iPhone was unpaired from your Mac.")
        failAllPendingRequests(reason: "This iPhone was unpaired from your Mac.")
        failAllConnectWaiters(with: HostRPCError.unauthorized(revoked: true))
        finishAllStreams(with: HostRPCError.unauthorized(revoked: true))
        publishSnapshot()
    }

    private func handleSessionDrop(sessionId: UUID, reason: String) async {
        guard let current = activeSession, current.id == sessionId else {
            return
        }
        let droppedWasDirect = current.path.isDirect
        activeSession = nil
        current.readTask?.cancel()
        current.livenessTask?.cancel()
        directUpgradeTask?.cancel()
        directUpgradeTask = nil
        await current.connection.close(code: .abnormalClosure, reason: reason)

        failAllPendingRequests(reason: reason)
        resolveAllLivenessWaiters(alive: false)
        finishAllStreams(with: HostRPCError.hostOffline(reason: reason))

        guard isRunning else {
            setPhase(.disconnected, path: .offline(reason: nil))
            return
        }

        // If Direct LAN dropped and Relay is available, fail over immediately to Relay without backoff delay.
        if droppedWasDirect, profile.relay != nil {
            await performConnectCycle(preferDirect: false, triggerReason: reason)
            return
        }

        scheduleReconnect(lastReason: reason)
    }

    private func scheduleReconnect(lastReason: String) {
        reconnectTask?.cancel()
        reconnectAttempt += 1
        let delay = backoff.delay(forAttempt: reconnectAttempt)
        let delaySeconds = ReconnectBackoffPolicy.seconds(from: delay)
        let retryAt = clockNow().addingTimeInterval(delaySeconds)

        currentPath = .offline(reason: lastReason)
        phase = .reconnecting(attempt: reconnectAttempt, nextRetryAt: retryAt, lastReason: lastReason)
        publishSnapshot()

        let attemptNumber = reconnectAttempt
        reconnectTask = Task { [weak self] in
            do {
                try await Task.sleep(for: delay)
            } catch {
                return
            }
            guard let self else { return }
            Self.logger.debug("Attempting reconnect #\(attemptNumber, privacy: .public)")
            await self.performConnectCycle(preferDirect: true, triggerReason: lastReason)
        }
    }

    // MARK: - Verified Direct-LAN Upgrade While On Relay

    private func runDirectUpgradeLoop(whileSessionId relaySessionId: UUID) async {
        while !Task.isCancelled && isRunning {
            do {
                try await Task.sleep(for: configuration.directUpgradeInterval)
            } catch {
                return
            }
            guard let current = activeSession, current.id == relaySessionId, current.path.isRelay else {
                return
            }
            let upgraded = await attemptDirectUpgradeOnce()
            if upgraded {
                return
            }
        }
    }

    private func attemptDirectUpgradeOnce() async -> Bool {
        guard isRunning,
              let relaySession = activeSession,
              relaySession.path.isRelay,
              !profile.lanEndpoints.isEmpty
        else {
            return false
        }

        for directURL in profile.lanEndpoints {
            guard isRunning else { return false }
            let candidatePath = HostConnectionPath.direct(for: directURL)
            do {
                let candidate = try await establishSession(
                    path: candidatePath,
                    timeout: configuration.directProbeTimeout
                )
                // Verify the direct socket answers a status probe before cutting over.
                let verified = await verifyCandidateSession(candidate, timeout: configuration.directProbeTimeout)
                if !verified {
                    await candidate.connection.close(code: .goingAway, reason: "direct upgrade probe failed")
                    continue
                }
                // Re-check actor state after await (actor reentrancy guard).
                guard isRunning, let current = activeSession, current.id == relaySession.id else {
                    await candidate.connection.close(code: .normalClosure, reason: "stale upgrade candidate")
                    return false
                }
                activateSession(candidate, replacing: current)
                return true
            } catch {
                continue
            }
        }
        return false
    }

    private func verifyCandidateSession(_ candidate: ActiveSession, timeout: Duration) async -> Bool {
        let probeId = "ios-upgrade-probe-\(UUID().uuidString.prefix(8))"
        do {
            let probeJSON = try encodeWireRequest(
                id: probeId,
                method: "status.get",
                paramsData: Data("{\"probe\":true}".utf8)
            )
            return try await withTimeout(timeout) {
                let sealed = try await candidate.e2ee.sealText(probeJSON)
                try await self.sendTunneledText(sealed, over: candidate.connection, tunnel: candidate.relayTunnel)
                let replySealed = try await self.receiveTunneledText(
                    from: candidate.connection,
                    tunnel: candidate.relayTunnel
                )
                let replyPlain = try await candidate.e2ee.openText(replySealed)
                guard let data = replyPlain.data(using: .utf8),
                      let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      (obj["id"] as? String) == probeId,
                      (obj["ok"] as? Bool) == true
                else {
                    return false
                }
                return true
            }
        } catch {
            return false
        }
    }

    // MARK: - Inbound Read Loop & Heartbeat Watchdog

    private func runReadLoop(for session: ActiveSession) async {
        while !Task.isCancelled {
            do {
                let text = try await receiveTunneledText(from: session.connection, tunnel: session.relayTunnel)
                let plaintext = try await session.e2ee.openText(text)
                let now = clockNow()
                session.lastInboundAt = now
                lastActivityAt = now
                handleDecryptedInboundJSON(plaintext)
            } catch KnotportRelayError.peerOffline {
                await handleSessionDrop(
                    sessionId: session.id,
                    reason: "Your paired Mac is currently offline or asleep."
                )
                return
            } catch let error as MobileE2EEError {
                if error == .tooManyDecryptFailures || error == .replayOrCounterMismatch(expected: 0) {
                    await handleSessionDrop(sessionId: session.id, reason: "Secure session lost sync.")
                    return
                }
                await handleSessionDrop(sessionId: session.id, reason: error.localizedDescription)
                return
            } catch {
                if Task.isCancelled {
                    return
                }
                await handleSessionDrop(sessionId: session.id, reason: "Connection to your Mac dropped.")
                return
            }
        }
    }

    private func runLivenessWatchdog(for sessionId: UUID) async {
        let pingInterval = configuration.heartbeatPingInterval
        let silenceCutoffSeconds = ReconnectBackoffPolicy.seconds(from: configuration.silenceCutoffInterval)

        while !Task.isCancelled {
            do {
                try await Task.sleep(for: pingInterval)
            } catch {
                return
            }
            guard let session = activeSession, session.id == sessionId else {
                return
            }

            let silence = clockNow().timeIntervalSince(session.lastInboundAt)
            if silence >= silenceCutoffSeconds {
                await handleSessionDrop(
                    sessionId: sessionId,
                    reason: "Connection timed out waiting for your Mac."
                )
                return
            }

            // Send WebSocket ping and an encrypted status.get liveness probe.
            try? await session.connection.sendPing()
            let remainingBudgetSeconds = max(0.05, silenceCutoffSeconds - silence)
            let probeBudget = min(
                ReconnectBackoffPolicy.seconds(from: configuration.foregroundProbeTimeout),
                remainingBudgetSeconds
            )
            let alive = await runDecisiveLivenessProbe(
                on: session,
                timeout: .milliseconds(Int64((probeBudget * 1000.0).rounded()))
            )
            if !alive {
                let updatedSilence = clockNow().timeIntervalSince(session.lastInboundAt)
                if updatedSilence >= silenceCutoffSeconds {
                    await handleSessionDrop(
                        sessionId: sessionId,
                        reason: "Connection timed out waiting for your Mac."
                    )
                    return
                }
            }
        }
    }

    private func runDecisiveLivenessProbe(on session: ActiveSession, timeout: Duration) async -> Bool {
        requestSequence &+= 1
        let probeId = "mobile-liveness-\(requestSequence)"
        guard let probeJSON = try? encodeWireRequest(
            id: probeId,
            method: "status.get",
            paramsData: Data("{\"probe\":true}".utf8)
        ) else {
            return false
        }

        return await withCheckedContinuation { continuation in
            livenessWaiters[probeId] = continuation

            Task { [weak self] in
                try? await Task.sleep(for: timeout)
                await self?.resolveLivenessWaiter(id: probeId, alive: false)
            }

            Task { [weak self] in
                guard let self else { return }
                do {
                    let sealed = try await session.e2ee.sealText(probeJSON)
                    try await self.sendTunneledText(
                        sealed,
                        over: session.connection,
                        tunnel: session.relayTunnel
                    )
                } catch {
                    await self.resolveLivenessWaiter(id: probeId, alive: false)
                }
            }
        }
    }

    private func resolveLivenessWaiter(id: String, alive: Bool) {
        if let continuation = livenessWaiters.removeValue(forKey: id) {
            continuation.resume(returning: alive)
        }
    }

    private func resolveAllLivenessWaiters(alive: Bool) {
        let waiters = livenessWaiters
        livenessWaiters.removeAll()
        for (_, continuation) in waiters {
            continuation.resume(returning: alive)
        }
    }

    // MARK: - Wire Request / Response Dispatch & Delivery Ambiguity

    private func dispatchWireRequest(
        requestId: String,
        plaintextJSON: String,
        session: ActiveSession
    ) async {
        guard let current = activeSession, current.id == session.id else {
            failPendingRequest(
                id: requestId,
                error: HostRPCError.hostOffline(reason: currentOfflineReason())
            )
            return
        }
        guard pendingRequests[requestId] != nil else {
            return
        }

        do {
            let sealed = try await session.e2ee.sealText(plaintextJSON)
            try await sendTunneledText(sealed, over: session.connection, tunnel: session.relayTunnel)
            // Mark request as written to the wire so any subsequent drop reports delivery ambiguity.
            if var entry = pendingRequests[requestId] {
                entry.dispatchedToWire = true
                pendingRequests[requestId] = entry
            }
        } catch {
            failPendingRequest(
                id: requestId,
                error: HostRPCError.hostOffline(reason: "Could not send request to your Mac.")
            )
            await handleSessionDrop(sessionId: session.id, reason: "Connection interrupted while sending.")
        }
    }

    private func handleDecryptedInboundJSON(_ plaintext: String) {
        guard let data = plaintext.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = object["id"] as? String,
              let ok = object["ok"] as? Bool
        else {
            return
        }

        // Liveness probe reply?
        if livenessWaiters[id] != nil {
            resolveLivenessWaiter(id: id, alive: true)
            return
        }

        // Streaming subscription frame?
        if let subscriber = streamSubscribers[id] {
            if ok {
                let resultObject = object["result"] ?? NSNull()
                if let resultData = try? JSONSerialization.data(
                    withJSONObject: wrapForJSONSerialization(resultObject)
                ) {
                    subscriber.continuation.yield(resultData)
                }
                if (object["streaming"] as? Bool) != true {
                    streamSubscribers.removeValue(forKey: id)
                    subscriber.continuation.finish()
                }
            } else {
                let errObj = object["error"] as? [String: Any]
                let code = (errObj?["code"] as? String) ?? "unknown"
                let message = errObj?["message"] as? String
                streamSubscribers.removeValue(forKey: id)
                subscriber.continuation.finish(
                    throwing: HostRPCError.hostRefused(code: code, userMessage: message)
                )
            }
            return
        }

        // Standard correlated RPC reply
        guard let pending = pendingRequests.removeValue(forKey: id) else {
            return
        }
        pending.timeoutTask?.cancel()
        publishSnapshot()

        if ok {
            let resultObject = object["result"] ?? NSNull()
            if resultObject is NSNull {
                pending.continuation.resume(returning: Data("null".utf8))
            } else if JSONSerialization.isValidJSONObject(resultObject),
                      let resultData = try? JSONSerialization.data(withJSONObject: resultObject)
            {
                pending.continuation.resume(returning: resultData)
            } else if let fragmentData = encodePrimitiveJSON(resultObject) {
                pending.continuation.resume(returning: fragmentData)
            } else {
                pending.continuation.resume(throwing: HostRPCError.invalidResponse)
            }
        } else {
            let errObj = object["error"] as? [String: Any]
            let code = (errObj?["code"] as? String) ?? "unknown"
            let message = errObj?["message"] as? String
            pending.continuation.resume(
                throwing: HostRPCError.hostRefused(code: code, userMessage: message)
            )
        }
    }

    private func expirePendingRequest(id: String) {
        guard let pending = pendingRequests.removeValue(forKey: id) else { return }
        pending.timeoutTask?.cancel()
        publishSnapshot()
        if pending.dispatchedToWire {
            pending.continuation.resume(throwing: HostRPCError.deliveryAmbiguous(requestId: id))
        } else {
            pending.continuation.resume(throwing: HostRPCError.timedOut)
        }
    }

    private func cancelPendingRequest(id: String) {
        guard let pending = pendingRequests.removeValue(forKey: id) else { return }
        pending.timeoutTask?.cancel()
        publishSnapshot()
        pending.continuation.resume(throwing: HostRPCError.cancelled)
    }

    private func failPendingRequest(id: String, error: Error) {
        guard let pending = pendingRequests.removeValue(forKey: id) else { return }
        pending.timeoutTask?.cancel()
        publishSnapshot()
        pending.continuation.resume(throwing: error)
    }

    private func failAllPendingRequests(reason: String) {
        let requests = pendingRequests
        pendingRequests.removeAll()
        for (id, pending) in requests {
            pending.timeoutTask?.cancel()
            if pending.dispatchedToWire {
                pending.continuation.resume(throwing: HostRPCError.deliveryAmbiguous(requestId: id))
            } else {
                pending.continuation.resume(throwing: HostRPCError.hostOffline(reason: reason))
            }
        }
    }

    // MARK: - Streaming Subscriptions

    private func registerStreamSubscription(
        method: String,
        unsubscribeMethod: String?,
        params: Data?,
        continuation: AsyncThrowingStream<Data, Error>.Continuation
    ) async {
        guard let session = activeSession else {
            continuation.finish(throwing: HostRPCError.hostOffline(reason: currentOfflineReason()))
            return
        }
        requestSequence &+= 1
        let streamId = "ios-stream-\(requestSequence)"
        let subscriber = StreamSubscriber(
            id: streamId,
            method: method,
            unsubscribeMethod: unsubscribeMethod,
            continuation: continuation
        )
        streamSubscribers[streamId] = subscriber

        continuation.onTermination = { [weak self] _ in
            Task { await self?.disposeStreamSubscription(id: streamId) }
        }

        do {
            let wireJSON = try encodeWireRequest(id: streamId, method: method, paramsData: params)
            let sealed = try await session.e2ee.sealText(wireJSON)
            try await sendTunneledText(sealed, over: session.connection, tunnel: session.relayTunnel)
        } catch {
            streamSubscribers.removeValue(forKey: streamId)
            continuation.finish(throwing: HostRPCError.hostOffline(reason: "Could not start live updates."))
        }
    }

    private func disposeStreamSubscription(id: String) async {
        guard let subscriber = streamSubscribers.removeValue(forKey: id) else { return }
        guard let unsubscribeMethod = subscriber.unsubscribeMethod,
              let session = activeSession
        else {
            return
        }
        requestSequence &+= 1
        let unsubId = "ios-unsub-\(requestSequence)"
        let paramsData = try? JSONSerialization.data(withJSONObject: ["subscriptionId": id])
        if let wireJSON = try? encodeWireRequest(id: unsubId, method: unsubscribeMethod, paramsData: paramsData),
           let sealed = try? await session.e2ee.sealText(wireJSON)
        {
            try? await sendTunneledText(sealed, over: session.connection, tunnel: session.relayTunnel)
        }
    }

    private func finishAllStreams(with error: Error) {
        let subscribers = streamSubscribers
        streamSubscribers.removeAll()
        for (_, subscriber) in subscribers {
            subscriber.continuation.finish(throwing: error)
        }
    }

    // MARK: - Relay Tunneling Helpers

    private func sendTunneledText(
        _ text: String,
        over connection: any WebSocketConnection,
        tunnel: RelayTunnelContext?
    ) async throws {
        if let tunnel {
            let relayFrame = try KnotportRelayCodec.encode(
                .relayMessage(
                    toRouteId: tunnel.hostRouteId,
                    fromRouteId: tunnel.clientRouteId,
                    payload: Data(text.utf8)
                )
            )
            try await connection.send(.binary(relayFrame))
        } else {
            try await connection.send(.text(text))
        }
    }

    private func receiveTunneledText(
        from connection: any WebSocketConnection,
        tunnel: RelayTunnelContext?
    ) async throws -> String {
        while true {
            let message = try await connection.receive()
            if tunnel == nil {
                guard case .text(let text) = message else {
                    throw HostRPCError.transportFailure("Expected encrypted text frame.")
                }
                return text
            }

            guard case .binary(let raw) = message else {
                throw KnotportRelayError.invalidControlPayload
            }
            let frame = try KnotportRelayCodec.decode(raw)
            switch frame {
            case .relayMessage(_, _, let payload):
                guard let text = String(data: payload, encoding: .utf8) else {
                    throw HostRPCError.transportFailure("Invalid UTF-8 inside relay frame.")
                }
                return text
            case .control(.peerOffline):
                throw KnotportRelayError.peerOffline
            case .control(.rateLimited):
                throw KnotportRelayError.rateLimited
            case .control(.peerBackpressure):
                continue
            case .control(.authFailed(let reason)):
                throw KnotportRelayError.authenticationFailed(reason)
            default:
                continue
            }
        }
    }

    // MARK: - Helpers

    private func encodeWireRequest(id: String, method: String, paramsData: Data?) throws -> String {
        var payload: [String: Any] = [
            "id": id,
            "method": method
        ]
        if let paramsData, !paramsData.isEmpty {
            let parsedParams = try JSONSerialization.jsonObject(with: paramsData, options: [.fragmentsAllowed])
            payload["params"] = parsedParams
        }
        let encoded = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        guard let string = String(data: encoded, encoding: .utf8) else {
            throw HostRPCError.invalidRequest("Could not encode request.")
        }
        return string
    }

    private func wrapForJSONSerialization(_ value: Any) -> Any {
        if JSONSerialization.isValidJSONObject(value) {
            return value
        }
        return ["value": value]
    }

    private func encodePrimitiveJSON(_ value: Any) -> Data? {
        if let str = value as? String {
            return try? JSONEncoder().encode(str)
        }
        if let boolVal = value as? Bool {
            return try? JSONEncoder().encode(boolVal)
        }
        if let num = value as? NSNumber {
            return try? JSONEncoder().encode(num.doubleValue)
        }
        return nil
    }

    private func currentOfflineReason() -> String? {
        if case .offline(let reason) = currentPath {
            return reason
        }
        if case .reconnecting(_, _, let reason) = phase {
            return reason
        }
        return nil
    }

    private func setPhase(_ newPhase: HostConnectionPhase, path: HostConnectionPath) {
        phase = newPhase
        currentPath = path
        publishSnapshot()
    }

    private func publishSnapshot() {
        let snapshot = currentSnapshot()
        for (_, continuation) in stateContinuations {
            continuation.yield(snapshot)
        }
    }

    private func removeStateSubscriber(_ id: UUID) {
        stateContinuations.removeValue(forKey: id)
    }

    private func resumeAllConnectWaiters() {
        let waiters = connectWaiters
        connectWaiters.removeAll()
        for waiter in waiters {
            waiter.resume()
        }
    }

    private func failAllConnectWaiters(with error: Error) {
        let waiters = connectWaiters
        connectWaiters.removeAll()
        for waiter in waiters {
            waiter.resume(throwing: error)
        }
    }

    private func withTimeout<T: Sendable>(
        _ duration: Duration,
        operation: @escaping @Sendable () async throws -> T
    ) async throws -> T {
        try await withThrowingTaskGroup(of: T.self) { group in
            group.addTask {
                try await operation()
            }
            group.addTask {
                try await Task.sleep(for: duration)
                throw HostRPCError.timedOut
            }
            guard let first = try await group.next() else {
                throw HostRPCError.timedOut
            }
            group.cancelAll()
            return first
        }
    }
}

/// SwiftUI-friendly `@Observable` bridge that mirrors `HostTransportSupervisor`'s live state on `@MainActor`.
@Observable
@MainActor
public final class HostTransportStateObserver {
    public private(set) var snapshot: HostTransportSnapshot

    private var observationTask: Task<Void, Never>?

    public init(hostId: String) {
        self.snapshot = HostTransportSnapshot(
            hostId: hostId,
            phase: .disconnected,
            path: .offline(reason: nil)
        )
    }

    public var path: HostConnectionPath { snapshot.path }
    public var phase: HostConnectionPhase { snapshot.phase }
    public var isConnected: Bool { snapshot.isConnected }

    public func bind(to supervisor: HostTransportSupervisor) {
        observationTask?.cancel()
        observationTask = Task { [weak self] in
            let stream = await supervisor.stateStream()
            for await next in stream {
                guard let self else { break }
                self.snapshot = next
            }
        }
    }

    public func unbind() {
        observationTask?.cancel()
        observationTask = nil
    }
}
