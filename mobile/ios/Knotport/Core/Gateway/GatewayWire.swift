import Foundation

enum GatewayClock {
    static let maximumHold: Int64 = 86_400_000
    static let alertFreshness: Int64 = 900_000

    static var now: Int64 { Int64(Date.now.timeIntervalSince1970 * 1_000) }
    static func date(_ milliseconds: Int64) -> Date {
        Date(timeIntervalSince1970: Double(milliseconds) / 1_000)
    }
}

struct GatewayRegistration: Codable, Identifiable, Equatable, Sendable {
    let gatewayId: String
    let publicKey: String
    let displayLabel: String
    let reachable: Bool
    let routeId: String?
    let lastSeenAt: Int64?
    let leaseUntil: Int64?
    var installationKind: String?
    var reachableTransports: [String]?

    var id: String { gatewayId }
}

struct GatewayProbe: Codable, Equatable, Sendable {
    let schemaVersion: Int
    let gatewayId: String
    let displayName: String
    let gatewayKind: String?
    let forwardingGatewayId: String?
    let authorityEpoch: Int64
    let leaseExpiresAt: Int64
    let grantId: String
    let encryptionKey: String
    let alertSigningKey: String
}

struct GatewayRead: Encodable, Sendable { let schemaVersion = 1 }

struct GatewayCursor: Codable, Equatable, Sendable {
    let schemaVersion: Int
    let sourceGatewayId: String
    let sequence: Int64
}

struct GatewayEventsRequest: Encodable, Sendable {
    let schemaVersion = 1
    let after: GatewayCursor
}

struct GatewaySnapshot: Codable, Sendable {
    let cursor: GatewayCursor
    let authorityEpoch: Int64
    let records: [GatewayRecord]
}

struct GatewayRecord: Codable, Sendable {
    let kind: Kind
    let revision: Int64
    let task: GatewayTask?
    let attentionEventId: String?
    let attention: GatewayAttention?

    enum Kind: String, Codable, Sendable { case task, attention }

    var resourceId: String? {
        switch kind {
        case .task: task?.id
        case .attention: attention?.id
        }
    }

    var isValid: Bool {
        guard revision > 0, let resourceId, !resourceId.isEmpty else { return false }
        switch kind {
        case .task: return attention == nil
        case .attention: return task == nil && attentionEventId.flatMap(UUID.init(uuidString:)) != nil
        }
    }
}

struct GatewayTask: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let status: Status
    let createdAt: Int64
    let completedAt: Int64?
    let botId: String?

    enum Status: String, Codable, Sendable {
        case pending, ready, running, blocked, completed, failed, cancelled
    }
}

struct GatewayAttention: Codable, Identifiable, Sendable {
    let id: String
    let taskId: String?
    let summary: String
    let occurredAt: Int64
    let kind: Kind
    let decisionType: String?
    let status: String?
    let sourceRevision: String?
    let choices: [Choice]?
    let questions: [Question]?
    let recordedResolution: GatewayResolution?
    let outcome: String?
    let expiresAt: Int64?

    enum Kind: String, Codable, Sendable { case decision, information }

    struct Choice: Codable, Identifiable, Sendable {
        let id: String
        let label: String
    }

    struct Question: Codable, Identifiable, Sendable {
        let id: String
        let summary: String
        let choices: [Choice]
        let multiSelect: Bool
        let freeText: Bool
    }

    var isOpen: Bool { kind == .decision && status == "open" && (expiresAt ?? .max) > GatewayClock.now }
}

struct GatewayActor: Codable, Sendable {
    let accountId: String
    let deviceId: String
    let deviceLabel: String?
}

struct GatewayResolution: Codable, Sendable {
    let actor: GatewayActor?
    let answer: GatewayAnswer
}

struct GatewayAnswer: Codable, Sendable {
    let kind: Kind
    var text: String?
    var choiceId: String?
    var reason: String?
    var answers: [QuestionAnswer]?

    enum Kind: String, Codable, Sendable { case text, choice, questions }

    struct QuestionAnswer: Codable, Sendable {
        let questionId: String
        let values: [String]
        let other: String?
    }
}

struct GatewayEvent: Decodable, Sendable {
    let schemaVersion: Int
    let sourceGatewayId: String
    let sequence: Int64
    let eventId: String
    let authorityEpoch: Int64
    let change: GatewayChange
}

struct GatewayChange: Decodable, Sendable {
    let type: Kind
    let record: GatewayRecord?
    let kind: GatewayRecord.Kind?
    let id: String?
    let clientOperationKey: String?
    let deviceId: String?
    let status: GatewayCommandStatus?
    let appliedEventId: String?
    let resourceId: String?
    let actor: GatewayActor?

    enum Kind: String, Decodable, Sendable { case upsert, remove, commandReceipt, commandApplied }
}

struct GatewayFrame: Decodable, Sendable {
    let type: Kind
    let event: GatewayEvent?
    let probe: GatewayProbe?
    let cursor: GatewayCursor?

    enum Kind: String, Decodable, Sendable { case event, lease, reset, end }
}

struct GatewayCommand: Codable, Sendable {
    var schemaVersion = 1
    let clientOperationKey: String
    let targetGatewayId: String
    let authorityEpoch: Int64
    let expiresAt: Int64
    let type: Kind
    var botId: String?
    var instruction: String?
    var attentionId: String?
    var expectedRevision: Int64?
    var answer: GatewayAnswer?
    var text: String?
    var conversationId: String?
    var pendingOperationKey: String?

    enum Kind: String, Codable, Sendable { case startTask, answerDecision, messageBot, cancelPendingCommand }
}

enum GatewayCommandStatus: String, Codable, Sendable {
    case pending, accepted, applied, cancelled, conflict, expired, refused, outcomeUnknown

    var isTerminal: Bool { self != .pending && self != .accepted }
}

struct GatewayReceipt: Decodable, Sendable {
    let schemaVersion: Int
    let clientOperationKey: String
    let targetGatewayId: String
    let authorityEpoch: Int64
    let expiresAt: Int64
    let actor: GatewayActor
    let status: GatewayCommandStatus
    let resourceId: String?
    let resolution: GatewayResolution?
}

struct GatewaySubmission: Encodable, Sendable {
    let schemaVersion = 1
    let delivery: Delivery
    var command: GatewayCommand?
    var envelope: GatewayHeldEnvelope?

    enum Delivery: String, Encodable, Sendable { case live, held }
}

struct GatewayHeldEnvelope: Codable, Sendable {
    var schemaVersion = 1
    let gatewayId: String
    let deviceId: String
    let grantId: String
    let clientOperationKey: String
    let submittedAt: Int64
    let expiresAt: Int64
    let dedupId: String
    var ciphertext: String
}

struct GatewayQueueReceipt: Decodable, Sendable {
    let envelopeId: String
    let expiresAt: Int64
    let held: Bool
    let begun: Bool?
    let disposition: Disposition?

    enum Disposition: String, Decodable, Sendable {
        case acknowledged, completed, refused, expired, revoked, cancelled
    }
}
