import CryptoKit
import Foundation
import Testing

@testable import KnotportPrivateP2P

@Suite("Stateless Relay Wire Protocol & Client")
struct RelayProtocolAndClientTests {
    @Test("Matches knotport-server golden vectors for deterministic route derivation")
    func routeDerivationGoldenVectors() throws {
        let personRoute = try RelayRoute.derive(forRawEndpointID: "person:acct_123:dev_456")
        #expect(personRoute.hexString == "8faae9f677f3b961d498e11d185961da679bb7a76576668172f739e859a702e9")
        #expect(personRoute.bytes.count == 32)

        // Legacy '@' separator normalizes to identical canonical route.
        let aliasRoute = try RelayRoute.derive(forRawEndpointID: "person:acct_123@dev_456")
        #expect(aliasRoute == personRoute)

        let botRoute = try RelayRoute.derive(forRawEndpointID: "bot:bot_pricing_01:host_mac")
        #expect(botRoute.hexString == "ea58dc6b06d1bf9bc80e863f396c1ffbbe0c0fcaad44eefa06e10e3493e4344b")
    }

    @Test("Encodes and decodes Version 0x01 binary frames and enforces strict layout and size bounds")
    func binaryWireFrameLayoutAndValidation() throws {
        let toRoute = try RelayRoute(bytes: Data(repeating: 0x01, count: 32))
        let fromRoute = try RelayRoute(bytes: Data(repeating: 0x02, count: 32))
        let transferID = Data(repeating: 0x09, count: 16)
        let payload = Data("opaque-ciphertext".utf8)

        // RelayMessage (0x02): [0x01][0x02][to:32][from:32][payload]
        let msgFrame = RelayWireFrame.relayMessage(to: toRoute, from: fromRoute, payload: payload)
        let encodedMsg = try msgFrame.encode()
        #expect(encodedMsg[0] == 0x01)
        #expect(encodedMsg[1] == 0x02)
        #expect(encodedMsg.count == 2 + 32 + 32 + payload.count)
        #expect(encodedMsg.subdata(in: 2..<34) == toRoute.bytes)
        #expect(encodedMsg.subdata(in: 34..<66) == fromRoute.bytes)
        #expect(encodedMsg.subdata(in: 66..<encodedMsg.count) == payload)
        #expect(try RelayWireFrame.decode(encodedMsg) == msgFrame)

        // RelayFileChunk (0x03): [0x01][0x03][to:32][from:32][transfer_id:16][payload]
        let chunkFrame = RelayWireFrame.relayFileChunk(
            to: toRoute,
            from: fromRoute,
            transferID: transferID,
            payload: payload
        )
        let encodedChunk = try chunkFrame.encode()
        #expect(encodedChunk[0] == 0x01)
        #expect(encodedChunk[1] == 0x03)
        #expect(encodedChunk.count == 2 + 32 + 32 + 16 + payload.count)
        #expect(encodedChunk.subdata(in: 66..<82) == transferID)
        #expect(try RelayWireFrame.decode(encodedChunk) == chunkFrame)

        // RelayControl (0x04)
        let relCtrl = RelayWireFrame.relayControl(to: toRoute, from: fromRoute, payload: payload)
        let encodedRelCtrl = try relCtrl.encode()
        #expect(encodedRelCtrl[1] == 0x04)
        #expect(try RelayWireFrame.decode(encodedRelCtrl) == relCtrl)

        // All 13 ControlMessage variants round-trip identically.
        let controls: [RelayControlMessage] = [
            .challenge(nonce: P2PCrypto.encodeBase64(Data(repeating: 0xAA, count: 32))),
            .auth(endpointID: "person:a:d", identityEd25519Pub: "pub", signature: "sig"),
            .authOk(routeID: toRoute.hexString, maxFileTransferBytes: 104_857_600),
            .authFailed(reason: "invalid signature"),
            .peerOffline(toRouteID: toRoute.hexString),
            .relaySizeLimitExceeded(transferID: P2PCrypto.encodeHex(transferID), limitBytes: 104_857_600),
            .rateLimited(retryAfterMs: 250),
            .peerBackpressure(toRouteID: toRoute.hexString),
            .invalidFrame(reason: "bad frame"),
            .checkPeer(toRouteID: toRoute.hexString),
            .peerStatus(toRouteID: toRoute.hexString, online: true),
            .ping,
            .pong,
        ]
        for ctrl in controls {
            let frame = RelayWireFrame.control(ctrl)
            let bytes = try frame.encode()
            #expect(bytes[0] == 0x01)
            #expect(bytes[1] == 0x01)
            #expect(try RelayWireFrame.decode(bytes) == frame)
        }

        // Strict validation errors.
        #expect(throws: RelayProtocolError.frameTooShort) {
            _ = try RelayWireFrame.decode(Data([0x01]))
        }
        #expect(throws: RelayProtocolError.unsupportedVersion(0x02)) {
            _ = try RelayWireFrame.decode(Data([0x02, 0x01, 0x7B, 0x7D]))
        }
        #expect(throws: RelayProtocolError.unknownFrameType(0x99)) {
            _ = try RelayWireFrame.decode(Data([0x01, 0x99]))
        }
        #expect(throws: RelayProtocolError.frameTooShort) {
            _ = try RelayWireFrame.decode(Data([0x01, 0x02]) + Data(repeating: 0, count: 63))
        }
        #expect(throws: RelayProtocolError.frameTooShort) {
            _ = try RelayWireFrame.decode(Data([0x01, 0x03]) + Data(repeating: 0, count: 79))
        }
        #expect(throws: RelayProtocolError.frameTooLarge(actual: encodedMsg.count, max: 32)) {
            _ = try RelayWireFrame.decode(encodedMsg, maxFrameBytes: 32)
        }
        #expect(throws: RelayProtocolError.invalidTransferIDLength(8)) {
            _ = try RelayWireFrame.relayFileChunk(
                to: toRoute,
                from: fromRoute,
                transferID: Data(repeating: 0, count: 8),
                payload: payload
            ).encode()
        }

        // Unknown field in control JSON rejected (matches #[serde(deny_unknown_fields)]).
        let badControl = Data([0x01, 0x01]) + Data("{\"type\":\"ping\",\"extra\":1}".utf8)
        #expect(throws: RelayProtocolError.self) {
            _ = try RelayWireFrame.decode(badControl)
        }
    }

    @Test("Completes Ed25519 challenge-response handshake, handles control error frames, and reconnects with backoff")
    func handshakeControlErrorsAndReconnect() async throws {
        let aliceEndpoint = try EndpointID(parsing: "person:acct_alice:ios_1")
        let bobEndpoint = try EndpointID(parsing: "person:acct_bob:mac_1")
        let bobRoute = RelayRoute.derive(for: bobEndpoint)
        let aliceKey = Curve25519.Signing.PrivateKey()

        let mockServer = MockRelayServerHarness()
        let config = RelayClientConfiguration(
            relayURL: URL(string: "wss://relay.knotport.com/v1/p2p")!,
            authTimeout: .seconds(2),
            keepaliveInterval: nil,
            sendConfirmationTimeout: .seconds(2),
            peerCheckTimeout: .seconds(1),
            reconnectPolicy: RelayReconnectPolicy(
                enabled: true,
                initialDelay: .milliseconds(25),
                maxDelay: .milliseconds(100),
                multiplier: 2.0,
                maxAttempts: 5
            )
        )
        let client = RelayClient(
            configuration: config,
            endpointID: aliceEndpoint,
            identityEd25519PrivateKey: aliceKey,
            transport: mockServer
        )

        let eventStream = await client.events()
        let collector = EventCollector()
        await collector.start(stream: eventStream)

        try await client.connect()
        let initialState = await client.state
        #expect(
            initialState
                == .authenticated(
                    route: RelayRoute.derive(for: aliceEndpoint),
                    maxFileTransferBytes: RelayWireFrame.defaultMaxFileTransferBytes
                )
        )

        // 1. Peer offline returns .peerOffline immediately (zero buffering).
        let offlineResult = try await client.sendRelayMessage(
            to: bobRoute,
            payload: Data("opaque-1".utf8)
        )
        #expect(offlineResult == .peerOffline)

        // 2. Peer online check reflects server presence.
        #expect(try await client.checkPeerOnline(bobRoute) == false)
        await mockServer.setPeerOnline(bobRoute, online: true)
        #expect(try await client.checkPeerOnline(bobRoute) == true)

        // 3. Normal message delivery confirmed via pong.
        let delivered = try await client.sendRelayMessage(
            to: bobRoute,
            payload: Data("opaque-2".utf8)
        )
        #expect(delivered == .delivered)

        // 4. Control error frames: rate_limited, peer_backpressure, relay_size_limit_exceeded.
        await mockServer.queueNextForwardError(.rateLimited(retryAfterMs: 420))
        let rateLimited = try await client.sendRelayMessage(
            to: bobRoute,
            payload: Data("opaque-3".utf8)
        )
        #expect(rateLimited == .rateLimited(retryAfterMs: 420))

        await mockServer.queueNextForwardError(.peerBackpressure(toRouteID: bobRoute.hexString))
        let backpressure = try await client.sendRelayMessage(
            to: bobRoute,
            payload: Data("opaque-4".utf8)
        )
        #expect(backpressure == .peerBackpressure)

        let transferID = Data(repeating: 0x77, count: 16)
        await mockServer.queueNextForwardError(
            .relaySizeLimitExceeded(
                transferID: P2PCrypto.encodeHex(transferID),
                limitBytes: RelayWireFrame.defaultMaxFileTransferBytes
            )
        )
        let sizeLimit = try await client.sendRelayFileChunk(
            to: bobRoute,
            transferID: transferID,
            payload: Data("chunk".utf8)
        )
        #expect(sizeLimit == .sizeLimitExceeded(limitBytes: RelayWireFrame.defaultMaxFileTransferBytes))

        // 5. Drop active socket and verify automatic reconnect re-authenticates cleanly.
        let connectionsBeforeDrop = await mockServer.connectionCount()
        await mockServer.dropActiveConnection()

        var reconnected = false
        for _ in 0..<40 {
            if await mockServer.connectionCount() > connectionsBeforeDrop,
                case .authenticated = await client.state
            {
                reconnected = true
                break
            }
            try await Task.sleep(for: .milliseconds(25))
        }
        #expect(reconnected)

        await client.disconnect()
        let collected = await collector.stopAndDrain()
        #expect(collected.contains(.controlError(.peerOffline(toRouteID: bobRoute.hexString))))
        #expect(collected.contains(.controlError(.rateLimited(retryAfterMs: 420))))
        #expect(collected.contains(.controlError(.peerBackpressure(toRouteID: bobRoute.hexString))))
        #expect(
            collected.contains(
                .controlError(
                    .relaySizeLimitExceeded(
                        transferID: P2PCrypto.encodeHex(transferID),
                        limitBytes: RelayWireFrame.defaultMaxFileTransferBytes
                    )
                )
            )
        )
    }

    @Test("Rejects authentication when relay replies with auth_failed")
    func rejectsFailedHandshake() async throws {
        let aliceEndpoint = try EndpointID(parsing: "person:acct_alice:ios_1")
        let aliceKey = Curve25519.Signing.PrivateKey()
        let mockServer = MockRelayServerHarness(forceAuthFailureReason: "forged signature")

        let client = RelayClient(
            configuration: RelayClientConfiguration(
                relayURL: URL(string: "wss://relay.knotport.com/v1/p2p")!,
                keepaliveInterval: nil,
                reconnectPolicy: .disabled
            ),
            endpointID: aliceEndpoint,
            identityEd25519PrivateKey: aliceKey,
            transport: mockServer
        )

        await #expect(throws: RelayClientError.authenticationFailed("forged signature")) {
            try await client.connect()
        }
        #expect(await client.state == .disconnected)
    }
}

// MARK: - Test Helpers

private actor EventCollector {
    private var events: [RelayClientEvent] = []
    private var task: Task<Void, Never>?

    func start(stream: AsyncStream<RelayClientEvent>) {
        task = Task { [weak self] in
            for await event in stream {
                await self?.append(event)
            }
        }
    }

    private func append(_ event: RelayClientEvent) {
        events.append(event)
    }

    func stopAndDrain() -> [RelayClientEvent] {
        task?.cancel()
        return events
    }
}

/// Deterministic mock `knotport-relay` verifying Ed25519 challenge-response auth and control errors.
private actor MockRelayServerHarness: RelayWebSocketTransport {
    private let forceAuthFailureReason: String?
    private var onlinePeers: Set<RelayRoute> = []
    private var queuedForwardError: RelayControlMessage?
    private var connectionsCreated = 0
    private var activeConnection: MockRelayConnection?

    init(forceAuthFailureReason: String? = nil) {
        self.forceAuthFailureReason = forceAuthFailureReason
    }

    func connectionCount() -> Int { connectionsCreated }

    func setPeerOnline(_ route: RelayRoute, online: Bool) {
        if online {
            onlinePeers.insert(route)
        } else {
            onlinePeers.remove(route)
        }
    }

    func queueNextForwardError(_ message: RelayControlMessage) {
        queuedForwardError = message
    }

    func dropActiveConnection() async {
        await activeConnection?.simulateDrop()
    }

    func connect(url: URL) async throws -> any RelayWebSocketConnection {
        connectionsCreated += 1
        let nonce = Data((0..<32).map { UInt8(($0 + connectionsCreated) & 0xFF) })
        let conn = MockRelayConnection(nonce: nonce, server: self)
        activeConnection = conn
        return conn
    }

    fileprivate func handleClientFrame(
        _ frame: RelayWireFrame,
        nonce: Data,
        authenticatedRoute: RelayRoute?
    ) -> (responses: [RelayWireFrame], newlyAuthenticatedRoute: RelayRoute?) {
        switch frame {
        case .control(.auth(let endpointRaw, let pubB64, let sigB64)):
            if let forced = forceAuthFailureReason {
                return ([.control(.authFailed(reason: forced))], nil)
            }
            guard let endpoint = try? EndpointID(parsing: endpointRaw),
                let pub = try? P2PCrypto.decodeBase64(pubB64, expectedLength: 32),
                let sig = try? P2PCrypto.decodeBase64(sigB64, expectedLength: 64),
                P2PCrypto.verifyRelayAuth(
                    identityEd25519PublicKey: pub,
                    nonce: nonce,
                    endpointID: endpoint,
                    signature: sig
                )
            else {
                return ([.control(.authFailed(reason: "Ed25519 challenge verification failed"))], nil)
            }
            let route = RelayRoute.derive(for: endpoint)
            return (
                [
                    .control(
                        .authOk(
                            routeID: route.hexString,
                            maxFileTransferBytes: RelayWireFrame.defaultMaxFileTransferBytes
                        )
                    )
                ],
                route
            )

        case .control(.ping):
            return ([.control(.pong)], authenticatedRoute)

        case .control(.checkPeer(let toRouteHex)):
            let online = (try? RelayRoute(hex: toRouteHex)).map { onlinePeers.contains($0) } ?? false
            return ([.control(.peerStatus(toRouteID: toRouteHex, online: online))], authenticatedRoute)

        case .relayMessage(let to, _, _), .relayFileChunk(let to, _, _, _), .relayControl(let to, _, _):
            if let forcedErr = queuedForwardError {
                queuedForwardError = nil
                return ([.control(forcedErr)], authenticatedRoute)
            }
            if !onlinePeers.contains(to) {
                return ([.control(.peerOffline(toRouteID: to.hexString))], authenticatedRoute)
            }
            return ([], authenticatedRoute)

        default:
            return ([], authenticatedRoute)
        }
    }
}

private actor MockRelayConnection: RelayWebSocketConnection {
    private enum ConnectionClosedError: Error { case closed }

    private let nonce: Data
    private let server: MockRelayServerHarness
    private var authenticatedRoute: RelayRoute?
    private var inboundQueue: [RelayWebSocketMessage] = []
    private var receiveWaiter: CheckedContinuation<RelayWebSocketMessage, any Error>?
    private var isClosed = false

    init(nonce: Data, server: MockRelayServerHarness) {
        self.nonce = nonce
        self.server = server
        let challenge = try! RelayWireFrame.control(
            .challenge(nonce: P2PCrypto.encodeBase64(nonce))
        ).encode()
        self.inboundQueue.append(.binary(challenge))
    }

    func send(_ message: RelayWebSocketMessage) async throws {
        guard !isClosed else { throw ConnectionClosedError.closed }
        guard case .binary(let data) = message else { return }
        let frame = try RelayWireFrame.decode(data)
        let (responses, nextRoute) = await server.handleClientFrame(
            frame,
            nonce: nonce,
            authenticatedRoute: authenticatedRoute
        )
        authenticatedRoute = nextRoute
        for response in responses {
            let encoded = try response.encode()
            enqueue(.binary(encoded))
        }
    }

    func receive() async throws -> RelayWebSocketMessage {
        if !inboundQueue.isEmpty {
            return inboundQueue.removeFirst()
        }
        if isClosed {
            throw ConnectionClosedError.closed
        }
        return try await withCheckedThrowingContinuation { continuation in
            receiveWaiter = continuation
        }
    }

    func close(code: Int, reason: Data?) async {
        isClosed = true
        if let waiter = receiveWaiter {
            receiveWaiter = nil
            waiter.resume(throwing: ConnectionClosedError.closed)
        }
    }

    func simulateDrop() {
        isClosed = true
        if let waiter = receiveWaiter {
            receiveWaiter = nil
            waiter.resume(throwing: ConnectionClosedError.closed)
        }
    }

    private func enqueue(_ message: RelayWebSocketMessage) {
        if let waiter = receiveWaiter {
            receiveWaiter = nil
            waiter.resume(returning: message)
        } else {
            inboundQueue.append(message)
        }
    }
}
