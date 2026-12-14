import Foundation

/// Trust-On-First-Use (TOFU) and explicit safety-number verification state for a peer's Ed25519 key.
public enum PeerTrustState: String, Codable, Sendable, Equatable {
    case unpinned = "UNPINNED"
    case tofuPinned = "TOFU_PINNED"
    case verified = "VERIFIED"
    case keyChanged = "KEY_CHANGED"
}

/// Pinned peer identity record maintained locally by `PrivateChatSessionManager`.
public struct PinnedPeerIdentity: Codable, Sendable, Equatable {
    public let peerEndpointID: EndpointID
    public var identityEd25519Pub: String
    public var identityX25519Pub: String
    public var fingerprint: String
    public var trustState: PeerTrustState
    public var observedNewEd25519Pub: String?
    public var relayHints: [String]
    public var verifiedAt: Date?
    public var updatedAt: Date

    public init(
        peerEndpointID: EndpointID,
        identityEd25519Pub: String,
        identityX25519Pub: String,
        fingerprint: String,
        trustState: PeerTrustState,
        observedNewEd25519Pub: String? = nil,
        relayHints: [String] = [],
        verifiedAt: Date? = nil,
        updatedAt: Date = Date()
    ) {
        self.peerEndpointID = peerEndpointID
        self.identityEd25519Pub = identityEd25519Pub
        self.identityX25519Pub = identityX25519Pub
        self.fingerprint = fingerprint
        self.trustState = trustState
        self.observedNewEd25519Pub = observedNewEd25519Pub
        self.relayHints = relayHints
        self.verifiedAt = verifiedAt
        self.updatedAt = updatedAt
    }
}

/// Safety-number verification snapshot for display in iOS `ConversationView`.
public struct PeerSafetyInfo: Sendable, Equatable {
    public let localEndpointID: EndpointID
    public let peerEndpointID: EndpointID
    public let safetyNumber: String
    public let hexFingerprint: String
    public let peerFingerprint: String
    public let trustState: PeerTrustState
    public let observedNewEd25519Pub: String?
    public let verifiedAt: Date?

    public init(
        localEndpointID: EndpointID,
        peerEndpointID: EndpointID,
        safetyNumber: String,
        hexFingerprint: String,
        peerFingerprint: String,
        trustState: PeerTrustState,
        observedNewEd25519Pub: String?,
        verifiedAt: Date?
    ) {
        self.localEndpointID = localEndpointID
        self.peerEndpointID = peerEndpointID
        self.safetyNumber = safetyNumber
        self.hexFingerprint = hexFingerprint
        self.peerFingerprint = peerFingerprint
        self.trustState = trustState
        self.observedNewEd25519Pub = observedNewEd25519Pub
        self.verifiedAt = verifiedAt
    }
}

/// Current Private Mode state for a 1:1 conversation in iOS `ConversationView`.
public struct PrivateModeState: Sendable, Equatable {
    public let peerEndpointID: EndpointID
    public let isEnabled: Bool
    public let peerPrivateActive: Bool
    public let peerOnline: Bool
    public let trustState: PeerTrustState
    public let safetyInfo: PeerSafetyInfo?

    public init(
        peerEndpointID: EndpointID,
        isEnabled: Bool,
        peerPrivateActive: Bool,
        peerOnline: Bool,
        trustState: PeerTrustState,
        safetyInfo: PeerSafetyInfo?
    ) {
        self.peerEndpointID = peerEndpointID
        self.isEnabled = isEnabled
        self.peerPrivateActive = peerPrivateActive
        self.peerOnline = peerOnline
        self.trustState = trustState
        self.safetyInfo = safetyInfo
    }
}

/// Decrypted incoming 1:1 private message yielded to the UI layer.
public struct PrivateDecryptedMessage: Sendable, Equatable, Identifiable {
    public var id: String { messageID }

    public let messageID: String
    public let envelopeID: String
    public let senderEndpointID: EndpointID
    public let recipientEndpointID: EndpointID
    public let body: String
    public let replyToMessageID: String?
    public let senderKind: PrivateChatMessagePayload.SenderKind
    public let mentions: [PrivateMessageMention]
    public let botMeta: PrivateBotMessageMeta?
    public let createdAt: String
    public let receivedAt: Date

    public init(
        messageID: String,
        envelopeID: String,
        senderEndpointID: EndpointID,
        recipientEndpointID: EndpointID,
        body: String,
        replyToMessageID: String? = nil,
        senderKind: PrivateChatMessagePayload.SenderKind = .person,
        mentions: [PrivateMessageMention] = [],
        botMeta: PrivateBotMessageMeta? = nil,
        createdAt: String,
        receivedAt: Date = Date()
    ) {
        self.messageID = messageID
        self.envelopeID = envelopeID
        self.senderEndpointID = senderEndpointID
        self.recipientEndpointID = recipientEndpointID
        self.body = body
        self.replyToMessageID = replyToMessageID
        self.senderKind = senderKind
        self.mentions = mentions
        self.botMeta = botMeta
        self.createdAt = createdAt
        self.receivedAt = receivedAt
    }
}

/// Result returned after sealing and transmitting an outgoing private message.
public struct PrivateSessionSendResult: Sendable, Equatable {
    public let messageID: String
    public let envelopeID: String
    public let envelope: PrivateMessageEnvelope
    public let delivery: RelayDeliveryResult

    public init(
        messageID: String,
        envelopeID: String,
        envelope: PrivateMessageEnvelope,
        delivery: RelayDeliveryResult
    ) {
        self.messageID = messageID
        self.envelopeID = envelopeID
        self.envelope = envelope
        self.delivery = delivery
    }
}

/// High-level events emitted by `PrivateChatSessionManager` for UI reactivity.
public enum PrivateSessionEvent: Sendable, Equatable {
    case messageReceived(PrivateDecryptedMessage)
    case peerSessionStateChanged(peer: EndpointID, active: Bool)
    case peerPresenceChanged(peer: EndpointID, online: Bool)
    case peerKeyChanged(peer: EndpointID, pinnedEd25519Pub: String, observedEd25519Pub: String)
    case relayControlError(RelayControlErrorEvent)
}

/// Errors thrown by `PrivateChatSessionManager`.
public enum PrivateSessionError: Error, Sendable, Equatable, LocalizedError {
    case notStarted
    case missingPeerKeyBundle(EndpointID)
    case missingX3DHInitHeader(EndpointID)
    case peerNotPinned(EndpointID)
    case peerKeyChanged(peer: EndpointID, pinnedEd25519Pub: String, observedEd25519Pub: String)

    public var errorDescription: String? {
        switch self {
        case .notStarted:
            "PrivateChatSessionManager must be started before sending or decrypting messages."
        case .missingPeerKeyBundle(let peer):
            "Unable to establish private session: no key bundle found for \(peer.canonical)."
        case .missingX3DHInitHeader(let peer):
            "Incoming envelope from \(peer.canonical) is missing the required X3DH init header."
        case .peerNotPinned(let peer):
            "No pinned identity key exists for \(peer.canonical)."
        case .peerKeyChanged(let peer, _, _):
            "Security key changed for \(peer.canonical). Explicitly verify the new safety number before continuing."
        }
    }
}

/// High-level actor API for iOS `ConversationView` managing 1:1 Private Mode lifecycle,
/// X3DH + Double Ratchet sessions, TOFU key-change protection, safety-number verification,
/// and stateless `knotport-relay` message delivery.
public actor PrivateChatSessionManager {
    public let localEndpointID: EndpointID

    private let identityStore: any PrivateIdentityKeyStore
    private let keyDirectory: P2PKeyDirectoryClient?
    private let relayClient: RelayClient?
    private let relayHints: [String]
    private let initialOPKCount: Int
    private let nowProvider: @Sendable () -> Date

    private var localIdentity: LocalPrivateIdentity?
    private var pinnedPeers: [EndpointID: PinnedPeerIdentity] = [:]
    private var ratchetSessions: [EndpointID: RatchetState] = [:]
    private var routeToPeer: [String: EndpointID] = [:]
    private var localPrivateEnabled: Set<EndpointID> = []
    private var peerPrivateActive: [EndpointID: Bool] = [:]
    private var peerOnline: [EndpointID: Bool] = [:]

    private var seenEnvelopeIDs: Set<String> = []
    private var seenEnvelopeOrder: [String] = []
    private static let maxSeenEnvelopes = 2_048

    private var relaySubscriptionTask: Task<Void, Never>?
    private var messageSubscribers: [UUID: AsyncStream<PrivateDecryptedMessage>.Continuation] = [:]
    private var eventSubscribers: [UUID: AsyncStream<PrivateSessionEvent>.Continuation] = [:]

    public init(
        localEndpointID: EndpointID,
        identityStore: any PrivateIdentityKeyStore,
        keyDirectory: P2PKeyDirectoryClient? = nil,
        relayClient: RelayClient? = nil,
        relayHints: [String] = [],
        initialOPKCount: Int = 8,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.localEndpointID = localEndpointID
        self.identityStore = identityStore
        self.keyDirectory = keyDirectory
        self.relayClient = relayClient
        self.relayHints = relayHints
        self.initialOPKCount = initialOPKCount
        self.nowProvider = now
    }

    /// Loads or generates the local identity, optionally publishes its public bundle to the key
    /// directory, and subscribes to incoming frames from `relayClient`.
    @discardableResult
    public func start(
        publishKeyBundle: Bool = true,
        connectRelay: Bool = true
    ) async throws -> LocalPrivateIdentity {
        let identity = try await identityStore.loadOrCreateIdentity(
            for: localEndpointID,
            relayHints: relayHints,
            initialOPKCount: initialOPKCount,
            now: nowProvider()
        )
        localIdentity = identity

        if publishKeyBundle, let keyDirectory {
            _ = try await keyDirectory.publishIdentity(identity)
        }

        if let relayClient {
            startRelaySubscription(relayClient)
            if connectRelay {
                try await relayClient.connect()
            }
        }
        return identity
    }

    /// Stops listening to the relay and disconnects it cleanly.
    public func stop() async {
        relaySubscriptionTask?.cancel()
        relaySubscriptionTask = nil
        if let relayClient {
            await relayClient.disconnect()
        }
    }

    /// Returns the loaded `LocalPrivateIdentity`, if `start()` has run.
    public func currentLocalIdentity() -> LocalPrivateIdentity? {
        localIdentity
    }

    /// Streams decrypted incoming 1:1 private chat messages to the iOS UI.
    public func incomingMessages() -> AsyncStream<PrivateDecryptedMessage> {
        let id = UUID()
        return AsyncStream { continuation in
            self.messageSubscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeMessageSubscriber(id) }
            }
        }
    }

    /// Streams all session events (messages, peer private-mode toggle, presence, key changes, relay errors).
    public func sessionEvents() -> AsyncStream<PrivateSessionEvent> {
        let id = UUID()
        return AsyncStream { continuation in
            self.eventSubscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeEventSubscriber(id) }
            }
        }
    }

    /// Enables or disables 1:1 Private Mode for `peer`, checking reachability and notifying the peer
    /// via an encrypted `p2p.session.state` payload.
    public func togglePrivateMode(
        for peer: EndpointID,
        enabled: Bool,
        peerBundle: EndpointKeyBundle? = nil,
        awaitDeliveryConfirmation: Bool = true
    ) async throws -> PrivateModeState {
        _ = try requireLocalIdentity()
        registerPeerRoute(peer)

        if enabled {
            localPrivateEnabled.insert(peer)
        } else {
            localPrivateEnabled.remove(peer)
        }

        if let relayClient {
            let online = (try? await relayClient.checkPeerOnline(RelayRoute.derive(for: peer))) ?? false
            peerOnline[peer] = online
        }

        if enabled || ratchetSessions[peer] != nil || peerBundle != nil {
            let nowISO = PrivateChatCipher.formatISO8601UTC(nowProvider())
            _ = try await sealAndSend(
                to: peer,
                payload: .sessionState(active: enabled, updatedAt: nowISO),
                peerBundle: peerBundle,
                awaitDeliveryConfirmation: awaitDeliveryConfirmation
            )
        }

        return privateModeState(for: peer)
    }

    /// Encrypts and sends a 1:1 private chat message to `peer` (`person`, `bot`, or `agent`).
    public func sendPrivateMessage(
        to peer: EndpointID,
        body: String,
        messageID: String = UUID().uuidString.lowercased(),
        replyToMessageID: String? = nil,
        senderKind: PrivateChatMessagePayload.SenderKind? = nil,
        mentions: [PrivateMessageMention]? = nil,
        botMeta: PrivateBotMessageMeta? = nil,
        peerBundle: EndpointKeyBundle? = nil,
        awaitDeliveryConfirmation: Bool = true
    ) async throws -> PrivateSessionSendResult {
        registerPeerRoute(peer)
        let nowISO = PrivateChatCipher.formatISO8601UTC(nowProvider())
        let payload = PrivateInnerPayload.chatMessage(
            PrivateChatMessagePayload(
                messageId: messageID,
                body: body,
                replyToMessageId: replyToMessageID,
                senderKind: senderKind,
                mentions: mentions,
                botMeta: botMeta,
                createdAt: nowISO
            )
        )
        let (envelope, delivery) = try await sealAndSend(
            to: peer,
            payload: payload,
            peerBundle: peerBundle,
            awaitDeliveryConfirmation: awaitDeliveryConfirmation
        )
        return PrivateSessionSendResult(
            messageID: messageID,
            envelopeID: envelope.envelopeId,
            envelope: envelope,
            delivery: delivery
        )
    }

    /// Returns the current Private Mode snapshot for `peer`.
    public func privateModeState(for peer: EndpointID) -> PrivateModeState {
        let trust = pinnedPeers[peer]?.trustState ?? .unpinned
        let safety = try? safetyInfo(for: peer)
        return PrivateModeState(
            peerEndpointID: peer,
            isEnabled: localPrivateEnabled.contains(peer),
            peerPrivateActive: peerPrivateActive[peer] ?? false,
            peerOnline: peerOnline[peer] ?? false,
            trustState: trust,
            safetyInfo: safety
        )
    }

    /// Computes the symmetric 60-digit safety number and grouped hex fingerprint for a pinned peer.
    public func safetyInfo(for peer: EndpointID) throws -> PeerSafetyInfo {
        let local = try requireLocalIdentity()
        guard let pinned = pinnedPeers[peer] else {
            throw PrivateSessionError.peerNotPinned(peer)
        }
        let peerEdPub = try P2PCrypto.decodeBase64(
            pinned.identityEd25519Pub,
            expectedLength: 32,
            label: "Peer Ed25519 public key"
        )
        let safetyNumber = try P2PCrypto.deriveSafetyNumber(
            local.identityEd25519PublicKey,
            peerEdPub
        )
        let hexFingerprint = try P2PCrypto.deriveSafetyHexFingerprint(
            local.identityEd25519PublicKey,
            peerEdPub
        )
        return PeerSafetyInfo(
            localEndpointID: local.endpointID,
            peerEndpointID: peer,
            safetyNumber: safetyNumber,
            hexFingerprint: hexFingerprint,
            peerFingerprint: pinned.fingerprint,
            trustState: pinned.trustState,
            observedNewEd25519Pub: pinned.observedNewEd25519Pub,
            verifiedAt: pinned.verifiedAt
        )
    }

    /// Marks a peer's pinned key as explicitly verified. If the peer is in `.keyChanged`,
    /// `acceptKeyChange: true` must be explicitly passed after user confirmation; doing so
    /// updates the pinned identity key and clears the stale Double Ratchet session.
    public func verifyPeerKey(
        for peer: EndpointID,
        acceptKeyChange: Bool = false,
        newIdentityX25519Pub: String? = nil
    ) throws -> PeerSafetyInfo {
        guard var pinned = pinnedPeers[peer] else {
            throw PrivateSessionError.peerNotPinned(peer)
        }
        let now = nowProvider()
        if pinned.trustState == .keyChanged {
            guard acceptKeyChange, let observedNew = pinned.observedNewEd25519Pub else {
                throw PrivateSessionError.peerKeyChanged(
                    peer: peer,
                    pinnedEd25519Pub: pinned.identityEd25519Pub,
                    observedEd25519Pub: pinned.observedNewEd25519Pub ?? ""
                )
            }
            let newEdBytes = try P2PCrypto.decodeBase64(
                observedNew,
                expectedLength: 32,
                label: "New peer Ed25519 public key"
            )
            pinned.identityEd25519Pub = observedNew
            if let newIdentityX25519Pub {
                pinned.identityX25519Pub = newIdentityX25519Pub
            }
            pinned.fingerprint = try P2PCrypto.computeFingerprint(
                identityEd25519PublicKey: newEdBytes
            )
            pinned.trustState = .verified
            pinned.observedNewEd25519Pub = nil
            pinned.verifiedAt = now
            pinned.updatedAt = now
            pinnedPeers[peer] = pinned
            ratchetSessions.removeValue(forKey: peer)
            return try safetyInfo(for: peer)
        }

        pinned.trustState = .verified
        pinned.verifiedAt = now
        pinned.updatedAt = now
        pinnedPeers[peer] = pinned
        return try safetyInfo(for: peer)
    }

    /// Decrypts and processes an incoming `PrivateMessageEnvelope`, updating ratchet state,
    /// enforcing TOFU key-change protection, and yielding decrypted messages/events.
    @discardableResult
    public func handleIncomingEnvelope(
        _ envelope: PrivateMessageEnvelope
    ) async throws -> PrivateInnerPayload? {
        guard !seenEnvelopeIDs.contains(envelope.envelopeId) else {
            return nil
        }
        var local = try requireLocalIdentity()
        let peer = envelope.senderEndpointId
        registerPeerRoute(peer)

        var ratchetState = ratchetSessions[peer]
        var consumedOPKID: Int32?

        if ratchetState == nil {
            guard let x3dhInit = envelope.x3dhInit else {
                throw PrivateSessionError.missingX3DHInitHeader(peer)
            }
            try pinOrVerifyIncomingKey(
                peer: peer,
                ed25519PubB64: x3dhInit.senderIdentityEd25519Pub,
                x25519PubB64: x3dhInit.senderIdentityX25519Pub
            )
            let accepted = try PrivateChatCipher.acceptSession(
                localIdentity: local,
                x3dhInit: x3dhInit
            )
            ratchetState = accepted.ratchetState
            consumedOPKID = accepted.consumedOPKID
        } else if let x3dhInit = envelope.x3dhInit {
            try checkPinnedKeyOrThrow(
                peer: peer,
                observedEd25519PubB64: x3dhInit.senderIdentityEd25519Pub
            )
        }

        let opened: (payload: PrivateInnerPayload, nextRatchetState: RatchetState)
        do {
            opened = try PrivateChatCipher.open(
                envelope: envelope,
                expectedRecipient: localEndpointID,
                ratchetState: ratchetState!
            )
        } catch {
            // Recover from simultaneous X3DH initiation or peer ratchet reset when identity key matches.
            guard let x3dhInit = envelope.x3dhInit else {
                throw error
            }
            let reaccepted = try PrivateChatCipher.acceptSession(
                localIdentity: local,
                x3dhInit: x3dhInit
            )
            consumedOPKID = reaccepted.consumedOPKID
            opened = try PrivateChatCipher.open(
                envelope: envelope,
                expectedRecipient: localEndpointID,
                ratchetState: reaccepted.ratchetState
            )
        }

        if let consumedOPKID {
            local.oneTimePreKeys.removeAll { $0.id == consumedOPKID }
            local.updatedAt = nowProvider()
            localIdentity = local
            try await identityStore.saveIdentity(local)
        }

        ratchetSessions[peer] = opened.nextRatchetState
        recordSeenEnvelopeID(envelope.envelopeId)
        peerOnline[peer] = true

        switch opened.payload {
        case .chatMessage(let msg):
            let decrypted = PrivateDecryptedMessage(
                messageID: msg.messageId,
                envelopeID: envelope.envelopeId,
                senderEndpointID: peer,
                recipientEndpointID: localEndpointID,
                body: msg.body,
                replyToMessageID: msg.replyToMessageId,
                senderKind: msg.senderKind ?? (peer.kind == .bot ? .bot : .person),
                mentions: msg.mentions ?? [],
                botMeta: msg.botMeta,
                createdAt: msg.createdAt,
                receivedAt: nowProvider()
            )
            emitMessage(decrypted)
            emitEvent(.messageReceived(decrypted))

        case .sessionState(let active, _):
            peerPrivateActive[peer] = active
            emitEvent(.peerSessionStateChanged(peer: peer, active: active))

        case .sessionInvite:
            peerPrivateActive[peer] = true
            emitEvent(.peerSessionStateChanged(peer: peer, active: true))

        case .botStatus, .botPermission, .fileManifest, .fileChunk, .fileAck,
            .delegationRequest, .delegationResult, .ucpNegotiation:
            break
        }

        return opened.payload
    }

    // MARK: - Internal Pipeline Helpers

    private func sealAndSend(
        to peer: EndpointID,
        payload: PrivateInnerPayload,
        peerBundle: EndpointKeyBundle?,
        awaitDeliveryConfirmation: Bool
    ) async throws -> (PrivateMessageEnvelope, RelayDeliveryResult) {
        let local = try requireLocalIdentity()

        if let existingPin = pinnedPeers[peer], existingPin.trustState == .keyChanged {
            throw PrivateSessionError.peerKeyChanged(
                peer: peer,
                pinnedEd25519Pub: existingPin.identityEd25519Pub,
                observedEd25519Pub: existingPin.observedNewEd25519Pub ?? ""
            )
        }

        var ratchetState = ratchetSessions[peer]
        var x3dhInit: X3DHInitHeader?

        if ratchetState == nil {
            let bundle: EndpointKeyBundle
            if let supplied = peerBundle {
                try supplied.verifySelfConsistency()
                bundle = supplied
            } else if let keyDirectory {
                bundle = try await keyDirectory.fetchKeyBundle(endpointID: peer)
            } else {
                throw PrivateSessionError.missingPeerKeyBundle(peer)
            }

            try pinOrVerifyBundle(peer: peer, bundle: bundle)
            let initiated = try PrivateChatCipher.initiateSession(
                localIdentity: local,
                recipientBundle: bundle
            )
            ratchetState = initiated.ratchetState
            x3dhInit = initiated.x3dhInit
        } else if let supplied = peerBundle {
            try supplied.verifySelfConsistency()
            try pinOrVerifyBundle(peer: peer, bundle: supplied)
        }

        let sealed = try PrivateChatCipher.seal(
            payload: payload,
            senderEndpointID: localEndpointID,
            recipientEndpointID: peer,
            ratchetState: ratchetState!,
            x3dhInit: x3dhInit,
            sentAt: PrivateChatCipher.formatISO8601UTC(nowProvider())
        )
        ratchetSessions[peer] = sealed.nextRatchetState

        guard let relayClient else {
            return (sealed.envelope, .delivered)
        }
        let encoded = try sealed.envelope.encodeJSON()
        let delivery = try await relayClient.sendRelayMessage(
            to: RelayRoute.derive(for: peer),
            payload: encoded,
            awaitDeliveryConfirmation: awaitDeliveryConfirmation
        )
        if case .delivered = delivery {
            peerOnline[peer] = true
        } else if case .peerOffline = delivery {
            peerOnline[peer] = false
        }
        return (sealed.envelope, delivery)
    }

    private func pinOrVerifyBundle(peer: EndpointID, bundle: EndpointKeyBundle) throws {
        if pinnedPeers[peer] == nil {
            let edBytes = try bundle.identityEd25519PublicKeyData()
            let fp = try P2PCrypto.computeFingerprint(identityEd25519PublicKey: edBytes)
            pinnedPeers[peer] = PinnedPeerIdentity(
                peerEndpointID: peer,
                identityEd25519Pub: bundle.identityEd25519Pub,
                identityX25519Pub: bundle.identityX25519Pub,
                fingerprint: fp,
                trustState: .tofuPinned,
                observedNewEd25519Pub: nil,
                relayHints: bundle.relayHints,
                verifiedAt: nil,
                updatedAt: nowProvider()
            )
            return
        }
        try checkPinnedKeyOrThrow(peer: peer, observedEd25519PubB64: bundle.identityEd25519Pub)
    }

    private func pinOrVerifyIncomingKey(
        peer: EndpointID,
        ed25519PubB64: String,
        x25519PubB64: String
    ) throws {
        if pinnedPeers[peer] == nil {
            let edBytes = try P2PCrypto.decodeBase64(
                ed25519PubB64,
                expectedLength: 32,
                label: "senderIdentityEd25519Pub"
            )
            _ = try P2PCrypto.decodeBase64(
                x25519PubB64,
                expectedLength: 32,
                label: "senderIdentityX25519Pub"
            )
            let fp = try P2PCrypto.computeFingerprint(identityEd25519PublicKey: edBytes)
            pinnedPeers[peer] = PinnedPeerIdentity(
                peerEndpointID: peer,
                identityEd25519Pub: ed25519PubB64,
                identityX25519Pub: x25519PubB64,
                fingerprint: fp,
                trustState: .tofuPinned,
                observedNewEd25519Pub: nil,
                relayHints: [],
                verifiedAt: nil,
                updatedAt: nowProvider()
            )
            return
        }
        try checkPinnedKeyOrThrow(peer: peer, observedEd25519PubB64: ed25519PubB64)
    }

    private func checkPinnedKeyOrThrow(peer: EndpointID, observedEd25519PubB64: String) throws {
        guard var existing = pinnedPeers[peer] else { return }
        let pinnedBytes = try? P2PCrypto.decodeBase64(
            existing.identityEd25519Pub,
            expectedLength: 32
        )
        let observedBytes = try? P2PCrypto.decodeBase64(
            observedEd25519PubB64,
            expectedLength: 32
        )
        if pinnedBytes == nil || observedBytes == nil || pinnedBytes != observedBytes {
            existing.trustState = .keyChanged
            existing.observedNewEd25519Pub = observedEd25519PubB64
            existing.updatedAt = nowProvider()
            pinnedPeers[peer] = existing
            emitEvent(
                .peerKeyChanged(
                    peer: peer,
                    pinnedEd25519Pub: existing.identityEd25519Pub,
                    observedEd25519Pub: observedEd25519PubB64
                )
            )
            throw PrivateSessionError.peerKeyChanged(
                peer: peer,
                pinnedEd25519Pub: existing.identityEd25519Pub,
                observedEd25519Pub: observedEd25519PubB64
            )
        }
    }

    private func startRelaySubscription(_ relayClient: RelayClient) {
        relaySubscriptionTask?.cancel()
        relaySubscriptionTask = Task { [weak self] in
            let stream = await relayClient.events()
            for await event in stream {
                guard let self else { return }
                await self.handleRelayEvent(event)
            }
        }
    }

    private func handleRelayEvent(_ event: RelayClientEvent) async {
        switch event {
        case .incomingRelayMessage(let from, _, let payload):
            guard let envelope = try? PrivateMessageEnvelope.decodeJSON(payload) else {
                return
            }
            // Verify authenticated relay sender route matches the claimed envelope sender endpoint.
            guard RelayRoute.derive(for: envelope.senderEndpointId) == from else {
                return
            }
            _ = try? await handleIncomingEnvelope(envelope)

        case .peerStatus(let toRouteID, let online):
            if let peer = routeToPeer[toRouteID] {
                peerOnline[peer] = online
                emitEvent(.peerPresenceChanged(peer: peer, online: online))
            }

        case .controlError(let controlError):
            emitEvent(.relayControlError(controlError))

        case .connected, .disconnected, .incomingRelayFileChunk, .incomingRelayControl:
            break
        }
    }

    private func requireLocalIdentity() throws -> LocalPrivateIdentity {
        guard let localIdentity else {
            throw PrivateSessionError.notStarted
        }
        return localIdentity
    }

    private func registerPeerRoute(_ peer: EndpointID) {
        routeToPeer[RelayRoute.derive(for: peer).hexString] = peer
    }

    private func recordSeenEnvelopeID(_ id: String) {
        seenEnvelopeIDs.insert(id)
        seenEnvelopeOrder.append(id)
        if seenEnvelopeOrder.count > Self.maxSeenEnvelopes {
            let evicted = seenEnvelopeOrder.removeFirst()
            seenEnvelopeIDs.remove(evicted)
        }
    }

    private func removeMessageSubscriber(_ id: UUID) {
        messageSubscribers.removeValue(forKey: id)
    }

    private func removeEventSubscriber(_ id: UUID) {
        eventSubscribers.removeValue(forKey: id)
    }

    private func emitMessage(_ message: PrivateDecryptedMessage) {
        for continuation in messageSubscribers.values {
            continuation.yield(message)
        }
    }

    private func emitEvent(_ event: PrivateSessionEvent) {
        for continuation in eventSubscribers.values {
            continuation.yield(event)
        }
    }
}
