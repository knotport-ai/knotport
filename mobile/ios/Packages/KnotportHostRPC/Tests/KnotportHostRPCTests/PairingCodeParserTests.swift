import CryptoKit
import Foundation
import Testing
@testable import KnotportHostRPC

@Suite("PairingCodeParser & Host Catalog")
struct PairingCodeParserTests {
    private let parser = PairingCodeParser()
    private let validServerKey = Curve25519.KeyAgreement.PrivateKey().publicKey.rawRepresentation

    private func encodeOffer(_ dictionary: [String: Any], asURI: Bool = true, useFragment: Bool = false) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: dictionary)
        let b64url = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        if !asURI {
            return b64url
        }
        return useFragment ? "knotport://pair#\(b64url)" : "knotport://pair?code=\(b64url)"
    }

    @Test("Desktop mobile relays use the host-bound connect path and reject a different key")
    func desktopRelay() throws {
        let host = Data(SHA256.hash(data: validServerKey).prefix(12)).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
        var offer: [String: Any] = [
            "v": 2, "scope": "mobile", "endpoint": "ws://127.0.0.1:1234",
            "deviceToken": "synthetic", "publicKeyB64": validServerKey.base64EncodedString(),
            "relay": [
                "v": 1, "cellUrl": "https://cell.example.invalid", "directorUrl": "https://director.example.invalid",
                "assignmentEpoch": 1, "e2eeFraming": 2, "relayHostId": host,
                "inviteToken": String(repeating: "A", count: 43),
                "inviteExpiresAt": Int64(Date.now.addingTimeInterval(60).timeIntervalSince1970 * 1_000)
            ] as [String: Any]
        ]
        let parsed = try parser.parse(encodeOffer(offer))
        #expect(parsed.lanEndpoints.isEmpty)
        #expect(parsed.relay?.relayURL.absoluteString == "wss://cell.example.invalid/v1/connect/\(host)")
        offer["publicKeyB64"] = Curve25519.KeyAgreement.PrivateKey().publicKey.rawRepresentation.base64EncodedString()
        #expect(throws: PairingParseError.self) { try parser.parse(encodeOffer(offer)) }
    }

    @Test("Only the committed relay credential is used to resume through the mobile cell")
    func resumeRelay() async throws {
        let key = Curve25519.Signing.PrivateKey()
        let desktop = SimulatedDesktopEnvironment(expectedDevicePublicKey: key.publicKey.rawRepresentation)
        let profile = await desktop.makeProfile(identityKey: key)
        let relay = try #require(profile.relay)
        let host = try #require(relay.relayHostId)
        let expires = Int64(Date.now.addingTimeInterval(90).timeIntervalSince1970 * 1_000)
        await desktop.setCustomRPCHandler { method, params, _ in
            let id = params?["reqId"] as? String ?? params?["installReqId"] as? String ?? ""
            let installed: [String: Any] = [
                "reqId": id, "v": 1, "authorizationMode": "authenticated-direct",
                "currentVersion": 1, "resumeExpiresAt": expires
            ]
            if method == "pairing.provisionRelay" {
                #expect((params?["newResumeTokenHash"] as? String)?.count == 43)
                return (true, installed, false)
            }
            let endpoint: [String: Any] = [
                "cellUrl": "https://cell.example.invalid", "relayHostId": host, "v": 1, "e2eeFraming": 2
            ]
            let status: [String: Any] = ["v": 1, "reqId": id, "state": "committed", "result": installed]
            return (true, ["v": 1, "relay": endpoint, "installStatus": status] as [String: Any], false)
        }
        let supervisor = HostTransportSupervisor(profile: profile, transport: desktop)
        await supervisor.start()
        let result = try await supervisor.provisionMobileRelay(relay)
        await supervisor.stop()
        let saved = try #require(result)
        #expect(saved.resumeToken?.count == 43)
        #expect(saved.inviteToken == nil && saved.isMobileRelay)
        let socket = MockWebSocketConnection { message, socket in
            guard case .text(let text) = message else { return socket.simulateDrop() }
            let input = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any]
            #expect(input?["type"] as? String == "relay-auth")
            #expect(input?["credential"] as? String == saved.resumeToken)
            socket.enqueueInbound(.text("""
                {"type":"relay-hello","ok":true,"credentialKind":"resume","leaseExpiresAt":\(expires)}
                """))
        }
        try await saved.authenticateMobileSocket(socket)
    }

    @Test("Extended mobile offers retain other networks and the linked Mac tunnel")
    func extendedRoutes() throws {
        var payload: [String: Any] = [
            "v": 2, "scope": "mobile", "endpoint": "ws://192.168.1.20:1234",
            "deviceToken": "synthetic", "publicKeyB64": validServerKey.base64EncodedString(),
            "addresses": ["ws://192.168.1.20:1234", "ws://100.80.1.20:1234"],
            "link": "wss://example.invalid/gateway/tunnel/fixture"
        ]
        let offer = try parser.parse(encodeOffer(payload))
        #expect(offer.lanEndpoints.map(\.absoluteString) == [
            "ws://192.168.1.20:1234", "ws://100.80.1.20:1234", "wss://example.invalid/gateway/tunnel/fixture"
        ])
        payload["addresses"] = 4
        payload["link"] = ["invalid"]
        #expect(try parser.parse(encodeOffer(payload)).lanEndpoints.count == 1)
    }

    @Test("Parses knotport://pair?code URI with LAN endpoint and stateless relay metadata")
    func parsesQueryURIWithLANAndRelay() throws {
        let now = Date(timeIntervalSince1970: 1_765_000_000)
        let expiresMs = Int64((now.timeIntervalSince1970 + 300) * 1000)
        let payload: [String: Any] = [
            "v": 2,
            "hostId": "mac-studio-1",
            "displayName": "Example's Mac Studio",
            "endpoint": "ws://192.168.1.50:41234",
            "lanEndpoints": ["ws://100.80.12.4:41234"],
            "deviceToken": "tok_one_time_secret_123",
            "publicKeyB64": validServerKey.base64EncodedString(),
            "pairedDeviceId": "dev-iphone-16",
            "scope": "mobile",
            "relay": [
                "v": 1,
                "relayUrl": "wss://relay.knotport.com/v1/p2p",
                "endpointId": "person:acct_123:mac_studio",
                "relayHostId": "AbCdEfGhIjKlMnOp",
                "inviteExpiresAt": expiresMs,
                "e2eeFraming": 2
            ]
        ]

        let uri = try encodeOffer(payload)
        let offer = try parser.parse(uri, now: now)

        #expect(offer.version == 2)
        #expect(offer.hostId == "mac-studio-1")
        #expect(offer.displayName == "Example's Mac Studio")
        #expect(offer.lanEndpoints.map(\.absoluteString) == [
            "ws://192.168.1.50:41234",
            "ws://100.80.12.4:41234"
        ])
        #expect(offer.skippedLoopbackEndpoints.isEmpty)
        #expect(offer.serverPublicKey == validServerKey)
        #expect(offer.oneTimePairingToken == "tok_one_time_secret_123")
        #expect(offer.pairedDeviceId == "dev-iphone-16")
        let relay = try #require(offer.relay)
        #expect(relay.relayURL.absoluteString == "wss://relay.knotport.com/v1/p2p")
        #expect(relay.hostEndpointId == "person:acct_123:mac_studio")
        #expect(relay.routeId == KnotportRelayRoute.deriveHexRouteId(endpointId: "person:acct_123:mac_studio"))
        #expect(relay.relayHostId == "AbCdEfGhIjKlMnOp")
    }

    @Test("Skips loopback endpoints when pairing over relay")
    func skipsLoopbackWhenPairingOverRelay() throws {
        let now = Date(timeIntervalSince1970: 1_765_000_000)
        let payload: [String: Any] = [
            "v": 2,
            "displayName": "Dev MacBook",
            "endpoint": "ws://127.0.0.1:41234",
            "lanEndpoints": [
                "ws://localhost:41234",
                "ws://[::1]:41234",
                "ws://192.168.1.77:41234"
            ],
            "deviceToken": "tok_loopback_test",
            "publicKeyB64": validServerKey.base64EncodedString(),
            "relay": [
                "relayUrl": "wss://relay.knotport.com/v1/p2p",
                "endpointId": "person:acct_123:dev_mac"
            ]
        ]

        let offer = try parser.parse(try encodeOffer(payload, asURI: true, useFragment: true), now: now)
        #expect(offer.lanEndpoints.map(\.absoluteString) == ["ws://192.168.1.77:41234"])
        #expect(offer.skippedLoopbackEndpoints.count == 3)
        #expect(offer.relay != nil)
    }

    @Test("Allows loopback-only pairing payload when relay metadata is present")
    func allowsLoopbackOnlyWhenRelayPresent() throws {
        let payload: [String: Any] = [
            "v": 2,
            "endpoint": "ws://127.0.0.1:41234",
            "deviceToken": "tok_relay_only",
            "publicKeyB64": validServerKey.base64EncodedString(),
            "relay": [
                "relayUrl": "wss://relay.knotport.com/v1/p2p",
                "endpointId": "person:acct_123:mac_only"
            ]
        ]

        let offer = try parser.parse(try encodeOffer(payload, asURI: false))
        #expect(offer.lanEndpoints.isEmpty)
        #expect(offer.skippedLoopbackEndpoints.map(\.absoluteString) == ["ws://127.0.0.1:41234"])
        #expect(offer.relay?.relayURL.absoluteString == "wss://relay.knotport.com/v1/p2p")
    }

    @Test("Rejects expired relay invites, non-connectable addresses, and runtime-scoped relay offers")
    func rejectsInvalidOffers() throws {
        let now = Date(timeIntervalSince1970: 1_765_000_000)

        let expiredPayload: [String: Any] = [
            "v": 2,
            "endpoint": "ws://192.168.1.10:41234",
            "deviceToken": "tok_expired",
            "publicKeyB64": validServerKey.base64EncodedString(),
            "relay": [
                "relayUrl": "wss://relay.knotport.com/v1/p2p",
                "endpointId": "person:acct:mac",
                "inviteExpiresAt": Int64((now.timeIntervalSince1970 - 5) * 1000)
            ]
        ]
        #expect(throws: PairingParseError.expiredInvite) {
            try parser.parse(try encodeOffer(expiredPayload), now: now)
        }

        let nonConnectablePayload: [String: Any] = [
            "v": 2,
            "endpoint": "ws://0.0.0.0:41234",
            "deviceToken": "tok_bad_host",
            "publicKeyB64": validServerKey.base64EncodedString()
        ]
        #expect(throws: PairingParseError.noConnectableEndpoint) {
            try parser.parse(try encodeOffer(nonConnectablePayload), now: now)
        }

        let runtimeRelayPayload: [String: Any] = [
            "v": 2,
            "endpoint": "ws://192.168.1.10:41234",
            "deviceToken": "tok_runtime",
            "publicKeyB64": validServerKey.base64EncodedString(),
            "scope": "runtime",
            "relay": [
                "relayUrl": "wss://relay.knotport.com/v1/p2p",
                "endpointId": "person:acct:mac"
            ]
        ]
        #expect(throws: PairingParseError.invalidScopeForRelay) {
            try parser.parse(try encodeOffer(runtimeRelayPayload), now: now)
        }
    }

    @Test("Persists and retrieves PairedHostProfile in InMemoryPairedHostStore")
    func hostStoreRoundTrip() async throws {
        let payload: [String: Any] = [
            "v": 2,
            "hostId": "host-abc",
            "displayName": "Work Mac",
            "endpoint": "ws://192.168.1.25:41234",
            "deviceToken": "tok_store",
            "publicKeyB64": validServerKey.base64EncodedString()
        ]
        let offer = try parser.parse(try encodeOffer(payload))
        let profile = PairedHostProfile.fromOffer(offer, deviceId: "ios-unit-1")

        let store = InMemoryPairedHostStore()
        try await store.saveHost(profile)

        let fetched = try await store.host(id: "host-abc")
        #expect(fetched == profile)
        #expect(try await store.listHosts().count == 1)

        try await store.removeHost(id: "host-abc")
        #expect(try await store.host(id: "host-abc") == nil)
    }

    @Test("Classifies Tailscale IPv4 100.64.0.0/10, IPv6 fd7a:115c:a1e0::/48, and *.ts.net MagicDNS endpoints")
    func classifiesTailscaleAndLANEndpoints() throws {
        // Tailscale IPv4 CGNAT 100.64.0.0/10
        #expect(PairingEndpointClassifier.classifyHostname("100.64.0.1") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("100.88.12.5") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("100.127.255.254") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("100.63.255.255") == .publicAddress)
        #expect(PairingEndpointClassifier.classifyHostname("100.128.0.1") == .publicAddress)

        // Tailscale IPv6 fd7a:115c:a1e0::/48 vs generic private ULA IPv6
        #expect(PairingEndpointClassifier.classifyHostname("fd7a:115c:a1e0::1") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("[FD7A:115C:A1E0::ab12]") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("fd7a:115c:a1e0:0:0:0:1:2") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("fd12:3456:789a::1") == .lan)

        // Tailscale MagicDNS *.ts.net vs bare ts.net
        #expect(PairingEndpointClassifier.classifyHostname("macbook-pro.tailnet.ts.net") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("MAC.TAIL123.TS.NET.") == .tailscale)
        #expect(PairingEndpointClassifier.classifyHostname("ts.net") == .publicAddress)

        // Local LAN and Bonjour .local
        #expect(PairingEndpointClassifier.classifyHostname("192.168.1.42") == .lan)
        #expect(PairingEndpointClassifier.classifyHostname("shus-macbook.local") == .lan)

        // HostConnectionPath.direct(for:) selects .tailscale vs .directLAN
        let tsURL = try #require(URL(string: "ws://macbook-pro.tailnet.ts.net:6768"))
        let tsIPv6URL = try #require(URL(string: "ws://[fd7a:115c:a1e0::1]:6768"))
        let lanURL = try #require(URL(string: "ws://192.168.1.42:6768"))

        #expect(HostConnectionPath.direct(for: tsURL) == .tailscale(tsURL))
        #expect(HostConnectionPath.direct(for: tsURL).isTailscale)
        #expect(HostConnectionPath.direct(for: tsURL).isDirect)
        #expect(HostConnectionPath.direct(for: tsIPv6URL) == .tailscale(tsIPv6URL))
        #expect(HostConnectionPath.direct(for: lanURL) == .directLAN(lanURL))
        #expect(HostConnectionPath.direct(for: lanURL).isDirectLAN)
    }

    @Test("Normalizes manual LAN and Tailscale direct host URLs and rejects invalid inputs")
    func normalizesManualDirectEndpoints() throws {
        #expect(
            PairingEndpointClassifier.normalizeDirectEndpointInput("macbook-pro.tailnet.ts.net")?.absoluteString
                == "ws://macbook-pro.tailnet.ts.net:6768"
        )
        #expect(
            PairingEndpointClassifier.normalizeDirectEndpointInput("100.88.12.5:6768")?.absoluteString
                == "ws://100.88.12.5:6768"
        )
        #expect(
            PairingEndpointClassifier.normalizeDirectEndpointInput("wss://macbook-pro.tailnet.ts.net:7443")?.absoluteString
                == "wss://macbook-pro.tailnet.ts.net:7443"
        )
        #expect(
            PairingEndpointClassifier.normalizeDirectEndpointInput("[fd7a:115c:a1e0::1]:6768")?.absoluteString
                == "ws://[fd7a:115c:a1e0::1]:6768"
        )

        #expect(PairingEndpointClassifier.normalizeDirectEndpointInput("http://192.168.1.42:6768") == nil)
        #expect(PairingEndpointClassifier.normalizeDirectEndpointInput("ws://user:pass@100.88.12.5:6768") == nil)
        #expect(PairingEndpointClassifier.normalizeDirectEndpointInput("ws://0.0.0.0:6768") == nil)
        #expect(PairingEndpointClassifier.normalizeDirectEndpointInput("ws://100.88.12.5:6768/extra") == nil)
    }
}
