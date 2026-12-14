import CryptoKit
import Foundation
import KnotportHostRPC
import Testing
@testable import Knotport

@Suite("Gateway projection")
struct GatewayProjectionTests {
    private let gateway = "83526fc9-a6a3-4833-81a7-d4f58cae2eec"
    private let grant = "e0ad7931-a8af-4510-a114-33940f915b75"

    @Test("A gap leaves the last applied cursor intact and does not affect another gateway")
    func isolatedReset() throws {
        let probe = makeProbe(key: "test-key")
        let otherId = "ad82baa5-a6b8-465a-a2be-8265723558ab"
        let otherProbe = GatewayProbe(
            schemaVersion: 1, gatewayId: otherId, displayName: "Other Mac", gatewayKind: "mac",
            forwardingGatewayId: nil, authorityEpoch: 1, leaseExpiresAt: GatewayClock.now + 45_000,
            grantId: grant, encryptionKey: "other-key", alertSigningKey: "other-alert-key"
        )
        var first = GatewayProjection(registeredKey: probe.alertSigningKey)
        var other = GatewayProjection(registeredKey: otherProbe.alertSigningKey)
        try first.replace(with: GatewaySnapshot(
            cursor: GatewayCursor(schemaVersion: 1, sourceGatewayId: gateway, sequence: 3),
            authorityEpoch: 1, records: []
        ), verifiedBy: probe, now: GatewayClock.now)
        try other.replace(with: GatewaySnapshot(
            cursor: GatewayCursor(schemaVersion: 1, sourceGatewayId: otherId, sequence: 20),
            authorityEpoch: 1, records: []
        ), verifiedBy: otherProbe, now: GatewayClock.now)

        let gap = try removal(sequence: 5, gatewayId: gateway)
        #expect(throws: GatewayClientError.self) { try first.apply(gap, now: GatewayClock.now) }
        #expect(first.cursor?.sequence == 3)
        #expect(try other.apply(removal(sequence: 21, gatewayId: otherId), now: GatewayClock.now))
        #expect(other.cursor?.sequence == 21)
        #expect(try !other.apply(removal(sequence: 21, gatewayId: otherId), now: GatewayClock.now))
    }

    @Test("A held command signs its headers and seals the same installation and operation identity")
    func sealedCommand() throws {
        let host = Curve25519.KeyAgreement.PrivateKey()
        let device = Curve25519.Signing.PrivateKey()
        let profile = PairedHostProfile(
            id: gateway, displayName: "Test Mac", lanEndpoints: [], relay: nil,
            serverPublicKey: host.publicKey.rawRepresentation, deviceId: "synthetic-paired-device",
            deviceIdentityPrivateKey: device.rawRepresentation, deviceIdentityPublicKey: device.publicKey.rawRepresentation,
            deviceToken: nil, clientEndpointId: "person:synthetic-account:synthetic-paired-device"
        )
        let now = GatewayClock.now
        let key = UUID().uuidString.lowercased()
        let secretText = "A decision visible to the phone and its Mac"
        let command = GatewayCommand(
            clientOperationKey: key, targetGatewayId: gateway, authorityEpoch: 1,
            expiresAt: now + 60_000, type: .messageBot, botId: "super", text: secretText
        )
        let probe = makeProbe(key: profile.serverPublicKeyB64)
        let envelope = try GatewaySeal.command(command, probe: probe, profile: profile, now: now)
        #expect(envelope.deviceId == profile.deviceId)
        #expect(envelope.clientOperationKey == key)
        #expect(envelope.grantId == grant)
        #expect(envelope.dedupId.count == 64)
        #expect(!String(decoding: try JSONEncoder().encode(envelope), as: UTF8.self).contains(secretText))

        let frame = try #require(Data(base64Encoded: envelope.ciphertext))
        let ephemeral = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: frame.prefix(32))
        let shared = try NaClPrimitives.boxBefore(ourPrivateKey: host, peerPublicKey: ephemeral)
        let plain = try #require(NaClPrimitives.secretboxOpen(
            box: frame.dropFirst(56), nonce: frame[32..<56], key: shared
        ))
        let body = plain.dropFirst(64)
        let transcript = Data(SHA256.hash(data: Data(profile.serverPublicKeyB64.utf8) + body))
        let proof = try DeviceKeyProof.encodeMessage(purpose: .gatewayHeld, transcriptHash: transcript)
        #expect(device.publicKey.isValidSignature(plain.prefix(64), for: proof))
        let decoded = try #require(JSONSerialization.jsonObject(with: body) as? [String: Any])
        let inner = try #require(decoded["command"] as? [String: Any])
        #expect(decoded["dedupId"] as? String == envelope.dedupId)
        #expect(decoded["deviceId"] as? String == profile.deviceId)
        #expect(inner["text"] as? String == secretText)
    }

    private func makeProbe(key: String) -> GatewayProbe {
        GatewayProbe(
            schemaVersion: 1, gatewayId: gateway, displayName: "Test Mac", gatewayKind: "mac",
            forwardingGatewayId: nil, authorityEpoch: 1, leaseExpiresAt: GatewayClock.now + 45_000,
            grantId: grant, encryptionKey: key, alertSigningKey: "test-alert-key"
        )
    }

    private func removal(sequence: Int, gatewayId: String) throws -> GatewayEvent {
        let data = try JSONSerialization.data(withJSONObject: [
            "schemaVersion": 1, "sourceGatewayId": gatewayId, "sequence": sequence,
            "authorityEpoch": 1, "eventId": UUID().uuidString.lowercased(),
            "change": ["type": "remove", "kind": "task", "id": "task-to-remove"]
        ])
        return try JSONDecoder().decode(GatewayEvent.self, from: data)
    }
}
