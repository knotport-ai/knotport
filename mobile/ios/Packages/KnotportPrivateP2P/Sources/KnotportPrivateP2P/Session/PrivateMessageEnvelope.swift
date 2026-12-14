import Foundation

/// X3DH session initiation header attached to the first encrypted envelope of a session.
/// Wire-identical to Knotport Desktop's `P2pX3dhInitHeader`.
public struct X3DHInitHeader: Codable, Sendable, Equatable {
    public let senderIdentityEd25519Pub: String
    public let senderIdentityX25519Pub: String
    public let ephemeralX25519Pub: String
    public let signedPreKeyId: Int32
    public let oneTimePreKeyId: String?

    public init(
        senderIdentityEd25519Pub: String,
        senderIdentityX25519Pub: String,
        ephemeralX25519Pub: String,
        signedPreKeyId: Int32,
        oneTimePreKeyId: String? = nil
    ) {
        self.senderIdentityEd25519Pub = senderIdentityEd25519Pub
        self.senderIdentityX25519Pub = senderIdentityX25519Pub
        self.ephemeralX25519Pub = ephemeralX25519Pub
        self.signedPreKeyId = signedPreKeyId
        self.oneTimePreKeyId = oneTimePreKeyId
    }
}

/// Double Ratchet per-message header bound into AEAD associated data.
/// Wire-identical to Knotport Desktop's `RatchetHeader`.
public struct RatchetHeader: Codable, Sendable, Equatable {
    public let dhPub: String
    public let pn: Int
    public let n: Int

    public init(dhPub: String, pn: Int, n: Int) {
        self.dhPub = dhPub
        self.pn = pn
        self.n = n
    }
}

/// Version 1 encrypted envelope transmitted as opaque payload bytes over `knotport-relay`.
/// Wire-identical to Knotport Desktop's `P2pEncryptedEnvelope`.
public struct PrivateMessageEnvelope: Codable, Sendable, Equatable {
    public static let protocolVersion: Int = 1

    public let v: Int
    public let envelopeId: String
    public let senderEndpointId: EndpointID
    public let recipientEndpointId: EndpointID
    public let sentAt: String
    public let x3dhInit: X3DHInitHeader?
    public let ratchetHeader: RatchetHeader
    public let nonceBase64: String
    public let ciphertextBase64: String

    public init(
        v: Int = protocolVersion,
        envelopeId: String,
        senderEndpointId: EndpointID,
        recipientEndpointId: EndpointID,
        sentAt: String,
        x3dhInit: X3DHInitHeader? = nil,
        ratchetHeader: RatchetHeader,
        nonceBase64: String,
        ciphertextBase64: String
    ) {
        self.v = v
        self.envelopeId = envelopeId
        self.senderEndpointId = senderEndpointId
        self.recipientEndpointId = recipientEndpointId
        self.sentAt = sentAt
        self.x3dhInit = x3dhInit
        self.ratchetHeader = ratchetHeader
        self.nonceBase64 = nonceBase64
        self.ciphertextBase64 = ciphertextBase64
    }

    /// Canonical envelope AAD binding sender and recipient endpoints:
    /// `knotport-p2p-env/v1:<senderEndpointId>-><recipientEndpointId>`.
    public static func associatedData(
        sender: EndpointID,
        recipient: EndpointID
    ) -> Data {
        Data("knotport-p2p-env/v\(protocolVersion):\(sender.canonical)->\(recipient.canonical)".utf8)
    }

    public func encodeJSON() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        return try encoder.encode(self)
    }

    public static func decodeJSON(_ data: Data) throws -> PrivateMessageEnvelope {
        try JSONDecoder().decode(PrivateMessageEnvelope.self, from: data)
    }
}

// MARK: - Typed Inner Payloads (Encrypted Inside Ciphertext)

public struct PrivateMessageMention: Codable, Sendable, Equatable {
    public enum Kind: String, Codable, Sendable, Equatable {
        case bot
        case person
    }

    public let kind: Kind
    public let botId: String?
    public let accountId: String?
    public let label: String?

    public init(
        kind: Kind,
        botId: String? = nil,
        accountId: String? = nil,
        label: String? = nil
    ) {
        self.kind = kind
        self.botId = botId
        self.accountId = accountId
        self.label = label
    }
}

public struct PrivateBotAvatarDescriptor: Codable, Sendable, Equatable {
    public enum Source: String, Codable, Sendable, Equatable {
        case generated
        case uploaded
    }

    public let source: Source
    public let seed: String?
    public let uploadedAsset: String?

    public init(source: Source, seed: String? = nil, uploadedAsset: String? = nil) {
        self.source = source
        self.seed = seed
        self.uploadedAsset = uploadedAsset
    }
}

public struct PrivateBotMessageMeta: Codable, Sendable, Equatable {
    public let botId: String
    public let botName: String
    public let ownerEndpointId: EndpointID
    public let avatar: PrivateBotAvatarDescriptor?
    public let runId: String?
    public let answersMessageId: String?
    public let isError: Bool?

    public init(
        botId: String,
        botName: String,
        ownerEndpointId: EndpointID,
        avatar: PrivateBotAvatarDescriptor? = nil,
        runId: String? = nil,
        answersMessageId: String? = nil,
        isError: Bool? = nil
    ) {
        self.botId = botId
        self.botName = botName
        self.ownerEndpointId = ownerEndpointId
        self.avatar = avatar
        self.runId = runId
        self.answersMessageId = answersMessageId
        self.isError = isError
    }
}

public struct PrivateChatMessagePayload: Codable, Sendable, Equatable {
    public enum SenderKind: String, Codable, Sendable, Equatable {
        case person
        case bot
    }

    public let messageId: String
    public let body: String
    public let replyToMessageId: String?
    public let senderKind: SenderKind?
    public let mentions: [PrivateMessageMention]?
    public let botMeta: PrivateBotMessageMeta?
    public let createdAt: String

    public init(
        messageId: String,
        body: String,
        replyToMessageId: String? = nil,
        senderKind: SenderKind? = nil,
        mentions: [PrivateMessageMention]? = nil,
        botMeta: PrivateBotMessageMeta? = nil,
        createdAt: String
    ) {
        self.messageId = messageId
        self.body = body
        self.replyToMessageId = replyToMessageId
        self.senderKind = senderKind
        self.mentions = mentions
        self.botMeta = botMeta
        self.createdAt = createdAt
    }
}

public struct PrivateBotStatusPayload: Codable, Sendable, Equatable {
    public enum RunState: String, Codable, Sendable, Equatable {
        case queued
        case working
        case completed
        case failed
    }

    public let runId: String
    public let botId: String
    public let botName: String
    public let ownerEndpointId: EndpointID
    public let avatar: PrivateBotAvatarDescriptor?
    public let state: RunState
    public let stepLabel: String?
    public let startedAt: Int64
    public let updatedAt: String

    public init(
        runId: String,
        botId: String,
        botName: String,
        ownerEndpointId: EndpointID,
        avatar: PrivateBotAvatarDescriptor? = nil,
        state: RunState,
        stepLabel: String? = nil,
        startedAt: Int64,
        updatedAt: String
    ) {
        self.runId = runId
        self.botId = botId
        self.botName = botName
        self.ownerEndpointId = ownerEndpointId
        self.avatar = avatar
        self.state = state
        self.stepLabel = stepLabel
        self.startedAt = startedAt
        self.updatedAt = updatedAt
    }
}

public struct PrivateBotPermissionPayload: Codable, Sendable, Equatable {
    public enum MentionableBy: String, Codable, Sendable, Equatable {
        case owner
        case members
    }

    public let botId: String
    public let botName: String
    public let ownerEndpointId: EndpointID
    public let mentionableBy: MentionableBy
    public let avatar: PrivateBotAvatarDescriptor?
    public let updatedAt: String

    public init(
        botId: String,
        botName: String,
        ownerEndpointId: EndpointID,
        mentionableBy: MentionableBy,
        avatar: PrivateBotAvatarDescriptor? = nil,
        updatedAt: String
    ) {
        self.botId = botId
        self.botName = botName
        self.ownerEndpointId = ownerEndpointId
        self.mentionableBy = mentionableBy
        self.avatar = avatar
        self.updatedAt = updatedAt
    }
}

public struct PrivateFileManifestPayload: Codable, Sendable, Equatable {
    public let transferId: String
    public let fileName: String
    public let mimeType: String
    public let totalBytes: Int64
    public let chunkSize: Int
    public let totalChunks: Int
    public let fileSha256: String
    public let chunkHashes: [String]
    public let createdAt: String

    public init(
        transferId: String,
        fileName: String,
        mimeType: String,
        totalBytes: Int64,
        chunkSize: Int,
        totalChunks: Int,
        fileSha256: String,
        chunkHashes: [String],
        createdAt: String
    ) {
        self.transferId = transferId
        self.fileName = fileName
        self.mimeType = mimeType
        self.totalBytes = totalBytes
        self.chunkSize = chunkSize
        self.totalChunks = totalChunks
        self.fileSha256 = fileSha256
        self.chunkHashes = chunkHashes
        self.createdAt = createdAt
    }
}

public struct PrivateFileChunkPayload: Codable, Sendable, Equatable {
    public let transferId: String
    public let chunkIndex: Int
    public let chunkSha256: String
    public let dataBase64: String

    public init(transferId: String, chunkIndex: Int, chunkSha256: String, dataBase64: String) {
        self.transferId = transferId
        self.chunkIndex = chunkIndex
        self.chunkSha256 = chunkSha256
        self.dataBase64 = dataBase64
    }
}

public struct PrivateFileAckPayload: Codable, Sendable, Equatable {
    public enum Status: String, Codable, Sendable, Equatable {
        case accepted
        case chunkOK = "chunk_ok"
        case completed
        case rejected
    }

    public let transferId: String
    public let status: Status
    public let chunkIndex: Int?
    public let reason: String?

    public init(transferId: String, status: Status, chunkIndex: Int? = nil, reason: String? = nil) {
        self.transferId = transferId
        self.status = status
        self.chunkIndex = chunkIndex
        self.reason = reason
    }
}

public struct PrivateDelegationRequestPayload: Codable, Sendable, Equatable {
    public let delegationId: String
    public let subject: String
    public let details: String
    public let requestedBy: EndpointID
    public let createdAt: String

    public init(
        delegationId: String,
        subject: String,
        details: String,
        requestedBy: EndpointID,
        createdAt: String
    ) {
        self.delegationId = delegationId
        self.subject = subject
        self.details = details
        self.requestedBy = requestedBy
        self.createdAt = createdAt
    }
}

public struct PrivateDelegationResultPayload: Codable, Sendable, Equatable {
    public enum Status: String, Codable, Sendable, Equatable {
        case accepted
        case done
        case declined
        case failed
    }

    public let delegationId: String
    public let status: Status
    public let resultText: String?
    public let error: String?
    public let updatedAt: String

    public init(
        delegationId: String,
        status: Status,
        resultText: String? = nil,
        error: String? = nil,
        updatedAt: String
    ) {
        self.delegationId = delegationId
        self.status = status
        self.resultText = resultText
        self.error = error
        self.updatedAt = updatedAt
    }
}

public struct PrivateUCPNegotiationPayload: Codable, Sendable, Equatable {
    public enum Stage: String, Codable, Sendable, Equatable {
        case inquiry
        case offer
        case counter
        case accept
        case reject
    }

    public let negotiationId: String
    public let stage: Stage
    public let termsJson: String
    public let termsHash: String?
    public let createdAt: String

    public init(
        negotiationId: String,
        stage: Stage,
        termsJson: String,
        termsHash: String? = nil,
        createdAt: String
    ) {
        self.negotiationId = negotiationId
        self.stage = stage
        self.termsJson = termsJson
        self.termsHash = termsHash
        self.createdAt = createdAt
    }
}

/// Discriminated union of decrypted inner payloads matching Knotport Desktop's `P2pInnerPayload`.
public enum PrivateInnerPayload: Sendable, Equatable {
    case chatMessage(PrivateChatMessagePayload)
    case sessionState(active: Bool, updatedAt: String)
    case sessionInvite(updatedAt: String)
    case botStatus(PrivateBotStatusPayload)
    case botPermission(PrivateBotPermissionPayload)
    case fileManifest(PrivateFileManifestPayload)
    case fileChunk(PrivateFileChunkPayload)
    case fileAck(PrivateFileAckPayload)
    case delegationRequest(PrivateDelegationRequestPayload)
    case delegationResult(PrivateDelegationResultPayload)
    case ucpNegotiation(PrivateUCPNegotiationPayload)

    public func encodeJSON() throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        return try encoder.encode(self)
    }

    public static func decodeJSON(_ data: Data) throws -> PrivateInnerPayload {
        try JSONDecoder().decode(PrivateInnerPayload.self, from: data)
    }
}

extension PrivateInnerPayload: Codable {
    private enum TypeKey: String, CodingKey {
        case type
        case active
        case updatedAt
    }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: TypeKey.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "p2p.chat.message":
            self = .chatMessage(try PrivateChatMessagePayload(from: decoder))
        case "p2p.session.state":
            self = .sessionState(
                active: try container.decode(Bool.self, forKey: .active),
                updatedAt: try container.decode(String.self, forKey: .updatedAt)
            )
        case "p2p.session.invite":
            self = .sessionInvite(
                updatedAt: try container.decode(String.self, forKey: .updatedAt)
            )
        case "p2p.bot.status":
            self = .botStatus(try PrivateBotStatusPayload(from: decoder))
        case "p2p.bot.permission":
            self = .botPermission(try PrivateBotPermissionPayload(from: decoder))
        case "p2p.file.manifest":
            self = .fileManifest(try PrivateFileManifestPayload(from: decoder))
        case "p2p.file.chunk":
            self = .fileChunk(try PrivateFileChunkPayload(from: decoder))
        case "p2p.file.ack":
            self = .fileAck(try PrivateFileAckPayload(from: decoder))
        case "p2p.delegation.request":
            self = .delegationRequest(try PrivateDelegationRequestPayload(from: decoder))
        case "p2p.delegation.result":
            self = .delegationResult(try PrivateDelegationResultPayload(from: decoder))
        case "p2p.ucp.negotiation":
            self = .ucpNegotiation(try PrivateUCPNegotiationPayload(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "Unknown private inner payload type '\(type)'."
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var typeContainer = encoder.container(keyedBy: TypeKey.self)
        switch self {
        case .chatMessage(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.chat.message", forKey: .type)
        case .sessionState(let active, let updatedAt):
            try typeContainer.encode("p2p.session.state", forKey: .type)
            try typeContainer.encode(active, forKey: .active)
            try typeContainer.encode(updatedAt, forKey: .updatedAt)
        case .sessionInvite(let updatedAt):
            try typeContainer.encode("p2p.session.invite", forKey: .type)
            try typeContainer.encode(updatedAt, forKey: .updatedAt)
        case .botStatus(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.bot.status", forKey: .type)
        case .botPermission(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.bot.permission", forKey: .type)
        case .fileManifest(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.file.manifest", forKey: .type)
        case .fileChunk(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.file.chunk", forKey: .type)
        case .fileAck(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.file.ack", forKey: .type)
        case .delegationRequest(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.delegation.request", forKey: .type)
        case .delegationResult(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.delegation.result", forKey: .type)
        case .ucpNegotiation(let payload):
            try payload.encode(to: encoder)
            try typeContainer.encode("p2p.ucp.negotiation", forKey: .type)
        }
    }
}
