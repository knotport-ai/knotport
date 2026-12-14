import CryptoKit
import Foundation
import Security

/// Persisted profile for a paired Knotport Mac host, including pinned identity and device credentials.
public struct PairedHostProfile: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public var displayName: String
    public var lanEndpoints: [URL]
    public var relay: PairingRelayMetadata?
    /// Pinned 32-byte Curve25519 public key of the paired Mac Desktop host.
    public let serverPublicKey: Data
    /// Paired device ID assigned to this iOS client for device-key authentication.
    public var deviceId: String
    /// Raw 32-byte Ed25519 private key for this device's authentication proofs and relay handshakes.
    public var deviceIdentityPrivateKey: Data
    /// Raw 32-byte Ed25519 public key matching `deviceIdentityPrivateKey`.
    public var deviceIdentityPublicKey: Data
    /// Optional legacy/bootstrap bearer token (cleared once migrated to device-key auth).
    public var deviceToken: String?
    /// Canonical `person:<account>:<device>` endpoint ID used for stateless `knotport-relay` auth.
    public var clientEndpointId: String
    public var pairedAt: Date
    public var lastSeenAt: Date?
    public var ownerAccountId: String?

    public init(
        id: String,
        displayName: String,
        lanEndpoints: [URL],
        relay: PairingRelayMetadata?,
        serverPublicKey: Data,
        deviceId: String,
        deviceIdentityPrivateKey: Data,
        deviceIdentityPublicKey: Data,
        deviceToken: String?,
        clientEndpointId: String,
        pairedAt: Date = Date(),
        lastSeenAt: Date? = nil
    ) {
        self.id = id
        self.displayName = displayName
        self.lanEndpoints = lanEndpoints
        self.relay = relay
        self.serverPublicKey = serverPublicKey
        self.deviceId = deviceId
        self.deviceIdentityPrivateKey = deviceIdentityPrivateKey
        self.deviceIdentityPublicKey = deviceIdentityPublicKey
        self.deviceToken = deviceToken
        self.clientEndpointId = clientEndpointId
        self.pairedAt = pairedAt
        self.lastSeenAt = lastSeenAt
    }

    /// Creates a new host profile from a validated `ParsedPairingOffer` and a fresh Ed25519 device identity.
    public static func fromOffer(
        _ offer: ParsedPairingOffer,
        deviceId: String? = nil,
        identityKey: Curve25519.Signing.PrivateKey = Curve25519.Signing.PrivateKey(),
        clientEndpointId: String? = nil,
        now: Date = Date()
    ) -> PairedHostProfile {
        let resolvedDeviceId = deviceId ?? offer.pairedDeviceId ?? "ios-\(UUID().uuidString.lowercased())"
        let resolvedClientEndpointId = clientEndpointId ?? "person:mobile:\(resolvedDeviceId)"
        return PairedHostProfile(
            id: offer.hostId,
            displayName: offer.displayName,
            lanEndpoints: offer.lanEndpoints,
            relay: offer.relay,
            serverPublicKey: offer.serverPublicKey,
            deviceId: resolvedDeviceId,
            deviceIdentityPrivateKey: identityKey.rawRepresentation,
            deviceIdentityPublicKey: identityKey.publicKey.rawRepresentation,
            deviceToken: offer.oneTimePairingToken,
            clientEndpointId: resolvedClientEndpointId,
            pairedAt: now,
            lastSeenAt: nil
        )
    }

    /// Creates a direct-connection host profile for manual LAN / Bonjour / Tailscale setup without a cloud account.
    public static func directManual(
        endpoint: URL,
        displayName: String? = nil,
        deviceToken: String? = nil,
        serverPublicKey: Data? = nil,
        deviceId: String? = nil,
        identityKey: Curve25519.Signing.PrivateKey = Curve25519.Signing.PrivateKey(),
        now: Date = Date()
    ) -> PairedHostProfile {
        let cleanedName = displayName?.trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName: String
        if let cleanedName, !cleanedName.isEmpty {
            resolvedName = cleanedName
        } else if let host = endpoint.host, !host.isEmpty {
            resolvedName = host
        } else {
            resolvedName = "Direct Mac"
        }
        let hostDigest = SHA256.hash(data: Data(endpoint.absoluteString.utf8))
        let hostSuffix = hostDigest.prefix(6).map { String(format: "%02x", $0) }.joined()
        let resolvedDeviceId = deviceId ?? "ios-\(UUID().uuidString.lowercased())"
        let resolvedServerKey = serverPublicKey ?? Curve25519.KeyAgreement.PrivateKey().publicKey.rawRepresentation
        let trimmedToken = deviceToken?.trimmingCharacters(in: .whitespacesAndNewlines)
        return PairedHostProfile(
            id: "direct-\(hostSuffix)",
            displayName: resolvedName,
            lanEndpoints: [endpoint],
            relay: nil,
            serverPublicKey: resolvedServerKey,
            deviceId: resolvedDeviceId,
            deviceIdentityPrivateKey: identityKey.rawRepresentation,
            deviceIdentityPublicKey: identityKey.publicKey.rawRepresentation,
            deviceToken: (trimmedToken?.isEmpty == false) ? trimmedToken : nil,
            clientEndpointId: "person:local:\(resolvedDeviceId)",
            pairedAt: now,
            lastSeenAt: nil
        )
    }

    public var serverPublicKeyB64: String {
        serverPublicKey.base64EncodedString()
    }

    public var deviceIdentityPublicKeyB64: String {
        deviceIdentityPublicKey.base64EncodedString()
    }

    public func signingPrivateKey() throws -> Curve25519.Signing.PrivateKey {
        try Curve25519.Signing.PrivateKey(rawRepresentation: deviceIdentityPrivateKey)
    }
}

/// Errors thrown by `PairedHostStore` implementations.
public enum PairedHostStoreError: Error, LocalizedError, Equatable, Sendable {
    case encodingFailed
    case decodingFailed
    case keychainFailure(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .encodingFailed:
            return "Unable to serialize paired host credentials."
        case .decodingFailed:
            return "Stored host credentials are corrupted."
        case .keychainFailure(let status):
            return "Secure storage operation failed (status \(status))."
        }
    }
}

/// Persistence contract for paired Mac host profiles and device credentials.
public protocol PairedHostStore: Sendable {
    func listHosts() async throws -> [PairedHostProfile]
    func host(id: String) async throws -> PairedHostProfile?
    func saveHost(_ profile: PairedHostProfile) async throws
    func removeHost(id: String) async throws
}

/// Deterministic in-memory `PairedHostStore` for unit tests and SwiftUI previews.
public actor InMemoryPairedHostStore: PairedHostStore {
    private var storage: [String: PairedHostProfile] = [:]

    public init(initialHosts: [PairedHostProfile] = []) {
        for host in initialHosts {
            storage[host.id] = host
        }
    }

    public func listHosts() async throws -> [PairedHostProfile] {
        storage.values.sorted { lhs, rhs in
            if lhs.pairedAt != rhs.pairedAt {
                return lhs.pairedAt < rhs.pairedAt
            }
            return lhs.id < rhs.id
        }
    }

    public func host(id: String) async throws -> PairedHostProfile? {
        storage[id]
    }

    public func saveHost(_ profile: PairedHostProfile) async throws {
        storage[profile.id] = profile
    }

    public func removeHost(id: String) async throws {
        storage.removeValue(forKey: id)
    }
}

/// Keychain-backed `PairedHostStore` for production iOS and macOS builds.
public actor KeychainPairedHostStore: PairedHostStore {
    private let service: String
    private let accessGroup: String?
    private let encoder = JSONEncoder()
    private let decoder = JSONDecoder()

    public init(
        service: String = "com.knotport.ios.paired-hosts",
        accessGroup: String? = nil
    ) {
        self.service = service
        self.accessGroup = accessGroup
    }

    public func listHosts() async throws -> [PairedHostProfile] {
        var query = baseQuery()
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        query[kSecReturnData as String] = kCFBooleanTrue

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return []
        }
        guard status == errSecSuccess else {
            throw PairedHostStoreError.keychainFailure(status)
        }

        guard let items = result as? [Data] else {
            throw PairedHostStoreError.decodingFailed
        }

        return try items.map { data in
            do {
                return try decoder.decode(PairedHostProfile.self, from: data)
            } catch {
                throw PairedHostStoreError.decodingFailed
            }
        }.sorted { $0.pairedAt < $1.pairedAt }
    }

    public func host(id: String) async throws -> PairedHostProfile? {
        var query = baseQuery(account: id)
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        query[kSecReturnData as String] = kCFBooleanTrue

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw PairedHostStoreError.keychainFailure(status)
        }
        guard let data = result as? Data else {
            throw PairedHostStoreError.decodingFailed
        }
        do {
            return try decoder.decode(PairedHostProfile.self, from: data)
        } catch {
            throw PairedHostStoreError.decodingFailed
        }
    }

    public func saveHost(_ profile: PairedHostProfile) async throws {
        let data: Data
        do {
            data = try encoder.encode(profile)
        } catch {
            throw PairedHostStoreError.encodingFailed
        }

        let lookupQuery = baseQuery(account: profile.id)
        let updateAttributes: [String: Any] = [
            kSecValueData as String: data
        ]
        let updateStatus = SecItemUpdate(lookupQuery as CFDictionary, updateAttributes as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }
        if updateStatus != errSecItemNotFound {
            throw PairedHostStoreError.keychainFailure(updateStatus)
        }

        var addQuery = lookupQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw PairedHostStoreError.keychainFailure(addStatus)
        }
    }

    public func removeHost(id: String) async throws {
        let query = baseQuery(account: id)
        let status = SecItemDelete(query as CFDictionary)
        if status == errSecItemNotFound || status == errSecSuccess {
            return
        }
        throw PairedHostStoreError.keychainFailure(status)
    }

    private func baseQuery(account: String? = nil) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service
        ]
        if let account {
            query[kSecAttrAccount as String] = account
        }
        if let accessGroup {
            query[kSecAttrAccessGroup as String] = accessGroup
        }
        return query
    }
}
