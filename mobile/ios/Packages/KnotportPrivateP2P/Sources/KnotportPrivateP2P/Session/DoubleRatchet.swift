import CryptoKit
import Foundation

/// Errors thrown by the Signal Double Ratchet state machine.
public enum DoubleRatchetError: Error, Sendable, Equatable, LocalizedError {
    case missingRemoteDHPublicKey
    case missingReceiveChainKey
    case skipWindowExceeded(requested: Int, max: Int)
    case invalidHeaderPublicKey

    public var errorDescription: String? {
        switch self {
        case .missingRemoteDHPublicKey:
            "Cannot encrypt before the remote DH ratchet public key is established."
        case .missingReceiveChainKey:
            "Double Ratchet receive chain key is missing after DH ratchet step."
        case .skipWindowExceeded(let requested, let max):
            "Double Ratchet skip window exceeded (\(requested) > \(max))."
        case .invalidHeaderPublicKey:
            "Double Ratchet header dhPub is not a valid base64-encoded 32-byte key."
        }
    }
}

/// Serializable immutable Double Ratchet state for one 1:1 private peer session.
public struct RatchetState: Codable, Sendable, Equatable {
    public var rootKey: String
    public var dhSelfPub: String
    public var dhSelfPriv: String
    public var dhRemotePub: String?
    public var sendChainKey: String?
    public var recvChainKey: String?
    public var sendCount: Int
    public var recvCount: Int
    public var prevSendChainLen: Int
    public var skippedKeys: [String: String]
    public var skippedKeyOrder: [String]
    public var generation: Int

    public init(
        rootKey: String,
        dhSelfPub: String,
        dhSelfPriv: String,
        dhRemotePub: String?,
        sendChainKey: String?,
        recvChainKey: String?,
        sendCount: Int,
        recvCount: Int,
        prevSendChainLen: Int,
        skippedKeys: [String: String] = [:],
        skippedKeyOrder: [String] = [],
        generation: Int = 1
    ) {
        self.rootKey = rootKey
        self.dhSelfPub = dhSelfPub
        self.dhSelfPriv = dhSelfPriv
        self.dhRemotePub = dhRemotePub
        self.sendChainKey = sendChainKey
        self.recvChainKey = recvChainKey
        self.sendCount = sendCount
        self.recvCount = recvCount
        self.prevSendChainLen = prevSendChainLen
        self.skippedKeys = skippedKeys
        self.skippedKeyOrder = skippedKeyOrder
        self.generation = generation
    }
}

/// Signal Double Ratchet implementation matching Knotport Desktop (`src/shared/p2p/p2p-ratchet.ts`)
/// byte-for-byte (HKDF-SHA256 root KDF, HMAC-SHA256 symmetric chain KDF, AES-256-GCM AEAD).
public enum DoubleRatchet {
    public static let maxSkippedMessageKeys = 256
    public static let maxSkipPerStep = 128

    private static let rootInfo = Data("knotport-p2p-dr-root/v1".utf8)
    private static let messageKeyInput = Data([0x01])
    private static let chainKeyInput = Data([0x02])

    public static func initSender(
        rootKey: Data,
        remoteDHPublicKey: Data,
        selfDHPrivateKey: Curve25519.KeyAgreement.PrivateKey = Curve25519.KeyAgreement.PrivateKey(),
        generation: Int = 1
    ) throws -> RatchetState {
        let dhOut = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: selfDHPrivateKey.rawRepresentation,
            publicKeyRaw: remoteDHPublicKey
        )
        let (nextRootKey, chainKey) = kdfRoot(rootKey: rootKey, dhOutput: dhOut)
        return RatchetState(
            rootKey: P2PCrypto.encodeBase64(nextRootKey),
            dhSelfPub: P2PCrypto.encodeBase64(selfDHPrivateKey.publicKey.rawRepresentation),
            dhSelfPriv: P2PCrypto.encodeBase64(selfDHPrivateKey.rawRepresentation),
            dhRemotePub: P2PCrypto.encodeBase64(remoteDHPublicKey),
            sendChainKey: P2PCrypto.encodeBase64(chainKey),
            recvChainKey: nil,
            sendCount: 0,
            recvCount: 0,
            prevSendChainLen: 0,
            skippedKeys: [:],
            skippedKeyOrder: [],
            generation: generation
        )
    }

    public static func initReceiver(
        rootKey: Data,
        localDHPrivateKey: Data,
        localDHPublicKey: Data,
        generation: Int = 1
    ) -> RatchetState {
        RatchetState(
            rootKey: P2PCrypto.encodeBase64(rootKey),
            dhSelfPub: P2PCrypto.encodeBase64(localDHPublicKey),
            dhSelfPriv: P2PCrypto.encodeBase64(localDHPrivateKey),
            dhRemotePub: nil,
            sendChainKey: nil,
            recvChainKey: nil,
            sendCount: 0,
            recvCount: 0,
            prevSendChainLen: 0,
            skippedKeys: [:],
            skippedKeyOrder: [],
            generation: generation
        )
    }

    public static func encrypt(
        state: RatchetState,
        plaintext: Data,
        associatedData: Data,
        nonce: Data? = nil
    ) throws -> (nextState: RatchetState, header: RatchetHeader, ciphertextWithTag: Data, nonce: Data) {
        var next = state
        if next.sendChainKey == nil {
            guard let remoteDHPubB64 = next.dhRemotePub else {
                throw DoubleRatchetError.missingRemoteDHPublicKey
            }
            let rootKey = try P2PCrypto.decodeBase64(next.rootKey, expectedLength: 32, label: "Root key")
            let remoteDHPub = try P2PCrypto.decodeBase64(
                remoteDHPubB64,
                expectedLength: 32,
                label: "Remote ratchet public key"
            )
            let freshSelf = Curve25519.KeyAgreement.PrivateKey()
            let dhOut = try P2PCrypto.x25519SharedSecret(
                privateKeyRaw: freshSelf.rawRepresentation,
                publicKeyRaw: remoteDHPub
            )
            let (nextRootKey, chainKey) = kdfRoot(rootKey: rootKey, dhOutput: dhOut)
            next.dhSelfPub = P2PCrypto.encodeBase64(freshSelf.publicKey.rawRepresentation)
            next.dhSelfPriv = P2PCrypto.encodeBase64(freshSelf.rawRepresentation)
            next.rootKey = P2PCrypto.encodeBase64(nextRootKey)
            next.sendChainKey = P2PCrypto.encodeBase64(chainKey)
        }

        let currentSendChainKey = try P2PCrypto.decodeBase64(
            next.sendChainKey!,
            expectedLength: 32,
            label: "Send chain key"
        )
        let (nextChainKey, messageKey) = kdfChain(chainKey: currentSendChainKey)
        let header = RatchetHeader(
            dhPub: next.dhSelfPub,
            pn: next.prevSendChainLen,
            n: next.sendCount
        )

        next.sendChainKey = P2PCrypto.encodeBase64(nextChainKey)
        next.sendCount += 1

        let aad = try buildHeaderAAD(baseAAD: associatedData, header: header)
        let (ciphertextWithTag, usedNonce) = try P2PCrypto.aesGCMSeal(
            key: messageKey,
            plaintext: plaintext,
            aad: aad,
            nonce: nonce
        )
        return (next, header, ciphertextWithTag, usedNonce)
    }

    public static func decrypt(
        state: RatchetState,
        header: RatchetHeader,
        ciphertextWithTag: Data,
        nonce: Data,
        associatedData: Data
    ) throws -> (nextState: RatchetState, plaintext: Data) {
        var next = state
        let aad = try buildHeaderAAD(baseAAD: associatedData, header: header)

        let skipKey = skippedMapKey(dhPub: header.dhPub, index: header.n)
        if let cachedMessageKeyB64 = next.skippedKeys[skipKey] {
            let messageKey = try P2PCrypto.decodeBase64(
                cachedMessageKeyB64,
                expectedLength: 32,
                label: "Skipped message key"
            )
            let plaintext = try P2PCrypto.aesGCMOpen(
                key: messageKey,
                ciphertextWithTag: ciphertextWithTag,
                aad: aad,
                nonce: nonce
            )
            next.skippedKeys.removeValue(forKey: skipKey)
            next.skippedKeyOrder.removeAll { $0 == skipKey }
            return (next, plaintext)
        }

        if header.dhPub != next.dhRemotePub {
            try skipMessageKeys(state: &next, until: header.pn)
            try performDHRatchetStep(state: &next, remoteDHPubBase64: header.dhPub)
        }

        try skipMessageKeys(state: &next, until: header.n)
        guard let recvChainKeyB64 = next.recvChainKey else {
            throw DoubleRatchetError.missingReceiveChainKey
        }
        let recvChainKey = try P2PCrypto.decodeBase64(
            recvChainKeyB64,
            expectedLength: 32,
            label: "Receive chain key"
        )
        let (nextChainKey, messageKey) = kdfChain(chainKey: recvChainKey)
        let plaintext = try P2PCrypto.aesGCMOpen(
            key: messageKey,
            ciphertextWithTag: ciphertextWithTag,
            aad: aad,
            nonce: nonce
        )
        next.recvChainKey = P2PCrypto.encodeBase64(nextChainKey)
        next.recvCount += 1
        return (next, plaintext)
    }

    // MARK: - Internal KDF & Ratchet Helpers

    static func kdfRoot(rootKey: Data, dhOutput: Data) -> (nextRootKey: Data, chainKey: Data) {
        let derived = P2PCrypto.hkdfSHA256(
            inputKeyMaterial: dhOutput,
            salt: rootKey,
            info: rootInfo,
            outputByteCount: 64
        )
        return (Data(derived.prefix(32)), Data(derived.suffix(32)))
    }

    static func kdfChain(chainKey: Data) -> (nextChainKey: Data, messageKey: Data) {
        let messageKey = P2PCrypto.hmacSHA256(key: chainKey, data: messageKeyInput)
        let nextChainKey = P2PCrypto.hmacSHA256(key: chainKey, data: chainKeyInput)
        return (nextChainKey, messageKey)
    }

    /// Constructs the exact header AAD bytes matching Desktop's
    /// `Buffer.concat([baseAad, Buffer.from(JSON.stringify({ dhPub, pn, n }), 'utf8')])`.
    static func buildHeaderAAD(baseAAD: Data, header: RatchetHeader) throws -> Data {
        guard !header.dhPub.contains("\""),
            !header.dhPub.contains("\\"),
            (try? P2PCrypto.decodeBase64(header.dhPub, expectedLength: 32)) != nil
        else {
            throw DoubleRatchetError.invalidHeaderPublicKey
        }
        let headerJSON = "{\"dhPub\":\"\(header.dhPub)\",\"pn\":\(header.pn),\"n\":\(header.n)}"
        var aad = Data(capacity: baseAAD.count + headerJSON.utf8.count)
        aad.append(baseAAD)
        aad.append(Data(headerJSON.utf8))
        return aad
    }

    private static func skippedMapKey(dhPub: String, index: Int) -> String {
        "\(dhPub):\(index)"
    }

    private static func skipMessageKeys(state: inout RatchetState, until: Int) throws {
        guard until >= state.recvCount else { return }
        let skipCount = until - state.recvCount
        guard skipCount <= maxSkipPerStep else {
            throw DoubleRatchetError.skipWindowExceeded(requested: skipCount, max: maxSkipPerStep)
        }
        guard let recvChainKeyB64 = state.recvChainKey, let dhRemotePub = state.dhRemotePub else {
            return
        }
        var chainKey = try P2PCrypto.decodeBase64(
            recvChainKeyB64,
            expectedLength: 32,
            label: "Receive chain key"
        )
        while state.recvCount < until {
            let (nextChainKey, messageKey) = kdfChain(chainKey: chainKey)
            let key = skippedMapKey(dhPub: dhRemotePub, index: state.recvCount)
            state.skippedKeys[key] = P2PCrypto.encodeBase64(messageKey)
            state.skippedKeyOrder.append(key)
            chainKey = nextChainKey
            state.recvCount += 1
        }
        state.recvChainKey = P2PCrypto.encodeBase64(chainKey)
        trimSkippedKeys(state: &state)
    }

    private static func trimSkippedKeys(state: inout RatchetState) {
        guard state.skippedKeys.count > maxSkippedMessageKeys else { return }
        let excess = state.skippedKeys.count - maxSkippedMessageKeys
        for _ in 0..<excess {
            if !state.skippedKeyOrder.isEmpty {
                let oldest = state.skippedKeyOrder.removeFirst()
                state.skippedKeys.removeValue(forKey: oldest)
            } else if let firstKey = state.skippedKeys.keys.first {
                state.skippedKeys.removeValue(forKey: firstKey)
            }
        }
    }

    private static func performDHRatchetStep(
        state: inout RatchetState,
        remoteDHPubBase64: String
    ) throws {
        let rootKey = try P2PCrypto.decodeBase64(state.rootKey, expectedLength: 32, label: "Root key")
        let remoteDHPub = try P2PCrypto.decodeBase64(
            remoteDHPubBase64,
            expectedLength: 32,
            label: "Remote ratchet public key"
        )
        let selfDHPriv = try P2PCrypto.decodeBase64(
            state.dhSelfPriv,
            expectedLength: 32,
            label: "Self ratchet private key"
        )

        state.prevSendChainLen = state.sendCount
        state.sendCount = 0
        state.recvCount = 0
        state.dhRemotePub = remoteDHPubBase64

        let dhRecv = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: selfDHPriv,
            publicKeyRaw: remoteDHPub
        )
        let recvStep = kdfRoot(rootKey: rootKey, dhOutput: dhRecv)
        state.recvChainKey = P2PCrypto.encodeBase64(recvStep.chainKey)

        let freshSelfDH = Curve25519.KeyAgreement.PrivateKey()
        let dhSend = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: freshSelfDH.rawRepresentation,
            publicKeyRaw: remoteDHPub
        )
        let sendStep = kdfRoot(rootKey: recvStep.nextRootKey, dhOutput: dhSend)

        state.dhSelfPub = P2PCrypto.encodeBase64(freshSelfDH.publicKey.rawRepresentation)
        state.dhSelfPriv = P2PCrypto.encodeBase64(freshSelfDH.rawRepresentation)
        state.rootKey = P2PCrypto.encodeBase64(sendStep.nextRootKey)
        state.sendChainKey = P2PCrypto.encodeBase64(sendStep.chainKey)
    }
}
