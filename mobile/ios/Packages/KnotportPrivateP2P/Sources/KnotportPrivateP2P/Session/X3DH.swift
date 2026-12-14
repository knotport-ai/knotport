import CryptoKit
import Foundation

/// Errors thrown during X3DH key agreement.
public enum X3DHError: Error, Sendable, Equatable, LocalizedError {
    case signedPreKeyVerificationFailed(EndpointID)

    public var errorDescription: String? {
        switch self {
        case .signedPreKeyVerificationFailed(let endpointID):
            "X3DH aborted: signed pre-key Ed25519 signature verification failed for \(endpointID.canonical)."
        }
    }
}

/// Output of the initiator side of X3DH.
public struct X3DHInitiatorResult: Sendable, Equatable {
    public let rootKey: Data
    public let ephemeralPublicKey: Data
    public let usedOneTimePreKeyID: String?
    public let associatedData: Data

    public init(
        rootKey: Data,
        ephemeralPublicKey: Data,
        usedOneTimePreKeyID: String?,
        associatedData: Data
    ) {
        self.rootKey = rootKey
        self.ephemeralPublicKey = ephemeralPublicKey
        self.usedOneTimePreKeyID = usedOneTimePreKeyID
        self.associatedData = associatedData
    }
}

/// Output of the responder side of X3DH.
public struct X3DHResponderResult: Sendable, Equatable {
    public let rootKey: Data
    public let associatedData: Data

    public init(rootKey: Data, associatedData: Data) {
        self.rootKey = rootKey
        self.associatedData = associatedData
    }
}

/// X3DH key agreement matching Knotport Desktop (`src/shared/p2p/p2p-x3dh.ts`) byte-for-byte.
public enum X3DH {
    public static let hkdfInfo = Data("knotport-p2p-x3dh/v1".utf8)
    public static let hkdfSalt = Data(repeating: 0, count: 32)

    /// Initiator side of X3DH: verifies the recipient's Ed25519 signed pre-key signature,
    /// then computes DH1..DH3 (and optional DH4 with OPK) to derive the 32-byte root key.
    public static func initiate(
        initiatorIdentityX25519PrivateKey: Data,
        initiatorIdentityX25519PublicKey: Data,
        recipientBundle: EndpointKeyBundle,
        ephemeralPrivateKey: Curve25519.KeyAgreement.PrivateKey = Curve25519.KeyAgreement.PrivateKey()
    ) throws -> X3DHInitiatorResult {
        let recipientEd25519Pub = try recipientBundle.identityEd25519PublicKeyData()
        let recipientX25519Pub = try recipientBundle.identityX25519PublicKeyData()
        let recipientSPKPub = try recipientBundle.signedPreKeyPublicKeyData()
        let recipientSPKSig = try recipientBundle.signedPreKeySignatureData()

        guard P2PCrypto.verifySignedPreKey(
            identityEd25519PublicKey: recipientEd25519Pub,
            endpointID: recipientBundle.endpointID,
            signedPreKeyID: recipientBundle.signedPreKeyID,
            signedPreKeyPublicKey: recipientSPKPub,
            signature: recipientSPKSig
        ) else {
            throw X3DHError.signedPreKeyVerificationFailed(recipientBundle.endpointID)
        }

        let ephemeralPrivRaw = ephemeralPrivateKey.rawRepresentation
        let ephemeralPubRaw = ephemeralPrivateKey.publicKey.rawRepresentation

        let dh1 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: initiatorIdentityX25519PrivateKey,
            publicKeyRaw: recipientSPKPub
        )
        let dh2 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: ephemeralPrivRaw,
            publicKeyRaw: recipientX25519Pub
        )
        let dh3 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: ephemeralPrivRaw,
            publicKeyRaw: recipientSPKPub
        )

        var ikm = Data(capacity: recipientBundle.oneTimePreKey == nil ? 96 : 128)
        ikm.append(dh1)
        ikm.append(dh2)
        ikm.append(dh3)

        var usedOPKID: String?
        if let opk = recipientBundle.oneTimePreKey {
            let opkPub = try opk.publicKeyData()
            let dh4 = try P2PCrypto.x25519SharedSecret(
                privateKeyRaw: ephemeralPrivRaw,
                publicKeyRaw: opkPub
            )
            ikm.append(dh4)
            usedOPKID = String(opk.opkID)
        }

        let rootKey = P2PCrypto.hkdfSHA256(
            inputKeyMaterial: ikm,
            salt: hkdfSalt,
            info: hkdfInfo,
            outputByteCount: 32
        )

        var associatedData = Data(capacity: 64)
        associatedData.append(initiatorIdentityX25519PublicKey)
        associatedData.append(recipientX25519Pub)

        return X3DHInitiatorResult(
            rootKey: rootKey,
            ephemeralPublicKey: ephemeralPubRaw,
            usedOneTimePreKeyID: usedOPKID,
            associatedData: associatedData
        )
    }

    /// Responder side of X3DH: derives the identical 32-byte root key from the initiator's
    /// X25519 identity public key and ephemeral public key.
    public static func respond(
        responderIdentityX25519PrivateKey: Data,
        responderIdentityX25519PublicKey: Data,
        responderSignedPreKeyPrivateKey: Data,
        responderOneTimePreKeyPrivateKey: Data? = nil,
        initiatorIdentityX25519PublicKey: Data,
        initiatorEphemeralPublicKey: Data
    ) throws -> X3DHResponderResult {
        let dh1 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: responderSignedPreKeyPrivateKey,
            publicKeyRaw: initiatorIdentityX25519PublicKey
        )
        let dh2 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: responderIdentityX25519PrivateKey,
            publicKeyRaw: initiatorEphemeralPublicKey
        )
        let dh3 = try P2PCrypto.x25519SharedSecret(
            privateKeyRaw: responderSignedPreKeyPrivateKey,
            publicKeyRaw: initiatorEphemeralPublicKey
        )

        var ikm = Data(capacity: responderOneTimePreKeyPrivateKey == nil ? 96 : 128)
        ikm.append(dh1)
        ikm.append(dh2)
        ikm.append(dh3)

        if let opkPriv = responderOneTimePreKeyPrivateKey {
            let dh4 = try P2PCrypto.x25519SharedSecret(
                privateKeyRaw: opkPriv,
                publicKeyRaw: initiatorEphemeralPublicKey
            )
            ikm.append(dh4)
        }

        let rootKey = P2PCrypto.hkdfSHA256(
            inputKeyMaterial: ikm,
            salt: hkdfSalt,
            info: hkdfInfo,
            outputByteCount: 32
        )

        var associatedData = Data(capacity: 64)
        associatedData.append(initiatorIdentityX25519PublicKey)
        associatedData.append(responderIdentityX25519PublicKey)

        return X3DHResponderResult(rootKey: rootKey, associatedData: associatedData)
    }
}
