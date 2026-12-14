import Foundation

/// Binary frame type discriminators for `knotport-relay` Version `0x01`.
public enum RelayFrameType: UInt8, Sendable, Equatable {
    case control = 0x01
    case relayMessage = 0x02
    case relayFileChunk = 0x03
    case relayControl = 0x04
}

/// Errors thrown while encoding or decoding `RelayWireFrame`.
public enum RelayProtocolError: Error, Sendable, Equatable, LocalizedError {
    case frameTooShort
    case frameTooLarge(actual: Int, max: Int)
    case unsupportedVersion(UInt8)
    case unknownFrameType(UInt8)
    case invalidControlJSON(String)
    case invalidRouteIDLength(Int)
    case invalidTransferIDLength(Int)

    public var errorDescription: String? {
        switch self {
        case .frameTooShort:
            "Relay wire frame is too short."
        case .frameTooLarge(let actual, let max):
            "Relay wire frame size \(actual) exceeds limit \(max) bytes."
        case .unsupportedVersion(let version):
            "Unsupported relay wire version 0x\(String(format: "%02x", version))."
        case .unknownFrameType(let type):
            "Unknown relay frame type 0x\(String(format: "%02x", type))."
        case .invalidControlJSON(let reason):
            "Invalid relay control JSON: \(reason)"
        case .invalidRouteIDLength(let length):
            "Relay route_id must be 32 bytes, received \(length)."
        case .invalidTransferIDLength(let length):
            "Relay transfer_id must be 16 bytes, received \(length)."
        }
    }
}

/// Control messages carried inside Version `0x01` `Control` (`0x01`) frames.
/// Matches `knotport-server/src/relay/protocol.rs` (`#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]`).
public enum RelayControlMessage: Sendable, Equatable {
    case challenge(nonce: String)
    case auth(endpointID: String, identityEd25519Pub: String, signature: String)
    case authOk(routeID: String, maxFileTransferBytes: UInt64)
    case authFailed(reason: String)
    case peerOffline(toRouteID: String)
    case relaySizeLimitExceeded(transferID: String, limitBytes: UInt64)
    case rateLimited(retryAfterMs: UInt64)
    case peerBackpressure(toRouteID: String)
    case invalidFrame(reason: String)
    case checkPeer(toRouteID: String)
    case peerStatus(toRouteID: String, online: Bool)
    case ping
    case pong
}

extension RelayControlMessage: Codable {
    private struct DynamicCodingKey: CodingKey {
        var stringValue: String
        var intValue: Int?

        init?(stringValue: String) {
            self.stringValue = stringValue
            self.intValue = nil
        }

        init?(intValue: Int) {
            self.stringValue = String(intValue)
            self.intValue = intValue
        }
    }

    private enum FieldKey: String, CodingKey {
        case type
        case nonce
        case endpointID = "endpoint_id"
        case identityEd25519Pub = "identity_ed25519_pub"
        case signature
        case routeID = "route_id"
        case maxFileTransferBytes = "max_file_transfer_bytes"
        case reason
        case toRouteID = "to_route_id"
        case transferID = "transfer_id"
        case limitBytes = "limit_bytes"
        case retryAfterMs = "retry_after_ms"
        case online
    }

    public init(from decoder: any Decoder) throws {
        let allKeysContainer = try decoder.container(keyedBy: DynamicCodingKey.self)
        let presentKeys = Set(allKeysContainer.allKeys.map(\.stringValue))
        let container = try decoder.container(keyedBy: FieldKey.self)
        let type = try container.decode(String.self, forKey: .type)

        func ensureAllowedKeys(_ allowed: Set<String>) throws {
            let unknown = presentKeys.subtracting(allowed)
            if !unknown.isEmpty {
                throw DecodingError.dataCorrupted(
                    DecodingError.Context(
                        codingPath: decoder.codingPath,
                        debugDescription:
                            "Unknown field(s) in control message '\(type)': \(unknown.sorted().joined(separator: ", "))"
                    )
                )
            }
        }

        switch type {
        case "challenge":
            try ensureAllowedKeys(["type", "nonce"])
            self = .challenge(nonce: try container.decode(String.self, forKey: .nonce))
        case "auth":
            try ensureAllowedKeys(["type", "endpoint_id", "identity_ed25519_pub", "signature"])
            self = .auth(
                endpointID: try container.decode(String.self, forKey: .endpointID),
                identityEd25519Pub: try container.decode(String.self, forKey: .identityEd25519Pub),
                signature: try container.decode(String.self, forKey: .signature)
            )
        case "auth_ok":
            try ensureAllowedKeys(["type", "route_id", "max_file_transfer_bytes"])
            self = .authOk(
                routeID: try container.decode(String.self, forKey: .routeID),
                maxFileTransferBytes: try container.decode(
                    UInt64.self,
                    forKey: .maxFileTransferBytes
                )
            )
        case "auth_failed":
            try ensureAllowedKeys(["type", "reason"])
            self = .authFailed(reason: try container.decode(String.self, forKey: .reason))
        case "peer_offline":
            try ensureAllowedKeys(["type", "to_route_id"])
            self = .peerOffline(toRouteID: try container.decode(String.self, forKey: .toRouteID))
        case "relay_size_limit_exceeded":
            try ensureAllowedKeys(["type", "transfer_id", "limit_bytes"])
            self = .relaySizeLimitExceeded(
                transferID: try container.decode(String.self, forKey: .transferID),
                limitBytes: try container.decode(UInt64.self, forKey: .limitBytes)
            )
        case "rate_limited":
            try ensureAllowedKeys(["type", "retry_after_ms"])
            self = .rateLimited(
                retryAfterMs: try container.decode(UInt64.self, forKey: .retryAfterMs)
            )
        case "peer_backpressure":
            try ensureAllowedKeys(["type", "to_route_id"])
            self = .peerBackpressure(
                toRouteID: try container.decode(String.self, forKey: .toRouteID)
            )
        case "invalid_frame":
            try ensureAllowedKeys(["type", "reason"])
            self = .invalidFrame(reason: try container.decode(String.self, forKey: .reason))
        case "check_peer":
            try ensureAllowedKeys(["type", "to_route_id"])
            self = .checkPeer(toRouteID: try container.decode(String.self, forKey: .toRouteID))
        case "peer_status":
            try ensureAllowedKeys(["type", "to_route_id", "online"])
            self = .peerStatus(
                toRouteID: try container.decode(String.self, forKey: .toRouteID),
                online: try container.decode(Bool.self, forKey: .online)
            )
        case "ping":
            try ensureAllowedKeys(["type"])
            self = .ping
        case "pong":
            try ensureAllowedKeys(["type"])
            self = .pong
        default:
            throw DecodingError.dataCorrupted(
                DecodingError.Context(
                    codingPath: decoder.codingPath,
                    debugDescription: "Unknown relay control message type '\(type)'."
                )
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: FieldKey.self)
        switch self {
        case .challenge(let nonce):
            try container.encode("challenge", forKey: .type)
            try container.encode(nonce, forKey: .nonce)
        case .auth(let endpointID, let identityEd25519Pub, let signature):
            try container.encode("auth", forKey: .type)
            try container.encode(endpointID, forKey: .endpointID)
            try container.encode(identityEd25519Pub, forKey: .identityEd25519Pub)
            try container.encode(signature, forKey: .signature)
        case .authOk(let routeID, let maxFileTransferBytes):
            try container.encode("auth_ok", forKey: .type)
            try container.encode(routeID, forKey: .routeID)
            try container.encode(maxFileTransferBytes, forKey: .maxFileTransferBytes)
        case .authFailed(let reason):
            try container.encode("auth_failed", forKey: .type)
            try container.encode(reason, forKey: .reason)
        case .peerOffline(let toRouteID):
            try container.encode("peer_offline", forKey: .type)
            try container.encode(toRouteID, forKey: .toRouteID)
        case .relaySizeLimitExceeded(let transferID, let limitBytes):
            try container.encode("relay_size_limit_exceeded", forKey: .type)
            try container.encode(transferID, forKey: .transferID)
            try container.encode(limitBytes, forKey: .limitBytes)
        case .rateLimited(let retryAfterMs):
            try container.encode("rate_limited", forKey: .type)
            try container.encode(retryAfterMs, forKey: .retryAfterMs)
        case .peerBackpressure(let toRouteID):
            try container.encode("peer_backpressure", forKey: .type)
            try container.encode(toRouteID, forKey: .toRouteID)
        case .invalidFrame(let reason):
            try container.encode("invalid_frame", forKey: .type)
            try container.encode(reason, forKey: .reason)
        case .checkPeer(let toRouteID):
            try container.encode("check_peer", forKey: .type)
            try container.encode(toRouteID, forKey: .toRouteID)
        case .peerStatus(let toRouteID, let online):
            try container.encode("peer_status", forKey: .type)
            try container.encode(toRouteID, forKey: .toRouteID)
            try container.encode(online, forKey: .online)
        case .ping:
            try container.encode("ping", forKey: .type)
        case .pong:
            try container.encode("pong", forKey: .type)
        }
    }
}

/// Version `0x01` binary wire frame for `knotport-relay` (`ws_p2p_route` and TCP P2P).
public enum RelayWireFrame: Sendable, Equatable {
    public static let wireVersionV1: UInt8 = 0x01
    public static let transferIDByteCount: Int = 16
    public static let defaultMaxFrameBytes: Int = 1_048_576
    public static let defaultMaxFileTransferBytes: UInt64 = 104_857_600

    case control(RelayControlMessage)
    case relayMessage(to: RelayRoute, from: RelayRoute, payload: Data)
    case relayFileChunk(to: RelayRoute, from: RelayRoute, transferID: Data, payload: Data)
    case relayControl(to: RelayRoute, from: RelayRoute, payload: Data)

    public func encode(maxFrameBytes: Int = defaultMaxFrameBytes) throws -> Data {
        var out: Data
        switch self {
        case .control(let message):
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.withoutEscapingSlashes]
            let jsonBytes: Data
            do {
                jsonBytes = try encoder.encode(message)
            } catch {
                throw RelayProtocolError.invalidControlJSON(error.localizedDescription)
            }
            let totalLength = 2 + jsonBytes.count
            guard totalLength <= maxFrameBytes else {
                throw RelayProtocolError.frameTooLarge(actual: totalLength, max: maxFrameBytes)
            }
            out = Data(capacity: totalLength)
            out.append(Self.wireVersionV1)
            out.append(RelayFrameType.control.rawValue)
            out.append(jsonBytes)

        case .relayMessage(let to, let from, let payload):
            let totalLength = 2 + 32 + 32 + payload.count
            guard totalLength <= maxFrameBytes else {
                throw RelayProtocolError.frameTooLarge(actual: totalLength, max: maxFrameBytes)
            }
            out = Data(capacity: totalLength)
            out.append(Self.wireVersionV1)
            out.append(RelayFrameType.relayMessage.rawValue)
            out.append(to.bytes)
            out.append(from.bytes)
            out.append(payload)

        case .relayFileChunk(let to, let from, let transferID, let payload):
            guard transferID.count == Self.transferIDByteCount else {
                throw RelayProtocolError.invalidTransferIDLength(transferID.count)
            }
            let totalLength = 2 + 32 + 32 + Self.transferIDByteCount + payload.count
            guard totalLength <= maxFrameBytes else {
                throw RelayProtocolError.frameTooLarge(actual: totalLength, max: maxFrameBytes)
            }
            out = Data(capacity: totalLength)
            out.append(Self.wireVersionV1)
            out.append(RelayFrameType.relayFileChunk.rawValue)
            out.append(to.bytes)
            out.append(from.bytes)
            out.append(transferID)
            out.append(payload)

        case .relayControl(let to, let from, let payload):
            let totalLength = 2 + 32 + 32 + payload.count
            guard totalLength <= maxFrameBytes else {
                throw RelayProtocolError.frameTooLarge(actual: totalLength, max: maxFrameBytes)
            }
            out = Data(capacity: totalLength)
            out.append(Self.wireVersionV1)
            out.append(RelayFrameType.relayControl.rawValue)
            out.append(to.bytes)
            out.append(from.bytes)
            out.append(payload)
        }
        return out
    }

    public static func decode(
        _ raw: Data,
        maxFrameBytes: Int = defaultMaxFrameBytes
    ) throws -> RelayWireFrame {
        guard raw.count <= maxFrameBytes else {
            throw RelayProtocolError.frameTooLarge(actual: raw.count, max: maxFrameBytes)
        }
        guard raw.count >= 2 else {
            throw RelayProtocolError.frameTooShort
        }
        let start = raw.startIndex
        let version = raw[start]
        guard version == wireVersionV1 else {
            throw RelayProtocolError.unsupportedVersion(version)
        }
        let rawType = raw[raw.index(after: start)]
        guard let frameType = RelayFrameType(rawValue: rawType) else {
            throw RelayProtocolError.unknownFrameType(rawType)
        }
        let bodyStart = raw.index(start, offsetBy: 2)
        let body = raw[bodyStart...]

        switch frameType {
        case .control:
            do {
                let message = try JSONDecoder().decode(RelayControlMessage.self, from: Data(body))
                return .control(message)
            } catch {
                throw RelayProtocolError.invalidControlJSON(error.localizedDescription)
            }

        case .relayMessage, .relayControl:
            guard body.count >= 64 else {
                throw RelayProtocolError.frameTooShort
            }
            let r1End = body.index(body.startIndex, offsetBy: 32)
            let r2End = body.index(r1End, offsetBy: 32)
            let toRoute = try RelayRoute(bytes: Data(body[..<r1End]))
            let fromRoute = try RelayRoute(bytes: Data(body[r1End..<r2End]))
            let payload = Data(body[r2End...])
            return frameType == .relayMessage
                ? .relayMessage(to: toRoute, from: fromRoute, payload: payload)
                : .relayControl(to: toRoute, from: fromRoute, payload: payload)

        case .relayFileChunk:
            guard body.count >= 80 else {
                throw RelayProtocolError.frameTooShort
            }
            let r1End = body.index(body.startIndex, offsetBy: 32)
            let r2End = body.index(r1End, offsetBy: 32)
            let tidEnd = body.index(r2End, offsetBy: transferIDByteCount)
            let toRoute = try RelayRoute(bytes: Data(body[..<r1End]))
            let fromRoute = try RelayRoute(bytes: Data(body[r1End..<r2End]))
            let transferID = Data(body[r2End..<tidEnd])
            let payload = Data(body[tidEnd...])
            return .relayFileChunk(
                to: toRoute,
                from: fromRoute,
                transferID: transferID,
                payload: payload
            )
        }
    }
}
