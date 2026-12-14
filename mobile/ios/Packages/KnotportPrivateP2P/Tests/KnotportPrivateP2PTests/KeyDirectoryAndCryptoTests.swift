import CryptoKit
import Foundation
import Testing

@testable import KnotportPrivateP2P

@Suite("EndpointID, Crypto Golden Vectors & Key Directory")
struct KeyDirectoryAndCryptoTests {
    @Test("Parses canonical person, bot, and agent endpoint IDs and rejects malformed values")
    func parsesAndValidatesEndpointIDs() throws {
        let person = try EndpointID(parsing: "person:acct_123:dev_456")
        #expect(person.kind == .person)
        #expect(person.subjectID == "acct_123")
        #expect(person.deviceID == "dev_456")
        #expect(person.canonical == "person:acct_123:dev_456")

        let bot = try EndpointID(parsing: "bot:bot_pricing_01:host-mac.1")
        #expect(bot.kind == .bot)
        #expect(bot.subjectID == "bot_pricing_01")
        #expect(bot.deviceID == "host-mac.1")

        // Legacy '@' separator normalizes to canonical ':' separator.
        let agent = try EndpointID(parsing: "agent:run_999@dev_456")
        #expect(agent.kind == .agent)
        #expect(agent.canonical == "agent:run_999:dev_456")

        let invalidInputs = [
            "unknown:acct:dev",
            "person:acct_only",
            "person:acct:dev/evil",
            "person:acct:dev with space",
            " person:acct:dev",
            "person::dev",
            "person:acct:",
            "bot:a:b:c",
        ]
        for raw in invalidInputs {
            #expect(throws: EndpointIDError.self) {
                _ = try EndpointID(parsing: raw)
            }
        }
    }

    @Test("Matches knotport-server golden vectors for SPK, bot cert, relay auth, fingerprint, and safety numbers")
    func matchesServerAndDesktopGoldenVectors() throws {
        // 1. SPK signing payload: b"knotport-p2p-spk/v1\0" || endpoint || b"\0" || be_i32(7) || [42u8; 32]
        let spkPub = Data(repeating: 0x2A, count: 32)
        let spkPayload = try P2PCrypto.signedPreKeySigningPayload(
            endpointID: "bot:bot_1:dev_1",
            signedPreKeyID: 7,
            signedPreKeyPublicKey: spkPub
        )
        #expect(
            P2PCrypto.encodeHex(spkPayload)
                == "6b6e6f74706f72742d7032702d73706b2f763100626f743a626f745f313a6465765f3100000000072a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a2a"
        )

        // 2. Bot owner cert signing payload
        let botEdPub = Data(repeating: 0x33, count: 32)
        let certPayload = try P2PCrypto.botOwnerCertSigningPayload(
            ownerAccountID: "acct_owner",
            endpointID: "bot:bot_1:dev_1",
            identityEd25519PublicKey: botEdPub
        )
        #expect(
            P2PCrypto.encodeHex(certPayload)
                == "6b6e6f74706f72742d7032702d626f742d636572742f763100616363745f6f776e657200626f743a626f745f313a6465765f31003333333333333333333333333333333333333333333333333333333333333333"
        )

        // 3. Relay auth signing payload
        let nonce = Data(0..<32)
        let relayAuthPayload = try P2PCrypto.relayAuthSigningPayload(
            nonce: nonce,
            endpointID: "person:acct_alice:dev_ios"
        )
        #expect(
            P2PCrypto.encodeHex(relayAuthPayload)
                == "6b6e6f74706f72742d72656c61792d617574682f763100000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f00706572736f6e3a616363745f616c6963653a6465765f696f73"
        )

        // 4. Cross-implementation Ed25519 verification with fixed seed [0x55; 32].
        // CryptoKit uses hedged Ed25519 signing (RFC 8032-compatible), so verify both
        // freshly produced CryptoKit signatures and deterministic Node/Rust golden signatures.
        let fixedEdKey = try Curve25519.Signing.PrivateKey(
            rawRepresentation: Data(repeating: 0x55, count: 32)
        )
        let fixedEdPub = fixedEdKey.publicKey.rawRepresentation
        #expect(
            P2PCrypto.encodeHex(fixedEdPub)
                == "c6822637c7d310ec57627be00ba259d253749f4aaf644470cffbe53a35f73242"
        )

        let botEndpoint = try EndpointID(parsing: "bot:bot_1:dev_1")
        let aliceEndpoint = try EndpointID(parsing: "person:acct_alice:dev_ios")

        let nodeGoldenSpkSig = try P2PCrypto.decodeHex(
            "4f1789467d62f97321114e32f00f811c256c8ab6544f3339eaf08487dd5ce147ce765bf071ecf38909dba22bd460f5aa99031b91ac3d4bceac4fbd19621d4b00",
            expectedLength: 64
        )
        #expect(
            P2PCrypto.verifySignedPreKey(
                identityEd25519PublicKey: fixedEdPub,
                endpointID: botEndpoint,
                signedPreKeyID: 7,
                signedPreKeyPublicKey: spkPub,
                signature: nodeGoldenSpkSig
            )
        )
        #expect(
            !P2PCrypto.verifySignedPreKey(
                identityEd25519PublicKey: fixedEdPub,
                endpointID: botEndpoint,
                signedPreKeyID: 8,
                signedPreKeyPublicKey: spkPub,
                signature: nodeGoldenSpkSig
            )
        )

        let swiftSpkSig = try P2PCrypto.signPreKey(
            identityEd25519PrivateKey: fixedEdKey,
            endpointID: botEndpoint,
            signedPreKeyID: 7,
            signedPreKeyPublicKey: spkPub
        )
        #expect(
            P2PCrypto.verifySignedPreKey(
                identityEd25519PublicKey: fixedEdPub,
                endpointID: botEndpoint,
                signedPreKeyID: 7,
                signedPreKeyPublicKey: spkPub,
                signature: swiftSpkSig
            )
        )

        let nodeGoldenRelaySig = try P2PCrypto.decodeHex(
            "0eff5836565e649c6bbf37706bda205856d5858dedb321d68121d18f7d04f9a31fddd6d23313793e2f61a7c484148c25a2648b0fd54b7f5fc1b0b35322b81e0e",
            expectedLength: 64
        )
        #expect(
            P2PCrypto.verifyRelayAuth(
                identityEd25519PublicKey: fixedEdPub,
                nonce: nonce,
                endpointID: aliceEndpoint,
                signature: nodeGoldenRelaySig
            )
        )

        let swiftRelaySig = try P2PCrypto.signRelayAuth(
            identityEd25519PrivateKey: fixedEdKey,
            nonce: nonce,
            endpointID: aliceEndpoint
        )
        #expect(
            P2PCrypto.verifyRelayAuth(
                identityEd25519PublicKey: fixedEdPub,
                nonce: nonce,
                endpointID: aliceEndpoint,
                signature: swiftRelaySig
            )
        )

        // 5. Fingerprint & symmetric 60-digit / hex safety numbers
        #expect(
            try P2PCrypto.computeFingerprint(identityEd25519PublicKey: botEdPub)
                == "3rDjjO0eQd5vkucOgMQY0tNWr6qpnib1k528fT70dyo"
        )
        let pubA = Data(repeating: 0x11, count: 32)
        let pubB = Data(repeating: 0x22, count: 32)
        let expectedSafety = "55279 51882 39230 54243 70348 76119 16434 91721 71197 46103 62466 55667"
        let expectedHex = "b767 80f2 3620 9d82 2c58 7072 2345 b5b4"
        #expect(try P2PCrypto.deriveSafetyNumber(pubA, pubB) == expectedSafety)
        #expect(try P2PCrypto.deriveSafetyNumber(pubB, pubA) == expectedSafety)
        #expect(try P2PCrypto.deriveSafetyHexFingerprint(pubA, pubB) == expectedHex)
        #expect(try P2PCrypto.deriveSafetyHexFingerprint(pubB, pubA) == expectedHex)

        // 6. Base64url unpadded decoding accepted alongside standard base64
        let urlSafe = P2PCrypto.encodeBase64URLNoPad(nonce)
        #expect(try P2PCrypto.decodeBase64(urlSafe, expectedLength: 32) == nonce)
    }

    @Test("Persists and reloads local identities in InMemoryPrivateIdentityKeyStore")
    func inMemoryKeyStoreLifecycle() async throws {
        let store = InMemoryPrivateIdentityKeyStore()
        let endpoint = try EndpointID(parsing: "person:acct_ios:iphone_1")
        #expect(try await store.loadIdentity(for: endpoint) == nil)

        let created = try await store.loadOrCreateIdentity(
            for: endpoint,
            relayHints: ["wss://relay.knotport.com/v1/p2p"],
            initialOPKCount: 4
        )
        #expect(created.oneTimePreKeys.count == 4)
        #expect(created.identityEd25519PublicKey.count == 32)
        #expect(created.identityX25519PublicKey.count == 32)
        #expect(created.signedPreKeySignature.count == 64)

        let loaded = try await store.loadIdentity(for: endpoint)
        #expect(loaded == created)

        try await store.deleteIdentity(for: endpoint)
        #expect(try await store.loadIdentity(for: endpoint) == nil)
    }

    @Test("P2PKeyDirectoryClient enforces strict server contract, verifies signatures, and handles errors")
    func keyDirectoryClientFullLifecycle() async throws {
        let mockTransport = MockKeyDirectoryHTTPTransport()
        let client = P2PKeyDirectoryClient(
            baseURL: URL(string: "https://api.knotport.com")!,
            bearerTokenProvider: { "test-bearer-token" },
            transport: mockTransport
        )

        let ownerEndpoint = try EndpointID(parsing: "person:acct_alice:ios_1")
        let ownerIdentity = try LocalPrivateIdentity.generate(
            endpointID: ownerEndpoint,
            relayHints: ["wss://relay.knotport.com/v1/p2p"],
            initialOPKCount: 3
        )

        // 1. PUT person bundle: verify Authorization header and strict schema (no unknown fields).
        let putResponse = try await client.publishIdentity(ownerIdentity)
        #expect(putResponse.endpointID == ownerEndpoint)
        #expect(putResponse.fingerprint == ownerIdentity.fingerprint)
        #expect(putResponse.remainingOPKCount == 3)

        let recordedPut = try #require(await mockTransport.lastRequest())
        #expect(recordedPut.httpMethod == "PUT")
        #expect(recordedPut.value(forHTTPHeaderField: "Authorization") == "Bearer test-bearer-token")
        let putBody = try #require(recordedPut.httpBody)
        let putJSON = try #require(
            JSONSerialization.jsonObject(with: putBody) as? [String: Any]
        )
        // Server enforces #[serde(deny_unknown_fields)] — endpoint_id must NOT be in request body.
        #expect(putJSON["endpoint_id"] == nil)
        #expect(putJSON["endpoint_kind"] as? String == "person")
        #expect((putJSON["one_time_prekeys"] as? [[String: Any]])?.count == 3)

        // 2. PUT bot bundle with owner Ed25519 certification signature.
        let botEndpoint = try EndpointID(parsing: "bot:bot_helper:mac_1")
        var botIdentity = try LocalPrivateIdentity.generate(
            endpointID: botEndpoint,
            relayHints: ["wss://relay.knotport.com/v1/p2p"],
            initialOPKCount: 2
        )
        let ownerSigningKey = try ownerIdentity.signingPrivateKey()
        botIdentity.botOwnerCertSignature = try P2PCrypto.signBotOwnerCert(
            ownerEd25519PrivateKey: ownerSigningKey,
            ownerAccountID: "acct_alice",
            endpointID: botEndpoint,
            botIdentityEd25519PublicKey: botIdentity.identityEd25519PublicKey
        )
        _ = try await client.publishIdentity(botIdentity)

        // 3. GET pops OPKs atomically and verifies both SPK signature and bot owner certification.
        let fetchedBot1 = try await client.fetchKeyBundle(
            endpointID: botEndpoint,
            ownerEd25519PublicKey: ownerIdentity.identityEd25519PublicKey
        )
        #expect(fetchedBot1.oneTimePreKey?.opkID == 1)
        #expect(fetchedBot1.remainingOPKCount == 1)

        let fetchedBot2 = try await client.fetchKeyBundle(
            endpointID: botEndpoint,
            ownerEd25519PublicKey: ownerIdentity.identityEd25519PublicKey
        )
        #expect(fetchedBot2.oneTimePreKey?.opkID == 2)
        #expect(fetchedBot2.remainingOPKCount == 0)

        // Wrong owner key must fail bot certification check.
        let wrongOwnerKey = Curve25519.Signing.PrivateKey().publicKey.rawRepresentation
        await #expect(throws: P2PKeyDirectoryError.self) {
            _ = try await client.fetchKeyBundle(
                endpointID: botEndpoint,
                ownerEd25519PublicKey: wrongOwnerKey
            )
        }

        // 4. GET account bundles lists both person and bot bundles without consuming OPKs.
        let listed = try await client.listAccountBundles(accountID: "acct_alice")
        #expect(listed.accountID == "acct_alice")
        #expect(listed.bundles.count == 2)

        // 5. Tampered SPK signature from server is rejected locally.
        await mockTransport.corruptSignedPreKeySignature(for: ownerEndpoint)
        await #expect(throws: P2PKeyDirectoryError.self) {
            _ = try await client.fetchKeyBundle(endpointID: ownerEndpoint)
        }

        // 6. DELETE removes bundle and subsequent GET returns endpointNotFound.
        let deleted = try await client.deleteKeyBundle(endpointID: ownerEndpoint)
        #expect(deleted.deleted == true)
        #expect(deleted.endpointID == ownerEndpoint)

        await #expect(throws: P2PKeyDirectoryError.endpointNotFound(ownerEndpoint)) {
            _ = try await client.fetchKeyBundle(endpointID: ownerEndpoint)
        }
    }
}

// MARK: - Deterministic Mock HTTP Key Directory Server

private actor MockKeyDirectoryHTTPTransport: P2PHTTPTransport {
    private struct StoredBundle {
        var bundle: EndpointKeyBundle
        var opks: [OneTimePreKeyRecord]
    }

    private var bundles: [String: StoredBundle] = [:]
    private var requests: [URLRequest] = []

    func lastRequest() -> URLRequest? {
        requests.last
    }

    func corruptSignedPreKeySignature(for endpointID: EndpointID) {
        guard var stored = bundles[endpointID.canonical] else { return }
        var sigBytes = (try? P2PCrypto.decodeBase64(stored.bundle.signedPreKeySig)) ?? Data(repeating: 0, count: 64)
        sigBytes[0] ^= 0xFF
        stored.bundle = EndpointKeyBundle(
            endpointID: stored.bundle.endpointID,
            endpointKind: stored.bundle.endpointKind,
            ownerAccountID: stored.bundle.ownerAccountID,
            fingerprint: stored.bundle.fingerprint,
            identityEd25519Pub: stored.bundle.identityEd25519Pub,
            identityX25519Pub: stored.bundle.identityX25519Pub,
            signedPreKeyID: stored.bundle.signedPreKeyID,
            signedPreKeyPub: stored.bundle.signedPreKeyPub,
            signedPreKeySig: P2PCrypto.encodeBase64(sigBytes),
            botOwnerCertSig: stored.bundle.botOwnerCertSig,
            relayHints: stored.bundle.relayHints,
            oneTimePreKey: nil,
            remainingOPKCount: stored.bundle.remainingOPKCount,
            createdAt: stored.bundle.createdAt,
            updatedAt: stored.bundle.updatedAt
        )
        bundles[endpointID.canonical] = stored
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        guard let url = request.url else {
            return makeResponse(url: URL(string: "https://api.knotport.com")!, status: 400, body: Data())
        }
        let path = url.path
        let method = request.httpMethod ?? "GET"

        if method == "GET", path.hasPrefix("/v1/p2p/keys/account/") {
            let accountID = String(path.dropFirst("/v1/p2p/keys/account/".count))
                .removingPercentEncoding ?? ""
            let matching = bundles.values
                .filter { $0.bundle.ownerAccountID == accountID }
                .map(\.bundle)
            let payload = AccountEndpointBundlesResponse(accountID: accountID, bundles: matching)
            let data = try encodeWithFractionalISO8601(payload)
            return makeResponse(url: url, status: 200, body: data)
        }

        guard path.hasPrefix("/v1/p2p/keys/") else {
            return makeResponse(url: url, status: 404, body: Data())
        }
        let rawEndpoint = String(path.dropFirst("/v1/p2p/keys/".count))
            .removingPercentEncoding ?? ""
        let endpointID = try EndpointID(parsing: rawEndpoint)

        switch method {
        case "PUT":
            let body = request.httpBody ?? Data()
            let req = try JSONDecoder().decode(UpsertEndpointKeyBundleRequest.self, from: body)
            let edPub = try P2PCrypto.decodeBase64(req.identityEd25519Pub, expectedLength: 32)
            let fingerprint = try P2PCrypto.computeFingerprint(identityEd25519PublicKey: edPub)
            let now = Date()
            let bundle = EndpointKeyBundle(
                endpointID: endpointID,
                endpointKind: req.endpointKind,
                ownerAccountID: "acct_alice",
                fingerprint: fingerprint,
                identityEd25519Pub: req.identityEd25519Pub,
                identityX25519Pub: req.identityX25519Pub,
                signedPreKeyID: req.signedPreKeyID,
                signedPreKeyPub: req.signedPreKeyPub,
                signedPreKeySig: req.signedPreKeySig,
                botOwnerCertSig: req.botOwnerCertSig,
                relayHints: req.relayHints,
                oneTimePreKey: nil,
                remainingOPKCount: Int64(req.oneTimePreKeys.count),
                createdAt: now,
                updatedAt: now
            )
            bundles[endpointID.canonical] = StoredBundle(bundle: bundle, opks: req.oneTimePreKeys)
            return makeResponse(url: url, status: 200, body: try encodeWithFractionalISO8601(bundle))

        case "GET":
            guard var stored = bundles[endpointID.canonical] else {
                let err = Data("{\"errorCode\":\"ENDPOINT_KEY_NOT_FOUND\",\"message\":\"not found\"}".utf8)
                return makeResponse(url: url, status: 404, body: err)
            }
            let popped = stored.opks.isEmpty ? nil : stored.opks.removeFirst()
            let remaining = Int64(stored.opks.count)
            let responseBundle = EndpointKeyBundle(
                endpointID: stored.bundle.endpointID,
                endpointKind: stored.bundle.endpointKind,
                ownerAccountID: stored.bundle.ownerAccountID,
                fingerprint: stored.bundle.fingerprint,
                identityEd25519Pub: stored.bundle.identityEd25519Pub,
                identityX25519Pub: stored.bundle.identityX25519Pub,
                signedPreKeyID: stored.bundle.signedPreKeyID,
                signedPreKeyPub: stored.bundle.signedPreKeyPub,
                signedPreKeySig: stored.bundle.signedPreKeySig,
                botOwnerCertSig: stored.bundle.botOwnerCertSig,
                relayHints: stored.bundle.relayHints,
                oneTimePreKey: popped,
                remainingOPKCount: remaining,
                createdAt: stored.bundle.createdAt,
                updatedAt: stored.bundle.updatedAt
            )
            stored.bundle = EndpointKeyBundle(
                endpointID: stored.bundle.endpointID,
                endpointKind: stored.bundle.endpointKind,
                ownerAccountID: stored.bundle.ownerAccountID,
                fingerprint: stored.bundle.fingerprint,
                identityEd25519Pub: stored.bundle.identityEd25519Pub,
                identityX25519Pub: stored.bundle.identityX25519Pub,
                signedPreKeyID: stored.bundle.signedPreKeyID,
                signedPreKeyPub: stored.bundle.signedPreKeyPub,
                signedPreKeySig: stored.bundle.signedPreKeySig,
                botOwnerCertSig: stored.bundle.botOwnerCertSig,
                relayHints: stored.bundle.relayHints,
                oneTimePreKey: nil,
                remainingOPKCount: remaining,
                createdAt: stored.bundle.createdAt,
                updatedAt: stored.bundle.updatedAt
            )
            bundles[endpointID.canonical] = stored
            return makeResponse(url: url, status: 200, body: try encodeWithFractionalISO8601(responseBundle))

        case "DELETE":
            guard bundles.removeValue(forKey: endpointID.canonical) != nil else {
                let err = Data("{\"errorCode\":\"ENDPOINT_KEY_NOT_FOUND\",\"message\":\"not found\"}".utf8)
                return makeResponse(url: url, status: 404, body: err)
            }
            let resp = DeleteEndpointBundleResponse(deleted: true, endpointID: endpointID)
            return makeResponse(url: url, status: 200, body: try encodeWithFractionalISO8601(resp))

        default:
            return makeResponse(url: url, status: 405, body: Data())
        }
    }

    private func encodeWithFractionalISO8601<T: Encodable>(_ value: T) throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            var container = encoder.singleValueContainer()
            try container.encode(formatter.string(from: date))
        }
        return try encoder.encode(value)
    }

    private func makeResponse(url: URL, status: Int, body: Data) -> (Data, HTTPURLResponse) {
        let http = HTTPURLResponse(
            url: url,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (body, http)
    }
}
