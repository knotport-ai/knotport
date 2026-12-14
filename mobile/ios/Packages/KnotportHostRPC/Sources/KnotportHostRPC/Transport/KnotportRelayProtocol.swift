import CryptoKit
import Foundation

/// Route derivation and endpoint identifier validation matching `knotport-relay` v0x01.
public enum KnotportRelayRoute {
    public static let routeDomainPrefix = Data("knotport-p2p-route/v1\0".utf8)
    public static let authDomainPrefix = Data("knotport-relay-auth/v1\0".utf8)
    public static let maxFileTransferBytes: UInt64 = 104_857_600 // 100 MiB

    /// Validates canonical `endpoint_id` format: `(person|bot|agent):<subject>(:|@)<device>`.
    public static func isValidEndpointId(_ endpointId: String) -> Bool {
        guard endpointId.count >= 5, endpointId.count <= 256 else {
            return false
        }
        guard let firstColon = endpointId.firstIndex(of: ":") else {
            return false
        }
        let kind = endpointId[..<firstColon]
        guard kind == "person" || kind == "bot" || kind == "agent" else {
            return false
        }
        let remainder = endpointId[endpointId.index(after: firstColon)...]
        guard let separator = remainder.firstIndex(where: { $0 == ":" || $0 == "@" }) else {
            return false
        }
        let subject = remainder[..<separator]
        let device = remainder[remainder.index(after: separator)...]
        guard isValidSegment(subject), isValidSegment(device) else {
            return false
        }
        return true
    }

    /// Derives the 32-byte `route_id = SHA-256("knotport-p2p-route/v1\0" || endpoint_id_utf8)`.
    public static func deriveRouteId(endpointId: String) -> Data {
        var input = Data(capacity: routeDomainPrefix.count + endpointId.utf8.count)
        input.append(routeDomainPrefix)
        input.append(Data(endpointId.utf8))
        return Data(SHA256.hash(data: input))
    }

    /// Derives the 64-character lowercase hex `route_id`.
    public static func deriveHexRouteId(endpointId: String) -> String {
        hexEncode(deriveRouteId(endpointId: endpointId))
    }

    public static func routeIdData(fromHex hex: String) -> Data? {
        guard hex.count == 64 else { return nil }
        return hexDecode(hex)
    }

    public static func hexEncode(_ data: Data) -> String {
        let digits: [UInt8] = Array("0123456789abcdef".utf8)
        var output = [UInt8]()
        output.reserveCapacity(data.count * 2)
        for byte in data {
            output.append(digits[Int(byte >> 4)])
            output.append(digits[Int(byte & 0x0f)])
        }
        return String(decoding: output, as: UTF8.self)
    }

    public static func hexDecode(_ hex: String) -> Data? {
        guard hex.count % 2 == 0 else { return nil }
        let bytes = Array(hex.utf8)
        var out = Data(capacity: bytes.count / 2)
        var i = 0
        while i < bytes.count {
            guard let hi = hexValue(bytes[i]), let lo = hexValue(bytes[i + 1]) else {
                return nil
            }
            out.append((hi << 4) | lo)
            i += 2
        }
        return out
    }

    private static func hexValue(_ byte: UInt8) -> UInt8? {
        switch byte {
        case 48...57: return byte - 48
        case 65...70: return byte - 55
        case 97...102: return byte - 87
        default: return nil
        }
    }

    private static func isValidSegment(_ segment: Substring) -> Bool {
        guard !segment.isEmpty, segment.count <= 128 else {
            return false
        }
        return segment.unicodeScalars.allSatisfy { scalar in
            let v = scalar.value
            return (v >= 65 && v <= 90)
                || (v >= 97 && v <= 122)
                || (v >= 48 && v <= 57)
                || v == 46 || v == 95 || v == 45 // . _ -
        }
    }
}

/// Binary wire frame types for stateless `knotport-relay` version `0x01`.
public enum KnotportRelayFrameType: UInt8, Equatable, Sendable {
    case control = 0x01
    case relayMessage = 0x02
    case relayFileChunk = 0x03
    case relayControl = 0x04
}

/// JSON control messages exchanged inside `0x01` Control frames.
public enum KnotportRelayControlMessage: Equatable, Sendable {
    case challenge(nonce: Data)
    case auth(endpointId: String, identityEd25519PubB64: String, signatureB64: String)
    case authOK(routeIdHex: String, maxFileTransferBytes: UInt64)
    case authFailed(reason: String)
    case peerOffline(toRouteIdHex: String?)
    case relaySizeLimitExceeded(transferIdHex: String?)
    case rateLimited
    case peerBackpressure
    case unknown(type: String)
}

/// Decoded stateless `knotport-relay` v0x01 binary frame.
public enum KnotportRelayFrame: Equatable, Sendable {
    case control(KnotportRelayControlMessage)
    case relayMessage(toRouteId: Data, fromRouteId: Data, payload: Data)
    case relayFileChunk(toRouteId: Data, fromRouteId: Data, transferId: Data, payload: Data)
    case relayControl(toRouteId: Data, fromRouteId: Data, payload: Data)
}

/// Errors produced when encoding, decoding, or authenticating `knotport-relay` v0x01 frames.
public enum KnotportRelayError: Error, LocalizedError, Equatable, Sendable {
    case truncatedFrame
    case unsupportedVersion(UInt8)
    case unknownFrameType(UInt8)
    case invalidRouteIdLength
    case invalidTransferIdLength
    case invalidControlPayload
    case invalidNonceLength
    case authenticationFailed(String)
    case peerOffline
    case rateLimited
    case sizeLimitExceeded

    public var errorDescription: String? {
        switch self {
        case .truncatedFrame, .unsupportedVersion, .unknownFrameType,
             .invalidRouteIdLength, .invalidTransferIdLength, .invalidControlPayload, .invalidNonceLength:
            return "Received an invalid relay transport frame."
        case .authenticationFailed:
            return "Relay authentication failed."
        case .peerOffline:
            return "Your paired Mac is currently offline or asleep."
        case .rateLimited:
            return "Relay connection is temporarily rate-limited. Retrying shortly."
        case .sizeLimitExceeded:
            return "File transfer exceeds the relay size limit. Connect on local Wi-Fi for large transfers."
        }
    }
}

/// Codec and Ed25519 challenge-response signer for stateless `knotport-relay` v0x01.
public enum KnotportRelayCodec {
    public static let wireVersion: UInt8 = 0x01
    private static let routeIdBytes = 32
    private static let transferIdBytes = 16

    /// Signs `b"knotport-relay-auth/v1\0" || nonce_32B || b"\0" || endpoint_id_utf8`.
    public static func signChallenge(
        nonce: Data,
        endpointId: String,
        privateKey: Curve25519.Signing.PrivateKey
    ) throws -> String {
        guard nonce.count == 32 else {
            throw KnotportRelayError.invalidNonceLength
        }
        let message = authSigningMessage(nonce: nonce, endpointId: endpointId)
        let signature = try privateKey.signature(for: message)
        return signature.base64EncodedString()
    }

    public static func verifyChallengeSignature(
        nonce: Data,
        endpointId: String,
        publicKeyData: Data,
        signatureB64: String
    ) -> Bool {
        guard nonce.count == 32,
              publicKeyData.count == 32,
              let signature = Data(base64Encoded: signatureB64),
              signature.count == 64,
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: publicKeyData)
        else {
            return false
        }
        let message = authSigningMessage(nonce: nonce, endpointId: endpointId)
        return publicKey.isValidSignature(signature, for: message)
    }

    public static func encode(_ frame: KnotportRelayFrame) throws -> Data {
        switch frame {
        case .control(let message):
            let jsonData = try encodeControlMessage(message)
            var out = Data(capacity: 2 + jsonData.count)
            out.append(wireVersion)
            out.append(KnotportRelayFrameType.control.rawValue)
            out.append(jsonData)
            return out

        case .relayMessage(let toRouteId, let fromRouteId, let payload):
            guard toRouteId.count == routeIdBytes, fromRouteId.count == routeIdBytes else {
                throw KnotportRelayError.invalidRouteIdLength
            }
            var out = Data(capacity: 2 + routeIdBytes * 2 + payload.count)
            out.append(wireVersion)
            out.append(KnotportRelayFrameType.relayMessage.rawValue)
            out.append(toRouteId)
            out.append(fromRouteId)
            out.append(payload)
            return out

        case .relayFileChunk(let toRouteId, let fromRouteId, let transferId, let payload):
            guard toRouteId.count == routeIdBytes, fromRouteId.count == routeIdBytes else {
                throw KnotportRelayError.invalidRouteIdLength
            }
            guard transferId.count == transferIdBytes else {
                throw KnotportRelayError.invalidTransferIdLength
            }
            var out = Data(capacity: 2 + routeIdBytes * 2 + transferIdBytes + payload.count)
            out.append(wireVersion)
            out.append(KnotportRelayFrameType.relayFileChunk.rawValue)
            out.append(toRouteId)
            out.append(fromRouteId)
            out.append(transferId)
            out.append(payload)
            return out

        case .relayControl(let toRouteId, let fromRouteId, let payload):
            guard toRouteId.count == routeIdBytes, fromRouteId.count == routeIdBytes else {
                throw KnotportRelayError.invalidRouteIdLength
            }
            var out = Data(capacity: 2 + routeIdBytes * 2 + payload.count)
            out.append(wireVersion)
            out.append(KnotportRelayFrameType.relayControl.rawValue)
            out.append(toRouteId)
            out.append(fromRouteId)
            out.append(payload)
            return out
        }
    }

    public static func decode(_ data: Data) throws -> KnotportRelayFrame {
        guard data.count >= 2 else {
            throw KnotportRelayError.truncatedFrame
        }
        let bytes = Array(data)
        guard bytes[0] == wireVersion else {
            throw KnotportRelayError.unsupportedVersion(bytes[0])
        }
        guard let frameType = KnotportRelayFrameType(rawValue: bytes[1]) else {
            throw KnotportRelayError.unknownFrameType(bytes[1])
        }
        let body = Data(data.dropFirst(2))

        switch frameType {
        case .control:
            return .control(try decodeControlMessage(body))

        case .relayMessage:
            guard body.count >= routeIdBytes * 2 else {
                throw KnotportRelayError.truncatedFrame
            }
            let toRouteId = Data(body[0..<routeIdBytes])
            let fromRouteId = Data(body[routeIdBytes..<(routeIdBytes * 2)])
            let payload = Data(body.dropFirst(routeIdBytes * 2))
            return .relayMessage(toRouteId: toRouteId, fromRouteId: fromRouteId, payload: payload)

        case .relayFileChunk:
            let headerSize = routeIdBytes * 2 + transferIdBytes
            guard body.count >= headerSize else {
                throw KnotportRelayError.truncatedFrame
            }
            let toRouteId = Data(body[0..<routeIdBytes])
            let fromRouteId = Data(body[routeIdBytes..<(routeIdBytes * 2)])
            let transferId = Data(body[(routeIdBytes * 2)..<headerSize])
            let payload = Data(body.dropFirst(headerSize))
            return .relayFileChunk(
                toRouteId: toRouteId,
                fromRouteId: fromRouteId,
                transferId: transferId,
                payload: payload
            )

        case .relayControl:
            guard body.count >= routeIdBytes * 2 else {
                throw KnotportRelayError.truncatedFrame
            }
            let toRouteId = Data(body[0..<routeIdBytes])
            let fromRouteId = Data(body[routeIdBytes..<(routeIdBytes * 2)])
            let payload = Data(body.dropFirst(routeIdBytes * 2))
            return .relayControl(toRouteId: toRouteId, fromRouteId: fromRouteId, payload: payload)
        }
    }

    private static func authSigningMessage(nonce: Data, endpointId: String) -> Data {
        var message = Data()
        message.append(KnotportRelayRoute.authDomainPrefix)
        message.append(nonce)
        message.append(0x00)
        message.append(Data(endpointId.utf8))
        return message
    }

    private static func encodeControlMessage(_ message: KnotportRelayControlMessage) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        switch message {
        case .challenge(let nonce):
            return try encoder.encode(ChallengePayload(type: "challenge", nonce: nonce.base64EncodedString()))
        case .auth(let endpointId, let pubB64, let signatureB64):
            return try encoder.encode(
                AuthPayload(
                    type: "auth",
                    endpoint_id: endpointId,
                    identity_ed25519_pub: pubB64,
                    signature: signatureB64
                )
            )
        case .authOK(let routeIdHex, let maxBytes):
            return try encoder.encode(
                AuthOKPayload(type: "auth_ok", route_id: routeIdHex, max_file_transfer_bytes: maxBytes)
            )
        case .authFailed(let reason):
            return try encoder.encode(AuthFailedPayload(type: "auth_failed", reason: reason))
        case .peerOffline(let toRouteIdHex):
            return try encoder.encode(PeerOfflinePayload(type: "peer_offline", to_route_id: toRouteIdHex))
        case .relaySizeLimitExceeded(let transferIdHex):
            return try encoder.encode(
                SizeLimitPayload(type: "relay_size_limit_exceeded", transfer_id: transferIdHex)
            )
        case .rateLimited:
            return try encoder.encode(SimpleTypePayload(type: "rate_limited"))
        case .peerBackpressure:
            return try encoder.encode(SimpleTypePayload(type: "peer_backpressure"))
        case .unknown(let type):
            return try encoder.encode(SimpleTypePayload(type: type))
        }
    }

    private static func decodeControlMessage(_ data: Data) throws -> KnotportRelayControlMessage {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = object["type"] as? String
        else {
            throw KnotportRelayError.invalidControlPayload
        }

        switch type {
        case "challenge":
            guard let nonceB64 = object["nonce"] as? String,
                  let nonce = Data(base64Encoded: nonceB64),
                  nonce.count == 32
            else {
                throw KnotportRelayError.invalidControlPayload
            }
            return .challenge(nonce: nonce)

        case "auth":
            guard let endpointId = object["endpoint_id"] as? String,
                  let pubB64 = object["identity_ed25519_pub"] as? String,
                  let sigB64 = object["signature"] as? String
            else {
                throw KnotportRelayError.invalidControlPayload
            }
            return .auth(endpointId: endpointId, identityEd25519PubB64: pubB64, signatureB64: sigB64)

        case "auth_ok":
            guard let routeId = object["route_id"] as? String else {
                throw KnotportRelayError.invalidControlPayload
            }
            let maxBytes: UInt64
            if let num = object["max_file_transfer_bytes"] as? NSNumber {
                maxBytes = num.uint64Value
            } else {
                maxBytes = KnotportRelayRoute.maxFileTransferBytes
            }
            return .authOK(routeIdHex: routeId, maxFileTransferBytes: maxBytes)

        case "auth_failed":
            let reason = (object["reason"] as? String) ?? "authentication rejected"
            return .authFailed(reason: reason)

        case "peer_offline":
            return .peerOffline(toRouteIdHex: object["to_route_id"] as? String)

        case "relay_size_limit_exceeded":
            return .relaySizeLimitExceeded(transferIdHex: object["transfer_id"] as? String)

        case "rate_limited":
            return .rateLimited

        case "peer_backpressure":
            return .peerBackpressure

        default:
            return .unknown(type: type)
        }
    }
}

private struct ChallengePayload: Encodable {
    let type: String
    let nonce: String
}

private struct AuthPayload: Encodable {
    let type: String
    let endpoint_id: String
    let identity_ed25519_pub: String
    let signature: String
}

private struct AuthOKPayload: Encodable {
    let type: String
    let route_id: String
    let max_file_transfer_bytes: UInt64
}

private struct AuthFailedPayload: Encodable {
    let type: String
    let reason: String
}

private struct PeerOfflinePayload: Encodable {
    let type: String
    let to_route_id: String?
}

private struct SizeLimitPayload: Encodable {
    let type: String
    let transfer_id: String?
}

private struct SimpleTypePayload: Encodable {
    let type: String
}
