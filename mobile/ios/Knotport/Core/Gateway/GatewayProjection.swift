import Foundation

struct GatewayProjection: Codable, Sendable {
    var registeredKey: String
    var probe: GatewayProbe?
    var cursor: GatewayCursor?
    var tasks: [String: GatewayRecord] = [:]
    var attention: [String: GatewayRecord] = [:]
    var lastUpdatedAt: Int64?
    var needsSnapshot: Bool?

    mutating func replace(with snapshot: GatewaySnapshot, verifiedBy probe: GatewayProbe, now: Int64) throws {
        guard probe.schemaVersion == 1, snapshot.authorityEpoch > 0,
              registeredKey == probe.alertSigningKey,
              snapshot.cursor.schemaVersion == 1, snapshot.cursor.sequence >= 0,
              self.probe?.authorityEpoch != probe.authorityEpoch || (cursor?.sequence ?? 0) <= snapshot.cursor.sequence,
              snapshot.cursor.sourceGatewayId == probe.gatewayId,
              snapshot.authorityEpoch == probe.authorityEpoch,
              snapshot.records.allSatisfy(\.isValid) else {
            throw GatewayClientError.invalidData
        }
        var replacement = GatewayProjection(registeredKey: registeredKey)
        replacement.probe = probe
        replacement.cursor = snapshot.cursor
        replacement.lastUpdatedAt = now
        for record in snapshot.records { replacement.upsert(record) }
        self = replacement
    }

    mutating func apply(_ event: GatewayEvent, now: Int64) throws -> Bool {
        guard let cursor, event.schemaVersion == 1, event.sourceGatewayId == cursor.sourceGatewayId,
              event.authorityEpoch == probe?.authorityEpoch, event.sequence >= 0,
              UUID(uuidString: event.eventId) != nil else { throw GatewayClientError.reset }
        if event.sequence <= cursor.sequence { return false }
        guard event.sequence - 1 == cursor.sequence else { throw GatewayClientError.replay }

        switch event.change.type {
        case .upsert:
            guard let record = event.change.record, record.isValid else {
                throw GatewayClientError.invalidData
            }
            upsert(record)
        case .remove:
            guard let id = event.change.id, let kind = event.change.kind else {
                throw GatewayClientError.invalidData
            }
            switch kind {
            case .task: tasks.removeValue(forKey: id)
            case .attention: attention.removeValue(forKey: id)
            }
        case .commandReceipt:
            guard event.change.clientOperationKey.flatMap(UUID.init(uuidString:)) != nil, event.change.deviceId != nil, event.change.status != nil else {
                throw GatewayClientError.invalidData
            }
        case .commandApplied:
            guard event.change.clientOperationKey.flatMap(UUID.init(uuidString:)) != nil,
                  event.change.command != nil, event.change.resourceId != nil, event.change.actor != nil else {
                throw GatewayClientError.invalidData
            }
        }

        self.cursor = GatewayCursor(schemaVersion: 1, sourceGatewayId: cursor.sourceGatewayId, sequence: event.sequence)
        lastUpdatedAt = now
        return true
    }

    private mutating func upsert(_ record: GatewayRecord) {
        guard let id = record.resourceId else { return }
        switch record.kind {
        case .task:
            if (tasks[id]?.revision ?? 0) <= record.revision { tasks[id] = record }
        case .attention:
            if (attention[id]?.revision ?? 0) <= record.revision { attention[id] = record }
        }
    }
}

struct GatewayPendingAction: Codable, Identifiable, Sendable {
    let envelope: GatewayHeldEnvelope
    let title: String
    let attentionId: String?
    var botId: String?
    var status: GatewayCommandStatus = .pending
    var delivery: Delivery = .unsent
    var envelopeId: String?
    var begun: Bool?
    var attemptedEnqueue: Bool?
    var answeredBy: String?
    var authorityEpoch: Int64?
    var guidance: String?
    var resourceId: String?

    enum Delivery: String, Codable, Sendable { case unsent, live, queued, forwarding, released }

    var id: String { envelope.clientOperationKey }
    var gatewayId: String { envelope.gatewayId }
    var expiresAt: Int64 { envelope.expiresAt }
    var isCancellable: Bool { !status.isTerminal && (delivery == .unsent || delivery == .queued) && begun != true }
}

struct GatewayCache: Codable {
    var directory: [GatewayRegistration]?
    var projections: [String: GatewayProjection] = [:]
    var actions: [String: GatewayPendingAction] = [:]
}

struct GatewayCacheStore {
    let root: URL?

    init(bundleIdentifier: String) {
        root = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ).appending(path: bundleIdentifier).appending(path: "Gateways")
    }

    func load(accountId: String) -> GatewayCache {
        guard let url = file(accountId), let data = try? Data(contentsOf: url),
              let stored = try? JSONDecoder().decode(GatewayCache.self, from: data) else { return GatewayCache() }
        return stored
    }

    func save(_ cache: GatewayCache, accountId: String) throws {
        guard let root, let url = file(accountId) else { throw GatewayClientError.persistence }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try JSONEncoder().encode(cache).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func remove(accountId: String) {
        if let url = file(accountId) { try? FileManager.default.removeItem(at: url) }
    }

    private func file(_ accountId: String) -> URL? {
        root?.appending(path: Data(accountId.utf8).base64EncodedString().replacingOccurrences(of: "/", with: "_") + ".json")
    }
}
