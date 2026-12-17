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
        let invalid = GatewayCommand(
            clientOperationKey: "E0AD7931-A8AF-4510-A114-33940F915B75", targetGatewayId: gateway,
            authorityEpoch: 1, expiresAt: now + 60_000, type: .messageBot, botId: "super", text: "Example"
        )
        #expect(throws: GatewayClientError.self) {
            try GatewaySeal.command(invalid, probe: probe, profile: profile, now: now)
        }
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

    @Test("Only a matching v1 authority may advance a snapshot")
    func preventsRollback() throws {
        let probe = makeProbe(key: "test-key")
        var projection = GatewayProjection(registeredKey: probe.alertSigningKey)
        func snapshot(_ sequence: Int64, version: Int = 1, epoch: Int64 = 1) -> GatewaySnapshot {
            GatewaySnapshot(cursor: GatewayCursor(schemaVersion: version, sourceGatewayId: gateway, sequence: sequence),
                            authorityEpoch: epoch, records: [])
        }
        try projection.replace(with: snapshot(10), verifiedBy: probe, now: 0)
        for invalid in [snapshot(9), snapshot(11, version: 2), snapshot(11, epoch: 2)] {
            #expect(throws: GatewayClientError.self) { try projection.replace(with: invalid, verifiedBy: probe, now: 1) }
        }
        #expect(projection.cursor?.sequence == 10)
    }

    @Test("A separate bot item question uses text and keeps its question identity")
    func botItemQuestion() throws {
        let item = try decodeAttention([
            "kind": "decision", "decisionType": "needsYou", "status": "open", "sourceRevision": "5",
            "target": ["kind": "botItem", "botId": "super", "itemUid": "item", "questionId": "question-2", "questionLine": 1]
        ])
        #expect(item.target?.questionId == "question-2")
        #expect(item.target?.questionLine == 1)
        #expect(GatewayAnswer(kind: .text, text: "Continue").isValid(for: item))
        #expect(!GatewayAnswer(kind: .text, text: " ").isValid(for: item))
        #expect(!GatewayAnswer(kind: .choice, choiceId: "approve").isValid(for: item))
    }

    @Test("Only an active turn on the same bot chat can steer a message")
    func activeTurn() {
        let thread = GatewayThread(conversationId: "chat", botTurnEpoch: "epoch", steerIntoTurnItemId: "turn",
                                   running: true, messages: [])
        var command = GatewayCommand(clientOperationKey: UUID().uuidString.lowercased(), targetGatewayId: gateway,
                                     authorityEpoch: 1, expiresAt: 1234, type: .messageBot, botId: "super",
                                     text: "Update", conversationId: "other")
        thread.attachActiveTurn(to: &command)
        #expect(command.botTurnEpoch == nil && command.steerIntoTurnItemId == nil)
        command.conversationId = "chat"
        thread.attachActiveTurn(to: &command)
        #expect(command.botTurnEpoch == "epoch" && command.steerIntoTurnItemId == "turn")
    }

    @Test("A bot chat answer belongs to its owner session and a stale prompt cannot be answered")
    func chatQuestion() throws {
        var fields: [String: Any] = [
            "kind": "decision", "decisionType": "question", "status": "open", "sourceRevision": "7",
            "target": ["kind": "chat", "botId": "super", "sessionId": "session"]
        ]
        let item = try decodeAttention(fields)
        #expect(item.target?.kind == .chat && item.target?.sessionId == "session")
        #expect(GatewayAnswer(kind: .text, text: "Approved").isValid(for: item))
        fields["status"] = "resolved"
        let resolved = try decodeAttention(fields)
        #expect(!resolved.isOpen)
        #expect(resolved.alertDeadline == nil)
    }

    @Test("Completion and failure use the attention occurrence and a fifteen-minute deadline")
    func completionAlerts() throws {
        for outcome in ["completed", "failed"] {
            let item = try decodeAttention(["kind": "information", "outcome": outcome])
            #expect(!item.isOpen)
            #expect(item.alertDeadline == 901_000)
        }
        let unavailable = try decodeAttention([
            "kind": "decision", "decisionType": "needsYou", "status": "unavailable", "sourceRevision": "9"
        ])
        #expect(unavailable.alertDeadline == nil)
    }

    @MainActor
    @Test("APNs and realtime occurrences deduplicate across launches and respect freshness")
    func duplicatePresentation() {
        let account = UUID().uuidString
        defer { UserDefaults.standard.removeObject(forKey: "knotport-delivered-notices." + account) }
        let id = UUID().uuidString
        let notifications = PhoneNotifications()
        notifications.changeAccount(account)
        #expect(!notifications.claim(PhoneNotice(eventId: id, kind: .gateway, freshUntil: 0)))
        let active = PhoneNotice(eventId: id, kind: .gateway, freshUntil: GatewayClock.now + 60_000)
        #expect(notifications.claim(active))
        let restored = PhoneNotifications()
        restored.changeAccount(account)
        #expect(!restored.claim(active))
    }

    @Test("An expired account lease cannot change a paired route")
    func lease() {
        let registration = GatewayRegistration(
            gatewayId: gateway, publicKey: "key", displayLabel: "Mac", reachable: true,
            routeId: "opaque", lastSeenAt: 0, leaseUntil: GatewayClock.now - 1
        )
        #expect(registration.activeRoute == nil)
    }

    private func decodeAttention(_ fields: [String: Any]) throws -> GatewayAttention {
        let base: [String: Any] = ["id": "item", "summary": "Review", "occurredAt": 1_000]
        let data = try JSONSerialization.data(withJSONObject: base.merging(fields) { _, value in value })
        return try JSONDecoder().decode(GatewayAttention.self, from: data)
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
