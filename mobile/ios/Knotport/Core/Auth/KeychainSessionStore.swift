import CryptoKit
import Foundation
import Security

struct StoredAccountSession: Codable, Hashable, Identifiable, Sendable {
    let accountId: String
    let knotportId: String
    let displayName: String
    let email: String?
    let avatarSeed: String
    let accessToken: String
    let refreshToken: String?
    let expiresAt: String
    var deviceId: String?
    var nativeClientId: String?

    var id: String { accountId }
}

struct KeychainSessionStore: Sendable {
    private let service: String
    private let activeAccountKey = "knotport-active-account-id"
    private let accountsListKey = "knotport-stored-accounts"
    private let deviceIdentityKey = "knotport-device-identity-p256"

    init(service: String = KnotportAppEnvironment.current.keychainService) {
        self.service = service
    }

    var serviceName: String { service }

    func loadStoredAccounts() throws -> [StoredAccountSession] {
        guard let data = try loadData(account: accountsListKey) else { return [] }
        return (try? JSONDecoder().decode([StoredAccountSession].self, from: data)) ?? []
    }

    func loadActiveAccountId() throws -> String? {
        try loadData(account: activeAccountKey).flatMap { String(data: $0, encoding: .utf8) }
    }

    func loadActiveSession() throws -> StoredAccountSession? {
        let accounts = try loadStoredAccounts()
        if let activeId = try loadActiveAccountId(),
           let matched = accounts.first(where: { $0.accountId == activeId }) {
            return matched
        }
        return accounts.first
    }

    func saveAccountSession(_ session: StoredAccountSession, makeActive: Bool = true) throws {
        var accounts = try loadStoredAccounts()
        accounts.removeAll { $0.accountId == session.accountId }
        accounts.insert(session, at: 0)
        try saveData(JSONEncoder().encode(accounts), account: accountsListKey)
        if makeActive {
            try saveData(Data(session.accountId.utf8), account: activeAccountKey)
        }
    }

    func switchActiveAccount(to accountId: String) throws -> StoredAccountSession? {
        let accounts = try loadStoredAccounts()
        guard let matched = accounts.first(where: { $0.accountId == accountId }) else { return nil }
        try saveData(Data(accountId.utf8), account: activeAccountKey)
        return matched
    }

    func removeAccountLocally(_ accountId: String) throws -> StoredAccountSession? {
        var accounts = try loadStoredAccounts()
        accounts.removeAll { $0.accountId == accountId }
        if accounts.isEmpty {
            try deleteData(account: accountsListKey)
            try deleteData(account: activeAccountKey)
            return nil
        }
        try saveData(JSONEncoder().encode(accounts), account: accountsListKey)
        let currentActive = try loadActiveAccountId()
        if currentActive == accountId || currentActive == nil {
            let next = accounts[0]
            try saveData(Data(next.accountId.utf8), account: activeAccountKey)
            return next
        }
        return accounts.first(where: { $0.accountId == currentActive }) ?? accounts.first
    }

    func clearAllSessions() throws {
        try deleteData(account: accountsListKey)
        try deleteData(account: activeAccountKey)
    }

    func installationSigningKey() throws -> Curve25519.Signing.PrivateKey {
        let slot = "knotport-device-identity-ed25519"
        if let data = try loadData(account: slot) {
            return try Curve25519.Signing.PrivateKey(rawRepresentation: data)
        }
        let key = Curve25519.Signing.PrivateKey()
        try saveData(key.rawRepresentation, account: slot)
        return key
    }

    func loadOrCreateDevicePublicKey() throws -> Data {
        if let data = try loadData(account: deviceIdentityKey),
           let privateKey = try? P256.Signing.PrivateKey(rawRepresentation: data) {
            return privateKey.publicKey.x963Representation
        }
        let privateKey = P256.Signing.PrivateKey()
        try saveData(privateKey.rawRepresentation, account: deviceIdentityKey)
        return privateKey.publicKey.x963Representation
    }

    func deviceFingerprintHex() -> String {
        guard let pubKey = try? loadOrCreateDevicePublicKey() else { return "Unavailable" }
        let digest = SHA256.hash(data: pubKey)
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined(separator: ":")
    }

    private func loadData(account: String) throws -> Data? {
        #if DEV && targetEnvironment(simulator)
        let key = defaultsKey(for: account)
        return UserDefaults.standard.data(forKey: key)
        #else
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else {
            throw KeychainSessionError(status: status)
        }
        return data
        #endif
    }

    private func saveData(_ data: Data, account: String) throws {
        #if DEV && targetEnvironment(simulator)
        UserDefaults.standard.set(data, forKey: defaultsKey(for: account))
        #else
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let values: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data,
        ]
        let updated = SecItemUpdate(item as CFDictionary, values as CFDictionary)
        if updated == errSecSuccess { return }
        guard updated == errSecItemNotFound else { throw KeychainSessionError(status: updated) }
        let added = SecItemAdd(item.merging(values) { _, new in new } as CFDictionary, nil)
        guard added == errSecSuccess else { throw KeychainSessionError(status: added) }
        #endif
    }

    private func deleteData(account: String) throws {
        #if DEV && targetEnvironment(simulator)
        UserDefaults.standard.removeObject(forKey: defaultsKey(for: account))
        #else
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw KeychainSessionError(status: status)
        }
        #endif
    }

    private func defaultsKey(for account: String) -> String {
        "knotport.dev-simulator.\(service).\(account)"
    }
}

struct KeychainSessionError: LocalizedError, Equatable, Sendable {
    let status: OSStatus
    var errorDescription: String? { "Could not access the secure session store (\(status))." }
}
