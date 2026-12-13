// Reference Swift CryptoKit implementation of the `knotport-owner-cmd/v1` Tailnet-Lock signer
// for `apps/ios/Packages/KnotportHostRPC/Sources/KnotportHostRPC/Crypto/OwnerCommandSigner.swift`.
// Produces byte-identical canonical payloads and Ed25519 signatures matching Desktop (`owner-command-signer.ts`)
// and `knotport-server` (Item 114).
import CryptoKit
import Foundation

public enum OwnerCommandSigningError: Error, Equatable, Sendable {
    case missingRequiredField(String)
    case invalidKeyEncoding
    case invalidSignatureEncoding
}

public struct OwnerCommandCanonicalInput: Equatable, Sendable {
    public let accountId: String
    public let signerDeviceId: String
    public let conversationId: String
    public let botId: String
    public let signedAtUnixSecs: Int64
    public let nonce: String
    public let promptOrPayload: Data

    public init(
        accountId: String,
        signerDeviceId: String,
        conversationId: String,
        botId: String,
        signedAtUnixSecs: Int64,
        nonce: String,
        promptOrPayload: Data
    ) {
        self.accountId = accountId
        self.signerDeviceId = signerDeviceId
        self.conversationId = conversationId
        self.botId = botId
        self.signedAtUnixSecs = signedAtUnixSecs
        self.nonce = nonce
        self.promptOrPayload = promptOrPayload
    }

    public init(
        accountId: String,
        signerDeviceId: String,
        conversationId: String,
        botId: String,
        signedAtUnixSecs: Int64,
        nonce: String,
        promptOrPayload: String
    ) {
        self.init(
            accountId: accountId,
            signerDeviceId: signerDeviceId,
            conversationId: conversationId,
            botId: botId,
            signedAtUnixSecs: signedAtUnixSecs,
            nonce: nonce,
            promptOrPayload: Data(promptOrPayload.utf8)
        )
    }
}

public struct OwnerCommandSignatureWire: Codable, Equatable, Sendable {
    public let version: String
    public let accountId: String
    public let signerDeviceId: String
    public let signerEd25519Pub: String
    public let conversationId: String
    public let botId: String
    public let signedAtUnixSecs: Int64
    public let nonce: String
    public let payloadSha256: String
    public let signature: String

    enum CodingKeys: String, CodingKey {
        case version
        case accountId = "account_id"
        case signerDeviceId = "signer_device_id"
        case signerEd25519Pub = "signer_ed25519_pub"
        case conversationId = "conversation_id"
        case botId = "bot_id"
        case signedAtUnixSecs = "signed_at_unix_secs"
        case nonce
        case payloadSha256 = "payload_sha256"
        case signature
    }
}

public struct SignedOwnerCommand: Equatable, Sendable {
    public let version: String
    public let accountId: String
    public let signerDeviceId: String
    public let signerEd25519Pub: String
    public let signerEd25519PubHex: String
    public let conversationId: String
    public let botId: String
    public let signedPayload: String
    public let payloadSha256: String
    public let signature: String
    public let signedAt: Int64
    public let nonce: String
    public let wire: OwnerCommandSignatureWire
}

public enum OwnerCommandSigner {
    public static let protocolVersion = "knotport-owner-cmd/v1"

    /// Computes lowercase hex SHA-256 over the raw payload bytes.
    public static func sha256Hex(_ data: Data) -> String {
        hexEncode(Data(SHA256.hash(data: data)))
    }

    /// Builds the exact `knotport-owner-cmd/v1` canonical UTF-8 byte sequence:
    /// `knotport-owner-cmd/v1\0<account_id>\0<signer_device_id>\0<conversation_id>\0<bot_id>\0<signed_at_unix_secs>\0<nonce>\0<sha256_hex(promptOrPayload)>`
    public static func buildCanonicalPayload(
        _ input: OwnerCommandCanonicalInput
    ) throws -> (canonicalBytes: Data, canonicalText: String, payloadSha256: String) {
        let accountId = input.accountId.trimmingCharacters(in: .whitespacesAndNewlines)
        let signerDeviceId = input.signerDeviceId.trimmingCharacters(in: .whitespacesAndNewlines)
        let conversationId = input.conversationId.trimmingCharacters(in: .whitespacesAndNewlines)
        let botId = input.botId.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonce = input.nonce.trimmingCharacters(in: .whitespacesAndNewlines)

        guard !accountId.isEmpty else { throw OwnerCommandSigningError.missingRequiredField("accountId") }
        guard !signerDeviceId.isEmpty else { throw OwnerCommandSigningError.missingRequiredField("signerDeviceId") }
        guard !conversationId.isEmpty else { throw OwnerCommandSigningError.missingRequiredField("conversationId") }
        guard !botId.isEmpty else { throw OwnerCommandSigningError.missingRequiredField("botId") }
        guard !nonce.isEmpty else { throw OwnerCommandSigningError.missingRequiredField("nonce") }

        let payloadSha256 = sha256Hex(input.promptOrPayload)
        let canonicalText = [
            protocolVersion,
            accountId,
            signerDeviceId,
            conversationId,
            botId,
            String(input.signedAtUnixSecs),
            nonce,
            payloadSha256
        ].joined(separator: "\u{0000}")

        return (Data(canonicalText.utf8), canonicalText, payloadSha256)
    }

    /// Generates a cryptographically random 128-bit lowercase hex nonce.
    public static func generateNonce() -> String {
        var bytes = [UInt8](repeating: 0, count: 16)
        for index in bytes.indices {
            bytes[index] = UInt8.random(in: 0 ... 255)
        }
        return hexEncode(Data(bytes))
    }

    /// Signs a `knotport-owner-cmd/v1` owner command using Apple CryptoKit Ed25519.
    public static func sign(
        input: OwnerCommandCanonicalInput,
        privateKey: Curve25519.Signing.PrivateKey
    ) throws -> SignedOwnerCommand {
        let (canonicalBytes, canonicalText, payloadSha256) = try buildCanonicalPayload(input)
        let signatureBytes = try privateKey.signature(for: canonicalBytes)
        let signatureHex = hexEncode(signatureBytes)
        let publicKeyRaw = privateKey.publicKey.rawRepresentation
        let signerEd25519Pub = publicKeyRaw.base64EncodedString()
        let signerEd25519PubHex = hexEncode(publicKeyRaw)

        let accountId = input.accountId.trimmingCharacters(in: .whitespacesAndNewlines)
        let signerDeviceId = input.signerDeviceId.trimmingCharacters(in: .whitespacesAndNewlines)
        let conversationId = input.conversationId.trimmingCharacters(in: .whitespacesAndNewlines)
        let botId = input.botId.trimmingCharacters(in: .whitespacesAndNewlines)
        let nonce = input.nonce.trimmingCharacters(in: .whitespacesAndNewlines)

        let wire = OwnerCommandSignatureWire(
            version: protocolVersion,
            accountId: accountId,
            signerDeviceId: signerDeviceId,
            signerEd25519Pub: signerEd25519Pub,
            conversationId: conversationId,
            botId: botId,
            signedAtUnixSecs: input.signedAtUnixSecs,
            nonce: nonce,
            payloadSha256: payloadSha256,
            signature: signatureHex
        )

        return SignedOwnerCommand(
            version: protocolVersion,
            accountId: accountId,
            signerDeviceId: signerDeviceId,
            signerEd25519Pub: signerEd25519Pub,
            signerEd25519PubHex: signerEd25519PubHex,
            conversationId: conversationId,
            botId: botId,
            signedPayload: canonicalText,
            payloadSha256: payloadSha256,
            signature: signatureHex,
            signedAt: input.signedAtUnixSecs,
            nonce: nonce,
            wire: wire
        )
    }

    /// Verifies a hex-encoded 64-byte Ed25519 signature over `knotport-owner-cmd/v1`.
    public static func verify(
        input: OwnerCommandCanonicalInput,
        signatureHex: String,
        publicKeyRaw: Data
    ) -> Bool {
        guard publicKeyRaw.count == 32,
              let sigBytes = hexDecode(signatureHex),
              sigBytes.count == 64,
              let (canonicalBytes, _, _) = try? buildCanonicalPayload(input),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKeyRaw)
        else {
            return false
        }
        return publicKey.isValidSignature(sigBytes, for: canonicalBytes)
    }

    public static func hexEncode(_ data: Data) -> String {
        let alphabet: [UInt8] = Array("0123456789abcdef".utf8)
        var out = [UInt8]()
        out.reserveCapacity(data.count * 2)
        for byte in data {
            out.append(alphabet[Int(byte >> 4)])
            out.append(alphabet[Int(byte & 0x0f)])
        }
        return String(decoding: out, as: UTF8.self)
    }

    public static func hexDecode(_ hex: String) -> Data? {
        let trimmed = hex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.count.isMultiple(of: 2), !trimmed.isEmpty else {
            return nil
        }
        var out = Data(capacity: trimmed.count / 2)
        var index = trimmed.startIndex
        while index < trimmed.endIndex {
            let nextIndex = trimmed.index(index, offsetBy: 2)
            guard let byte = UInt8(trimmed[index ..< nextIndex], radix: 16) else {
                return nil
            }
            out.append(byte)
            index = nextIndex
        }
        return out
    }
}
