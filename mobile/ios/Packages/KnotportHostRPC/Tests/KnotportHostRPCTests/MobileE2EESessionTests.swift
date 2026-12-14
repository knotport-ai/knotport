import CryptoKit
import Foundation
import Testing
@testable import KnotportHostRPC

@Suite("E2EE v2 Crypto, Device Auth & Relay v0x01 Framing")
struct MobileE2EESessionTests {
    @Test("Pure-Swift NaCl boxBefore and secretbox match Node tweetnacl byte-for-byte")
    func matchesTweetNaClVectors() throws {
        // Vectors generated directly by this repository's Node `tweetnacl` dependency.
        let clientSecret = try #require(Data(base64Encoded: "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA="))
        let expectedClientPub = try #require(Data(base64Encoded: "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9/AsrhtHHw="))
        let serverSecret = try #require(Data(base64Encoded: "ZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXp7fH1+f4CBgoM="))
        let expectedServerPub = try #require(Data(base64Encoded: "fZwkMWU5glwYluV/KBl3Rnk85gy+461H2p0HuF+lXio="))
        let expectedShared = try #require(Data(base64Encoded: "6NxJSk4oXoDgs2NiI8NGMlORJitGn2sFYkbudLzwUzc="))
        let nonce24 = try #require(Data(base64Encoded: "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3"))
        let expectedBox = try #require(Data(base64Encoded: "242mhOFKvR60cwaCj/2hCZoOAddOULX8iadnGm+7I/NiOVcpLA8e"))

        let clientPriv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: clientSecret)
        let serverPriv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: serverSecret)
        #expect(clientPriv.publicKey.rawRepresentation == expectedClientPub)
        #expect(serverPriv.publicKey.rawRepresentation == expectedServerPub)

        let derived = try NaClPrimitives.boxBefore(ourPrivateKey: clientPriv, peerPublicKey: serverPriv.publicKey)
        #expect(derived == expectedShared)

        let plaintext = Data("Hello Knotport E2EE v2!".utf8)
        let sealed = NaClPrimitives.secretboxSeal(message: plaintext, nonce: nonce24, key: derived)
        #expect(sealed == expectedBox)

        let opened = try #require(NaClPrimitives.secretboxOpen(box: sealed, nonce: nonce24, key: derived))
        #expect(opened == plaintext)

        // Flip one bit in the MAC -> must fail authentication
        var tampered = sealed
        tampered[0] ^= 0x01
        #expect(NaClPrimitives.secretboxOpen(box: tampered, nonce: nonce24, key: derived) == nil)
    }

    @Test("E2EE v2 transcript hash and AES-256-GCM frame match Knotport Desktop TypeScript session byte-for-byte")
    func matchesDesktopTypeScriptE2EEV2WireVector() async throws {
        // Generated directly by `src/main/runtime/rpc/mobile/e2ee/mobile-e2ee-v2-desktop-session.ts`.
        let clientSecret = try #require(Data(base64Encoded: "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA="))
        let desktopPub = try #require(Data(base64Encoded: "fZwkMWU5glwYluV/KBl3Rnk85gy+461H2p0HuF+lXio="))
        let clientNonce = try #require(Data(base64Encoded: "EBESExQVFhcYGRobHB0eHyAhIiMkJSYnKCkqKywtLi8="))
        let desktopNonceB64 = "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8="
        let expectedTranscriptHashB64 = "lDFB2b0xpnbOL0w+uNxp/i6fDxkkG8ZMx+EEL+1A4zU="
        let sealedByDesktopB64 = "h6MCAgAAAAAAAAAAgucoUA2zZmo9741pg1z17uHVYg1G/hgckwbX54qnjR5Rwg+Twrbqfp41l+ANmmBIcD5J"

        let clientPriv = try Curve25519.KeyAgreement.PrivateKey(rawRepresentation: clientSecret)
        let session = try MobileE2EESession.makeClientSession(
            pinnedDesktopPublicKey: desktopPub,
            transport: .direct,
            offeredCiphers: [.aes256GCM, .xsalsa20Poly1305],
            clientPrivateKey: clientPriv,
            clientNonce: clientNonce
        )

        let ready = MobileE2EEReady(
            desktopPublicKeyB64: desktopPub.base64EncodedString(),
            clientNonceB64: clientNonce.base64EncodedString(),
            desktopNonceB64: desktopNonceB64,
            selection: MobileE2EEReadySelection(cipher: .aes256GCM),
            context: MobileE2EEHandshakeContext(transport: .direct)
        )
        try await session.acceptReady(ready)

        #expect(await session.transcriptHashB64 == expectedTranscriptHashB64)
        let decrypted = try await session.openText(sealedByDesktopB64)
        #expect(decrypted == "{\"type\":\"e2ee_authenticated\",\"v\":2}")
    }

    @Test("Rejects payloads exceeding bounded E2EE v2 frame limits")
    func rejectsOversizedPayloads() async throws {
        let serverPriv = Curve25519.KeyAgreement.PrivateKey()
        let clientSession = try MobileE2EESession.makeClientSession(
            pinnedDesktopPublicKey: serverPriv.publicKey.rawRepresentation,
            transport: .direct
        )
        let (_, ready) = try MobileE2EESession.acceptClientHello(
            try await clientSession.helloJSONData(),
            serverPrivateKey: serverPriv,
            expectedTransport: .direct
        )
        try await clientSession.acceptReady(ready)

        let oversized = Data(repeating: 0x41, count: MobileE2EESession.maxPlaintextBytes + 1)
        await #expect(throws: MobileE2EEError.payloadTooLarge(MobileE2EESession.maxPlaintextBytes + 1)) {
            _ = try await clientSession.sealBinary(oversized)
        }
    }

    @Test("E2EE v2 round-trip encryption/decryption works for both AES-256-GCM and XSalsa20-Poly1305", arguments: [
        MobileE2EECipher.aes256GCM,
        MobileE2EECipher.xsalsa20Poly1305
    ])
    func roundTripBothCiphers(cipher: MobileE2EECipher) async throws {
        let serverPriv = Curve25519.KeyAgreement.PrivateKey()
        let clientSession = try MobileE2EESession.makeClientSession(
            pinnedDesktopPublicKey: serverPriv.publicKey.rawRepresentation,
            transport: .direct,
            offeredCiphers: [cipher]
        )
        let helloData = try await clientSession.helloJSONData()

        let (serverSession, ready) = try MobileE2EESession.acceptClientHello(
            helloData,
            serverPrivateKey: serverPriv,
            expectedTransport: .direct
        )
        try await clientSession.acceptReady(ready)

        #expect(await clientSession.cipher == cipher)
        #expect(await clientSession.transcriptHashB64 == (await serverSession.transcriptHashB64))

        // Text round-trip mobile -> desktop and desktop -> mobile
        let reqFrame = try await clientSession.sealText("{\"id\":\"1\",\"method\":\"status.get\"}")
        let openedReq = try await serverSession.openText(reqFrame)
        #expect(openedReq == "{\"id\":\"1\",\"method\":\"status.get\"}")

        let replyFrame = try await serverSession.sealText("{\"id\":\"1\",\"ok\":true,\"result\":{}}")
        let openedReply = try await clientSession.openText(replyFrame)
        #expect(openedReply == "{\"id\":\"1\",\"ok\":true,\"result\":{}}")

        // Binary round-trip
        let binaryPayload = Data([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03])
        let sealedBinary = try await clientSession.sealBinary(binaryPayload)
        let openedBinary = try await serverSession.openBinary(sealedBinary)
        #expect(openedBinary == binaryPayload)
    }

    @Test("Rejects tampered frames and replayed/out-of-order counters without corrupting state")
    func rejectsTamperingAndReplay() async throws {
        let serverPriv = Curve25519.KeyAgreement.PrivateKey()
        let clientSession = try MobileE2EESession.makeClientSession(
            pinnedDesktopPublicKey: serverPriv.publicKey.rawRepresentation,
            transport: .relay,
            relayHostId: "RelayHost1234567",
            offeredCiphers: [.aes256GCM]
        )
        let (serverSession, ready) = try MobileE2EESession.acceptClientHello(
            try await clientSession.helloJSONData(),
            serverPrivateKey: serverPriv,
            expectedTransport: .relay,
            expectedRelayHostId: "RelayHost1234567"
        )
        try await clientSession.acceptReady(ready)

        let frame0 = try await clientSession.sealText("first-message")
        let frame1 = try await clientSession.sealText("second-message")

        // Out-of-order: frame1 before frame0 must be rejected with replayOrCounterMismatch
        await #expect(throws: MobileE2EEError.replayOrCounterMismatch(expected: 0)) {
            _ = try await serverSession.openText(frame1)
        }

        // Tampered ciphertext on frame0 must be rejected with authenticationFailed
        var frame0Bytes = try #require(Data(base64Encoded: frame0))
        frame0Bytes[frame0Bytes.count - 1] ^= 0xff
        let tamperedFrame0 = frame0Bytes.base64EncodedString()
        await #expect(throws: MobileE2EEError.authenticationFailed) {
            _ = try await serverSession.openText(tamperedFrame0)
        }

        // Valid frame0 still decrypts cleanly (failed frames did not advance inboundCounter)
        #expect(try await serverSession.openText(frame0) == "first-message")

        // Replaying frame0 after it was accepted must be rejected!
        await #expect(throws: MobileE2EEError.replayOrCounterMismatch(expected: 1)) {
            _ = try await serverSession.openText(frame0)
        }

        // Valid frame1 decrypts next
        #expect(try await serverSession.openText(frame1) == "second-message")
    }

    @Test("Rejects mismatched pinned desktop public key during handshake")
    func rejectsMismatchedPinnedKey() async throws {
        let pinnedServerPriv = Curve25519.KeyAgreement.PrivateKey()
        let imposterServerPriv = Curve25519.KeyAgreement.PrivateKey()

        let clientSession = try MobileE2EESession.makeClientSession(
            pinnedDesktopPublicKey: pinnedServerPriv.publicKey.rawRepresentation,
            transport: .direct
        )
        let (_, imposterReady) = try MobileE2EESession.acceptClientHello(
            try await clientSession.helloJSONData(),
            serverPrivateKey: imposterServerPriv,
            expectedTransport: .direct
        )

        await #expect(throws: MobileE2EEError.pinnedDesktopKeyMismatch) {
            try await clientSession.acceptReady(imposterReady)
        }
    }

    @Test("DeviceKeyAuthSession signs transcript-bound proofs and classifies auth replies")
    func deviceKeyAuthFlow() throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let transcriptHash = Data(SHA256.hash(data: Data("sample-transcript".utf8)))
        let transcriptHashB64 = transcriptHash.base64EncodedString()

        var auth = DeviceKeyAuthSession(
            hostId: "host-1",
            deviceId: "iphone-16",
            privateKey: deviceKey,
            fallbackDeviceToken: "fallback-token",
            clientCapabilities: ["transport.compressed-frames.v1"]
        )

        let payloadJSON = try auth.makeAuthPayloadJSON(transcriptHash: transcriptHash)
        let obj = try #require(
            try JSONSerialization.jsonObject(with: Data(payloadJSON.utf8)) as? [String: Any]
        )
        #expect(obj["type"] as? String == "e2ee_auth")
        #expect(obj["v"] as? Int == 2)
        #expect(obj["deviceId"] as? String == "iphone-16")
        let proofB64 = try #require(obj["deviceProofB64"] as? String)

        #expect(
            DeviceKeyProof.verify(
                publicKeyData: deviceKey.publicKey.rawRepresentation,
                signatureB64: proofB64,
                purpose: .auth,
                transcriptHash: transcriptHash
            )
        )
        // Wrong purpose must not verify
        #expect(
            !DeviceKeyProof.verify(
                publicKeyData: deviceKey.publicKey.rawRepresentation,
                signatureB64: proofB64,
                purpose: .register,
                transcriptHash: transcriptHash
            )
        )

        // Exact authenticated echo succeeds
        let okJSON = "{\"type\":\"e2ee_authenticated\",\"v\":2,\"transcriptHashB64\":\"\(transcriptHashB64)\"}"
        #expect(auth.classifyAuthReply(okJSON, expectedTranscriptHashB64: transcriptHashB64) == .authenticated(transcriptHashB64: transcriptHashB64))

        // Revoked device returns .revoked disposition
        #expect(auth.handleAuthRejection(code: .deviceRevoked, rejectedDeviceId: "iphone-16") == .revoked(deviceId: "iphone-16"))

        // Downgraded host rejecting proof triggers fallbackToToken
        #expect(auth.handleAuthRejection(code: .badAuth, rejectedDeviceId: nil) == .fallbackToToken)
        if case .token(let token) = try auth.activeCredential() {
            #expect(token == "fallback-token")
        } else {
            Issue.record("Expected token credential after fallback latch")
        }
    }

    @Test("Stateless knotport-relay v0x01 framing and Ed25519 challenge-response round-trip")
    func relayV1CodecRoundTrip() throws {
        let key = Curve25519.Signing.PrivateKey()
        let endpointId = "person:acct_123:ios_dev1"
        let hostEndpointId = "person:acct_123:mac_pro"
        let nonce = Data(repeating: 0xab, count: 32)

        #expect(KnotportRelayRoute.isValidEndpointId(endpointId))
        #expect(!KnotportRelayRoute.isValidEndpointId("invalid-id"))

        let sig = try KnotportRelayCodec.signChallenge(nonce: nonce, endpointId: endpointId, privateKey: key)
        #expect(
            KnotportRelayCodec.verifyChallengeSignature(
                nonce: nonce,
                endpointId: endpointId,
                publicKeyData: key.publicKey.rawRepresentation,
                signatureB64: sig
            )
        )

        let toRoute = KnotportRelayRoute.deriveRouteId(endpointId: hostEndpointId)
        let fromRoute = KnotportRelayRoute.deriveRouteId(endpointId: endpointId)
        let frame = KnotportRelayFrame.relayMessage(
            toRouteId: toRoute,
            fromRouteId: fromRoute,
            payload: Data("opaque-e2ee-ciphertext".utf8)
        )
        let wire = try KnotportRelayCodec.encode(frame)
        #expect(wire[0] == 0x01)
        #expect(wire[1] == 0x02)
        #expect(try KnotportRelayCodec.decode(wire) == frame)
    }
}
