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
    var localOnly: Bool?
    var installationKind: String?
    var reachableTransports: [String]?

    var id: String { gatewayId }

    var activeRoute: String? {
        reachable && (leaseUntil ?? 0) > GatewayClock.now ? routeId : nil
    }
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
    var directEndpoints: [String]?
    var linkEndpoint: String?
    var cloudGateway: Cloud?
    var formerGateways: [Former]?

    struct Cloud: Codable, Equatable, Sendable {
        let gatewayId: String
        let label: String
        let connected: Bool?
    }

    struct Former: Codable, Equatable, Identifiable, Sendable {
        enum State: String, Codable, Sendable { case asking, kept, removed }
        let gatewayId: String
        let label: String?
        let state: State
        var id: String { gatewayId }
    }

    var isSupported: Bool {
        schemaVersion == 1 && authorityEpoch > 0 && leaseExpiresAt > GatewayClock.now &&
        UUID(uuidString: gatewayId)?.uuidString.lowercased() == gatewayId && UUID(uuidString: grantId) != nil &&
        (1...160).contains(displayName.utf16.count) &&
        Data(base64Encoded: alertSigningKey)?.count == 32 &&
        Data(base64Encoded: encryptionKey)?.count == 32 &&
        (gatewayKind == nil || gatewayKind == "mac" || gatewayKind == "cloud")
    }
}

// A report describes a route for display only. It cannot authorize a transport or command.
struct GatewayRouteReport: Decodable, Sendable {
    let hostId: String
    let hostLabel: String
    let route: GatewayProbe.Cloud?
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
    var conversationId: String?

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

    var target: Target?

    struct Target: Codable, Sendable {
        enum Kind: String, Codable, Sendable { case worker, structured, botItem, gate, mail, chat }
        let kind: Kind
        let dispatchId: String?
        let promptId: String?
        let sessionId: String?
        let itemId: String?
        let botId: String?
        let itemUid: String?
        let questionId: String?
        let questionLine: Int?
        let gateId: String?
        let messageId: String?
    }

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

    var alertDeadline: Int64? {
        guard isOpen || (kind == .information && (outcome == "completed" || outcome == "failed")),
              occurredAt >= 0, occurredAt <= 9_007_199_254_740_991 else { return nil }
        return min(occurredAt + GatewayClock.alertFreshness, expiresAt ?? .max)
    }

    var isOpen: Bool { kind == .decision && target != nil && status == "open" && (expiresAt ?? .max) > GatewayClock.now }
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

    func isValid(for item: GatewayAttention) -> Bool {
        guard item.isOpen else { return false }
        if let questions = item.questions, !questions.isEmpty {
            guard kind == .questions, let answers, answers.count == questions.count else { return false }
            return zip(questions, answers).allSatisfy { question, answer in
                question.id == answer.questionId &&
                answer.values.count <= (question.multiSelect ? 32 : 1) &&
                Set(answer.values).count == answer.values.count &&
                answer.values.allSatisfy { value in
                    value.utf16.count <= 1_024 && question.choices.contains { $0.id == value }
                } &&
                (answer.other == nil || (question.freeText && (answer.other?.utf16.count ?? 0) <= 16_000)) &&
                (!answer.values.isEmpty || answer.other?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false)
            }
        }
        if let choices = item.choices, !choices.isEmpty {
            return kind == .choice && choices.contains { $0.id == choiceId } && (reason?.utf16.count ?? 0) <= 16_000
        }
        return kind == .text && text?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false &&
            (text?.utf16.count ?? 0) <= 16_000
    }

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

    let command: GatewayCommand.Kind?

    enum Kind: String, Decodable, Sendable { case upsert, remove, commandReceipt, commandApplied }
}

struct GatewayFrame: Decodable, Sendable {
    let type: Kind
    let event: GatewayEvent?
    let probe: GatewayProbe?
    let cursor: GatewayCursor?

    let reason: String?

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
    var botTurnEpoch: String?
    var steerIntoTurnItemId: String?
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
    let eventId: String?
    let currentRevision: Int64?
    let guidance: String?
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

struct GatewayThreadQuery: Encodable, Sendable {
    let schemaVersion = 1
    let botId: String
    var before: GatewayThreadPage.Cursor?
    let limit = 30
}

struct GatewayThreadPage: Decodable, Sendable {
    struct Cursor: Codable, Sendable {
        let at: Int64
        let id: String
    }
    struct Item: Decodable, Identifiable, Sendable {
        let id: String
        let title: String
        let status: GatewayTask.Status
        let botId: String?
        let conversationId: String?
        let activityAt: Int64
        let preview: String?
    }
    let items: [Item]
    let next: Cursor?
}

struct GatewayThreadRequest: Encodable, Sendable {
    let schemaVersion = 1
    let conversationId: String
    let limit = 80
}

struct GatewayThread: Decodable, Sendable {
    struct Message: Decodable, Identifiable, Sendable {
        enum Role: String, Decodable, Sendable { case user, assistant }
        let id: String
        let role: Role
        let text: String
        let at: Int64
        let cut: Bool?
    }
    let conversationId: String
    let botTurnEpoch: String?
    let steerIntoTurnItemId: String?
    let running: Bool
    let messages: [Message]

    func attachActiveTurn(to command: inout GatewayCommand) {
        guard running, command.type == .messageBot, command.conversationId == conversationId,
              let botTurnEpoch, (1...512).contains(botTurnEpoch.utf16.count),
              let steerIntoTurnItemId, (1...8_192).contains(steerIntoTurnItemId.utf16.count) else { return }
        command.botTurnEpoch = botTurnEpoch
        command.steerIntoTurnItemId = steerIntoTurnItemId
    }
}

struct GatewaySettleRequest: Encodable, Sendable {
    enum Choice: String, Encodable, Sendable { case keep, remove }
    let schemaVersion = 1
    let gatewayId: String
    let choice: Choice
}

struct GatewayForwardRequest: Encodable, Sendable {
    let schemaVersion = 1
    let envelope: GatewayHeldEnvelope
}

struct GatewayForwardReceipt: Decodable, Sendable {
    enum Status: String, Decodable, Sendable { case pending, reconcile }
    let status: Status
    let targetGatewayId: String
    let clientOperationKey: String
    let expiresAt: Int64
}
