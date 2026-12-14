import CryptoKit
import Foundation

/// Purpose binding for Ed25519 device proofs matching Desktop's `device-key-proof.ts`.
public enum DeviceProofPurpose: String, Codable, Equatable, Sendable {
    case auth
    case redeem
    case register
    case shareSend = "share-send"
    case gatewayHeld = "gateway-held"
}

/// Ed25519 transcript-bound device proof signer and verifier.
public enum DeviceKeyProof {
    public static let domain = "knotport-device-proof/v1"

    /// Encodes `knotport-device-proof/v1\0<purpose>\0<transcriptHash_32B>`.
    public static func encodeMessage(
        purpose: DeviceProofPurpose,
        transcriptHash: Data
    ) throws -> Data {
        guard transcriptHash.count == 32 else {
            throw MobileE2EEError.invalidNonceLength(transcriptHash.count)
        }
        var message = Data()
        message.append(Data("\(domain)\0\(purpose.rawValue)\0".utf8))
        message.append(transcriptHash)
        return message
    }

    /// Signs a transcript hash with the device's Ed25519 private key and returns canonical base64.
    public static func sign(
        privateKey: Curve25519.Signing.PrivateKey,
        purpose: DeviceProofPurpose,
        transcriptHash: Data
    ) throws -> String {
        let message = try encodeMessage(purpose: purpose, transcriptHash: transcriptHash)
        let signature = try privateKey.signature(for: message)
        return signature.base64EncodedString()
    }

    /// Verifies a base64-encoded 64-byte Ed25519 device proof against a 32-byte public key and transcript hash.
    public static func verify(
        publicKeyData: Data,
        signatureB64: String,
        purpose: DeviceProofPurpose,
        transcriptHash: Data
    ) -> Bool {
        guard publicKeyData.count == 32,
              transcriptHash.count == 32,
              let signature = MobileE2EESession.decodeCanonicalBase64(signatureB64, exactBytes: 64),
              let message = try? encodeMessage(purpose: purpose, transcriptHash: transcriptHash),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKeyData)
        else {
            return false
        }
        return publicKey.isValidSignature(signature, for: message)
    }
}

/// Credential presented inside the first encrypted E2EE v2 frame (`e2ee_auth`).
public enum DeviceAuthCredential: Sendable {
    case deviceKey(deviceId: String, privateKey: Curve25519.Signing.PrivateKey)
    case token(deviceToken: String)
}

/// Authentication error codes returned by Desktop inside an encrypted `e2ee_error` frame.
public enum DeviceAuthFailureCode: Equatable, Sendable {
    case badAuth
    case unauthorized
    case deviceRevoked
    case registryUnavailable
    case badProof
    case unknown(String)

    public init(wireCode: String) {
        switch wireCode {
        case "bad_auth": self = .badAuth
        case "unauthorized": self = .unauthorized
        case "device_revoked": self = .deviceRevoked
        case "registry_unavailable": self = .registryUnavailable
        case "bad_proof": self = .badProof
        default: self = .unknown(wireCode)
        }
    }

    public var wireCode: String {
        switch self {
        case .badAuth: return "bad_auth"
        case .unauthorized: return "unauthorized"
        case .deviceRevoked: return "device_revoked"
        case .registryUnavailable: return "registry_unavailable"
        case .badProof: return "bad_proof"
        case .unknown(let raw): return raw
        }
    }
}

/// Disposition computed when Desktop rejects an `e2ee_auth` frame.
public enum DeviceAuthRejectionDisposition: Equatable, Sendable {
    case retry
    case fallbackToToken
    case revoked(deviceId: String?)
    case reject
}

/// Classified result of Desktop's encrypted reply to `e2ee_auth`.
public enum DeviceAuthReply: Equatable, Sendable {
    case authenticated(transcriptHashB64: String)
    case rejected(code: DeviceAuthFailureCode, deviceId: String?)
    case invalid
}

/// Manages E2EE v2 device-key authentication, transcript proof generation, and bearer fallback state.
public struct DeviceKeyAuthSession: Sendable {
    public let hostId: String
    public let deviceId: String
    public let clientCapabilities: [String]
    private let privateKey: Curve25519.Signing.PrivateKey?
    private let fallbackDeviceToken: String?
    private var bearerFallbackLatched: Bool

    public init(
        hostId: String,
        deviceId: String,
        privateKey: Curve25519.Signing.PrivateKey?,
        fallbackDeviceToken: String?,
        clientCapabilities: [String] = [],
        bearerFallbackLatched: Bool = false
    ) {
        self.hostId = hostId
        self.deviceId = deviceId
        self.privateKey = privateKey
        self.fallbackDeviceToken = fallbackDeviceToken
        self.clientCapabilities = clientCapabilities
        self.bearerFallbackLatched = bearerFallbackLatched
    }

    public init(
        profile: PairedHostProfile,
        clientCapabilities: [String] = [],
        bearerFallbackLatched: Bool = false
    ) {
        self.hostId = profile.id
        self.deviceId = profile.deviceId
        self.privateKey = try? profile.signingPrivateKey()
        self.fallbackDeviceToken = profile.deviceToken
        self.clientCapabilities = clientCapabilities
        self.bearerFallbackLatched = bearerFallbackLatched
    }

    /// Resolves the active credential for the current handshake attempt.
    public func activeCredential() throws -> DeviceAuthCredential {
        if !bearerFallbackLatched, let privateKey {
            return .deviceKey(deviceId: deviceId, privateKey: privateKey)
        }
        if let token = fallbackDeviceToken, !token.isEmpty {
            return .token(deviceToken: token)
        }
        if let privateKey {
            return .deviceKey(deviceId: deviceId, privateKey: privateKey)
        }
        throw MobileE2EEError.authenticationFailed
    }

    /// Builds the exact E2EE v2 `e2ee_auth` JSON payload bound to `transcriptHash`.
    public func makeAuthPayloadJSON(
        transcriptHash: Data,
        includeCapabilitiesForToken: Bool = false
    ) throws -> String {
        let transcriptHashB64 = transcriptHash.base64EncodedString()
        let credential = try activeCredential()
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]

        let data: Data
        switch credential {
        case .deviceKey(let activeDeviceId, let key):
            let proofB64 = try DeviceKeyProof.sign(
                privateKey: key,
                purpose: .auth,
                transcriptHash: transcriptHash
            )
            let payload = V2DeviceKeyAuthPayload(
                type: "e2ee_auth",
                v: 2,
                transcriptHashB64: transcriptHashB64,
                deviceId: activeDeviceId,
                deviceProofB64: proofB64,
                clientCapabilities: clientCapabilities.isEmpty ? nil : clientCapabilities
            )
            data = try encoder.encode(payload)

        case .token(let token):
            let payload = V2TokenAuthPayload(
                type: "e2ee_auth",
                v: 2,
                transcriptHashB64: transcriptHashB64,
                deviceToken: token,
                clientCapabilities: (includeCapabilitiesForToken && !clientCapabilities.isEmpty)
                    ? clientCapabilities
                    : nil
            )
            data = try encoder.encode(payload)
        }

        guard let json = String(data: data, encoding: .utf8) else {
            throw MobileE2EEError.invalidUTF8Plaintext
        }
        return json
    }

    /// Classifies Desktop's encrypted reply to `e2ee_auth`, verifying exact transcript hash echo.
    public func classifyAuthReply(
        _ plaintext: String,
        expectedTranscriptHashB64: String
    ) -> DeviceAuthReply {
        guard let data = plaintext.data(using: .utf8),
              let raw = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            return .invalid
        }

        if let type = raw["type"] as? String,
           type == "e2ee_authenticated",
           let version = raw["v"] as? Int,
           version == 2,
           let echoedHash = raw["transcriptHashB64"] as? String,
           echoedHash == expectedTranscriptHashB64,
           Set(raw.keys) == ["type", "v", "transcriptHashB64"]
        {
            return .authenticated(transcriptHashB64: echoedHash)
        }

        if let errorObj = raw["error"] as? [String: Any],
           let code = errorObj["code"] as? String
        {
            let deviceId = errorObj["deviceId"] as? String
            return .rejected(code: DeviceAuthFailureCode(wireCode: code), deviceId: deviceId)
        }

        return .invalid
    }

    /// Determines retry, token-fallback, or revocation disposition for an auth rejection.
    public mutating func handleAuthRejection(
        code: DeviceAuthFailureCode,
        rejectedDeviceId: String?
    ) -> DeviceAuthRejectionDisposition {
        switch code {
        case .registryUnavailable:
            return .retry
        case .deviceRevoked:
            return .revoked(deviceId: rejectedDeviceId)
        case .badAuth, .badProof, .unauthorized, .unknown:
            if !bearerFallbackLatched,
               privateKey != nil,
               let token = fallbackDeviceToken,
               !token.isEmpty
            {
                bearerFallbackLatched = true
                return .fallbackToToken
            }
            return .reject
        }
    }
}

private struct V2DeviceKeyAuthPayload: Encodable {
    let type: String
    let v: Int
    let transcriptHashB64: String
    let deviceId: String
    let deviceProofB64: String
    let clientCapabilities: [String]?
}

private struct V2TokenAuthPayload: Encodable {
    let type: String
    let v: Int
    let transcriptHashB64: String
    let deviceToken: String
    let clientCapabilities: [String]?
}
