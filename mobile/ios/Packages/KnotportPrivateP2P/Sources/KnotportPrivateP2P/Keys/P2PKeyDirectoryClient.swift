import Foundation

/// Wire representation of a single one-time pre-key in `/v1/p2p/keys/*`.
public struct OneTimePreKeyRecord: Codable, Sendable, Equatable {
    public let opkID: Int32
    public let opkPub: String

    enum CodingKeys: String, CodingKey {
        case opkID = "opk_id"
        case opkPub = "opk_pub"
    }

    public init(opkID: Int32, opkPub: String) {
        self.opkID = opkID
        self.opkPub = opkPub
    }

    public func publicKeyData() throws -> Data {
        try P2PCrypto.decodeBase64(opkPub, expectedLength: 32, label: "opk_pub")
    }
}

/// Request body for `PUT /v1/p2p/keys/:endpoint_id`.
/// Strictly matches `knotport-server`'s `#[serde(deny_unknown_fields)]` schema.
public struct UpsertEndpointKeyBundleRequest: Codable, Sendable, Equatable {
    public let endpointKind: EndpointKind
    public let identityEd25519Pub: String
    public let identityX25519Pub: String
    public let signedPreKeyID: Int32
    public let signedPreKeyPub: String
    public let signedPreKeySig: String
    public let botOwnerCertSig: String?
    public let relayHints: [String]
    public let oneTimePreKeys: [OneTimePreKeyRecord]
    public let replaceOneTimePreKeys: Bool

    enum CodingKeys: String, CodingKey {
        case endpointKind = "endpoint_kind"
        case identityEd25519Pub = "identity_ed25519_pub"
        case identityX25519Pub = "identity_x25519_pub"
        case signedPreKeyID = "signed_prekey_id"
        case signedPreKeyPub = "signed_prekey_pub"
        case signedPreKeySig = "signed_prekey_sig"
        case botOwnerCertSig = "bot_owner_cert_sig"
        case relayHints = "relay_hints"
        case oneTimePreKeys = "one_time_prekeys"
        case replaceOneTimePreKeys = "replace_one_time_prekeys"
    }

    public init(
        endpointKind: EndpointKind,
        identityEd25519Pub: String,
        identityX25519Pub: String,
        signedPreKeyID: Int32,
        signedPreKeyPub: String,
        signedPreKeySig: String,
        botOwnerCertSig: String? = nil,
        relayHints: [String] = [],
        oneTimePreKeys: [OneTimePreKeyRecord] = [],
        replaceOneTimePreKeys: Bool = false
    ) {
        self.endpointKind = endpointKind
        self.identityEd25519Pub = identityEd25519Pub
        self.identityX25519Pub = identityX25519Pub
        self.signedPreKeyID = signedPreKeyID
        self.signedPreKeyPub = signedPreKeyPub
        self.signedPreKeySig = signedPreKeySig
        self.botOwnerCertSig = botOwnerCertSig
        self.relayHints = relayHints
        self.oneTimePreKeys = oneTimePreKeys
        self.replaceOneTimePreKeys = replaceOneTimePreKeys
    }
}

/// Response body returned by `PUT /v1/p2p/keys/:endpoint_id`, `GET /v1/p2p/keys/:endpoint_id`,
/// and entries inside `GET /v1/p2p/keys/account/:account_id`.
public struct EndpointKeyBundle: Codable, Sendable, Equatable {
    public let endpointID: EndpointID
    public let endpointKind: EndpointKind
    public let ownerAccountID: String
    public let fingerprint: String
    public let identityEd25519Pub: String
    public let identityX25519Pub: String
    public let signedPreKeyID: Int32
    public let signedPreKeyPub: String
    public let signedPreKeySig: String
    public let botOwnerCertSig: String?
    public let relayHints: [String]
    public let oneTimePreKey: OneTimePreKeyRecord?
    public let remainingOPKCount: Int64
    public let createdAt: Date
    public let updatedAt: Date

    enum CodingKeys: String, CodingKey {
        case endpointID = "endpoint_id"
        case endpointKind = "endpoint_kind"
        case ownerAccountID = "owner_account_id"
        case fingerprint
        case identityEd25519Pub = "identity_ed25519_pub"
        case identityX25519Pub = "identity_x25519_pub"
        case signedPreKeyID = "signed_prekey_id"
        case signedPreKeyPub = "signed_prekey_pub"
        case signedPreKeySig = "signed_prekey_sig"
        case botOwnerCertSig = "bot_owner_cert_sig"
        case relayHints = "relay_hints"
        case oneTimePreKey = "one_time_prekey"
        case remainingOPKCount = "remaining_opk_count"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
    }

    public init(
        endpointID: EndpointID,
        endpointKind: EndpointKind,
        ownerAccountID: String,
        fingerprint: String,
        identityEd25519Pub: String,
        identityX25519Pub: String,
        signedPreKeyID: Int32,
        signedPreKeyPub: String,
        signedPreKeySig: String,
        botOwnerCertSig: String? = nil,
        relayHints: [String] = [],
        oneTimePreKey: OneTimePreKeyRecord? = nil,
        remainingOPKCount: Int64 = 0,
        createdAt: Date = Date(),
        updatedAt: Date = Date()
    ) {
        self.endpointID = endpointID
        self.endpointKind = endpointKind
        self.ownerAccountID = ownerAccountID
        self.fingerprint = fingerprint
        self.identityEd25519Pub = identityEd25519Pub
        self.identityX25519Pub = identityX25519Pub
        self.signedPreKeyID = signedPreKeyID
        self.signedPreKeyPub = signedPreKeyPub
        self.signedPreKeySig = signedPreKeySig
        self.botOwnerCertSig = botOwnerCertSig
        self.relayHints = relayHints
        self.oneTimePreKey = oneTimePreKey
        self.remainingOPKCount = remainingOPKCount
        self.createdAt = createdAt
        self.updatedAt = updatedAt
    }

    public func identityEd25519PublicKeyData() throws -> Data {
        try P2PCrypto.decodeBase64(
            identityEd25519Pub,
            expectedLength: 32,
            label: "identity_ed25519_pub"
        )
    }

    public func identityX25519PublicKeyData() throws -> Data {
        try P2PCrypto.decodeBase64(
            identityX25519Pub,
            expectedLength: 32,
            label: "identity_x25519_pub"
        )
    }

    public func signedPreKeyPublicKeyData() throws -> Data {
        try P2PCrypto.decodeBase64(
            signedPreKeyPub,
            expectedLength: 32,
            label: "signed_prekey_pub"
        )
    }

    public func signedPreKeySignatureData() throws -> Data {
        try P2PCrypto.decodeBase64(
            signedPreKeySig,
            expectedLength: 64,
            label: "signed_prekey_sig"
        )
    }

    /// Verifies `endpoint_kind`, `fingerprint`, and `signed_prekey_sig` against `identity_ed25519_pub`.
    public func verifySelfConsistency() throws {
        guard endpointKind == endpointID.kind else {
            throw P2PKeyDirectoryError.bundleVerificationFailed(
                "endpoint_kind '\(endpointKind.rawValue)' does not match endpoint_id '\(endpointID.canonical)'."
            )
        }
        let edPub = try identityEd25519PublicKeyData()
        let spkPub = try signedPreKeyPublicKeyData()
        let spkSig = try signedPreKeySignatureData()
        let expectedFingerprint = try P2PCrypto.computeFingerprint(identityEd25519PublicKey: edPub)
        guard fingerprint == expectedFingerprint else {
            throw P2PKeyDirectoryError.bundleVerificationFailed(
                "fingerprint mismatch for \(endpointID.canonical)."
            )
        }
        guard P2PCrypto.verifySignedPreKey(
            identityEd25519PublicKey: edPub,
            endpointID: endpointID,
            signedPreKeyID: signedPreKeyID,
            signedPreKeyPublicKey: spkPub,
            signature: spkSig
        ) else {
            throw P2PKeyDirectoryError.bundleVerificationFailed(
                "signed_prekey_sig failed Ed25519 verification for \(endpointID.canonical)."
            )
        }
    }

    /// Verifies `bot_owner_cert_sig` for `bot` / `agent` bundles against the owner's `person` Ed25519 public key.
    public func verifyBotOwnerCertification(ownerEd25519PublicKey: Data) throws {
        guard endpointKind == .bot || endpointKind == .agent else {
            return
        }
        guard let certSigB64 = botOwnerCertSig else {
            throw P2PKeyDirectoryError.bundleVerificationFailed(
                "Missing bot_owner_cert_sig for \(endpointID.canonical)."
            )
        }
        let edPub = try identityEd25519PublicKeyData()
        let certSig = try P2PCrypto.decodeBase64(
            certSigB64,
            expectedLength: 64,
            label: "bot_owner_cert_sig"
        )
        guard P2PCrypto.verifyBotOwnerCert(
            ownerEd25519PublicKey: ownerEd25519PublicKey,
            ownerAccountID: ownerAccountID,
            endpointID: endpointID,
            botIdentityEd25519PublicKey: edPub,
            signature: certSig
        ) else {
            throw P2PKeyDirectoryError.bundleVerificationFailed(
                "bot_owner_cert_sig failed Ed25519 verification for \(endpointID.canonical)."
            )
        }
    }
}

/// Response body for `GET /v1/p2p/keys/account/:account_id`.
public struct AccountEndpointBundlesResponse: Codable, Sendable, Equatable {
    public let accountID: String
    public let bundles: [EndpointKeyBundle]

    enum CodingKeys: String, CodingKey {
        case accountID = "account_id"
        case bundles
    }

    public init(accountID: String, bundles: [EndpointKeyBundle]) {
        self.accountID = accountID
        self.bundles = bundles
    }
}

/// Response body for `DELETE /v1/p2p/keys/:endpoint_id`.
public struct DeleteEndpointBundleResponse: Codable, Sendable, Equatable {
    public let deleted: Bool
    public let endpointID: EndpointID

    enum CodingKeys: String, CodingKey {
        case deleted
        case endpointID = "endpoint_id"
    }

    public init(deleted: Bool, endpointID: EndpointID) {
        self.deleted = deleted
        self.endpointID = endpointID
    }
}

/// Typed errors returned by `P2PKeyDirectoryClient`.
public enum P2PKeyDirectoryError: Error, Sendable, Equatable, LocalizedError {
    case invalidURL(String)
    case endpointNotFound(EndpointID)
    case ownershipForbidden(String)
    case invalidPayload(String)
    case invalidSignedPreKeySignature(String)
    case botOwnerCertRequired(String)
    case invalidBotOwnerCert(String)
    case serverError(statusCode: Int, errorCode: String?, message: String)
    case bundleVerificationFailed(String)

    public var errorDescription: String? {
        switch self {
        case .invalidURL(let url):
            "Invalid key directory URL: \(url)"
        case .endpointNotFound(let endpointID):
            "No public key bundle found for \(endpointID.canonical)."
        case .ownershipForbidden(let message):
            "Endpoint ownership forbidden: \(message)"
        case .invalidPayload(let message):
            "Invalid key bundle payload: \(message)"
        case .invalidSignedPreKeySignature(let message):
            "Invalid signed pre-key signature: \(message)"
        case .botOwnerCertRequired(let message):
            "Bot owner certification required: \(message)"
        case .invalidBotOwnerCert(let message):
            "Invalid bot owner certification: \(message)"
        case .serverError(let statusCode, let errorCode, let message):
            "Key directory error (\(statusCode)\(errorCode.map { " \($0)" } ?? "")): \(message)"
        case .bundleVerificationFailed(let message):
            "Bundle cryptographic verification failed: \(message)"
        }
    }
}

/// Injectable HTTP transport so `P2PKeyDirectoryClient` can be tested deterministically without sockets.
public protocol P2PHTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

/// Default `URLSession`-backed HTTP transport.
public struct URLSessionHTTPTransport: P2PHTTPTransport {
    private let session: URLSession

    public init(session: URLSession = .shared) {
        self.session = session
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw P2PKeyDirectoryError.serverError(
                statusCode: 0,
                errorCode: nil,
                message: "Non-HTTP response received."
            )
        }
        return (data, http)
    }
}

/// Signed REST client for `knotport-cloud-server`'s `/v1/p2p/keys/*` Universal Endpoint Key Directory.
public struct P2PKeyDirectoryClient: Sendable {
    public let baseURL: URL
    private let bearerTokenProvider: @Sendable () async throws -> String?
    private let transport: any P2PHTTPTransport

    public init(
        baseURL: URL,
        bearerTokenProvider: @escaping @Sendable () async throws -> String?,
        transport: any P2PHTTPTransport = URLSessionHTTPTransport()
    ) {
        self.baseURL = baseURL
        self.bearerTokenProvider = bearerTokenProvider
        self.transport = transport
    }

    /// `PUT /v1/p2p/keys/:endpoint_id`
    public func putKeyBundle(
        endpointID: EndpointID,
        request payload: UpsertEndpointKeyBundleRequest
    ) async throws -> EndpointKeyBundle {
        let url = try endpointURL(path: "/v1/p2p/keys/\(percentEncodePathSegment(endpointID.canonical))")
        var request = try await authorizedRequest(url: url, method: "PUT")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try Self.makeJSONEncoder().encode(payload)

        let (data, response) = try await transport.send(request)
        try validateStatus(response: response, data: data, endpointID: endpointID)
        let bundle = try Self.makeJSONDecoder().decode(EndpointKeyBundle.self, from: data)
        try bundle.verifySelfConsistency()
        return bundle
    }

    /// Publishes a `LocalPrivateIdentity` directly to `PUT /v1/p2p/keys/:endpoint_id`.
    public func publishIdentity(
        _ identity: LocalPrivateIdentity,
        replaceOneTimePreKeys: Bool = false
    ) async throws -> EndpointKeyBundle {
        try await putKeyBundle(
            endpointID: identity.endpointID,
            request: identity.makeUpsertRequest(replaceOneTimePreKeys: replaceOneTimePreKeys)
        )
    }

    /// `GET /v1/p2p/keys/:endpoint_id` (atomically pops one OPK on the server) and verifies its signature.
    public func fetchKeyBundle(
        endpointID: EndpointID,
        verifySignature: Bool = true,
        ownerEd25519PublicKey: Data? = nil
    ) async throws -> EndpointKeyBundle {
        let url = try endpointURL(path: "/v1/p2p/keys/\(percentEncodePathSegment(endpointID.canonical))")
        let request = try await authorizedRequest(url: url, method: "GET")

        let (data, response) = try await transport.send(request)
        try validateStatus(response: response, data: data, endpointID: endpointID)
        let bundle = try Self.makeJSONDecoder().decode(EndpointKeyBundle.self, from: data)
        if verifySignature {
            try bundle.verifySelfConsistency()
            if let ownerEd25519PublicKey {
                try bundle.verifyBotOwnerCertification(ownerEd25519PublicKey: ownerEd25519PublicKey)
            }
        }
        return bundle
    }

    /// `GET /v1/p2p/keys/account/:account_id` (does not consume OPKs).
    public func listAccountBundles(
        accountID: String,
        verifySignatures: Bool = true
    ) async throws -> AccountEndpointBundlesResponse {
        let trimmed = accountID.trimmingCharacters(in: .whitespacesAndNewlines)
        let url = try endpointURL(path: "/v1/p2p/keys/account/\(percentEncodePathSegment(trimmed))")
        let request = try await authorizedRequest(url: url, method: "GET")

        let (data, response) = try await transport.send(request)
        try validateStatus(response: response, data: data, endpointID: nil)
        let list = try Self.makeJSONDecoder().decode(AccountEndpointBundlesResponse.self, from: data)
        if verifySignatures {
            for bundle in list.bundles {
                try bundle.verifySelfConsistency()
            }
        }
        return list
    }

    /// `DELETE /v1/p2p/keys/:endpoint_id`
    public func deleteKeyBundle(endpointID: EndpointID) async throws -> DeleteEndpointBundleResponse {
        let url = try endpointURL(path: "/v1/p2p/keys/\(percentEncodePathSegment(endpointID.canonical))")
        let request = try await authorizedRequest(url: url, method: "DELETE")

        let (data, response) = try await transport.send(request)
        try validateStatus(response: response, data: data, endpointID: endpointID)
        return try Self.makeJSONDecoder().decode(DeleteEndpointBundleResponse.self, from: data)
    }

    // MARK: - Internal Request & Error Helpers

    private func endpointURL(path: String) throws -> URL {
        let baseString = baseURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: baseString + path) else {
            throw P2PKeyDirectoryError.invalidURL(baseString + path)
        }
        return url
    }

    private func percentEncodePathSegment(_ segment: String) -> String {
        let allowed = CharacterSet(
            charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"
        )
        return segment.addingPercentEncoding(withAllowedCharacters: allowed) ?? segment
    }

    private func authorizedRequest(url: URL, method: String) async throws -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token = try await bearerTokenProvider(), !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private struct ServerErrorEnvelope: Decodable {
        let errorCode: String?
        let message: String?
    }

    private func validateStatus(
        response: HTTPURLResponse,
        data: Data,
        endpointID: EndpointID?
    ) throws {
        guard !(200...299).contains(response.statusCode) else {
            return
        }
        let parsed = try? JSONDecoder().decode(ServerErrorEnvelope.self, from: data)
        let code = parsed?.errorCode
        let message = parsed?.message ?? String(data: data, encoding: .utf8) ?? "Unknown error"

        if response.statusCode == 404 || code == "ENDPOINT_KEY_NOT_FOUND", let endpointID {
            throw P2PKeyDirectoryError.endpointNotFound(endpointID)
        }
        switch code {
        case "ENDPOINT_OWNERSHIP_FORBIDDEN":
            throw P2PKeyDirectoryError.ownershipForbidden(message)
        case "INVALID_PAYLOAD":
            throw P2PKeyDirectoryError.invalidPayload(message)
        case "INVALID_SIGNED_PREKEY_SIG":
            throw P2PKeyDirectoryError.invalidSignedPreKeySignature(message)
        case "BOT_OWNER_CERT_REQUIRED":
            throw P2PKeyDirectoryError.botOwnerCertRequired(message)
        case "INVALID_BOT_OWNER_CERT":
            throw P2PKeyDirectoryError.invalidBotOwnerCert(message)
        default:
            throw P2PKeyDirectoryError.serverError(
                statusCode: response.statusCode,
                errorCode: code,
                message: message
            )
        }
    }

    static func makeJSONEncoder() -> JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        return encoder
    }

    static func makeJSONDecoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let container = try decoder.singleValueContainer()
            let string = try container.decode(String.self)
            if let date = parseISO8601Date(string) {
                return date
            }
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Invalid ISO-8601 date: \(string)"
            )
        }
        return decoder
    }

    private static func parseISO8601Date(_ value: String) -> Date? {
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: value) {
            return date
        }
        let whole = ISO8601DateFormatter()
        whole.formatOptions = [.withInternetDateTime]
        return whole.date(from: value)
    }
}
