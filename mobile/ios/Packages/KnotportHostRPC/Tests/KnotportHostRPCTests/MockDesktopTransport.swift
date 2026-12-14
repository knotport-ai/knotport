import CryptoKit
import Foundation
@testable import KnotportHostRPC

/// Deterministic mock WebSocket connection paired with an in-process Desktop/Relay simulator.
final class MockWebSocketConnection: WebSocketConnection, @unchecked Sendable {
    private let lock = NSLock()
    private var inboundQueue: [Result<WebSocketMessage, Error>] = []
    private var receiveWaiters: [CheckedContinuation<WebSocketMessage, Error>] = []
    private var closed = false
    private let onOutbound: @Sendable (WebSocketMessage, MockWebSocketConnection) -> Void
    private let onCloseCallback: (@Sendable () -> Void)?

    init(
        onOutbound: @escaping @Sendable (WebSocketMessage, MockWebSocketConnection) -> Void,
        onClose: (@Sendable () -> Void)? = nil
    ) {
        self.onOutbound = onOutbound
        self.onCloseCallback = onClose
    }

    func send(_ message: WebSocketMessage) async throws {
        let isClosed = lock.withLock { closed }
        if isClosed {
            throw WebSocketTransportError.closed(code: 1006, reason: "socket closed")
        }
        onOutbound(message, self)
    }

    func receive() async throws -> WebSocketMessage {
        try await withCheckedThrowingContinuation { continuation in
            let immediate: Result<WebSocketMessage, Error>? = lock.withLock {
                if !inboundQueue.isEmpty {
                    return inboundQueue.removeFirst()
                }
                if closed {
                    return .failure(WebSocketTransportError.closed(code: 1006, reason: "socket closed"))
                }
                receiveWaiters.append(continuation)
                return nil
            }
            if let immediate {
                continuation.resume(with: immediate)
            }
        }
    }

    func sendPing() async throws {
        let isClosed = lock.withLock { closed }
        if isClosed {
            throw WebSocketTransportError.pingFailed("socket closed")
        }
    }

    func close(code: WebSocketCloseCode, reason: String?) async {
        let waiters: [CheckedContinuation<WebSocketMessage, Error>] = lock.withLock {
            guard !closed else { return [] }
            closed = true
            let pending = receiveWaiters
            receiveWaiters.removeAll()
            return pending
        }
        for waiter in waiters {
            waiter.resume(throwing: WebSocketTransportError.closed(code: code.rawValue, reason: reason))
        }
        onCloseCallback?()
    }

    func enqueueInbound(_ message: WebSocketMessage) {
        let waiter: CheckedContinuation<WebSocketMessage, Error>? = lock.withLock {
            if closed { return nil }
            if !receiveWaiters.isEmpty {
                return receiveWaiters.removeFirst()
            }
            inboundQueue.append(.success(message))
            return nil
        }
        waiter?.resume(returning: message)
    }

    func simulateDrop(reason: String = "simulated drop") {
        let waiters: [CheckedContinuation<WebSocketMessage, Error>] = lock.withLock {
            if closed { return [] }
            closed = true
            let pending = receiveWaiters
            receiveWaiters.removeAll()
            return pending
        }
        for waiter in waiters {
            waiter.resume(throwing: WebSocketTransportError.closed(code: 1006, reason: reason))
        }
    }
}

/// Recorded RPC call handled by `SimulatedDesktopEnvironment`.
struct RecordedRPCCall: Sendable {
    let method: String
    let id: String
    let paramsJSON: String?
    let viaRelay: Bool
}

/// Full in-process simulator for a paired Mac Desktop host + stateless `knotport-relay` server.
/// Speaks real E2EE v2 (`MobileE2EESession` `.desktop` role), real Ed25519 device proof verification,
/// and real `knotport-relay` v0x01 challenge-response & `RelayMessage` framing.
actor SimulatedDesktopEnvironment: WebSocketTransport {
    typealias RPCHandler = @Sendable (String, [String: Any]?, String) async -> (ok: Bool, body: Any, streaming: Bool)

    let serverPrivateKey: Curve25519.KeyAgreement.PrivateKey
    let lanURL: URL
    let relayURL: URL
    let hostEndpointId: String
    let hostRouteIdData: Data
    let hostRouteIdHex: String
    let relayHostId: String
    let expectedDevicePublicKey: Data

    var lanReachable = true
    var relayReachable = true
    var relayPeerOffline = false
    var dropResponsesSilently = false
    var dropConnectionOnNextRequest = false

    private(set) var recordedCalls: [RecordedRPCCall] = []
    private(set) var lanConnectCount = 0
    private(set) var relayConnectCount = 0
    private var activeLANConnection: MockWebSocketConnection?
    private var activeRelayConnection: MockWebSocketConnection?
    private var activeDesktopSession: MobileE2EESession?
    private var activeClientRouteId: Data?
    private var activeConnectionIsRelay = false
    private var customHandler: RPCHandler?

    init(
        serverPrivateKey: Curve25519.KeyAgreement.PrivateKey = Curve25519.KeyAgreement.PrivateKey(),
        lanURL: URL = URL(string: "ws://192.168.1.42:41234")!,
        relayURL: URL = URL(string: "wss://relay.knotport.com/v1/p2p")!,
        hostEndpointId: String = "person:mac_owner:macbook_pro",
        relayHostId: String = "AbCdEfGhIjKlMnOp",
        expectedDevicePublicKey: Data
    ) {
        self.serverPrivateKey = serverPrivateKey
        self.lanURL = lanURL
        self.relayURL = relayURL
        self.hostEndpointId = hostEndpointId
        self.hostRouteIdData = KnotportRelayRoute.deriveRouteId(endpointId: hostEndpointId)
        self.hostRouteIdHex = KnotportRelayRoute.deriveHexRouteId(endpointId: hostEndpointId)
        self.relayHostId = relayHostId
        self.expectedDevicePublicKey = expectedDevicePublicKey
    }

    func makeProfile(
        deviceId: String = "ios-device-1",
        identityKey: Curve25519.Signing.PrivateKey,
        includeRelay: Bool = true
    ) -> PairedHostProfile {
        PairedHostProfile(
            id: "host-mac-1",
            displayName: "Example's MacBook Pro",
            lanEndpoints: [lanURL],
            relay: includeRelay
                ? PairingRelayMetadata(
                    relayURL: relayURL,
                    hostEndpointId: hostEndpointId,
                    routeId: hostRouteIdHex,
                    relayHostId: relayHostId
                )
                : nil,
            serverPublicKey: serverPrivateKey.publicKey.rawRepresentation,
            deviceId: deviceId,
            deviceIdentityPrivateKey: identityKey.rawRepresentation,
            deviceIdentityPublicKey: identityKey.publicKey.rawRepresentation,
            deviceToken: "bootstrap-token-1234567890",
            clientEndpointId: "person:mobile:\(deviceId)"
        )
    }

    func setLANReachable(_ reachable: Bool) {
        lanReachable = reachable
    }

    func setRelayReachable(_ reachable: Bool) {
        relayReachable = reachable
    }

    func setRelayPeerOffline(_ offline: Bool) {
        relayPeerOffline = offline
    }

    func setDropResponsesSilently(_ drop: Bool) {
        dropResponsesSilently = drop
    }

    func setDropConnectionOnNextRequest(_ drop: Bool) {
        dropConnectionOnNextRequest = drop
    }

    func setCustomRPCHandler(_ handler: RPCHandler?) {
        customHandler = handler
    }

    func dropActiveLANConnection() {
        activeLANConnection?.simulateDrop(reason: "LAN link dropped")
        activeLANConnection = nil
    }

    func dropActiveRelayConnection() {
        activeRelayConnection?.simulateDrop(reason: "Relay link dropped")
        activeRelayConnection = nil
    }

    func pushStreamEvent(subscriptionId: String, eventObject: [String: Any], streaming: Bool = true) async {
        guard let session = activeDesktopSession else { return }
        let conn = activeConnectionIsRelay ? activeRelayConnection : activeLANConnection
        guard let conn else { return }

        let envelope: [String: Any] = [
            "id": subscriptionId,
            "ok": true,
            "result": eventObject,
            "streaming": streaming
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: envelope),
              let text = String(data: data, encoding: .utf8),
              let sealed = try? await session.sealText(text)
        else { return }

        if activeConnectionIsRelay, let clientRouteId = activeClientRouteId {
            if let relayData = try? KnotportRelayCodec.encode(
                .relayMessage(toRouteId: clientRouteId, fromRouteId: hostRouteIdData, payload: Data(sealed.utf8))
            ) {
                conn.enqueueInbound(.binary(relayData))
            }
        } else {
            conn.enqueueInbound(.text(sealed))
        }
    }

    func connect(to url: URL, headers: [String: String]) async throws -> any WebSocketConnection {
        if url == lanURL {
            lanConnectCount += 1
            guard lanReachable else {
                throw WebSocketTransportError.connectionFailed("LAN unreachable")
            }
            let sessionState = ConnectionStateBox(isRelay: false)
            let conn = MockWebSocketConnection { [weak self] message, socket in
                Task { await self?.handleClientOutbound(message, socket: socket, state: sessionState) }
            }
            activeLANConnection = conn
            return conn
        }

        if url == relayURL {
            relayConnectCount += 1
            guard relayReachable else {
                throw WebSocketTransportError.connectionFailed("Relay unreachable")
            }
            let challengeNonce = MobileE2EESession.randomBytes(count: 32)
            let sessionState = ConnectionStateBox(isRelay: true, challengeNonce: challengeNonce)
            let conn = MockWebSocketConnection { [weak self] message, socket in
                Task { await self?.handleClientOutbound(message, socket: socket, state: sessionState) }
            }
            activeRelayConnection = conn
            // Relay immediately sends v0x01 Control(.challenge) upon WebSocket open.
            let challengeFrame = try KnotportRelayCodec.encode(.control(.challenge(nonce: challengeNonce)))
            conn.enqueueInbound(.binary(challengeFrame))
            return conn
        }

        throw WebSocketTransportError.connectionFailed("Unknown mock URL \(url)")
    }

    private func handleClientOutbound(
        _ message: WebSocketMessage,
        socket: MockWebSocketConnection,
        state: ConnectionStateBox
    ) async {
        if state.isRelay {
            guard case .binary(let raw) = message,
                  let frame = try? KnotportRelayCodec.decode(raw)
            else {
                socket.simulateDrop(reason: "invalid relay frame")
                return
            }

            switch frame {
            case .control(.auth(let endpointId, let pubB64, let sigB64)):
                guard let pubData = Data(base64Encoded: pubB64),
                      let nonce = state.challengeNonce,
                      KnotportRelayCodec.verifyChallengeSignature(
                        nonce: nonce,
                        endpointId: endpointId,
                        publicKeyData: pubData,
                        signatureB64: sigB64
                      )
                else {
                    if let fail = try? KnotportRelayCodec.encode(.control(.authFailed(reason: "bad signature"))) {
                        socket.enqueueInbound(.binary(fail))
                    }
                    return
                }
                let clientRouteId = KnotportRelayRoute.deriveRouteId(endpointId: endpointId)
                let clientRouteIdHex = KnotportRelayRoute.hexEncode(clientRouteId)
                state.clientRouteId = clientRouteId
                if let ok = try? KnotportRelayCodec.encode(
                    .control(.authOK(routeIdHex: clientRouteIdHex, maxFileTransferBytes: KnotportRelayRoute.maxFileTransferBytes))
                ) {
                    socket.enqueueInbound(.binary(ok))
                }
                return

            case .relayMessage(_, _, let payload):
                if relayPeerOffline {
                    if let offline = try? KnotportRelayCodec.encode(.control(.peerOffline(toRouteIdHex: hostRouteIdHex))) {
                        socket.enqueueInbound(.binary(offline))
                    }
                    return
                }
                guard let innerText = String(data: payload, encoding: .utf8) else { return }
                await handleInnerHostText(innerText, socket: socket, state: state)

            default:
                return
            }
        } else {
            guard case .text(let text) = message else { return }
            await handleInnerHostText(text, socket: socket, state: state)
        }
    }

    private func handleInnerHostText(
        _ text: String,
        socket: MockWebSocketConnection,
        state: ConnectionStateBox
    ) async {
        // Phase 1: awaiting e2ee_hello
        if state.desktopE2EE == nil {
            guard let data = text.data(using: .utf8),
                  let (session, ready) = try? MobileE2EESession.acceptClientHello(
                    data,
                    serverPrivateKey: serverPrivateKey,
                    expectedTransport: state.isRelay ? .relay : .direct,
                    expectedRelayHostId: state.isRelay ? relayHostId : nil
                  ),
                  let readyData = try? JSONEncoder().encode(ready),
                  let readyString = String(data: readyData, encoding: .utf8)
            else {
                socket.simulateDrop(reason: "invalid e2ee_hello")
                return
            }
            state.desktopE2EE = session
            await sendInnerHostText(readyString, socket: socket, state: state)
            return
        }

        guard let session = state.desktopE2EE,
              let plaintext = try? await session.openText(text),
              let data = plaintext.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            socket.simulateDrop(reason: "decrypt failure")
            return
        }

        // Phase 2: awaiting e2ee_auth
        if !state.authenticated {
            guard (obj["type"] as? String) == "e2ee_auth",
                  (obj["v"] as? Int) == 2,
                  let hash = await session.transcriptHash,
                  let hashB64 = await session.transcriptHashB64,
                  (obj["transcriptHashB64"] as? String) == hashB64
            else {
                socket.simulateDrop(reason: "invalid auth")
                return
            }
            if let proofB64 = obj["deviceProofB64"] as? String {
                let valid = DeviceKeyProof.verify(
                    publicKeyData: expectedDevicePublicKey,
                    signatureB64: proofB64,
                    purpose: .auth,
                    transcriptHash: hash
                )
                guard valid else {
                    let errReply = "{\"type\":\"e2ee_error\",\"error\":{\"code\":\"bad_proof\"}}"
                    if let sealed = try? await session.sealText(errReply) {
                        await sendInnerHostText(sealed, socket: socket, state: state)
                    }
                    return
                }
            }
            state.authenticated = true
            activeDesktopSession = session
            activeClientRouteId = state.clientRouteId
            activeConnectionIsRelay = state.isRelay

            let authOK: [String: Any] = [
                "type": "e2ee_authenticated",
                "v": 2,
                "transcriptHashB64": hashB64
            ]
            if let replyData = try? JSONSerialization.data(withJSONObject: authOK),
               let replyText = String(data: replyData, encoding: .utf8),
               let sealed = try? await session.sealText(replyText)
            {
                await sendInnerHostText(sealed, socket: socket, state: state)
            }
            return
        }

        // Phase 3: authenticated RPC requests
        guard let id = obj["id"] as? String,
              let method = obj["method"] as? String
        else {
            return
        }
        let params = obj["params"] as? [String: Any]
        let paramsJSON: String? = params.flatMap { p in
            (try? JSONSerialization.data(withJSONObject: p, options: [.sortedKeys]))
                .flatMap { String(data: $0, encoding: .utf8) }
        }
        recordedCalls.append(RecordedRPCCall(method: method, id: id, paramsJSON: paramsJSON, viaRelay: state.isRelay))

        if dropConnectionOnNextRequest && method != "status.get" {
            dropConnectionOnNextRequest = false
            socket.simulateDrop(reason: "dropped right after receiving request")
            return
        }

        if dropResponsesSilently {
            return
        }

        let response: (ok: Bool, body: Any, streaming: Bool)
        if let customHandler {
            response = await customHandler(method, params, id)
        } else {
            response = defaultResponse(for: method, params: params)
        }

        var envelope: [String: Any] = ["id": id, "ok": response.ok]
        if response.ok {
            envelope["result"] = response.body
            if response.streaming {
                envelope["streaming"] = true
            }
        } else {
            envelope["error"] = response.body
        }

        if let replyData = try? JSONSerialization.data(withJSONObject: envelope),
           let replyText = String(data: replyData, encoding: .utf8),
           let sealed = try? await session.sealText(replyText)
        {
            await sendInnerHostText(sealed, socket: socket, state: state)
        }
    }

    private func sendInnerHostText(
        _ text: String,
        socket: MockWebSocketConnection,
        state: ConnectionStateBox
    ) async {
        if state.isRelay, let clientRouteId = state.clientRouteId {
            if let relayFrame = try? KnotportRelayCodec.encode(
                .relayMessage(toRouteId: clientRouteId, fromRouteId: hostRouteIdData, payload: Data(text.utf8))
            ) {
                socket.enqueueInbound(.binary(relayFrame))
            }
        } else {
            socket.enqueueInbound(.text(text))
        }
    }

    private func defaultResponse(for method: String, params: [String: Any]?) -> (Bool, Any, Bool) {
        switch method {
        case "status.get":
            return (true, [
                "protocolVersion": 2,
                "appVersion": "1.12.0",
                "hostPlatform": "darwin",
                "machineName": "Example's MacBook Pro",
                "capabilities": ["bots.v2", "transport.compressed-frames.v1"],
                "hostDescriptor": ["installationId": "host-mac-1"]
            ], false)
        case "accounts.list":
            return (true, [
                "providers": [
                    [
                        "provider": "claude",
                        "accountLabel": "Primary Claude",
                        "utilizationPercent": 42.5,
                        "isActive": true,
                        "isRateLimited": false
                    ],
                    [
                        "provider": "codex",
                        "accountLabel": "Backup Codex",
                        "utilizationPercent": 10.0,
                        "isActive": false,
                        "isRateLimited": false
                    ]
                ],
                "autoFailover": [
                    "enabled": true,
                    "activeProvider": "claude",
                    "fallbackProviders": ["codex", "gemini"]
                ]
            ], false)
        case "bots.list":
            return (true, [
                "bots": [
                    [
                        "id": "bot-kordi",
                        "name": "Kordi",
                        "handle": "@kordi",
                        "role": "Chief of Staff",
                        "status": "needs_you",
                        "unreadCount": 2,
                        "needsYouCount": 1,
                        "folderWorkspaceId": "ws-kordi"
                    ]
                ]
            ], false)
        case "bots.chats":
            return (true, [
                "botId": params?["botId"] as? String ?? "bot-kordi",
                "messages": [
                    [
                        "id": "msg-1",
                        "botId": "bot-kordi",
                        "sender": "bot",
                        "text": "Morning digest is ready.",
                        "createdAt": 1_765_000_000_000.0,
                        "attachments": []
                    ]
                ],
                "nextCursor": "cursor-2",
                "hasMore": true
            ], false)
        case "agent.send":
            return (true, ["messageId": "msg-sent-\(UUID().uuidString.prefix(6))"], false)
        case "bots.items.owner.list":
            return (true, [
                "botId": params?["botId"] as? String ?? "bot-kordi",
                "openItems": [
                    [
                        "id": "item-101",
                        "botId": "bot-kordi",
                        "title": "Approve release notes for v1.12",
                        "summary": "Ready to ship after your confirmation.",
                        "status": "needs_you",
                        "questionId": "q-release",
                        "questionPrompt": "Should I publish the v1.12 release notes now?",
                        "quickReplyOptions": [
                            ["index": 0, "label": "Approve & publish", "style": "primary"],
                            ["index": 1, "label": "Hold until tomorrow", "style": "secondary"]
                        ],
                        "unread": true
                    ]
                ],
                "closedItems": []
            ], false)
        case "bots.items.owner.comment":
            return (true, ["eventId": "evt-decision-\(UUID().uuidString.prefix(6))"], false)
        case "orchestration.workerDockRead":
            return (true, [
                "workers": [
                    [
                        "id": "worker-1",
                        "botId": "bot-kordi",
                        "title": "Build KnotportHostRPC Swift Package",
                        "agent": "gemini",
                        "state": "working",
                        "hostLabel": "MacBook Pro"
                    ]
                ]
            ], false)
        case "files.readDir":
            return (true, [
                "entries": [
                    ["name": "SOUL.md", "path": "SOUL.md", "isDirectory": false, "byteSize": 2048],
                    ["name": "memory", "path": "memory", "isDirectory": true]
                ]
            ], false)
        case "runtime.clientEvents.subscribe":
            return (true, ["type": "bot.activity", "botId": "bot-kordi", "summary": "Synced"], true)
        default:
            return (false, ["code": "method_not_found", "message": "Unknown method \(method)"], false)
        }
    }
}

private final class ConnectionStateBox: @unchecked Sendable {
    let isRelay: Bool
    let challengeNonce: Data?
    var clientRouteId: Data?
    var desktopE2EE: MobileE2EESession?
    var authenticated = false

    init(isRelay: Bool, challengeNonce: Data? = nil) {
        self.isRelay = isRelay
        self.challengeNonce = challengeNonce
    }
}
