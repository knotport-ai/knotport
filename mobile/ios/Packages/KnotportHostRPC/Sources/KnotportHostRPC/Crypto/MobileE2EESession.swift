import CryptoKit
import Foundation

/// Transport binding included in the E2EE v2 handshake transcript.
public enum MobileE2EETransport: String, Codable, Equatable, Sendable {
    case direct
    case relay
}

/// Payload kind encoded in every E2EE v2 frame header and nonce/IV.
public enum MobileE2EEPayloadKind: String, Codable, Equatable, Sendable {
    case text
    case binary

    var wireByte: UInt8 {
        switch self {
        case .text: return 0
        case .binary: return 1
        }
    }
}

/// Direction of an E2EE v2 frame.
public enum MobileE2EEDirection: Equatable, Sendable {
    case mobileToDesktop
    case desktopToMobile

    var wireByte: UInt8 {
        switch self {
        case .mobileToDesktop: return 0
        case .desktopToMobile: return 1
        }
    }
}

/// Supported authenticated encryption ciphers in E2EE v2.
public enum MobileE2EECipher: String, Codable, Equatable, Sendable {
    case aes256GCM = "aes-256-gcm"
    case xsalsa20Poly1305 = "xsalsa20-poly1305"
}

/// Context object bound into both `e2ee_hello` and `e2ee_ready` transcripts.
public struct MobileE2EEHandshakeContext: Codable, Equatable, Sendable {
    public static let protocolName = "knotport-mobile-e2ee"

    public let `protocol`: String
    public let initiator: String
    public let responder: String
    public let transport: MobileE2EETransport
    public let relayHostId: String?

    public init(transport: MobileE2EETransport, relayHostId: String? = nil) {
        self.`protocol` = Self.protocolName
        self.initiator = "mobile"
        self.responder = "desktop"
        self.transport = transport
        self.relayHostId = relayHostId
    }
}

/// Capabilities advertised by the mobile initiator in `e2ee_hello` v2.
public struct MobileE2EEHelloCapabilities: Codable, Equatable, Sendable {
    public let framing: [Int]
    public let payloadKinds: [String]
    public let ciphers: [MobileE2EECipher]?

    public init(ciphers: [MobileE2EECipher]? = [.aes256GCM, .xsalsa20Poly1305]) {
        self.framing = [2]
        self.payloadKinds = ["text", "binary"]
        self.ciphers = ciphers
    }
}

/// Plaintext `e2ee_hello` v2 message sent from iOS to Knotport Desktop.
public struct MobileE2EEHello: Codable, Equatable, Sendable {
    public let type: String
    public let v: Int
    public let clientPublicKeyB64: String
    public let clientNonceB64: String
    public let capabilities: MobileE2EEHelloCapabilities
    public let context: MobileE2EEHandshakeContext

    public init(
        clientPublicKeyB64: String,
        clientNonceB64: String,
        capabilities: MobileE2EEHelloCapabilities = MobileE2EEHelloCapabilities(),
        context: MobileE2EEHandshakeContext
    ) {
        self.type = "e2ee_hello"
        self.v = 2
        self.clientPublicKeyB64 = clientPublicKeyB64
        self.clientNonceB64 = clientNonceB64
        self.capabilities = capabilities
        self.context = context
    }
}

/// Cipher and framing selection returned by Desktop in `e2ee_ready` v2.
public struct MobileE2EEReadySelection: Codable, Equatable, Sendable {
    public let framing: Int
    public let payloadKinds: [String]
    public let cipher: MobileE2EECipher?

    public init(cipher: MobileE2EECipher? = .aes256GCM) {
        self.framing = 2
        self.payloadKinds = ["text", "binary"]
        self.cipher = cipher
    }
}

/// Plaintext `e2ee_ready` v2 message sent from Knotport Desktop to iOS.
public struct MobileE2EEReady: Codable, Equatable, Sendable {
    public let type: String
    public let v: Int
    public let desktopPublicKeyB64: String
    public let clientNonceB64: String
    public let desktopNonceB64: String
    public let selection: MobileE2EEReadySelection
    public let context: MobileE2EEHandshakeContext

    public init(
        desktopPublicKeyB64: String,
        clientNonceB64: String,
        desktopNonceB64: String,
        selection: MobileE2EEReadySelection,
        context: MobileE2EEHandshakeContext
    ) {
        self.type = "e2ee_ready"
        self.v = 2
        self.desktopPublicKeyB64 = desktopPublicKeyB64
        self.clientNonceB64 = clientNonceB64
        self.desktopNonceB64 = desktopNonceB64
        self.selection = selection
        self.context = context
    }
}

/// Derived E2EE v2 session keys and transcript hash.
public struct MobileE2EEKeySchedule: Equatable, Sendable {
    public let mobileToDesktopKey: Data
    public let desktopToMobileKey: Data
    public let sessionId: Data
    public let transcriptHash: Data

    public var transcriptHashB64: String {
        transcriptHash.base64EncodedString()
    }
}

/// Errors produced by `MobileE2EESession`.
public enum MobileE2EEError: Error, LocalizedError, Equatable, Sendable {
    case sessionNotReady
    case invalidKeyLength(Int)
    case invalidNonceLength(Int)
    case invalidContext
    case invalidHello
    case invalidReady
    case pinnedDesktopKeyMismatch
    case unsupportedCipher
    case payloadTooLarge(Int)
    case invalidBase64Frame
    case invalidUTF8Plaintext
    case authenticationFailed
    case replayOrCounterMismatch(expected: UInt64)
    case tooManyDecryptFailures
    case counterExhausted

    public var errorDescription: String? {
        switch self {
        case .sessionNotReady:
            return "Encrypted host session is not established yet."
        case .invalidKeyLength, .invalidNonceLength, .invalidContext:
            return "Encrypted session setup received invalid parameters."
        case .invalidHello, .invalidReady:
            return "Encrypted handshake with the Mac host failed validation."
        case .pinnedDesktopKeyMismatch:
            return "Host security key does not match the paired Mac."
        case .unsupportedCipher:
            return "Host selected an unsupported encryption cipher."
        case .payloadTooLarge:
            return "Encrypted message exceeds the maximum allowed payload size."
        case .invalidBase64Frame, .invalidUTF8Plaintext:
            return "Received an unreadable encrypted message frame."
        case .authenticationFailed:
            return "Encrypted message failed integrity verification."
        case .replayOrCounterMismatch:
            return "Received an out-of-order or replayed encrypted frame."
        case .tooManyDecryptFailures:
            return "Too many consecutive encrypted frame failures; closing session."
        case .counterExhausted:
            return "Encrypted session frame counter exhausted; reconnect required."
        }
    }
}

/// Role of a `MobileE2EESession` instance (iOS acts as `.mobile`; `.desktop` supports local tests and harnesses).
public enum MobileE2EERole: Equatable, Sendable {
    case mobile
    case desktop
}

/// Implements Knotport Desktop's E2EE v2 handshake, HKDF-SHA256 key schedule, and
/// monotonic counter-bound authenticated framing (`aes-256-gcm` and `xsalsa20-poly1305`).
public actor MobileE2EESession {
    public static let transcriptDomain = "knotport-mobile-e2ee/v2/transcript"
    public static let saltLabel = Data("knotport-mobile-e2ee/v2/salt\0".utf8)
    public static let infoLabel = Data("knotport-mobile-e2ee/v2/session\0".utf8)

    public static let maxPlaintextBytes = 4 * 1024 * 1024
    public static let frameOverheadBytes = 82
    public static let maxTextFrameBase64Characters = ((maxPlaintextBytes + frameOverheadBytes + 2) / 3) * 4
    public static let maxConsecutiveDecryptFailures = 5

    private static let frameVersion: UInt8 = 2
    private static let aesGCMIVLength = 12
    private static let aesGCMTagLength = 16
    private static let headerLength = 32 + 1 + 1 + 8

    public let role: MobileE2EERole
    public let hello: MobileE2EEHello

    private let privateKey: Curve25519.KeyAgreement.PrivateKey
    private let pinnedPeerPublicKey: Curve25519.KeyAgreement.PublicKey
    private var precomputedSharedSecret: Data?

    private var schedule: MobileE2EEKeySchedule?
    private var selectedCipher: MobileE2EECipher = .xsalsa20Poly1305
    private var inboundCounter: UInt64 = 0
    private var outboundCounter: UInt64 = 0
    private var consecutiveDecryptFailures: Int = 0

    private init(
        role: MobileE2EERole,
        hello: MobileE2EEHello,
        privateKey: Curve25519.KeyAgreement.PrivateKey,
        pinnedPeerPublicKey: Curve25519.KeyAgreement.PublicKey,
        schedule: MobileE2EEKeySchedule? = nil,
        selectedCipher: MobileE2EECipher = .xsalsa20Poly1305
    ) {
        self.role = role
        self.hello = hello
        self.privateKey = privateKey
        self.pinnedPeerPublicKey = pinnedPeerPublicKey
        self.schedule = schedule
        self.selectedCipher = selectedCipher
    }

    /// Creates a mobile-side E2EE v2 session ready to send `helloJSONData()` and await `acceptReady(_:)`.
    public static func makeClientSession(
        pinnedDesktopPublicKey: Data,
        transport: MobileE2EETransport,
        relayHostId: String? = nil,
        offeredCiphers: [MobileE2EECipher]? = [.aes256GCM, .xsalsa20Poly1305],
        clientPrivateKey: Curve25519.KeyAgreement.PrivateKey = Curve25519.KeyAgreement.PrivateKey(),
        clientNonce: Data? = nil
    ) throws -> MobileE2EESession {
        guard pinnedDesktopPublicKey.count == 32 else {
            throw MobileE2EEError.invalidKeyLength(pinnedDesktopPublicKey.count)
        }
        if transport == .relay {
            guard let relayHostId, isValidBase64URL16(relayHostId) else {
                throw MobileE2EEError.invalidContext
            }
        } else if relayHostId != nil {
            throw MobileE2EEError.invalidContext
        }

        let nonce = clientNonce ?? randomBytes(count: 32)
        guard nonce.count == 32 else {
            throw MobileE2EEError.invalidNonceLength(nonce.count)
        }

        let peerPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: pinnedDesktopPublicKey)
        let hello = MobileE2EEHello(
            clientPublicKeyB64: clientPrivateKey.publicKey.rawRepresentation.base64EncodedString(),
            clientNonceB64: nonce.base64EncodedString(),
            capabilities: MobileE2EEHelloCapabilities(ciphers: offeredCiphers),
            context: MobileE2EEHandshakeContext(transport: transport, relayHostId: relayHostId)
        )

        return MobileE2EESession(
            role: .mobile,
            hello: hello,
            privateKey: clientPrivateKey,
            pinnedPeerPublicKey: peerPub
        )
    }

    /// Creates a desktop-side E2EE v2 session from a received `e2ee_hello` frame and returns the `e2ee_ready` reply.
    public static func acceptClientHello(
        _ helloData: Data,
        serverPrivateKey: Curve25519.KeyAgreement.PrivateKey,
        expectedTransport: MobileE2EETransport,
        expectedRelayHostId: String? = nil,
        desktopNonce: Data? = nil
    ) throws -> (session: MobileE2EESession, ready: MobileE2EEReady) {
        let hello: MobileE2EEHello
        do {
            hello = try JSONDecoder().decode(MobileE2EEHello.self, from: helloData)
        } catch {
            throw MobileE2EEError.invalidHello
        }

        guard hello.type == "e2ee_hello",
              hello.v == 2,
              hello.context.transport == expectedTransport,
              hello.context.relayHostId == expectedRelayHostId
        else {
            throw MobileE2EEError.invalidHello
        }

        let serverNonce = desktopNonce ?? randomBytes(count: 32)
        guard serverNonce.count == 32 else {
            throw MobileE2EEError.invalidNonceLength(serverNonce.count)
        }

        let selectedCipher: MobileE2EECipher?
        if let offered = hello.capabilities.ciphers {
            selectedCipher = offered.contains(.aes256GCM) ? .aes256GCM : .xsalsa20Poly1305
        } else {
            selectedCipher = nil
        }

        let ready = MobileE2EEReady(
            desktopPublicKeyB64: serverPrivateKey.publicKey.rawRepresentation.base64EncodedString(),
            clientNonceB64: hello.clientNonceB64,
            desktopNonceB64: serverNonce.base64EncodedString(),
            selection: MobileE2EEReadySelection(cipher: selectedCipher),
            context: hello.context
        )

        let validated = try validateHandshake(hello: hello, ready: ready)
        let clientPub = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: validated.clientPublicKey)
        let sharedSecret = try NaClPrimitives.boxBefore(ourPrivateKey: serverPrivateKey, peerPublicKey: clientPub)
        let transcript = Self.encodeTranscript(validated)
        let schedule = Self.deriveKeySchedule(
            sharedSecret: sharedSecret,
            transcript: transcript,
            clientNonce: validated.clientNonce,
            desktopNonce: validated.desktopNonce
        )

        let session = MobileE2EESession(
            role: .desktop,
            hello: hello,
            privateKey: serverPrivateKey,
            pinnedPeerPublicKey: clientPub,
            schedule: schedule,
            selectedCipher: selectedCipher ?? .xsalsa20Poly1305
        )
        return (session, ready)
    }

    /// Precomputes the Curve25519 + HSalsa20 shared secret while the WebSocket is dialing.
    public func precomputeSharedSecret() throws {
        if precomputedSharedSecret == nil {
            precomputedSharedSecret = try NaClPrimitives.boxBefore(
                ourPrivateKey: privateKey,
                peerPublicKey: pinnedPeerPublicKey
            )
        }
    }

    public func helloJSONData() throws -> Data {
        try JSONEncoder().encode(hello)
    }

    public func helloJSONString() throws -> String {
        let data = try helloJSONData()
        guard let text = String(data: data, encoding: .utf8) else {
            throw MobileE2EEError.invalidUTF8Plaintext
        }
        return text
    }

    public var isReady: Bool {
        schedule != nil
    }

    public var cipher: MobileE2EECipher {
        selectedCipher
    }

    public var transcriptHash: Data? {
        schedule?.transcriptHash
    }

    public var transcriptHashB64: String? {
        schedule?.transcriptHashB64
    }

    public var currentOutboundCounter: UInt64 {
        outboundCounter
    }

    public var currentInboundCounter: UInt64 {
        inboundCounter
    }

    /// Validates Desktop's `e2ee_ready` JSON frame, checks the pinned host key, and derives session keys.
    public func acceptReady(_ readyData: Data) throws {
        let ready: MobileE2EEReady
        do {
            ready = try JSONDecoder().decode(MobileE2EEReady.self, from: readyData)
        } catch {
            throw MobileE2EEError.invalidReady
        }
        try acceptReady(ready)
    }

    public func acceptReady(_ ready: MobileE2EEReady) throws {
        guard role == .mobile else {
            throw MobileE2EEError.invalidReady
        }
        let validated = try Self.validateHandshake(hello: hello, ready: ready)

        guard NaClPrimitives.constantTimeEqual(validated.desktopPublicKey, pinnedPeerPublicKey.rawRepresentation) else {
            throw MobileE2EEError.pinnedDesktopKeyMismatch
        }

        let resolvedCipher = ready.selection.cipher ?? .xsalsa20Poly1305
        let sharedSecret: Data
        if let precomputed = precomputedSharedSecret {
            sharedSecret = precomputed
            precomputedSharedSecret = nil
        } else {
            sharedSecret = try NaClPrimitives.boxBefore(
                ourPrivateKey: privateKey,
                peerPublicKey: pinnedPeerPublicKey
            )
        }

        let transcript = Self.encodeTranscript(validated)
        self.schedule = Self.deriveKeySchedule(
            sharedSecret: sharedSecret,
            transcript: transcript,
            clientNonce: validated.clientNonce,
            desktopNonce: validated.desktopNonce
        )
        self.selectedCipher = resolvedCipher
    }

    /// Encrypts a UTF-8 text payload and returns canonical base64 wire framing.
    public func sealText(_ plaintext: String) throws -> String {
        let bytes = Data(plaintext.utf8)
        let sealed = try seal(payload: bytes, payloadKind: .text)
        return sealed.base64EncodedString()
    }

    /// Decrypts a base64-encoded encrypted text frame with replay and tampering protection.
    public func openText(_ frameB64: String) throws -> String {
        guard frameB64.count <= Self.maxTextFrameBase64Characters else {
            throw MobileE2EEError.payloadTooLarge(frameB64.count)
        }
        guard let frame = Self.decodeCanonicalBase64(frameB64) else {
            try recordDecryptFailure()
            throw MobileE2EEError.invalidBase64Frame
        }
        let plaintext = try open(frame: frame, payloadKind: .text)
        guard let string = String(data: plaintext, encoding: .utf8) else {
            throw MobileE2EEError.invalidUTF8Plaintext
        }
        return string
    }

    /// Encrypts a raw binary payload.
    public func sealBinary(_ plaintext: Data) throws -> Data {
        try seal(payload: plaintext, payloadKind: .binary)
    }

    /// Decrypts a raw binary encrypted frame with replay and tampering protection.
    public func openBinary(_ frame: Data) throws -> Data {
        try open(frame: frame, payloadKind: .binary)
    }

    private func seal(payload: Data, payloadKind: MobileE2EEPayloadKind) throws -> Data {
        guard let schedule else {
            throw MobileE2EEError.sessionNotReady
        }
        guard payload.count <= Self.maxPlaintextBytes else {
            throw MobileE2EEError.payloadTooLarge(payload.count)
        }
        guard outboundCounter < UInt64.max else {
            throw MobileE2EEError.counterExhausted
        }

        let direction: MobileE2EEDirection = (role == .mobile) ? .mobileToDesktop : .desktopToMobile
        let key = (role == .mobile) ? schedule.mobileToDesktopKey : schedule.desktopToMobileKey
        let counter = outboundCounter

        let frame = try Self.sealFrame(
            payload: payload,
            key: key,
            sessionId: schedule.sessionId,
            direction: direction,
            payloadKind: payloadKind,
            counter: counter,
            cipher: selectedCipher
        )
        outboundCounter += 1
        return frame
    }

    private func open(frame: Data, payloadKind: MobileE2EEPayloadKind) throws -> Data {
        guard let schedule else {
            throw MobileE2EEError.sessionNotReady
        }
        guard inboundCounter < UInt64.max else {
            throw MobileE2EEError.counterExhausted
        }

        let direction: MobileE2EEDirection = (role == .mobile) ? .desktopToMobile : .mobileToDesktop
        let key = (role == .mobile) ? schedule.desktopToMobileKey : schedule.mobileToDesktopKey

        do {
            let plaintext = try Self.openFrame(
                frame: frame,
                key: key,
                sessionId: schedule.sessionId,
                direction: direction,
                payloadKind: payloadKind,
                expectedCounter: inboundCounter,
                cipher: selectedCipher
            )
            consecutiveDecryptFailures = 0
            inboundCounter += 1
            return plaintext
        } catch let error as MobileE2EEError {
            try recordDecryptFailure()
            throw error
        }
    }

    private func recordDecryptFailure() throws {
        consecutiveDecryptFailures += 1
        if consecutiveDecryptFailures >= Self.maxConsecutiveDecryptFailures {
            throw MobileE2EEError.tooManyDecryptFailures
        }
    }

    // MARK: - Wire Protocol Primitives (exact match to Desktop mobile-e2ee-v2-*.ts)

    static func sealFrame(
        payload: Data,
        key: Data,
        sessionId: Data,
        direction: MobileE2EEDirection,
        payloadKind: MobileE2EEPayloadKind,
        counter: UInt64,
        cipher: MobileE2EECipher
    ) throws -> Data {
        let header = encodeHeader(
            sessionId: sessionId,
            direction: direction,
            payloadKind: payloadKind,
            counter: counter
        )
        switch cipher {
        case .aes256GCM:
            let iv = encodeAESGCMIV(
                sessionId: sessionId,
                direction: direction,
                payloadKind: payloadKind,
                counter: counter
            )
            let symmetricKey = SymmetricKey(data: key)
            let nonce = try AES.GCM.Nonce(data: iv)
            let sealed = try AES.GCM.seal(payload, using: symmetricKey, nonce: nonce, authenticating: header)
            // Desktop wire layout: [12-byte iv][16-byte tag][ciphertext]
            var out = Data(capacity: Self.aesGCMIVLength + Self.aesGCMTagLength + sealed.ciphertext.count)
            out.append(iv)
            out.append(sealed.tag)
            out.append(sealed.ciphertext)
            return out

        case .xsalsa20Poly1305:
            let nonce = encodeSecretboxNonce(
                sessionId: sessionId,
                direction: direction,
                payloadKind: payloadKind,
                counter: counter
            )
            var plaintext = Data(capacity: header.count + payload.count)
            plaintext.append(header)
            plaintext.append(payload)
            let box = NaClPrimitives.secretboxSeal(message: plaintext, nonce: nonce, key: key)
            var out = Data(capacity: nonce.count + box.count)
            out.append(nonce)
            out.append(box)
            return out
        }
    }

    static func openFrame(
        frame: Data,
        key: Data,
        sessionId: Data,
        direction: MobileE2EEDirection,
        payloadKind: MobileE2EEPayloadKind,
        expectedCounter: UInt64,
        cipher: MobileE2EECipher
    ) throws -> Data {
        let expectedHeader = encodeHeader(
            sessionId: sessionId,
            direction: direction,
            payloadKind: payloadKind,
            counter: expectedCounter
        )

        switch cipher {
        case .aes256GCM:
            guard frame.count >= Self.aesGCMIVLength + Self.aesGCMTagLength else {
                throw MobileE2EEError.authenticationFailed
            }
            let expectedIV = encodeAESGCMIV(
                sessionId: sessionId,
                direction: direction,
                payloadKind: payloadKind,
                counter: expectedCounter
            )
            let frameIV = Data(frame.prefix(Self.aesGCMIVLength))
            guard NaClPrimitives.constantTimeEqual(frameIV, expectedIV) else {
                throw MobileE2EEError.replayOrCounterMismatch(expected: expectedCounter)
            }
            let tagStart = Self.aesGCMIVLength
            let tagEnd = tagStart + Self.aesGCMTagLength
            let tag = frame[tagStart..<tagEnd]
            let ciphertext = frame[tagEnd...]
            do {
                let nonce = try AES.GCM.Nonce(data: frameIV)
                let sealedBox = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
                let symmetricKey = SymmetricKey(data: key)
                return try AES.GCM.open(sealedBox, using: symmetricKey, authenticating: expectedHeader)
            } catch {
                throw MobileE2EEError.authenticationFailed
            }

        case .xsalsa20Poly1305:
            let minLength = NaClPrimitives.nonceLength + NaClPrimitives.macLength + Self.headerLength
            guard frame.count >= minLength else {
                throw MobileE2EEError.authenticationFailed
            }
            let expectedNonce = encodeSecretboxNonce(
                sessionId: sessionId,
                direction: direction,
                payloadKind: payloadKind,
                counter: expectedCounter
            )
            let frameNonce = Data(frame.prefix(NaClPrimitives.nonceLength))
            guard NaClPrimitives.constantTimeEqual(frameNonce, expectedNonce) else {
                throw MobileE2EEError.replayOrCounterMismatch(expected: expectedCounter)
            }
            let box = Data(frame.dropFirst(NaClPrimitives.nonceLength))
            guard let plaintext = NaClPrimitives.secretboxOpen(box: box, nonce: expectedNonce, key: key),
                  plaintext.count >= Self.headerLength
            else {
                throw MobileE2EEError.authenticationFailed
            }
            let actualHeader = Data(plaintext.prefix(Self.headerLength))
            guard NaClPrimitives.constantTimeEqual(actualHeader, expectedHeader) else {
                throw MobileE2EEError.authenticationFailed
            }
            return Data(plaintext.dropFirst(Self.headerLength))
        }
    }

    static func deriveKeySchedule(
        sharedSecret: Data,
        transcript: Data,
        clientNonce: Data,
        desktopNonce: Data
    ) -> MobileE2EEKeySchedule {
        let transcriptHash = Data(SHA256.hash(data: transcript))

        var saltInput = Data(capacity: Self.saltLabel.count + clientNonce.count + desktopNonce.count)
        saltInput.append(Self.saltLabel)
        saltInput.append(clientNonce)
        saltInput.append(desktopNonce)
        let salt = Data(SHA256.hash(data: saltInput))

        var info = Data(capacity: Self.infoLabel.count + transcriptHash.count)
        info.append(Self.infoLabel)
        info.append(transcriptHash)

        let derived = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: sharedSecret),
            salt: salt,
            info: info,
            outputByteCount: 96
        )
        let expanded = derived.withUnsafeBytes { Data($0) }

        return MobileE2EEKeySchedule(
            mobileToDesktopKey: Data(expanded[0..<32]),
            desktopToMobileKey: Data(expanded[32..<64]),
            sessionId: Data(expanded[64..<96]),
            transcriptHash: transcriptHash
        )
    }

    private struct ValidatedHandshake {
        let hello: MobileE2EEHello
        let ready: MobileE2EEReady
        let clientPublicKey: Data
        let desktopPublicKey: Data
        let clientNonce: Data
        let desktopNonce: Data
    }

    private static func validateHandshake(
        hello: MobileE2EEHello,
        ready: MobileE2EEReady
    ) throws -> ValidatedHandshake {
        guard hello.type == "e2ee_hello",
              hello.v == 2,
              ready.type == "e2ee_ready",
              ready.v == 2,
              hello.capabilities.framing == [2],
              hello.capabilities.payloadKinds == ["text", "binary"],
              ready.selection.framing == 2,
              ready.selection.payloadKinds == ["text", "binary"],
              ready.clientNonceB64 == hello.clientNonceB64,
              hello.context == ready.context,
              hello.context.`protocol` == MobileE2EEHandshakeContext.protocolName,
              hello.context.initiator == "mobile",
              hello.context.responder == "desktop"
        else {
            throw MobileE2EEError.invalidReady
        }

        if hello.context.transport == .relay {
            guard let relayHostId = hello.context.relayHostId, isValidBase64URL16(relayHostId) else {
                throw MobileE2EEError.invalidContext
            }
        } else if hello.context.relayHostId != nil {
            throw MobileE2EEError.invalidContext
        }

        if let offeredCiphers = hello.capabilities.ciphers {
            guard !offeredCiphers.isEmpty,
                  offeredCiphers.count <= 2,
                  Set(offeredCiphers).count == offeredCiphers.count,
                  let selectedCipher = ready.selection.cipher,
                  offeredCiphers.contains(selectedCipher)
            else {
                throw MobileE2EEError.unsupportedCipher
            }
        } else if ready.selection.cipher != nil {
            throw MobileE2EEError.unsupportedCipher
        }

        guard let clientPublicKey = decodeCanonicalBase64(hello.clientPublicKeyB64, exactBytes: 32),
              let desktopPublicKey = decodeCanonicalBase64(ready.desktopPublicKeyB64, exactBytes: 32),
              let clientNonce = decodeCanonicalBase64(hello.clientNonceB64, exactBytes: 32),
              let desktopNonce = decodeCanonicalBase64(ready.desktopNonceB64, exactBytes: 32)
        else {
            throw MobileE2EEError.invalidReady
        }

        return ValidatedHandshake(
            hello: hello,
            ready: ready,
            clientPublicKey: clientPublicKey,
            desktopPublicKey: desktopPublicKey,
            clientNonce: clientNonce,
            desktopNonce: desktopNonce
        )
    }

    private static func encodeTranscript(_ handshake: ValidatedHandshake) -> Data {
        let hello = handshake.hello
        let ready = handshake.ready

        func contextFields(prefix: String, context: MobileE2EEHandshakeContext) -> [(String, Data)] {
            [
                ("\(prefix).context.protocol", Data(context.`protocol`.utf8)),
                ("\(prefix).context.initiator", Data(context.initiator.utf8)),
                ("\(prefix).context.responder", Data(context.responder.utf8)),
                ("\(prefix).context.transport", Data(context.transport.rawValue.utf8)),
                ("\(prefix).context.relay-host-id", Data((context.relayHostId ?? "").utf8))
            ]
        }

        var fields: [(String, Data)] = [
            ("domain", Data(Self.transcriptDomain.utf8)),
            ("mobile-to-desktop.type", Data(hello.type.utf8)),
            ("mobile-to-desktop.version", uint32BE(UInt32(hello.v))),
            ("mobile-to-desktop.client-public-key", handshake.clientPublicKey),
            ("mobile-to-desktop.client-nonce", handshake.clientNonce),
            ("mobile-to-desktop.capabilities.framing", encodeNumberList(hello.capabilities.framing)),
            ("mobile-to-desktop.capabilities.payload-kinds", encodeStringList(hello.capabilities.payloadKinds))
        ]
        if let ciphers = hello.capabilities.ciphers {
            fields.append((
                "mobile-to-desktop.capabilities.ciphers",
                encodeStringList(ciphers.map(\.rawValue))
            ))
        }
        fields.append(contentsOf: contextFields(prefix: "mobile-to-desktop", context: hello.context))
        fields.append(contentsOf: [
            ("desktop-to-mobile.type", Data(ready.type.utf8)),
            ("desktop-to-mobile.version", uint32BE(UInt32(ready.v))),
            ("desktop-to-mobile.desktop-public-key", handshake.desktopPublicKey),
            ("desktop-to-mobile.client-nonce-echo", handshake.clientNonce),
            ("desktop-to-mobile.desktop-nonce", handshake.desktopNonce),
            ("desktop-to-mobile.selection.framing", uint32BE(UInt32(ready.selection.framing))),
            ("desktop-to-mobile.selection.payload-kinds", encodeStringList(ready.selection.payloadKinds))
        ])
        if let cipher = ready.selection.cipher {
            fields.append(("desktop-to-mobile.selection.cipher", Data(cipher.rawValue.utf8)))
        }
        fields.append(contentsOf: contextFields(prefix: "desktop-to-mobile", context: ready.context))

        var out = Data()
        for (name, value) in fields {
            let nameBytes = Data(name.utf8)
            out.append(uint32BE(UInt32(nameBytes.count)))
            out.append(nameBytes)
            out.append(uint32BE(UInt32(value.count)))
            out.append(value)
        }
        return out
    }

    private static func encodeHeader(
        sessionId: Data,
        direction: MobileE2EEDirection,
        payloadKind: MobileE2EEPayloadKind,
        counter: UInt64
    ) -> Data {
        var header = Data(capacity: Self.headerLength)
        header.append(sessionId)
        header.append(direction.wireByte)
        header.append(payloadKind.wireByte)
        header.append(uint64BE(counter))
        return header
    }

    private static func encodeAESGCMIV(
        sessionId: Data,
        direction: MobileE2EEDirection,
        payloadKind: MobileE2EEPayloadKind,
        counter: UInt64
    ) -> Data {
        var iv = Data(capacity: Self.aesGCMIVLength)
        let bytes = Array(sessionId)
        iv.append(bytes[0])
        iv.append(bytes[1])
        iv.append(Self.frameVersion)
        iv.append((direction.wireByte << 1) | payloadKind.wireByte)
        iv.append(uint64BE(counter))
        return iv
    }

    private static func encodeSecretboxNonce(
        sessionId: Data,
        direction: MobileE2EEDirection,
        payloadKind: MobileE2EEPayloadKind,
        counter: UInt64
    ) -> Data {
        var nonce = Data(capacity: NaClPrimitives.nonceLength)
        nonce.append(sessionId.prefix(12))
        nonce.append(Self.frameVersion)
        nonce.append(direction.wireByte)
        nonce.append(payloadKind.wireByte)
        nonce.append(0)
        nonce.append(uint64BE(counter))
        return nonce
    }

    private static func encodeNumberList(_ values: [Int]) -> Data {
        var out = Data(capacity: 4 + values.count * 4)
        out.append(uint32BE(UInt32(values.count)))
        for value in values {
            out.append(uint32BE(UInt32(value)))
        }
        return out
    }

    private static func encodeStringList(_ values: [String]) -> Data {
        var out = Data()
        out.append(uint32BE(UInt32(values.count)))
        for value in values {
            let bytes = Data(value.utf8)
            out.append(uint32BE(UInt32(bytes.count)))
            out.append(bytes)
        }
        return out
    }

    private static func uint32BE(_ value: UInt32) -> Data {
        var bigEndian = value.bigEndian
        return withUnsafeBytes(of: &bigEndian) { Data($0) }
    }

    private static func uint64BE(_ value: UInt64) -> Data {
        var bigEndian = value.bigEndian
        return withUnsafeBytes(of: &bigEndian) { Data($0) }
    }

    private static func isValidBase64URL16(_ value: String) -> Bool {
        guard value.count == 16 else { return false }
        return value.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (v >= 65 && v <= 90)
                || (v >= 97 && v <= 122)
                || (v >= 48 && v <= 57)
                || v == 45 || v == 95
        }
    }

    public static func decodeCanonicalBase64(_ value: String, exactBytes: Int? = nil) -> Data? {
        if let exactBytes {
            let expectedChars = ((exactBytes + 2) / 3) * 4
            guard value.count == expectedChars else { return nil }
        }
        guard value.count % 4 == 0 else { return nil }
        guard let decoded = Data(base64Encoded: value) else { return nil }
        if let exactBytes, decoded.count != exactBytes {
            return nil
        }
        guard decoded.base64EncodedString() == value else {
            return nil
        }
        return decoded
    }

    public static func randomBytes(count: Int) -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        for index in bytes.indices {
            bytes[index] = UInt8.random(in: 0...255)
        }
        return Data(bytes)
    }
}
