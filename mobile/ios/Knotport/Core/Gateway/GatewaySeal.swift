import CryptoKit
import Foundation
import KnotportHostRPC

enum GatewaySeal {
    static func command(
        _ command: GatewayCommand,
        probe: GatewayProbe,
        profile: PairedHostProfile,
        now: Int64
    ) throws -> GatewayHeldEnvelope {
        let encodedGatewayId = probe.gatewayId.lowercased()
        let encodedGrantId = probe.grantId.lowercased()
        guard command.schemaVersion == 1, probe.schemaVersion == 1,
              UUID(uuidString: encodedGatewayId)?.uuidString.lowercased() == probe.gatewayId,
              UUID(uuidString: encodedGrantId)?.uuidString.lowercased() == encodedGrantId,
              UUID(uuidString: command.clientOperationKey)?.uuidString.lowercased() == command.clientOperationKey,
              (1...512).contains(profile.deviceId.utf16.count),
              !profile.deviceId.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              probe.gatewayId == command.targetGatewayId,
              probe.encryptionKey == profile.serverPublicKeyB64,
              command.expiresAt > now,
              command.expiresAt - now <= GatewayClock.maximumHold else {
            throw GatewayClientError.unverified
        }

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let dedupInput = try encoder.encode([
            "knotport-gateway-dedup/v1", encodedGatewayId, profile.deviceId, command.clientOperationKey
        ])
        let dedup = SHA256.hash(data: dedupInput).map { String(format: "%02x", $0) }.joined()
        var envelope = GatewayHeldEnvelope(
            gatewayId: encodedGatewayId, deviceId: profile.deviceId, grantId: encodedGrantId,
            clientOperationKey: command.clientOperationKey, submittedAt: now,
            expiresAt: command.expiresAt, dedupId: dedup, ciphertext: ""
        )
        guard var bodyObject = try JSONSerialization.jsonObject(with: encoder.encode(envelope)) as? [String: Any] else {
            throw GatewayClientError.invalidData
        }
        bodyObject.removeValue(forKey: "ciphertext")
        bodyObject["command"] = try JSONSerialization.jsonObject(with: encoder.encode(command))
        let body = try JSONSerialization.data(withJSONObject: bodyObject, options: [.sortedKeys, .withoutEscapingSlashes])
        let transcript = Data(SHA256.hash(data: Data(probe.encryptionKey.utf8) + body))
        let proofMessage = try DeviceKeyProof.encodeMessage(purpose: .gatewayHeld, transcriptHash: transcript)
        let proof = try profile.signingPrivateKey().signature(for: proofMessage)

        let ephemeral = Curve25519.KeyAgreement.PrivateKey()
        let peer = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: profile.serverPublicKey)
        let shared = try NaClPrimitives.boxBefore(ourPrivateKey: ephemeral, peerPublicKey: peer)
        var generator = SystemRandomNumberGenerator()
        let nonce = Data((0..<NaClPrimitives.nonceLength).map { _ in UInt8.random(in: .min ... .max, using: &generator) })
        let box = NaClPrimitives.secretboxSeal(message: proof + body, nonce: nonce, key: shared)
        envelope.ciphertext = (ephemeral.publicKey.rawRepresentation + nonce + box).base64EncodedString()
        guard envelope.ciphertext.utf8.count <= 786_432 else { throw GatewayClientError.unsupported }
        return envelope
    }
}

enum GatewayClientError: LocalizedError {
    case unverified, invalidData, offline, reset, replay, unsupported
    case persistence

    var errorDescription: String? {
        switch self {
        case .unverified: "Pair this iPhone with the gateway and approve its access on the Mac."
        case .invalidData: "The gateway returned an invalid response."
        case .offline: "The gateway is offline."
        case .replay: "The gateway needs to replay missing events."
        case .reset: "The gateway needs a fresh snapshot."
        case .unsupported: "This gateway does not support that action."
        case .persistence: "Could not save this action on the iPhone."
        }
    }
}
