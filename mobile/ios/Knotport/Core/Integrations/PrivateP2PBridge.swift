import CryptoKit
import Foundation
import KnotportPrivateP2P

enum PrivatePeerKind: String, Codable, Hashable, Sendable {
    case person
    case bot

    var label: String {
        switch self {
        case .person: "Person"
        case .bot: "Bot"
        }
    }

    var endpointKind: EndpointKind {
        switch self {
        case .person: .person
        case .bot: .bot
        }
    }
}

enum PrivatePeerTrustStatus: String, Codable, Hashable, Sendable {
    case unpinned
    case tofuPinned
    case verified
    case keyChanged

    init(packageTrust: PeerTrustState) {
        switch packageTrust {
        case .unpinned: self = .unpinned
        case .tofuPinned: self = .tofuPinned
        case .verified: self = .verified
        case .keyChanged: self = .keyChanged
        }
    }

    var label: String {
        switch self {
        case .unpinned: "Unpinned"
        case .tofuPinned: "Pinned on first use"
        case .verified: "Verified"
        case .keyChanged: "Key changed"
        }
    }
}

struct PrivatePeerVerificationInfo: Equatable, Hashable, Sendable {
    let localEndpointID: String
    let peerEndpointID: String
    let peerKind: PrivatePeerKind
    let safetyNumber: String
    let hexFingerprint: String
    let peerFingerprint: String
    let trustStatus: PrivatePeerTrustStatus
    let peerOnline: Bool
    let verifiedAt: Date?
}

enum PrivateP2PSessionState: Equatable, Hashable, Sendable {
    case standard
    case negotiating
    case privateVerified(safetyFingerprint: String, verification: PrivatePeerVerificationInfo?)

    var isPrivateActive: Bool {
        if case .privateVerified = self { return true }
        return false
    }

    var safetyFingerprint: String? {
        if case .privateVerified(let fingerprint, _) = self {
            return fingerprint
        }
        return nil
    }

    var verificationInfo: PrivatePeerVerificationInfo? {
        if case .privateVerified(_, let info) = self {
            return info
        }
        return nil
    }
}

enum P2PDirectoryRegistrationState: Equatable, Hashable, Sendable {
    case notRegistered
    case registering
    case registered(updatedAt: Date)
    case previewLocal
    case failed(String)

    var label: String {
        switch self {
        case .notRegistered: "Not registered"
        case .registering: "Registering"
        case .registered: "Registered"
        case .previewLocal: "Local preview"
        case .failed: "Sync needed"
        }
    }
}

struct DeviceP2PIdentityStatus: Equatable, Hashable, Sendable {
    let endpointID: String
    let ed25519Fingerprint: String
    let x25519Fingerprint: String
    let remainingOPKCount: Int
    let directoryRegistration: P2PDirectoryRegistrationState
    let relayStatusLabel: String
}

struct PrivateOutgoingReceipt: Equatable, Sendable {
    let messageID: String
    let envelopeID: String
    let deliveredToPeer: Bool
    let peerOffline: Bool
    let envelope: PrivateMessageEnvelope
}

struct PrivateIncomingMessage: Equatable, Sendable {
    let messageID: String
    let senderPeerId: String
    let senderKind: PrivatePeerKind
    let body: String
    let createdAt: String
}

/// Live integration seam backed by the `KnotportPrivateP2P` Swift package.
/// Wires 1:1 DM `Private` mode headers (`person<->person` and `person<->Bot`),
/// Ed25519/X25519 key registration, safety-number verification, and encrypted P2P payloads.
protocol KnotportPrivateP2PBridge: Sendable {
    func configure(accountId: String, accessToken: String?) async
    func stop() async
    func deviceIdentityStatus() async -> DeviceP2PIdentityStatus
    func registerDeviceKeys() async throws -> DeviceP2PIdentityStatus
    func sessionState(for peerId: String, kind: PrivatePeerKind) async -> PrivateP2PSessionState
    func enablePrivateMode(for peerId: String, kind: PrivatePeerKind) async throws -> PrivateP2PSessionState
    func disablePrivateMode(for peerId: String, kind: PrivatePeerKind) async
    func verifyPeer(for peerId: String, kind: PrivatePeerKind, acceptKeyChange: Bool) async throws -> PrivateP2PSessionState
    func sendPrivateMessage(
        to peerId: String,
        kind: PrivatePeerKind,
        body: String,
        messageId: String?
    ) async throws -> PrivateOutgoingReceipt
    func incomingMessages() async -> AsyncStream<PrivateIncomingMessage>
}

extension KnotportPrivateP2PBridge {
    func sessionState(for peerAccountId: String) async -> PrivateP2PSessionState {
        await sessionState(for: peerAccountId, kind: .person)
    }

    func enablePrivateMode(for peerAccountId: String) async throws -> PrivateP2PSessionState {
        try await enablePrivateMode(for: peerAccountId, kind: .person)
    }

    func disablePrivateMode(for peerAccountId: String) async {
        await disablePrivateMode(for: peerAccountId, kind: .person)
    }
}

/// Live adapter backed by `PrivateIdentityKeyStore` (Keychain in live mode, in-memory in preview mode),
/// `P2PKeyDirectoryClient`, `RelayClient`, and `PrivateChatSessionManager`.
actor LivePrivateP2PBridge: KnotportPrivateP2PBridge {
    private let environment: KnotportAppEnvironment
    private let identityStore: any PrivateIdentityKeyStore
    private let httpTransport: any P2PHTTPTransport
    private let relayTransport: (any RelayWebSocketTransport)?
    private let relayURLOverride: URL?
    private let deviceId: String
    private let isPreviewMode: Bool
    private let useLocalDirectoryInPreview: Bool

    private var accountId: String
    private var accessToken: String?
    private var localEndpointID: EndpointID
    private var localIdentity: LocalPrivateIdentity?
    private var keyDirectory: P2PKeyDirectoryClient?
    private var relayClient: RelayClient?
    private var sessionManager: PrivateChatSessionManager?
    private var incomingTask: Task<Void, Never>?

    private var directoryRegistration: P2PDirectoryRegistrationState = .notRegistered
    private var relayStatusLabel = "Disconnected"
    private var cachedPeerBundles: [String: EndpointKeyBundle] = [:]
    private var peerEndpoints: [String: EndpointID] = [:]
    private var incomingSubscribers: [UUID: AsyncStream<PrivateIncomingMessage>.Continuation] = [:]

    init(
        environment: KnotportAppEnvironment = .current,
        previewMode: Bool = false
    ) {
        self.environment = environment
        self.isPreviewMode = previewMode
        self.useLocalDirectoryInPreview = previewMode
        self.httpTransport = URLSessionHTTPTransport()
        self.relayTransport = previewMode ? nil : URLSessionRelayWebSocketTransport()
        self.relayURLOverride = nil
        self.deviceId = Self.stableDeviceID(for: environment, previewMode: previewMode)
        self.accountId = previewMode ? PreviewData.primaryAccount.accountId : "local"
        self.localEndpointID = Self.makeEndpointID(kind: .person, subjectId: self.accountId, deviceId: self.deviceId)

        if previewMode {
            self.identityStore = InMemoryPrivateIdentityKeyStore()
        } else {
            self.identityStore = KeychainPrivateIdentityKeyStore(
                service: "\(environment.keychainService).private-p2p"
            )
        }
    }

    init(
        environment: KnotportAppEnvironment = .current,
        accountId: String,
        deviceId: String = "ios-test-device",
        accessToken: String? = nil,
        identityStore: any PrivateIdentityKeyStore,
        httpTransport: any P2PHTTPTransport = URLSessionHTTPTransport(),
        relayTransport: (any RelayWebSocketTransport)? = nil,
        relayURL: URL? = nil,
        previewMode: Bool = false,
        useLocalDirectoryInPreview: Bool = false
    ) {
        self.environment = environment
        self.accountId = accountId
        self.deviceId = deviceId
        self.accessToken = accessToken
        self.identityStore = identityStore
        self.httpTransport = httpTransport
        self.relayTransport = relayTransport
        self.relayURLOverride = relayURL
        self.isPreviewMode = previewMode
        self.useLocalDirectoryInPreview = useLocalDirectoryInPreview
        self.localEndpointID = Self.makeEndpointID(kind: .person, subjectId: accountId, deviceId: deviceId)
    }

    // MARK: - Lifecycle & Registration

    func configure(accountId: String, accessToken: String?) async {
        let sanitizedAccount = Self.sanitizeSegment(accountId, fallback: "local")
        let nextEndpoint = Self.makeEndpointID(kind: .person, subjectId: sanitizedAccount, deviceId: deviceId)
        let accountChanged = self.accountId != sanitizedAccount || self.localEndpointID != nextEndpoint

        self.accountId = sanitizedAccount
        self.accessToken = accessToken
        self.localEndpointID = nextEndpoint

        if accountChanged || sessionManager == nil {
            await rebuildSessionManager()
        }

        if useLocalDirectoryInPreview {
            await seedPreviewSessionsIfNeeded()
        } else {
            _ = try? await registerDeviceKeys()
        }
    }

    func stop() async {
        incomingTask?.cancel()
        incomingTask = nil
        if let sessionManager {
            await sessionManager.stop()
        }
        relayStatusLabel = "Disconnected"
    }

    func deviceIdentityStatus() async -> DeviceP2PIdentityStatus {
        await ensureStarted()
        let identity = localIdentity
        let edFingerprint = identity?.fingerprint ?? "Unavailable"
        let x25519Fingerprint = identity.map { Self.formatX25519Fingerprint($0.identityX25519PublicKey) } ?? "Unavailable"

        return DeviceP2PIdentityStatus(
            endpointID: localEndpointID.canonical,
            ed25519Fingerprint: edFingerprint,
            x25519Fingerprint: x25519Fingerprint,
            remainingOPKCount: identity?.oneTimePreKeys.count ?? 0,
            directoryRegistration: directoryRegistration,
            relayStatusLabel: relayStatusLabel
        )
    }

    func registerDeviceKeys() async throws -> DeviceP2PIdentityStatus {
        await ensureStarted()
        guard let identity = localIdentity else {
            directoryRegistration = .failed("Device key identity unavailable.")
            return await deviceIdentityStatus()
        }

        if useLocalDirectoryInPreview {
            directoryRegistration = .previewLocal
            relayStatusLabel = "Preview (local E2EE)"
            return await deviceIdentityStatus()
        }

        guard let keyDirectory else {
            directoryRegistration = .notRegistered
            return await deviceIdentityStatus()
        }

        directoryRegistration = .registering
        do {
            let published = try await keyDirectory.publishIdentity(identity)
            directoryRegistration = .registered(updatedAt: published.updatedAt)
        } catch {
            directoryRegistration = .failed(error.localizedDescription)
            throw error
        }

        if let relayClient {
            do {
                try await relayClient.connect()
                relayStatusLabel = "Connected"
            } catch {
                relayStatusLabel = "Standby"
            }
        }

        return await deviceIdentityStatus()
    }

    // MARK: - 1:1 Private Mode Sessions (`person<->person` & `person<->Bot`)

    func sessionState(for peerId: String, kind: PrivatePeerKind) async -> PrivateP2PSessionState {
        await ensureStarted()
        guard let sessionManager else { return .standard }
        let peerEndpoint = resolvedPeerEndpoint(for: peerId, kind: kind)
        let state = await sessionManager.privateModeState(for: peerEndpoint)
        return mapSessionState(state, kind: kind)
    }

    func enablePrivateMode(for peerId: String, kind: PrivatePeerKind) async throws -> PrivateP2PSessionState {
        await ensureStarted()
        guard let sessionManager else {
            throw PrivateSessionError.notStarted
        }

        let peerKey = Self.peerKey(peerId: peerId, kind: kind)
        let bundle = try await resolvePeerBundle(peerId: peerId, kind: kind)
        let peerEndpoint = bundle?.endpointID ?? resolvedPeerEndpoint(for: peerId, kind: kind)
        peerEndpoints[peerKey] = peerEndpoint

        let modeState = try await sessionManager.togglePrivateMode(
            for: peerEndpoint,
            enabled: true,
            peerBundle: bundle,
            awaitDeliveryConfirmation: relayClient != nil
        )
        return mapSessionState(modeState, kind: kind)
    }

    func disablePrivateMode(for peerId: String, kind: PrivatePeerKind) async {
        await ensureStarted()
        guard let sessionManager else { return }
        let peerEndpoint = resolvedPeerEndpoint(for: peerId, kind: kind)
        _ = try? await sessionManager.togglePrivateMode(
            for: peerEndpoint,
            enabled: false,
            peerBundle: cachedPeerBundles[Self.peerKey(peerId: peerId, kind: kind)],
            awaitDeliveryConfirmation: false
        )
    }

    func verifyPeer(
        for peerId: String,
        kind: PrivatePeerKind,
        acceptKeyChange: Bool = false
    ) async throws -> PrivateP2PSessionState {
        await ensureStarted()
        guard let sessionManager else {
            throw PrivateSessionError.notStarted
        }
        let peerEndpoint = resolvedPeerEndpoint(for: peerId, kind: kind)
        _ = try await sessionManager.verifyPeerKey(
            for: peerEndpoint,
            acceptKeyChange: acceptKeyChange
        )
        let state = await sessionManager.privateModeState(for: peerEndpoint)
        return mapSessionState(state, kind: kind)
    }

    func sendPrivateMessage(
        to peerId: String,
        kind: PrivatePeerKind,
        body: String,
        messageId: String? = nil
    ) async throws -> PrivateOutgoingReceipt {
        await ensureStarted()
        guard let sessionManager else {
            throw PrivateSessionError.notStarted
        }

        let peerKey = Self.peerKey(peerId: peerId, kind: kind)
        let bundle = try await resolvePeerBundle(peerId: peerId, kind: kind)
        let peerEndpoint = bundle?.endpointID ?? resolvedPeerEndpoint(for: peerId, kind: kind)
        peerEndpoints[peerKey] = peerEndpoint

        let result = try await sessionManager.sendPrivateMessage(
            to: peerEndpoint,
            body: body,
            messageID: messageId ?? UUID().uuidString.lowercased(),
            senderKind: .person,
            peerBundle: bundle,
            awaitDeliveryConfirmation: relayClient != nil
        )

        let delivered: Bool
        let peerOffline: Bool
        switch result.delivery {
        case .delivered:
            delivered = true
            peerOffline = false
        case .peerOffline:
            delivered = false
            peerOffline = true
        default:
            delivered = false
            peerOffline = false
        }

        return PrivateOutgoingReceipt(
            messageID: result.messageID,
            envelopeID: result.envelopeID,
            deliveredToPeer: delivered,
            peerOffline: peerOffline,
            envelope: result.envelope
        )
    }

    func incomingMessages() async -> AsyncStream<PrivateIncomingMessage> {
        let id = UUID()
        return AsyncStream { continuation in
            self.incomingSubscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeIncomingSubscriber(id) }
            }
        }
    }

    // MARK: - Testing & Direct Envelope Helpers

    func registerPeerBundle(_ bundle: EndpointKeyBundle) {
        let kind: PrivatePeerKind = bundle.endpointKind == .bot ? .bot : .person
        let key = Self.peerKey(peerId: bundle.endpointID.subjectID, kind: kind)
        cachedPeerBundles[key] = bundle
        peerEndpoints[key] = bundle.endpointID
    }

    @discardableResult
    func handleIncomingEnvelope(_ envelope: PrivateMessageEnvelope) async throws -> PrivateInnerPayload? {
        await ensureStarted()
        guard let sessionManager else {
            throw PrivateSessionError.notStarted
        }
        return try await sessionManager.handleIncomingEnvelope(envelope)
    }

    func currentLocalIdentity() async -> LocalPrivateIdentity? {
        await ensureStarted()
        return localIdentity
    }

    // MARK: - Internal Pipeline

    private func ensureStarted() async {
        if sessionManager == nil {
            await rebuildSessionManager()
            if useLocalDirectoryInPreview {
                await seedPreviewSessionsIfNeeded()
            }
        }
    }

    private func rebuildSessionManager() async {
        await stop()

        let tokenSnapshot = accessToken
        let directory = P2PKeyDirectoryClient(
            baseURL: environment.cloudBaseURL,
            bearerTokenProvider: { tokenSnapshot },
            transport: httpTransport
        )
        keyDirectory = directory

        let relayURL = relayURLOverride ?? Self.defaultRelayURL(for: environment)
        let relayHints = [relayURL.absoluteString]

        guard let identity = try? await identityStore.loadOrCreateIdentity(
            for: localEndpointID,
            relayHints: relayHints
        ) else {
            return
        }
        localIdentity = identity

        let builtRelay: RelayClient?
        if let relayTransport, let signingKey = try? identity.signingPrivateKey() {
            builtRelay = RelayClient(
                configuration: RelayClientConfiguration(relayURL: relayURL),
                endpointID: localEndpointID,
                identityEd25519PrivateKey: signingKey,
                transport: relayTransport
            )
            relayStatusLabel = "Standby"
        } else {
            builtRelay = nil
            relayStatusLabel = useLocalDirectoryInPreview ? "Preview (local E2EE)" : "Offline"
        }
        relayClient = builtRelay

        let manager = PrivateChatSessionManager(
            localEndpointID: localEndpointID,
            identityStore: identityStore,
            keyDirectory: useLocalDirectoryInPreview ? nil : directory,
            relayClient: builtRelay,
            relayHints: relayHints
        )
        _ = try? await manager.start(publishKeyBundle: false, connectRelay: false)
        sessionManager = manager

        incomingTask = Task { [weak self] in
            let stream = await manager.incomingMessages()
            for await decrypted in stream {
                await self?.emitIncomingMessage(decrypted)
            }
        }
    }

    private func seedPreviewSessionsIfNeeded() async {
        guard useLocalDirectoryInPreview, let sessionManager else { return }
        directoryRegistration = .previewLocal
        relayStatusLabel = "Preview (local E2EE)"

        let previewMayaId = "acct_maya_0002"
        if cachedPeerBundles[Self.peerKey(peerId: previewMayaId, kind: .person)] == nil {
            let mayaEndpoint = Self.makeEndpointID(kind: .person, subjectId: previewMayaId, deviceId: "iphone")
            if let mayaIdentity = try? LocalPrivateIdentity.generate(endpointID: mayaEndpoint) {
                let bundle = mayaIdentity.makePublicBundle(ownerAccountID: previewMayaId)
                registerPeerBundle(bundle)
                _ = try? await sessionManager.togglePrivateMode(
                    for: mayaEndpoint,
                    enabled: true,
                    peerBundle: bundle,
                    awaitDeliveryConfirmation: false
                )
                _ = try? await sessionManager.verifyPeerKey(for: mayaEndpoint)
            }
        }

        let previewBotId = "bot_release"
        if cachedPeerBundles[Self.peerKey(peerId: previewBotId, kind: .bot)] == nil {
            let botEndpoint = Self.makeEndpointID(kind: .bot, subjectId: previewBotId, deviceId: "mac-studio")
            if let botIdentity = try? LocalPrivateIdentity.generate(endpointID: botEndpoint) {
                let bundle = botIdentity.makePublicBundle(ownerAccountID: accountId)
                registerPeerBundle(bundle)
            }
        }
    }

    private func resolvePeerBundle(peerId: String, kind: PrivatePeerKind) async throws -> EndpointKeyBundle? {
        let key = Self.peerKey(peerId: peerId, kind: kind)
        if let cached = cachedPeerBundles[key] {
            return cached
        }

        if useLocalDirectoryInPreview {
            let endpoint = resolvedPeerEndpoint(for: peerId, kind: kind)
            let ephemeralPeer = try LocalPrivateIdentity.generate(endpointID: endpoint)
            let bundle = ephemeralPeer.makePublicBundle(ownerAccountID: peerId)
            cachedPeerBundles[key] = bundle
            peerEndpoints[key] = endpoint
            return bundle
        }

        guard let keyDirectory else {
            return nil
        }

        if kind == .person {
            if let accountBundles = try? await keyDirectory.listAccountBundles(accountID: peerId),
               let firstPerson = accountBundles.bundles.first(where: { $0.endpointKind == .person }) ?? accountBundles.bundles.first
            {
                let fetched = try await keyDirectory.fetchKeyBundle(endpointID: firstPerson.endpointID)
                cachedPeerBundles[key] = fetched
                peerEndpoints[key] = fetched.endpointID
                return fetched
            }
        }

        let fallbackEndpoint = resolvedPeerEndpoint(for: peerId, kind: kind)
        let fetched = try await keyDirectory.fetchKeyBundle(endpointID: fallbackEndpoint)
        cachedPeerBundles[key] = fetched
        peerEndpoints[key] = fetched.endpointID
        return fetched
    }

    private func resolvedPeerEndpoint(for peerId: String, kind: PrivatePeerKind) -> EndpointID {
        let key = Self.peerKey(peerId: peerId, kind: kind)
        if let cached = peerEndpoints[key] {
            return cached
        }
        if let parsed = EndpointID(peerId) {
            return parsed
        }
        return Self.makeEndpointID(kind: kind.endpointKind, subjectId: peerId, deviceId: "primary")
    }

    private func mapSessionState(_ state: PrivateModeState, kind: PrivatePeerKind) -> PrivateP2PSessionState {
        guard state.isEnabled else {
            return .standard
        }
        let info = state.safetyInfo.map { safety in
            PrivatePeerVerificationInfo(
                localEndpointID: safety.localEndpointID.canonical,
                peerEndpointID: safety.peerEndpointID.canonical,
                peerKind: kind,
                safetyNumber: safety.safetyNumber,
                hexFingerprint: safety.hexFingerprint,
                peerFingerprint: safety.peerFingerprint,
                trustStatus: PrivatePeerTrustStatus(packageTrust: safety.trustState),
                peerOnline: state.peerOnline,
                verifiedAt: safety.verifiedAt
            )
        }
        let shortFingerprint = info?.hexFingerprint ?? "Pending key verification"
        return .privateVerified(safetyFingerprint: shortFingerprint, verification: info)
    }

    private func emitIncomingMessage(_ decrypted: PrivateDecryptedMessage) {
        let kind: PrivatePeerKind = decrypted.senderEndpointID.kind == .bot ? .bot : .person
        let message = PrivateIncomingMessage(
            messageID: decrypted.messageID,
            senderPeerId: decrypted.senderEndpointID.subjectID,
            senderKind: kind,
            body: decrypted.body,
            createdAt: decrypted.createdAt
        )
        for continuation in incomingSubscribers.values {
            continuation.yield(message)
        }
    }

    private func removeIncomingSubscriber(_ id: UUID) {
        incomingSubscribers.removeValue(forKey: id)
    }

    private static func peerKey(peerId: String, kind: PrivatePeerKind) -> String {
        "\(kind.rawValue):\(peerId)"
    }

    private static func makeEndpointID(kind: EndpointKind, subjectId: String, deviceId: String) -> EndpointID {
        let safeSubject = sanitizeSegment(subjectId, fallback: "peer")
        let safeDevice = sanitizeSegment(deviceId, fallback: "ios")
        return (try? EndpointID(kind: kind, subjectID: safeSubject, deviceID: safeDevice))
            ?? (try! EndpointID(kind: kind, subjectID: "peer", deviceID: "ios"))
    }

    private static func sanitizeSegment(_ raw: String, fallback: String) -> String {
        let filtered = raw.filter { ch in
            ch.isASCII && (ch.isLetter || ch.isNumber || ch == "." || ch == "_" || ch == "-")
        }
        if filtered.isEmpty { return fallback }
        return String(filtered.prefix(64))
    }

    private static func stableDeviceID(for environment: KnotportAppEnvironment, previewMode: Bool) -> String {
        if previewMode {
            return "iphone-preview"
        }
        let defaults = UserDefaults(suiteName: environment.userDefaultsSuiteName) ?? .standard
        let key = "knotport.p2p.device-id.v1"
        if let existing = defaults.string(forKey: key), !existing.isEmpty {
            return existing
        }
        let generated = "ios-\(UUID().uuidString.prefix(12).lowercased())"
        defaults.set(generated, forKey: key)
        return generated
    }

    private static func defaultRelayURL(for environment: KnotportAppEnvironment) -> URL {
        switch environment.channel {
        case .production:
            return URL(string: "wss://relay.knotport.com/v1/p2p")!
        case .dev:
            var components = URLComponents(url: environment.cloudBaseURL, resolvingAgainstBaseURL: false)
            components?.scheme = environment.cloudBaseURL.scheme == "https" ? "wss" : "ws"
            components?.path = "/v1/p2p"
            return components?.url ?? URL(string: "ws://127.0.0.1:27081/v1/p2p")!
        }
    }

    private static func formatX25519Fingerprint(_ publicKey: Data) -> String {
        let digest = Data(SHA256.hash(data: publicKey))
        let hex = P2PCrypto.encodeHex(digest.prefix(16))
        var groups: [String] = []
        var index = hex.startIndex
        while index < hex.endIndex {
            let next = hex.index(index, offsetBy: 4, limitedBy: hex.endIndex) ?? hex.endIndex
            groups.append(String(hex[index..<next]))
            index = next
        }
        return groups.joined(separator: ":")
    }
}
