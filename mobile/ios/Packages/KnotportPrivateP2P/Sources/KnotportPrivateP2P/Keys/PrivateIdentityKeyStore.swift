import CryptoKit
import Foundation
import Security

/// A locally generated X25519 one-time pre-key pair retained until consumed by a peer's X3DH handshake.
public struct StoredOneTimePreKey: Codable, Sendable, Equatable {
    public let id: Int32
    public let publicKey: Data
    public let privateKey: Data

    public var idString: String { String(id) }

    public init(id: Int32, publicKey: Data, privateKey: Data) {
        self.id = id
        self.publicKey = publicKey
        self.privateKey = privateKey
    }

    public static func generate(id: Int32) -> StoredOneTimePreKey {
        let keyPair = Curve25519.KeyAgreement.PrivateKey()
        return StoredOneTimePreKey(
            id: id,
            publicKey: keyPair.publicKey.rawRepresentation,
            privateKey: keyPair.rawRepresentation
        )
    }
}

/// Complete local cryptographic identity for a single `EndpointID` device/bot.
public struct LocalPrivateIdentity: Codable, Sendable, Equatable {
    public let endpointID: EndpointID
    public let identityEd25519PrivateKey: Data
    public let identityEd25519PublicKey: Data
    public let identityX25519PrivateKey: Data
    public let identityX25519PublicKey: Data
    public let signedPreKeyID: Int32
    public let signedPreKeyPrivateKey: Data
    public let signedPreKeyPublicKey: Data
    public let signedPreKeySignature: Data
    public var botOwnerCertSignature: Data?
    public var oneTimePreKeys: [StoredOneTimePreKey]
    public var relayHints: [String]
    public let createdAt: Date
    public var updatedAt: Date

    public init(
        endpointID: EndpointID,
        identityEd25519PrivateKey: Data,
        identityEd25519PublicKey: Data,
        identityX25519PrivateKey: Data,
        identityX25519PublicKey: Data,
        signedPreKeyID: Int32,
        signedPreKeyPrivateKey: Data,
        signedPreKeyPublicKey: Data,
        signedPreKeySignature: Data,
        botOwnerCertSignature: Data? = nil,
        oneTimePreKeys: [StoredOneTimePreKey] = [],
        relayHints: [String] = [],
        createdAt: Date = Date(),
        updatedAt: Date = Date()
    ) {
        self.endpointID = endpointID
        self.identityEd25519PrivateKey = identityEd25519PrivateKey
        self.identityEd25519PublicKey = identityEd25519PublicKey
        self.identityX25519PrivateKey = identityX25519PrivateKey
        self.identityX25519PublicKey = identityX25519PublicKey
        self.signedPreKeyID = signedPreKeyID
        self.signedPreKeyPrivateKey = signedPreKeyPrivateKey
        self.signedPreKeyPublicKey = signedPreKeyPublicKey
        self.signedPreKeySignature = signedPreKeySignature
        self.botOwnerCertSignature = botOwnerCertSignature
        self.oneTimePreKeys = oneTimePreKeys
        self.relayHints = relayHints
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public static func generate(
        endpointID: EndpointID,
        relayHints: [String] = [],
        initialOPKCount: Int = 8,
        signedPreKeyID: Int32 = 1,
        botOwnerCertSignature: Data? = nil,
        now: Date = Date()
    ) throws -> LocalPrivateIdentity {
        let ed = Curve25519.Signing.PrivateKey()
        let x25519 = Curve25519.KeyAgreement.PrivateKey()
        let spk = Curve25519.KeyAgreement.PrivateKey()
        let spkSig = try P2PCrypto.signPreKey(
            identityEd25519PrivateKey: ed,
            endpointID: endpointID,
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPublicKey: spk.publicKey.rawRepresentation
        )
        let count = max(0, initialOPKCount)
        let opks = (0..<count).map { index in
            StoredOneTimePreKey.generate(id: Int32(index + 1))
        }
        return LocalPrivateIdentity(
            endpointID: endpointID,
            identityEd25519PrivateKey: ed.rawRepresentation,
            identityEd25519PublicKey: ed.publicKey.rawRepresentation,
            identityX25519PrivateKey: x25519.rawRepresentation,
            identityX25519PublicKey: x25519.publicKey.rawRepresentation,
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPrivateKey: spk.rawRepresentation,
            signedPreKeyPublicKey: spk.publicKey.rawRepresentation,
            signedPreKeySignature: spkSig,
            botOwnerCertSignature: botOwnerCertSignature,
            oneTimePreKeys: opks,
            relayHints: relayHints,
            createdAt: now,
            updatedAt: now
        )
    }

    public var fingerprint: String {
        (try? P2PCrypto.computeFingerprint(identityEd25519PublicKey: identityEd25519PublicKey))
            ?? ""
    }

    public var route: RelayRoute {
        RelayRoute.derive(for: endpointID)
    }

    public func signingPrivateKey() throws -> Curve25519.Signing.PrivateKey {
        try Curve25519.Signing.PrivateKey(rawRepresentation: identityEd25519PrivateKey)
    }

    public func keyAgreementPrivateKey() throws -> Curve25519.KeyAgreement.PrivateKey {
        try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: identityX25519PrivateKey)
    }

    public func signedPreKeyAgreementPrivateKey() throws -> Curve25519.KeyAgreement.PrivateKey {
        try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: signedPreKeyPrivateKey)
    }

    public func makeUpsertRequest(
        replaceOneTimePreKeys: Bool = false
    ) -> UpsertEndpointKeyBundleRequest {
        UpsertEndpointKeyBundleRequest(
            endpointKind: endpointID.kind,
            identityEd25519Pub: P2PCrypto.encodeBase64(identityEd25519PublicKey),
            identityX25519Pub: P2PCrypto.encodeBase64(identityX25519PublicKey),
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPub: P2PCrypto.encodeBase64(signedPreKeyPublicKey),
            signedPreKeySig: P2PCrypto.encodeBase64(signedPreKeySignature),
            botOwnerCertSig: botOwnerCertSignature.map(P2PCrypto.encodeBase64),
            relayHints: relayHints,
            oneTimePreKeys: oneTimePreKeys.map { opk in
                OneTimePreKeyRecord(
                    opkID: opk.id,
                    opkPub: P2PCrypto.encodeBase64(opk.publicKey)
                )
            },
            replaceOneTimePreKeys: replaceOneTimePreKeys
        )
    }

    /// Builds a public key bundle representation for direct injection or testing.
    public func makePublicBundle(
        ownerAccountID: String? = nil,
        includeFirstOPK: Bool = true
    ) -> EndpointKeyBundle {
        let firstOPK = includeFirstOPK ? oneTimePreKeys.first : nil
        return EndpointKeyBundle(
            endpointID: endpointID,
            endpointKind: endpointID.kind,
            ownerAccountID: ownerAccountID ?? endpointID.subjectID,
            fingerprint: fingerprint,
            identityEd25519Pub: P2PCrypto.encodeBase64(identityEd25519PublicKey),
            identityX25519Pub: P2PCrypto.encodeBase64(identityX25519PublicKey),
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPub: P2PCrypto.encodeBase64(signedPreKeyPublicKey),
            signedPreKeySig: P2PCrypto.encodeBase64(signedPreKeySignature),
            botOwnerCertSig: botOwnerCertSignature.map(P2PCrypto.encodeBase64),
            relayHints: relayHints,
            oneTimePreKey: firstOPK.map {
                OneTimePreKeyRecord(opkID: $0.id, opkPub: P2PCrypto.encodeBase64($0.publicKey))
            },
            remainingOPKCount: Int64(oneTimePreKeys.count),
            createdAt: createdAt,
            updatedAt: updatedAt
        )
    }

    /// Parses either `"100"` or legacy `"opk_100"` into a non-negative `Int32`.
    public static func parseNumericOPKID(_ raw: String?) -> Int32? {
        guard let raw else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let digits: Substring
        if trimmed.hasPrefix("opk_") {
            digits = trimmed.dropFirst(4)
        } else {
            digits = trimmed[...]
        }
        guard !digits.isEmpty, let value = Int32(digits), value >= 0 else {
            return nil
        }
        return value
    }
}

/// Persistence abstraction for local 1:1 Private Mode identity key material.
public protocol PrivateIdentityKeyStore: Sendable {
    func loadIdentity(for endpointID: EndpointID) async throws -> LocalPrivateIdentity?
    func saveIdentity(_ identity: LocalPrivateIdentity) async throws
    func deleteIdentity(for endpointID: EndpointID) async throws
}

extension PrivateIdentityKeyStore {
    public func loadOrCreateIdentity(
        for endpointID: EndpointID,
        relayHints: [String] = [],
        initialOPKCount: Int = 8,
        botOwnerCertSignature: Data? = nil,
        now: Date = Date()
    ) async throws -> LocalPrivateIdentity {
        if var existing = try await loadIdentity(for: endpointID) {
            if !relayHints.isEmpty && existing.relayHints != relayHints {
                existing.relayHints = relayHints
                existing.updatedAt = now
                try await saveIdentity(existing)
            }
            return existing
        }
        let created = try LocalPrivateIdentity.generate(
            endpointID: endpointID,
            relayHints: relayHints,
            initialOPKCount: initialOPKCount,
            botOwnerCertSignature: botOwnerCertSignature,
            now: now
        )
        try await saveIdentity(created)
        return created
    }
}

/// Deterministic in-memory key store for tests and ephemeral sessions.
public actor InMemoryPrivateIdentityKeyStore: PrivateIdentityKeyStore {
    private var storage: [EndpointID: LocalPrivateIdentity] = [:]

    public init() {}

    public func loadIdentity(for endpointID: EndpointID) async throws -> LocalPrivateIdentity? {
        storage[endpointID]
    }

    public func saveIdentity(_ identity: LocalPrivateIdentity) async throws {
        storage[identity.endpointID] = identity
    }

    public func deleteIdentity(for endpointID: EndpointID) async throws {
        storage.removeValue(forKey: endpointID)
    }
}

/// Errors thrown by `KeychainPrivateIdentityKeyStore`.
public enum KeychainKeyStoreError: Error, Sendable, Equatable, LocalizedError {
    case unexpectedStatus(OSStatus)
    case unexpectedPayloadType

    public var errorDescription: String? {
        switch self {
        case .unexpectedStatus(let status):
            "Keychain operation failed with OSStatus \(status)."
        case .unexpectedPayloadType:
            "Keychain returned an unexpected data format."
        }
    }
}

/// iOS 17+ and macOS 14+ Keychain-backed store for device Ed25519/X25519 identity keys.
/// Stores items with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` so private keys
/// never leave the device via iCloud Keychain backup.
public struct KeychainPrivateIdentityKeyStore: PrivateIdentityKeyStore {
    public let service: String
    public let accessGroup: String?

    public init(
        service: String = "com.knotport.private-p2p.identity",
        accessGroup: String? = nil
    ) {
        self.service = service
        self.accessGroup = accessGroup
    }

    public func loadIdentity(for endpointID: EndpointID) async throws -> LocalPrivateIdentity? {
        var query = baseQuery(for: endpointID)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw KeychainKeyStoreError.unexpectedStatus(status)
        }
        guard let data = item as? Data else {
            throw KeychainKeyStoreError.unexpectedPayloadType
        }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(LocalPrivateIdentity.self, from: data)
    }

    public func saveIdentity(_ identity: LocalPrivateIdentity) async throws {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        let data = try encoder.encode(identity)

        let query = baseQuery(for: identity.endpointID)
        let updateAttributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let updateStatus = SecItemUpdate(query as CFDictionary, updateAttributes as CFDictionary)
        if updateStatus == errSecSuccess {
            return
        }
        if updateStatus != errSecItemNotFound {
            throw KeychainKeyStoreError.unexpectedStatus(updateStatus)
        }

        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw KeychainKeyStoreError.unexpectedStatus(addStatus)
        }
    }

    public func deleteIdentity(for endpointID: EndpointID) async throws {
        let status = SecItemDelete(baseQuery(for: endpointID) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainKeyStoreError.unexpectedStatus(status)
        }
    }

    private func baseQuery(for endpointID: EndpointID) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: endpointID.canonical,
            kSecAttrSynchronizable as String: false,
        ]
        if let accessGroup {
            query[kSecAttrAccessGroup as String] = accessGroup
        }
        return query
    }
}
