import CryptoKit
import Foundation

/// Cryptographic errors thrown by `P2PCrypto` primitives.
public enum P2PCryptoError: Error, Sendable, Equatable, LocalizedError {
    case invalidBase64
    case invalidHex
    case invalidByteLength(label: String, expected: Int, actual: Int)
    case truncatedCiphertext
    case invalidKeyMaterial(String)

    public var errorDescription: String? {
        switch self {
        case .invalidBase64:
            "Invalid base64 encoding."
        case .invalidHex:
            "Invalid hexadecimal encoding."
        case .invalidByteLength(let label, let expected, let actual):
            "\(label) must be \(expected) bytes, received \(actual)."
        case .truncatedCiphertext:
            "Ciphertext is truncated below the 16-byte authentication tag length."
        case .invalidKeyMaterial(let detail):
            "Invalid cryptographic key material: \(detail)."
        }
    }
}

/// Cryptographic primitives, encodings, domain-separated signing payloads,
/// and safety-number derivations matching `knotport-server` and Knotport Desktop
/// byte-for-byte.
public enum P2PCrypto {
    public static let spkSigningDomain = Data("knotport-p2p-spk/v1\0".utf8)
    public static let botOwnerCertDomain = Data("knotport-p2p-bot-cert/v1\0".utf8)
    public static let relayAuthDomain = Data("knotport-relay-auth/v1\0".utf8)
    public static let safetyNumberDomainA = Data("knotport-p2p-safety/v1:a".utf8)
    public static let safetyNumberDomainB = Data("knotport-p2p-safety/v1:b".utf8)
    public static let safetyHexDomain = Data("knotport-p2p-safety-hex/v1".utf8)

    public static let aesGCMNonceByteCount = 12
    public static let aesGCMTagByteCount = 16

    // MARK: - Encoding Helpers

    public static func encodeBase64(_ data: Data) -> String {
        data.base64EncodedString()
    }

    public static func encodeBase64URLNoPad(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// Decodes standard base64 or unpadded URL-safe base64, matching `knotport-server`.
    public static func decodeBase64(
        _ raw: String,
        expectedLength: Int? = nil,
        label: String = "Base64 value"
    ) throws -> Data {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let decoded: Data?
        if let standard = Data(base64Encoded: trimmed) {
            decoded = standard
        } else {
            var urlSafe = trimmed
                .replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/")
            let remainder = urlSafe.count % 4
            if remainder == 1 {
                decoded = nil
            } else {
                if remainder > 0 {
                    urlSafe.append(String(repeating: "=", count: 4 - remainder))
                }
                decoded = Data(base64Encoded: urlSafe)
            }
        }
        guard let bytes = decoded else {
            throw P2PCryptoError.invalidBase64
        }
        if let expectedLength, bytes.count != expectedLength {
            throw P2PCryptoError.invalidByteLength(
                label: label,
                expected: expectedLength,
                actual: bytes.count
            )
        }
        return bytes
    }

    public static func encodeHex(_ data: Data) -> String {
        let alphabet: [UInt8] = Array("0123456789abcdef".utf8)
        var output = [UInt8]()
        output.reserveCapacity(data.count * 2)
        for byte in data {
            output.append(alphabet[Int(byte >> 4)])
            output.append(alphabet[Int(byte & 0x0F)])
        }
        return String(decoding: output, as: UTF8.self)
    }

    public static func decodeHex(
        _ raw: String,
        expectedLength: Int? = nil,
        label: String = "Hex value"
    ) throws -> Data {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let bytes = Array(trimmed.utf8)
        guard bytes.count.isMultiple(of: 2) else {
            throw P2PCryptoError.invalidHex
        }
        var output = Data(capacity: bytes.count / 2)
        var index = 0
        while index < bytes.count {
            guard let hi = hexNibble(bytes[index]), let lo = hexNibble(bytes[index + 1]) else {
                throw P2PCryptoError.invalidHex
            }
            output.append((hi << 4) | lo)
            index += 2
        }
        if let expectedLength, output.count != expectedLength {
            throw P2PCryptoError.invalidByteLength(
                label: label,
                expected: expectedLength,
                actual: output.count
            )
        }
        return output
    }

    private static func hexNibble(_ ascii: UInt8) -> UInt8? {
        switch ascii {
        case 0x30...0x39: ascii - 0x30
        case 0x41...0x46: ascii - 0x41 + 10
        case 0x61...0x66: ascii - 0x61 + 10
        default: nil
        }
    }

    // MARK: - Fingerprints & Safety Numbers

    /// Canonical endpoint fingerprint: `base64url_nopad(SHA-256(identity_ed25519_pub))`.
    public static func computeFingerprint(identityEd25519PublicKey: Data) throws -> String {
        guard identityEd25519PublicKey.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Ed25519 public key",
                expected: 32,
                actual: identityEd25519PublicKey.count
            )
        }
        let digest = Data(SHA256.hash(data: identityEd25519PublicKey))
        return encodeBase64URLNoPad(digest)
    }

    /// Symmetric 60-digit safety number (12 groups of 5 digits) matching Knotport Desktop.
    public static func deriveSafetyNumber(_ pubA: Data, _ pubB: Data) throws -> String {
        let (first, second) = try sortedPublicKeyPair(pubA, pubB)

        var hasherA = SHA256()
        hasherA.update(data: safetyNumberDomainA)
        hasherA.update(data: first)
        hasherA.update(data: second)
        let digestA = Data(hasherA.finalize())

        var hasherB = SHA256()
        hasherB.update(data: safetyNumberDomainB)
        hasherB.update(data: first)
        hasherB.update(data: second)
        let digestB = Data(hasherB.finalize())

        var combined = Data(capacity: 64)
        combined.append(digestA)
        combined.append(digestB)

        var groups = [String]()
        groups.reserveCapacity(12)
        for index in 0..<12 {
            let offset = index * 5
            let value =
                (UInt64(combined[offset]) << 32)
                | (UInt64(combined[offset + 1]) << 24)
                | (UInt64(combined[offset + 2]) << 16)
                | (UInt64(combined[offset + 3]) << 8)
                | UInt64(combined[offset + 4])
            groups.append(String(format: "%05llu", value % 100_000))
        }
        return groups.joined(separator: " ")
    }

    /// Symmetric grouped hex fingerprint (8 groups of 4 lowercase hex chars) matching Desktop.
    public static func deriveSafetyHexFingerprint(_ pubA: Data, _ pubB: Data) throws -> String {
        let (first, second) = try sortedPublicKeyPair(pubA, pubB)
        var hasher = SHA256()
        hasher.update(data: safetyHexDomain)
        hasher.update(data: first)
        hasher.update(data: second)
        let digest = Data(hasher.finalize())
        let hex32 = encodeHex(digest.prefix(16))
        var groups = [String]()
        groups.reserveCapacity(8)
        var start = hex32.startIndex
        for _ in 0..<8 {
            let end = hex32.index(start, offsetBy: 4)
            groups.append(String(hex32[start..<end]))
            start = end
        }
        return groups.joined(separator: " ")
    }

    private static func sortedPublicKeyPair(_ pubA: Data, _ pubB: Data) throws -> (Data, Data) {
        guard pubA.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Ed25519 public key A",
                expected: 32,
                actual: pubA.count
            )
        }
        guard pubB.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Ed25519 public key B",
                expected: 32,
                actual: pubB.count
            )
        }
        return pubA.lexicographicallyPrecedes(pubB) || pubA == pubB
            ? (pubA, pubB)
            : (pubB, pubA)
    }

    // MARK: - Domain-Separated Ed25519 Signing Payloads

    /// `b"knotport-p2p-spk/v1\0" || endpoint_id_utf8 || b"\0" || signed_prekey_id_be_i32 || signed_prekey_pub_32B`
    public static func signedPreKeySigningPayload(
        endpointID: String,
        signedPreKeyID: Int32,
        signedPreKeyPublicKey: Data
    ) throws -> Data {
        guard signedPreKeyPublicKey.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Signed pre-key public key",
                expected: 32,
                actual: signedPreKeyPublicKey.count
            )
        }
        let endpointBytes = Data(endpointID.utf8)
        var payload = Data(capacity: spkSigningDomain.count + endpointBytes.count + 1 + 4 + 32)
        payload.append(spkSigningDomain)
        payload.append(endpointBytes)
        payload.append(0)
        var bigEndianID = signedPreKeyID.bigEndian
        withUnsafeBytes(of: &bigEndianID) { payload.append(contentsOf: $0) }
        payload.append(signedPreKeyPublicKey)
        return payload
    }

    public static func signPreKey(
        identityEd25519PrivateKey: Curve25519.Signing.PrivateKey,
        endpointID: EndpointID,
        signedPreKeyID: Int32,
        signedPreKeyPublicKey: Data
    ) throws -> Data {
        let payload = try signedPreKeySigningPayload(
            endpointID: endpointID.canonical,
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPublicKey: signedPreKeyPublicKey
        )
        return try identityEd25519PrivateKey.signature(for: payload)
    }

    public static func verifySignedPreKey(
        identityEd25519PublicKey: Data,
        endpointID: EndpointID,
        signedPreKeyID: Int32,
        signedPreKeyPublicKey: Data,
        signature: Data
    ) -> Bool {
        guard identityEd25519PublicKey.count == 32,
            signedPreKeyPublicKey.count == 32,
            signature.count == 64,
            let publicKey = try? Curve25519.Signing.PublicKey(
                rawRepresentation: identityEd25519PublicKey
            ),
            let payload = try? signedPreKeySigningPayload(
                endpointID: endpointID.canonical,
                signedPreKeyID: signedPreKeyID,
                signedPreKeyPublicKey: signedPreKeyPublicKey
            )
        else {
            return false
        }
        return publicKey.isValidSignature(signature, for: payload)
    }

    /// `b"knotport-p2p-bot-cert/v1\0" || owner_account_id_utf8 || b"\0" || endpoint_id_utf8 || b"\0" || identity_ed25519_pub_32B`
    public static func botOwnerCertSigningPayload(
        ownerAccountID: String,
        endpointID: String,
        identityEd25519PublicKey: Data
    ) throws -> Data {
        guard identityEd25519PublicKey.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Bot/agent Ed25519 public key",
                expected: 32,
                actual: identityEd25519PublicKey.count
            )
        }
        let ownerBytes = Data(ownerAccountID.utf8)
        let endpointBytes = Data(endpointID.utf8)
        var payload = Data(
            capacity: botOwnerCertDomain.count + ownerBytes.count + 1 + endpointBytes.count + 1 + 32
        )
        payload.append(botOwnerCertDomain)
        payload.append(ownerBytes)
        payload.append(0)
        payload.append(endpointBytes)
        payload.append(0)
        payload.append(identityEd25519PublicKey)
        return payload
    }

    public static func signBotOwnerCert(
        ownerEd25519PrivateKey: Curve25519.Signing.PrivateKey,
        ownerAccountID: String,
        endpointID: EndpointID,
        botIdentityEd25519PublicKey: Data
    ) throws -> Data {
        let payload = try botOwnerCertSigningPayload(
            ownerAccountID: ownerAccountID,
            endpointID: endpointID.canonical,
            identityEd25519PublicKey: botIdentityEd25519PublicKey
        )
        return try ownerEd25519PrivateKey.signature(for: payload)
    }

    public static func verifyBotOwnerCert(
        ownerEd25519PublicKey: Data,
        ownerAccountID: String,
        endpointID: EndpointID,
        botIdentityEd25519PublicKey: Data,
        signature: Data
    ) -> Bool {
        guard ownerEd25519PublicKey.count == 32,
            botIdentityEd25519PublicKey.count == 32,
            signature.count == 64,
            let ownerKey = try? Curve25519.Signing.PublicKey(
                rawRepresentation: ownerEd25519PublicKey
            ),
            let payload = try? botOwnerCertSigningPayload(
                ownerAccountID: ownerAccountID,
                endpointID: endpointID.canonical,
                identityEd25519PublicKey: botIdentityEd25519PublicKey
            )
        else {
            return false
        }
        return ownerKey.isValidSignature(signature, for: payload)
    }

    /// `b"knotport-relay-auth/v1\0" || nonce_32B || b"\0" || endpoint_id_utf8`
    public static func relayAuthSigningPayload(
        nonce: Data,
        endpointID: String
    ) throws -> Data {
        guard nonce.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "Relay challenge nonce",
                expected: 32,
                actual: nonce.count
            )
        }
        let endpointBytes = Data(endpointID.utf8)
        var payload = Data(capacity: relayAuthDomain.count + 32 + 1 + endpointBytes.count)
        payload.append(relayAuthDomain)
        payload.append(nonce)
        payload.append(0)
        payload.append(endpointBytes)
        return payload
    }

    public static func signRelayAuth(
        identityEd25519PrivateKey: Curve25519.Signing.PrivateKey,
        nonce: Data,
        endpointID: EndpointID
    ) throws -> Data {
        let payload = try relayAuthSigningPayload(nonce: nonce, endpointID: endpointID.canonical)
        return try identityEd25519PrivateKey.signature(for: payload)
    }

    public static func verifyRelayAuth(
        identityEd25519PublicKey: Data,
        nonce: Data,
        endpointID: EndpointID,
        signature: Data
    ) -> Bool {
        guard identityEd25519PublicKey.count == 32,
            nonce.count == 32,
            signature.count == 64,
            let publicKey = try? Curve25519.Signing.PublicKey(
                rawRepresentation: identityEd25519PublicKey
            ),
            let payload = try? relayAuthSigningPayload(
                nonce: nonce,
                endpointID: endpointID.canonical
            )
        else {
            return false
        }
        return publicKey.isValidSignature(signature, for: payload)
    }

    // MARK: - X25519, KDF & AEAD Primitives

    public static func x25519SharedSecret(
        privateKeyRaw: Data,
        publicKeyRaw: Data
    ) throws -> Data {
        guard privateKeyRaw.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "X25519 private key",
                expected: 32,
                actual: privateKeyRaw.count
            )
        }
        guard publicKeyRaw.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "X25519 public key",
                expected: 32,
                actual: publicKeyRaw.count
            )
        }
        let privateKey = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: privateKeyRaw)
        let publicKey = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: publicKeyRaw)
        let secret = try privateKey.sharedSecretFromKeyAgreement(with: publicKey)
        return secret.withUnsafeBytes { Data($0) }
    }

    public static func hkdfSHA256(
        inputKeyMaterial: Data,
        salt: Data,
        info: Data,
        outputByteCount: Int
    ) -> Data {
        let derived = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: inputKeyMaterial),
            salt: salt,
            info: info,
            outputByteCount: outputByteCount
        )
        return derived.withUnsafeBytes { Data($0) }
    }

    public static func hmacSHA256(key: Data, data: Data) -> Data {
        let code = HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key))
        return Data(code)
    }

    /// AES-256-GCM authenticated encryption matching Knotport Desktop (`aes-256-gcm`, 12B nonce, ciphertext || 16B tag).
    public static func aesGCMSeal(
        key: Data,
        plaintext: Data,
        aad: Data,
        nonce: Data? = nil
    ) throws -> (ciphertextWithTag: Data, nonce: Data) {
        guard key.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "AEAD key",
                expected: 32,
                actual: key.count
            )
        }
        let gcmNonce: AES.GCM.Nonce
        if let nonce {
            guard nonce.count == aesGCMNonceByteCount else {
                throw P2PCryptoError.invalidByteLength(
                    label: "AEAD nonce",
                    expected: aesGCMNonceByteCount,
                    actual: nonce.count
                )
            }
            gcmNonce = try AES.GCM.Nonce(data: nonce)
        } else {
            gcmNonce = AES.GCM.Nonce()
        }
        let sealed = try AES.GCM.seal(
            plaintext,
            using: SymmetricKey(data: key),
            nonce: gcmNonce,
            authenticating: aad
        )
        var ciphertextWithTag = Data(capacity: sealed.ciphertext.count + sealed.tag.count)
        ciphertextWithTag.append(sealed.ciphertext)
        ciphertextWithTag.append(sealed.tag)
        return (ciphertextWithTag, Data(gcmNonce))
    }

    /// AES-256-GCM authenticated decryption matching Knotport Desktop (`ciphertext || 16B tag`).
    public static func aesGCMOpen(
        key: Data,
        ciphertextWithTag: Data,
        aad: Data,
        nonce: Data
    ) throws -> Data {
        guard key.count == 32 else {
            throw P2PCryptoError.invalidByteLength(
                label: "AEAD key",
                expected: 32,
                actual: key.count
            )
        }
        guard nonce.count == aesGCMNonceByteCount else {
            throw P2PCryptoError.invalidByteLength(
                label: "AEAD nonce",
                expected: aesGCMNonceByteCount,
                actual: nonce.count
            )
        }
        guard ciphertextWithTag.count >= aesGCMTagByteCount else {
            throw P2PCryptoError.truncatedCiphertext
        }
        let splitIndex = ciphertextWithTag.count - aesGCMTagByteCount
        let ciphertext = ciphertextWithTag.prefix(splitIndex)
        let tag = ciphertextWithTag.suffix(aesGCMTagByteCount)
        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: nonce),
            ciphertext: ciphertext,
            tag: tag
        )
        return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: aad)
    }
}
