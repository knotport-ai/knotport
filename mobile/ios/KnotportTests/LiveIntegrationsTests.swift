import CryptoKit
import Foundation
import Testing
@testable import Knotport
import KnotportHostRPC
import KnotportPrivateP2P

@Suite("Live HostRPC & PrivateP2P Integrations")
struct LiveIntegrationsTests {

    // MARK: - KnotportHostRPCBridge Integration Tests

    @Test("LiveHostRPCBridge pairs via PairingCodeParser, submits Needs you decisions, and flushes offline queue on reconnect")
    func hostRPCPairingDecisionsAndOfflineQueue() async throws {
        let desktopServer = InProcessDesktopHostMock()
        let hostStore = InMemoryPairedHostStore()
        let queueStore = InMemoryPendingBotCommandStore()
        let offlineQueue = PendingBotCommandQueue(store: queueStore)

        let fastConfig = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(400),
            relayConnectTimeout: .milliseconds(400),
            directUpgradeInterval: .seconds(60),
            heartbeatPingInterval: .seconds(60),
            silenceCutoffInterval: .seconds(120),
            foregroundProbeTimeout: .milliseconds(400),
            requestTimeout: .seconds(3),
            backoffBase: .milliseconds(100),
            backoffFloor: .milliseconds(50),
            backoffCeiling: .milliseconds(500)
        )

        let bridge = LiveHostRPCBridge(
            hostStore: hostStore,
            offlineQueue: offlineQueue,
            transportFactory: { desktopServer },
            transportConfiguration: fastConfig,
            previewMode: false,
            useSimulatedPreviewTransport: false
        )

        // 1. Validate & pair from a real knotport://pair?code=... URI.
        let pairingURI = try desktopServer.makePairingURI(displayName: "Integration Mac Studio")
        let preview = try bridge.validatePairingURI(pairingURI)
        #expect(preview.displayName == "Integration Mac Studio")
        #expect(preview.lanEndpointCount == 1)

        let pairedNode = try await bridge.pairMac(pairingToken: pairingURI)
        #expect(pairedNode.name == "Integration Mac Studio")
        #expect(pairedNode.transport == .lan)
        #expect(try await hostStore.listHosts().count == 1)

        // 2. Refresh live host state (bots, Needs you items, active workers, provider failover).
        let state = try await bridge.refreshHostState()
        #expect(state.bots.count == 1)
        #expect(state.bots.first?.id == "bot_release")
        #expect(state.decisions.count == 1)
        #expect(state.decisions.first?.id == "item_publish_1")
        #expect(state.activeWorkers.count == 1)
        #expect(state.providerFailoverEnabled == true)
        #expect(state.activeProviderLabel == "Claude Opus")

        // 3. Submit a live "Needs you" quick-reply decision over encrypted E2EE v2.
        let decisionDelivery = try await bridge.replyToBotDecision(
            botId: "bot_release",
            decisionId: "item_publish_1",
            optionId: "0",
            optionIndex: 0,
            customReply: "Approve publish",
            questionId: "q_1"
        )
        #expect(decisionDelivery == .sent)
        let recordedLiveMethods = await desktopServer.recordedMethods()
        #expect(recordedLiveMethods.contains("bots.items.owner.comment"))

        // 4. Simulate Mac going offline -> decision & bot message queue into PendingBotCommandQueue.
        await desktopServer.setReachable(false)
        await desktopServer.dropActiveConnection()
        await bridge.stop()
        try await Task.sleep(for: .milliseconds(50))

        let queuedDecision = try await bridge.replyToBotDecision(
            botId: "bot_release",
            decisionId: "item_publish_2",
            optionId: "1",
            optionIndex: 1,
            customReply: "Hold for review",
            questionId: "q_2"
        )
        #expect(queuedDecision == .queuedOffline)

        let queuedMessage = try await bridge.sendBotMessage(
            botId: "bot_release",
            text: "Queued while Mac slept"
        )
        #expect(queuedMessage == .queuedOffline)
        #expect(await bridge.pendingCommandCount() == 2)

        // 5. Mac comes back online -> reconnectPairedNode flushes both queued commands in FIFO order.
        await desktopServer.setReachable(true)
        let reconnected = try await bridge.reconnectPairedNode()
        #expect(reconnected.transport == .lan)
        #expect(await bridge.pendingCommandCount() == 0)

        let finalMethods = await desktopServer.recordedMethods()
        #expect(finalMethods.filter { $0 == "bots.items.owner.comment" }.count == 2)
        #expect(finalMethods.contains("agent.send"))

        await bridge.stop()
    }

    // MARK: - KnotportPrivateP2PBridge Integration Tests

    @Test("LivePrivateP2PBridge registers Ed25519/X25519 keys, toggles 1:1 private mode, and round-trips E2EE messages")
    func privateP2PRegistrationToggleAndRoundTrip() async throws {
        let directoryMock = InMemoryKeyDirectoryHTTPMock()
        let env = KnotportAppEnvironment(
            channel: .dev,
            bundleIdentifier: KnotportAppEnvironment.devBundleIdentifier,
            cloudBaseURL: URL(string: "http://127.0.0.1:27081")!,
            oauthCallbackURL: URL(string: "knotport-gateway-dev://oauth/callback")!,
            shareAppGroup: "group.ai.knotport.gatewaydev.share",
            shareCredentialService: "ai.knotport.gatewaydev.share-session"
        )

        let aliceBridge = LivePrivateP2PBridge(
            environment: env,
            accountId: "acct_alice",
            deviceId: "iphone-alice",
            accessToken: "tok_alice",
            identityStore: InMemoryPrivateIdentityKeyStore(),
            httpTransport: directoryMock,
            relayTransport: nil,
            previewMode: false,
            useLocalDirectoryInPreview: false
        )

        let bobBridge = LivePrivateP2PBridge(
            environment: env,
            accountId: "acct_bob",
            deviceId: "iphone-bob",
            accessToken: "tok_bob",
            identityStore: InMemoryPrivateIdentityKeyStore(),
            httpTransport: directoryMock,
            relayTransport: nil,
            previewMode: false,
            useLocalDirectoryInPreview: false
        )

        // 1. Configure and register both devices' Ed25519/X25519 key bundles with P2PKeyDirectoryClient.
        await aliceBridge.configure(accountId: "acct_alice", accessToken: "tok_alice")
        await bobBridge.configure(accountId: "acct_bob", accessToken: "tok_bob")

        let aliceStatus = await aliceBridge.deviceIdentityStatus()
        let bobStatus = await bobBridge.deviceIdentityStatus()
        #expect(aliceStatus.endpointID == "person:acct_alice:iphone-alice")
        #expect(bobStatus.endpointID == "person:acct_bob:iphone-bob")
        #expect(!aliceStatus.ed25519Fingerprint.isEmpty)
        #expect(!aliceStatus.x25519Fingerprint.isEmpty)
        if case .registered = aliceStatus.directoryRegistration {
            // Expected registered state.
        } else {
            Issue.record("Expected Alice's key bundle to be registered in key directory, got \(aliceStatus.directoryRegistration)")
        }
        #expect(await directoryMock.storedCount() == 2)

        // 2. Round-trip X3DH + Double Ratchet seal/open between Alice and Bob (and bidirectional reply).
        let bobStream = await bobBridge.incomingMessages()
        let plaintext = "Confidential iOS 27 launch checklist"
        let receipt = try await aliceBridge.sendPrivateMessage(
            to: "acct_bob",
            kind: .person,
            body: plaintext,
            messageId: "msg-p2p-1"
        )
        #expect(receipt.messageID == "msg-p2p-1")
        #expect(!receipt.envelope.ciphertextBase64.contains(plaintext))
        #expect(receipt.envelope.x3dhInit != nil)

        let decryptedPayload = try await bobBridge.handleIncomingEnvelope(receipt.envelope)
        guard case .chatMessage(let openedMsg) = decryptedPayload else {
            Issue.record("Expected decrypted chatMessage payload")
            return
        }
        #expect(openedMsg.body == plaintext)
        #expect(openedMsg.messageId == "msg-p2p-1")

        var iterator = bobStream.makeAsyncIterator()
        let streamed = await iterator.next()
        #expect(streamed?.body == plaintext)
        #expect(streamed?.senderPeerId == "acct_alice")

        // Bob replies back over the established Double Ratchet session.
        let bobReply = try await bobBridge.sendPrivateMessage(
            to: "acct_alice",
            kind: .person,
            body: "Checklist verified on Bob's iPhone",
            messageId: "msg-p2p-2"
        )
        let aliceOpened = try await aliceBridge.handleIncomingEnvelope(bobReply.envelope)
        if case .chatMessage(let replyMsg) = aliceOpened {
            #expect(replyMsg.body == "Checklist verified on Bob's iPhone")
        } else {
            Issue.record("Expected Alice to decrypt Bob's Double Ratchet reply")
        }

        // 3. Toggle 1:1 person<->person Private Mode and verify safety numbers.
        #expect(await aliceBridge.sessionState(for: "acct_bob", kind: .person) == .standard)
        let enabledState = try await aliceBridge.enablePrivateMode(for: "acct_bob", kind: .person)
        #expect(enabledState.isPrivateActive)
        let info = try #require(enabledState.verificationInfo)
        #expect(info.peerEndpointID == "person:acct_bob:iphone-bob")
        #expect(info.trustStatus == .tofuPinned)
        #expect(info.safetyNumber.filter(\.isNumber).count == 60)

        let verifiedState = try await aliceBridge.verifyPeer(for: "acct_bob", kind: .person, acceptKeyChange: false)
        #expect(verifiedState.verificationInfo?.trustStatus == .verified)

        // 4. Verify person<->Bot Private Mode seal/open and toggle.
        let botEndpoint = try EndpointID(kind: .bot, subjectID: "bot_release", deviceID: "mac-studio")
        let botIdentity = try LocalPrivateIdentity.generate(endpointID: botEndpoint)
        await aliceBridge.registerPeerBundle(botIdentity.makePublicBundle(ownerAccountID: "acct_alice"))

        let botReceipt = try await aliceBridge.sendPrivateMessage(
            to: "bot_release",
            kind: .bot,
            body: "Run private workspace audit",
            messageId: "msg-bot-p2p-1"
        )
        let botStore = InMemoryPrivateIdentityKeyStore()
        try await botStore.saveIdentity(botIdentity)
        let liveBotManager = PrivateChatSessionManager(
            localEndpointID: botEndpoint,
            identityStore: botStore
        )
        _ = try await liveBotManager.start(publishKeyBundle: false, connectRelay: false)
        let botOpened = try await liveBotManager.handleIncomingEnvelope(botReceipt.envelope)
        if case .chatMessage(let msg) = botOpened {
            #expect(msg.body == "Run private workspace audit")
        } else {
            Issue.record("Expected Bot to decrypt person<->Bot private message")
        }

        let botPrivateState = try await aliceBridge.enablePrivateMode(for: "bot_release", kind: .bot)
        #expect(botPrivateState.isPrivateActive)
        #expect(botPrivateState.verificationInfo?.peerKind == .bot)

        // 5. Disable private mode cleanly.
        await aliceBridge.disablePrivateMode(for: "acct_bob", kind: .person)
        #expect(await aliceBridge.sessionState(for: "acct_bob", kind: .person) == .standard)
    }
}

// MARK: - Deterministic In-Process Test Doubles

private final class InProcessWebSocketConnection: WebSocketConnection, @unchecked Sendable {
    private let lock = NSLock()
    private var inboundQueue: [Result<WebSocketMessage, Error>] = []
    private var waiters: [CheckedContinuation<WebSocketMessage, Error>] = []
    private var closed = false
    private let onOutbound: @Sendable (WebSocketMessage, InProcessWebSocketConnection) -> Void

    init(onOutbound: @escaping @Sendable (WebSocketMessage, InProcessWebSocketConnection) -> Void) {
        self.onOutbound = onOutbound
    }

    func send(_ message: WebSocketMessage) async throws {
        let isClosed = lock.withLock { closed }
        if isClosed {
            throw WebSocketTransportError.closed(code: 1006, reason: "closed")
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
                    return .failure(WebSocketTransportError.closed(code: 1006, reason: "closed"))
                }
                waiters.append(continuation)
                return nil
            }
            if let immediate {
                continuation.resume(with: immediate)
            }
        }
    }

    func sendPing() async throws {
        if lock.withLock({ closed }) {
            throw WebSocketTransportError.pingFailed("closed")
        }
    }

    func close(code: WebSocketCloseCode, reason: String?) async {
        drop(reason: reason ?? "closed")
    }

    func enqueueInbound(_ message: WebSocketMessage) {
        let waiter: CheckedContinuation<WebSocketMessage, Error>? = lock.withLock {
            if closed { return nil }
            if !waiters.isEmpty {
                return waiters.removeFirst()
            }
            inboundQueue.append(.success(message))
            return nil
        }
        waiter?.resume(returning: message)
    }

    func drop(reason: String = "dropped") {
        let pending: [CheckedContinuation<WebSocketMessage, Error>] = lock.withLock {
            guard !closed else { return [] }
            closed = true
            let current = waiters
            waiters.removeAll()
            return current
        }
        for waiter in pending {
            waiter.resume(throwing: WebSocketTransportError.closed(code: 1006, reason: reason))
        }
    }
}

private actor InProcessDesktopHostMock: WebSocketTransport {
    let serverPrivateKey = Curve25519.KeyAgreement.PrivateKey()
    let lanURL = URL(string: "ws://192.168.1.99:41234")!
    private var reachable = true
    private var activeConnection: InProcessWebSocketConnection?
    private var desktopSession: MobileE2EESession?
    private var authenticated = false
    private var methodsCalled: [String] = []

    nonisolated func makePairingURI(displayName: String) throws -> String {
        let payload: [String: Any] = [
            "v": 2,
            "hostId": "mac-integration-1",
            "displayName": displayName,
            "endpoint": lanURL.absoluteString,
            "deviceToken": "tok_integration_pairing_secret",
            "publicKeyB64": serverPrivateKey.publicKey.rawRepresentation.base64EncodedString(),
            "scope": "mobile",
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        let b64url = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return "knotport://pair?code=\(b64url)"
    }

    func setReachable(_ value: Bool) {
        reachable = value
    }

    func dropActiveConnection() {
        activeConnection?.drop(reason: "mac_asleep")
        activeConnection = nil
        desktopSession = nil
        authenticated = false
    }

    func recordedMethods() -> [String] {
        methodsCalled
    }

    func connect(to url: URL, headers: [String: String]) async throws -> any WebSocketConnection {
        guard reachable else {
            throw WebSocketTransportError.connectionFailed("Mac is offline")
        }
        desktopSession = nil
        authenticated = false

        let connection = InProcessWebSocketConnection { [weak self] message, conn in
            Task {
                await self?.handleOutbound(message, connection: conn)
            }
        }
        activeConnection = connection
        return connection
    }

    private func handleOutbound(_ message: WebSocketMessage, connection: InProcessWebSocketConnection) async {
        guard case .text(let rawText) = message else { return }

        // Phase 1: plaintext e2ee_hello -> e2ee_ready
        if desktopSession == nil {
            guard let rawData = rawText.data(using: .utf8),
                  let (session, ready) = try? MobileE2EESession.acceptClientHello(
                      rawData,
                      serverPrivateKey: serverPrivateKey,
                      expectedTransport: .direct
                  ),
                  let readyData = try? JSONEncoder().encode(ready),
                  let readyText = String(data: readyData, encoding: .utf8) else {
                connection.drop(reason: "invalid_hello")
                return
            }
            desktopSession = session
            connection.enqueueInbound(.text(readyText))
            return
        }

        guard let session = desktopSession,
              let decrypted = try? await session.openText(rawText),
              let reqData = decrypted.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: reqData) as? [String: Any] else {
            connection.drop(reason: "decrypt_failed")
            return
        }

        // Phase 2: encrypted e2ee_auth -> e2ee_authenticated
        if !authenticated {
            guard (obj["type"] as? String) == "e2ee_auth",
                  let hashB64 = await session.transcriptHashB64 else {
                connection.drop(reason: "invalid_auth")
                return
            }
            authenticated = true
            let authOK: [String: Any] = [
                "type": "e2ee_authenticated",
                "v": 2,
                "transcriptHashB64": hashB64,
            ]
            guard let replyData = try? JSONSerialization.data(withJSONObject: authOK),
                  let replyJSON = String(data: replyData, encoding: .utf8),
                  let sealed = try? await session.sealText(replyJSON) else {
                return
            }
            connection.enqueueInbound(.text(sealed))
            return
        }

        // Phase 3: encrypted JSON-RPC requests
        guard let reqId = obj["id"] as? String,
              let method = obj["method"] as? String else {
            return
        }
        methodsCalled.append(method)
        let resultBody = responseBody(for: method)
        let envelope: [String: Any] = [
            "id": reqId,
            "ok": true,
            "result": resultBody,
        ]
        guard let replyData = try? JSONSerialization.data(withJSONObject: envelope),
              let replyJSON = String(data: replyData, encoding: .utf8),
              let sealed = try? await session.sealText(replyJSON) else {
            return
        }
        connection.enqueueInbound(.text(sealed))
    }

    private func responseBody(for method: String) -> Any {
        switch method {
        case "status.get":
            return [
                "machineName": "Integration Mac Studio",
                "hostPlatform": "darwin",
                "appVersion": "0.1.0",
                "protocolVersion": 2,
                "autoFailover": [
                    "enabled": true,
                    "activeProvider": "Claude Opus",
                    "fallbackProviders": ["Codex", "Gemini"],
                ],
            ] as [String: Any]
        case "bots.list":
            return [
                "bots": [
                    [
                        "id": "bot_release",
                        "name": "Release Bot",
                        "role": "claude",
                        "status": "needs_you",
                        "unreadCount": 1,
                        "needsYouCount": 1,
                    ]
                ]
            ]
        case "bots.items.owner.list":
            return [
                "botId": "bot_release",
                "openItems": [
                    [
                        "id": "item_publish_1",
                        "botId": "bot_release",
                        "title": "Publish release snapshot",
                        "summary": "Ready to publish static changelog.",
                        "status": "needs_you",
                        "questionId": "q_1",
                        "questionPrompt": "Approve static snapshot publish?",
                        "unread": true,
                        "quickReplyOptions": [
                            ["index": 0, "label": "Approve publish", "style": "primary"],
                            ["index": 1, "label": "Hold for review", "style": "secondary"],
                        ],
                    ]
                ],
                "closedItems": [],
            ] as [String: Any]
        case "orchestration.workerDockRead":
            return [
                "workers": [
                    [
                        "id": "worker-1",
                        "botId": "bot_release",
                        "title": "Verify iOS 27 Simulator build",
                        "agent": "claude",
                        "state": "needs_you",
                        "summary": "Waiting for approval",
                    ]
                ]
            ]
        case "files.readDir":
            return ["entries": []]
        case "bots.items.owner.comment":
            return ["eventId": "evt_\(UUID().uuidString.prefix(6))"]
        case "agent.send":
            return ["messageId": "msg_\(UUID().uuidString.prefix(6))"]
        default:
            return [:] as [String: Any]
        }
    }
}

private actor InMemoryKeyDirectoryHTTPMock: P2PHTTPTransport {
    private var bundles: [String: EndpointKeyBundle] = [:]

    func storedCount() -> Int {
        bundles.count
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url else {
            throw P2PKeyDirectoryError.invalidURL("nil")
        }
        let path = url.path
        let method = request.httpMethod ?? "GET"

        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601

        if method == "PUT", path.hasPrefix("/v1/p2p/keys/") {
            let encodedEndpoint = String(path.dropFirst("/v1/p2p/keys/".count))
            let endpointStr = encodedEndpoint.removingPercentEncoding ?? encodedEndpoint
            let endpointID = try EndpointID(parsing: endpointStr)
            let reqBody = try decoder.decode(UpsertEndpointKeyBundleRequest.self, from: request.httpBody ?? Data())
            let edPub = try P2PCrypto.decodeBase64(reqBody.identityEd25519Pub, expectedLength: 32)
            let fingerprint = try P2PCrypto.computeFingerprint(identityEd25519PublicKey: edPub)
            let now = Date()
            let bundle = EndpointKeyBundle(
                endpointID: endpointID,
                endpointKind: reqBody.endpointKind,
                ownerAccountID: endpointID.subjectID,
                fingerprint: fingerprint,
                identityEd25519Pub: reqBody.identityEd25519Pub,
                identityX25519Pub: reqBody.identityX25519Pub,
                signedPreKeyID: reqBody.signedPreKeyID,
                signedPreKeyPub: reqBody.signedPreKeyPub,
                signedPreKeySig: reqBody.signedPreKeySig,
                botOwnerCertSig: reqBody.botOwnerCertSig,
                relayHints: reqBody.relayHints,
                oneTimePreKey: reqBody.oneTimePreKeys.first,
                remainingOPKCount: Int64(reqBody.oneTimePreKeys.count),
                createdAt: now,
                updatedAt: now
            )
            bundles[endpointID.canonical] = bundle
            let data = try encoder.encode(bundle)
            return (data, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }

        if method == "GET", path.hasPrefix("/v1/p2p/keys/account/") {
            let accountId = String(path.dropFirst("/v1/p2p/keys/account/".count)).removingPercentEncoding ?? ""
            let matched = bundles.values.filter { $0.ownerAccountID == accountId }
            let resp = AccountEndpointBundlesResponse(accountID: accountId, bundles: Array(matched))
            let data = try encoder.encode(resp)
            return (data, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }

        if method == "GET", path.hasPrefix("/v1/p2p/keys/") {
            let encodedEndpoint = String(path.dropFirst("/v1/p2p/keys/".count))
            let endpointStr = encodedEndpoint.removingPercentEncoding ?? encodedEndpoint
            if let found = bundles[endpointStr] {
                let data = try encoder.encode(found)
                return (data, HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
            }
            return (Data("{}".utf8), HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!)
        }

        return (Data("{}".utf8), HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!)
    }
}
