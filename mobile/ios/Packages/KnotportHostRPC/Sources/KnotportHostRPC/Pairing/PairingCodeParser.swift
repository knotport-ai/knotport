import CryptoKit
import Foundation

/// Scope of a Desktop pairing offer.
public enum PairingScope: String, Codable, Equatable, Sendable {
    case mobile
    case runtime
}

/// Desktop mobile relay or stateless relay metadata carried by a paired host.
public struct PairingRelayMetadata: Codable, Equatable, Hashable, Sendable {
    /// A mobile relay uses the phone-connect path. A stateless relay uses its own framing.
    public let relayURL: URL
    /// Canonical destination endpoint ID for the paired Mac (e.g. `person:<acct>:<host>` or `host:<id>`).
    public let hostEndpointId: String
    /// Lowercase 64-char hex SHA-256 route ID derived from `hostEndpointId`.
    public let routeId: String
    /// Optional 16-char base64url relay host ID used in Desktop E2EE v2 handshake context binding.
    public let relayHostId: String?
    /// Optional one-time invite token from legacy/director pairing offers.
    public let inviteToken: String?
    /// Optional invite expiration timestamp.
    public let inviteExpiresAt: Date?
    public var resumeToken: String?
    public var isMobileRelay: Bool { relayURL.path.hasPrefix("/v1/connect/") }

    public init(
        relayURL: URL,
        hostEndpointId: String,
        routeId: String? = nil,
        relayHostId: String? = nil,
        inviteToken: String? = nil,
        inviteExpiresAt: Date? = nil
    ) {
        self.relayURL = relayURL
        self.hostEndpointId = hostEndpointId
        self.routeId = routeId ?? KnotportRelayRoute.deriveHexRouteId(endpointId: hostEndpointId)
        self.relayHostId = relayHostId
        self.inviteToken = inviteToken
        self.inviteExpiresAt = inviteExpiresAt
    }
}

/// Validated pairing payload parsed from a Desktop QR code or pasted `knotport://pair` URI.
public struct ParsedPairingOffer: Equatable, Sendable {
    public let version: Int
    public let hostId: String
    public let displayName: String
    /// Direct LAN/Tailscale endpoints eligible for dialing. Loopback endpoints are omitted when `relay` is present.
    public let lanEndpoints: [URL]
    /// Loopback endpoints intentionally skipped because relay routing is configured.
    public let skippedLoopbackEndpoints: [URL]
    public let relay: PairingRelayMetadata?
    public let serverPublicKey: Data
    public let serverPublicKeyB64: String
    public let oneTimePairingToken: String
    public let pairedDeviceId: String?
    public let scope: PairingScope

    public init(
        version: Int,
        hostId: String,
        displayName: String,
        lanEndpoints: [URL],
        skippedLoopbackEndpoints: [URL] = [],
        relay: PairingRelayMetadata?,
        serverPublicKey: Data,
        serverPublicKeyB64: String,
        oneTimePairingToken: String,
        pairedDeviceId: String? = nil,
        scope: PairingScope = .mobile
    ) {
        self.version = version
        self.hostId = hostId
        self.displayName = displayName
        self.lanEndpoints = lanEndpoints
        self.skippedLoopbackEndpoints = skippedLoopbackEndpoints
        self.relay = relay
        self.serverPublicKey = serverPublicKey
        self.serverPublicKeyB64 = serverPublicKeyB64
        self.oneTimePairingToken = oneTimePairingToken
        self.pairedDeviceId = pairedDeviceId
        self.scope = scope
    }
}

/// Errors thrown when parsing or validating a pairing QR code or URI.
public enum PairingParseError: Error, LocalizedError, Equatable, Sendable {
    case emptyInput
    case inputTooLarge
    case invalidURI
    case invalidBase64
    case invalidJSON
    case unsupportedVersion(Int)
    case invalidPublicKey
    case missingPairingToken
    case invalidScopeForRelay
    case invalidRelayMetadata(String)
    case expiredInvite
    case noConnectableEndpoint

    public var errorDescription: String? {
        switch self {
        case .emptyInput:
            return "Pairing code is empty."
        case .inputTooLarge:
            return "Pairing code exceeds the maximum allowed size."
        case .invalidURI:
            return "Pairing link is not a valid Knotport pairing URI."
        case .invalidBase64:
            return "Pairing code could not be decoded."
        case .invalidJSON:
            return "Pairing code payload is malformed."
        case .unsupportedVersion(let version):
            return "Pairing code version \(version) is not supported by this app."
        case .invalidPublicKey:
            return "Pairing code contains an invalid host public key."
        case .missingPairingToken:
            return "Pairing code is missing its one-time pairing token."
        case .invalidScopeForRelay:
            return "Relay pairing is only supported for mobile pairing codes."
        case .invalidRelayMetadata(let reason):
            return "Pairing code contains invalid relay routing details: \(reason)"
        case .expiredInvite:
            return "This pairing code has expired. Generate a fresh code on your Mac."
        case .noConnectableEndpoint:
            return "Pairing code does not contain any reachable host address or relay route."
        }
    }
}

/// Parses Knotport Desktop pairing QR payloads and pasted pairing URIs.
public struct PairingCodeParser: Sendable {
    public static let maxCodeCharacters = 128 * 1024
    public static let maxInputCharacters = maxCodeCharacters + 1024
    public static let maxEndpointCharacters = 16 * 1024
    public static let maxTokenCharacters = 64 * 1024
    public static let maxInviteTTLSeconds: TimeInterval = 10 * 60
    public static let inviteExpiryClockSkewSeconds: TimeInterval = 30

    public init() {}

    /// Parses a `knotport://pair?...`, `knotport://pair#...`, or bare base64url pairing payload.
    public func parse(_ input: String, now: Date = Date()) throws -> ParsedPairingOffer {
        guard input.count <= Self.maxInputCharacters else {
            throw PairingParseError.inputTooLarge
        }
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw PairingParseError.emptyInput
        }

        let encodedPayload: String
        if trimmed.lowercased().hasPrefix("knotport://") {
            guard let extracted = extractPairingCode(from: trimmed) else {
                throw PairingParseError.invalidURI
            }
            encodedPayload = extracted
        } else {
            encodedPayload = trimmed
        }

        let jsonData = try decodePairingBase64(encodedPayload)
        let rawOffer: RawPairingOffer
        do {
            rawOffer = try JSONDecoder().decode(RawPairingOffer.self, from: jsonData)
        } catch {
            throw PairingParseError.invalidJSON
        }

        guard rawOffer.v == 2 else {
            throw PairingParseError.unsupportedVersion(rawOffer.v)
        }

        let scope = rawOffer.scope ?? .mobile

        guard !rawOffer.deviceToken.isEmpty,
              rawOffer.deviceToken.count <= Self.maxTokenCharacters
        else {
            throw PairingParseError.missingPairingToken
        }

        let relayMetadata = try parseRelayMetadata(
            from: rawOffer,
            scope: scope,
            now: now
        )

        // Relay offers require a canonical 32-byte Curve25519 base64 key.
        let requireCanonicalKey = relayMetadata != nil
        guard let publicKeyData = decodePublicKey(rawOffer.publicKeyB64, canonicalOnly: requireCanonicalKey) else {
            throw PairingParseError.invalidPublicKey
        }
        let canonicalKeyB64 = publicKeyData.base64EncodedString()

        // Gather candidate LAN/direct endpoints from both `endpoint` and `lanEndpoints`.
        var rawEndpointStrings: [String] = []
        if let primary = rawOffer.endpoint, !primary.isEmpty {
            rawEndpointStrings.append(primary)
        }
        if let additional = rawOffer.lanEndpoints {
            rawEndpointStrings.append(contentsOf: additional)
        }

        if case let .some(addresses) = rawOffer.addresses?.value, addresses.count <= 8,
           addresses.allSatisfy({ (1...256).contains($0.utf16.count) }) {
            rawEndpointStrings.append(contentsOf: addresses)
        }
        if let link = rawOffer.link?.value, link.utf16.count <= 1_024 {
            rawEndpointStrings.append(link)
        }

        var usableEndpoints: [URL] = []
        var skippedLoopbacks: [URL] = []
        var seenEndpointStrings: Set<String> = []

        for endpointString in rawEndpointStrings {
            guard endpointString.count <= Self.maxEndpointCharacters,
                  let url = URL(string: endpointString),
                  PairingEndpointClassifier.isConnectableWebSocketURL(url)
            else {
                continue
            }
            let normalizedKey = url.absoluteString
            guard seenEndpointStrings.insert(normalizedKey).inserted else {
                continue
            }
            let kind = PairingEndpointClassifier.classifyEndpoint(url)
            if kind == .loopback && relayMetadata != nil {
                // Skip loopback addresses when pairing over relay so iOS never dials its own 127.0.0.1.
                skippedLoopbacks.append(url)
                continue
            }
            usableEndpoints.append(url)
        }

        if usableEndpoints.isEmpty && relayMetadata == nil {
            throw PairingParseError.noConnectableEndpoint
        }

        let derivedHostId = deriveHostId(rawOffer: rawOffer, relay: relayMetadata, publicKey: publicKeyData)
        let derivedDisplayName = deriveDisplayName(
            rawOffer: rawOffer,
            firstEndpoint: usableEndpoints.first ?? skippedLoopbacks.first,
            fallbackHostId: derivedHostId
        )

        return ParsedPairingOffer(
            version: rawOffer.v,
            hostId: derivedHostId,
            displayName: derivedDisplayName,
            lanEndpoints: usableEndpoints,
            skippedLoopbackEndpoints: skippedLoopbacks,
            relay: relayMetadata,
            serverPublicKey: publicKeyData,
            serverPublicKeyB64: canonicalKeyB64,
            oneTimePairingToken: rawOffer.deviceToken,
            pairedDeviceId: rawOffer.pairedDeviceId,
            scope: scope
        )
    }

    /// Extracts the encoded pairing payload from a `knotport://pair` custom-scheme URL.
    public func extractPairingCode(from uri: String) -> String? {
        guard uri.count <= Self.maxInputCharacters else {
            return nil
        }
        let trimmed = uri.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let components = URLComponents(string: trimmed),
              components.scheme?.lowercased() == "knotport",
              components.host?.lowercased() == "pair",
              components.path.isEmpty || components.path == "/"
        else {
            return nil
        }

        if let queryItems = components.queryItems,
           let code = queryItems.first(where: { $0.name == "code" })?.value,
           !code.isEmpty
        {
            return code
        }

        if let fragment = components.fragment, !fragment.isEmpty {
            return fragment
        }

        return nil
    }

    private func decodePairingBase64(_ input: String) throws -> Data {
        guard !input.isEmpty, input.count <= Self.maxCodeCharacters else {
            throw PairingParseError.invalidBase64
        }
        // Validate allowed base64/base64url characters with optional trailing padding.
        var paddingCount = 0
        for scalar in input.unicodeScalars {
            let value = scalar.value
            let isAllowedChar =
                (value >= 65 && value <= 90)   // A-Z
                || (value >= 97 && value <= 122)  // a-z
                || (value >= 48 && value <= 57)   // 0-9
                || value == 43 || value == 47     // + /
                || value == 45 || value == 95     // - _
            if value == 61 { // =
                paddingCount += 1
                if paddingCount > 2 {
                    throw PairingParseError.invalidBase64
                }
            } else if isAllowedChar && paddingCount == 0 {
                continue
            } else {
                throw PairingParseError.invalidBase64
            }
        }

        var normalized = input
            .replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        while normalized.hasSuffix("=") {
            normalized.removeLast()
        }
        guard normalized.count % 4 != 1 else {
            throw PairingParseError.invalidBase64
        }
        let remainder = normalized.count % 4
        if remainder > 0 {
            normalized.append(String(repeating: "=", count: 4 - remainder))
        }
        guard let data = Data(base64Encoded: normalized) else {
            throw PairingParseError.invalidBase64
        }
        return data
    }

    private func decodePublicKey(_ value: String, canonicalOnly: Bool) -> Data? {
        guard !value.isEmpty, value.count <= 4096 else {
            return nil
        }
        if canonicalOnly {
            guard value.count == 44, value.hasSuffix("="),
                  let data = Data(base64Encoded: value),
                  data.count == 32,
                  data.base64EncodedString() == value
            else {
                return nil
            }
            return data
        }
        guard value.count <= 44,
              let data = Data(base64Encoded: value),
              data.count == 32
        else {
            return nil
        }
        return data
    }

    private func parseRelayMetadata(
        from offer: RawPairingOffer,
        scope: PairingScope,
        now: Date
    ) throws -> PairingRelayMetadata? {
        guard let rawRelay = offer.relay else {
            return nil
        }
        if scope == .runtime {
            throw PairingParseError.invalidScopeForRelay
        }

        // Support both stateless knotport-relay format and Desktop PairingOffer v2 relay metadata.
        let resolvedRelayURL: URL
        if let relayUrlString = rawRelay.relayUrl {
            guard let url = URL(string: relayUrlString),
                  PairingEndpointClassifier.isValidRelayWebSocketURL(url)
            else {
                throw PairingParseError.invalidRelayMetadata("Invalid relay WebSocket URL.")
            }
            resolvedRelayURL = url
        } else if let cellUrlString = rawRelay.cellUrl {
            guard rawRelay.v == 1, rawRelay.e2eeFraming == 2,
                  let id = rawRelay.relayHostId, isValidBase64URL16(id),
                  let key = Data(base64Encoded: offer.publicKeyB64),
                  id == Data(SHA256.hash(data: key).prefix(12)).base64EncodedString()
                    .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_"),
                  let epoch = rawRelay.assignmentEpoch, (0...9_007_199_254_740_991).contains(epoch),
                  rawRelay.inviteExpiresAt != nil, rawRelay.inviteToken != nil, rawRelay.directorUrl != nil,
                  PairingEndpointClassifier.isCanonicalHTTPSOrigin(cellUrlString),
                  let wsURL = httpsOriginToRelayWebSocketURL(cellUrlString, hostId: id)
            else {
                throw PairingParseError.invalidRelayMetadata("Invalid relay origin URL.")
            }
            if let directorUrl = rawRelay.directorUrl,
               !PairingEndpointClassifier.isCanonicalHTTPSOrigin(directorUrl)
            {
                throw PairingParseError.invalidRelayMetadata("Invalid director origin URL.")
            }
            resolvedRelayURL = wsURL
        } else {
            throw PairingParseError.invalidRelayMetadata("Missing relay URL.")
        }

        if let e2eeFraming = rawRelay.e2eeFraming, e2eeFraming != 2 {
            throw PairingParseError.invalidRelayMetadata("Unsupported relay E2EE framing version.")
        }

        if let relayHostId = rawRelay.relayHostId, !isValidBase64URL16(relayHostId) {
            throw PairingParseError.invalidRelayMetadata("Malformed relay host identifier.")
        }

        if let inviteToken = rawRelay.inviteToken, !isValidBase64URL43(inviteToken) {
            throw PairingParseError.invalidRelayMetadata("Malformed relay invite token.")
        }

        var expiryDate: Date?
        if let inviteExpiresAtMs = rawRelay.inviteExpiresAt {
            let expiry = Date(timeIntervalSince1970: Double(inviteExpiresAtMs) / 1000.0)
            let maxAllowed = now.addingTimeInterval(Self.maxInviteTTLSeconds + Self.inviteExpiryClockSkewSeconds)
            if expiry <= now {
                throw PairingParseError.expiredInvite
            }
            if expiry > maxAllowed {
                throw PairingParseError.invalidRelayMetadata("Invite expiration exceeds maximum TTL.")
            }
            expiryDate = expiry
        }

        let endpointId: String
        if let explicitEndpointId = rawRelay.endpointId, !explicitEndpointId.isEmpty {
            guard KnotportRelayRoute.isValidEndpointId(explicitEndpointId) else {
                throw PairingParseError.invalidRelayMetadata("Invalid relay endpoint identifier.")
            }
            endpointId = explicitEndpointId
        } else if let relayHostId = rawRelay.relayHostId {
            endpointId = "person:host:\(relayHostId)"
        } else {
            throw PairingParseError.invalidRelayMetadata("Missing relay endpoint identifier.")
        }

        let computedRouteId = KnotportRelayRoute.deriveHexRouteId(endpointId: endpointId)
        if let explicitRouteId = rawRelay.routeId, !explicitRouteId.isEmpty {
            let normalizedRoute = explicitRouteId.lowercased()
            guard normalizedRoute.count == 64,
                  normalizedRoute.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) })
            else {
                throw PairingParseError.invalidRelayMetadata("Invalid hex route identifier.")
            }
            return PairingRelayMetadata(
                relayURL: resolvedRelayURL,
                hostEndpointId: endpointId,
                routeId: normalizedRoute,
                relayHostId: rawRelay.relayHostId,
                inviteToken: rawRelay.inviteToken,
                inviteExpiresAt: expiryDate
            )
        }

        return PairingRelayMetadata(
            relayURL: resolvedRelayURL,
            hostEndpointId: endpointId,
            routeId: computedRouteId,
            relayHostId: rawRelay.relayHostId,
            inviteToken: rawRelay.inviteToken,
            inviteExpiresAt: expiryDate
        )
    }

    private func httpsOriginToRelayWebSocketURL(_ origin: String, hostId: String) -> URL? {
        guard var components = URLComponents(string: origin),
              components.scheme?.lowercased() == "https"
        else {
            return nil
        }
        components.scheme = "wss"
        components.path = "/v1/connect/\(hostId)"
        return components.url
    }

    private func isValidBase64URL16(_ value: String) -> Bool {
        value.count == 16 && value.unicodeScalars.allSatisfy(isBase64URLScalar)
    }

    private func isValidBase64URL43(_ value: String) -> Bool {
        value.count == 43 && value.unicodeScalars.allSatisfy(isBase64URLScalar)
    }

    private func isBase64URLScalar(_ scalar: UnicodeScalar) -> Bool {
        let v = scalar.value
        return (v >= 65 && v <= 90)
            || (v >= 97 && v <= 122)
            || (v >= 48 && v <= 57)
            || v == 45 || v == 95
    }

    private func deriveHostId(
        rawOffer: RawPairingOffer,
        relay: PairingRelayMetadata?,
        publicKey: Data
    ) -> String {
        if let hostId = rawOffer.hostId, !hostId.isEmpty {
            return hostId
        }
        if let installationId = rawOffer.hostDescriptor?.installationId, !installationId.isEmpty {
            return installationId
        }
        if let relayHostId = relay?.relayHostId, !relayHostId.isEmpty {
            return relayHostId
        }
        let digest = SHA256.hash(data: publicKey)
        return Data(digest.prefix(12)).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private func deriveDisplayName(
        rawOffer: RawPairingOffer,
        firstEndpoint: URL?,
        fallbackHostId: String
    ) -> String {
        let candidates = [
            rawOffer.displayName,
            rawOffer.hostName,
            rawOffer.hostDescriptor?.machineName,
            firstEndpoint?.host
        ]
        for candidate in candidates {
            if let cleaned = candidate?.trimmingCharacters(in: .whitespacesAndNewlines),
               !cleaned.isEmpty
            {
                return String(cleaned.prefix(64))
            }
        }
        return "Mac (\(fallbackHostId.prefix(8)))"
    }
}

// Extended routes are optional in a v2 offer. A malformed hint must not break the primary route.
private struct OptionalRoute<Value: Decodable>: Decodable {
    let value: Value?

    init(from decoder: Decoder) throws {
        value = try? Value(from: decoder)
    }
}

private struct RawPairingOffer: Decodable {
    let v: Int
    let hostId: String?
    let displayName: String?
    let hostName: String?
    let endpoint: String?
    let addresses: OptionalRoute<[String]>?
    let link: OptionalRoute<String>?
    let lanEndpoints: [String]?
    let deviceToken: String
    let publicKeyB64: String
    let pairedDeviceId: String?
    let scope: PairingScope?
    let relay: RawPairingRelay?
    let hostDescriptor: RawHostDescriptor?
}

private struct RawPairingRelay: Decodable {
    let v: Int?
    let relayUrl: String?
    let endpointId: String?
    let routeId: String?
    let directorUrl: String?
    let cellUrl: String?
    let assignmentEpoch: Int?
    let relayHostId: String?
    let inviteToken: String?
    let inviteExpiresAt: Int64?
    let e2eeFraming: Int?
}

private struct RawHostDescriptor: Decodable {
    let installationId: String?
    let machineName: String?
}
