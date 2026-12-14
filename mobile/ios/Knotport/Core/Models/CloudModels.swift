import Foundation

// MARK: - Error Envelopes

struct CloudAPIError: Error, LocalizedError, Equatable, Sendable {
    let code: String
    let message: String
    let statusCode: Int
    let fromServer: Bool
    let retryAfterSeconds: Int?
    let bootstrapRequired: Bool

    init(
        code: String,
        message: String,
        statusCode: Int = 0,
        fromServer: Bool = false,
        retryAfterSeconds: Int? = nil,
        bootstrapRequired: Bool = false
    ) {
        self.code = code
        self.message = message
        self.statusCode = statusCode
        self.fromServer = fromServer
        self.retryAfterSeconds = retryAfterSeconds
        self.bootstrapRequired = bootstrapRequired
    }

    var errorDescription: String? {
        NetworkErrorSanitizer.sanitize(message.isEmpty ? code : message)
    }
}

// MARK: - Phase 2 Auth & Contacts (/v1/cloud/*, camelCase)

struct CloudAvatarDescriptor: Codable, Hashable, Sendable {
    let entityType: String?
    let entityId: String?
    let source: String
    let style: String
    let seed: String
    let rendererVersion: String?
    let uploadedAsset: String?
    let version: Int?
    let updatedAt: String?

    enum CodingKeys: String, CodingKey {
        case entityType, entityId, source, style, seed, rendererVersion, uploadedAsset, version, updatedAt
    }
}

struct CloudBotAvatarDescriptor: Codable, Hashable, Sendable {
    let source: String
    let style: String
    let seed: String
    let rendererVersion: String?
    let uploadedAsset: String?
    let version: Int?

    enum CodingKeys: String, CodingKey {
        case source, style, seed, version
        case rendererVersion = "renderer_version"
        case uploadedAsset = "uploaded_asset"
    }
}

struct CloudDefaultAgentProfile: Codable, Hashable, Sendable {
    let agentId: String
    let displayName: String
    let avatarUrl: String?
    let avatar: CloudAvatarDescriptor?
}

struct CloudAccount: Codable, Hashable, Identifiable, Sendable {
    let accountId: String
    let knotportId: String
    let displayName: String?
    let primaryEmail: String?
    let avatarUrl: String?
    let avatar: CloudAvatarDescriptor?
    let defaultAgent: CloudDefaultAgentProfile?
    let about: String?
    let location: String?
    let timeZone: String?
    let website: String?
    let accountNumber: String?

    var id: String { accountId }

    var resolvedName: String {
        if let displayName, !displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return displayName
        }
        return knotportId
    }
}

struct CloudSessionToken: Codable, Hashable, Sendable {
    let token: String
    let expiresAt: String
    let refreshToken: String?
    var deviceId: String?
}

struct CloudAuthResponse: Codable, Hashable, Sendable {
    let account: CloudAccount
    let session: CloudSessionToken
}

struct CloudContactSummary: Codable, Hashable, Identifiable, Sendable {
    let accountId: String
    let knotportId: String
    let displayName: String?
    let avatarUrl: String?
    let defaultAgent: CloudDefaultAgentProfile?
    let about: String?
    let location: String?
    let createdAt: String?

    var id: String { accountId }
    var resolvedName: String { displayName?.isEmpty == false ? displayName! : knotportId }
}

struct CloudContactRequestSummary: Codable, Hashable, Identifiable, Sendable {
    let requestId: String
    let fromAccountId: String
    let toAccountId: String
    let status: String
    let direction: String
    let message: String?
    let createdAt: String
    let decidedAt: String?
    let counterpart: CloudContactSummary

    var id: String { requestId }
}

struct CloudPresenceSummary: Codable, Hashable, Sendable {
    let accountId: String
    let status: String
    let updatedAt: String?
    let lastSeenAt: String?
    let desktopOnline: Bool?
    let desktopLastSeenAt: String?
}

// MARK: - Phase 3 & 4 Chat Sync Wire Types (/v2/chat/*, snake_case)

enum WireConversationKind: String, Codable, Hashable, Sendable {
    case direct
    case group
}

enum WireSpeakingMode: String, Codable, Hashable, Sendable {
    case conversation
    case whenMentioned = "when_mentioned"
    case joinIn = "join_in"
    case muted
}

enum WireMentionableBy: String, Codable, Hashable, Sendable {
    case members
    case owner
}

struct WireConversationPreferences: Codable, Hashable, Sendable {
    let conversationId: String
    let accountId: String
    let version: Int
    let pinnedAt: String?
    let markedUnreadAt: String?
    let mutedUntil: String?

    enum CodingKeys: String, CodingKey {
        case version
        case conversationId = "conversation_id"
        case accountId = "account_id"
        case pinnedAt = "pinned_at"
        case markedUnreadAt = "marked_unread_at"
        case mutedUntil = "muted_until"
    }
}

struct WireMemberSnapshot: Codable, Hashable, Identifiable, Sendable {
    let accountId: String
    let displayName: String?
    let avatarUrl: String?
    let role: String
    let membershipState: String
    let version: Int
    let lastDeliveredSequence: Int64
    let lastReadSequence: Int64
    let readOutboxSequence: Int64
    let joinedAt: String
    let leftAt: String?

    var id: String { accountId }

    enum CodingKeys: String, CodingKey {
        case role, version
        case accountId = "account_id"
        case displayName = "display_name"
        case avatarUrl = "avatar_url"
        case membershipState = "membership_state"
        case lastDeliveredSequence = "last_delivered_sequence"
        case lastReadSequence = "last_read_sequence"
        case readOutboxSequence = "read_outbox_sequence"
        case joinedAt = "joined_at"
        case leftAt = "left_at"
    }
}

struct WireBotMemberSnapshot: Codable, Hashable, Identifiable, Sendable {
    let botId: String
    let ownerAccountId: String
    let invitedByAccountId: String
    let displayName: String
    let avatarDescriptor: CloudBotAvatarDescriptor?
    let agentKind: String
    let accessScope: String
    let mentionableBy: WireMentionableBy
    let speakingMode: WireSpeakingMode
    let membershipState: String
    let version: Int
    let hostOnline: Bool
    let joinedAt: String
    let leftAt: String?

    var id: String { botId }

    enum CodingKeys: String, CodingKey {
        case version
        case botId = "bot_id"
        case ownerAccountId = "owner_account_id"
        case invitedByAccountId = "invited_by_account_id"
        case displayName = "display_name"
        case avatarDescriptor = "avatar_descriptor"
        case agentKind = "agent_kind"
        case accessScope = "access_scope"
        case mentionableBy = "mentionable_by"
        case speakingMode = "speaking_mode"
        case membershipState = "membership_state"
        case hostOnline = "host_online"
        case joinedAt = "joined_at"
        case leftAt = "left_at"
    }
}

struct WireConversationSnapshot: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let kind: WireConversationKind
    let version: Int
    let createdByAccountId: String
    let origin: String
    let groupTitle: String?
    let groupAvatarAsset: String?
    let speakingMode: WireSpeakingMode?
    let closedAt: String?
    let closedByAccountId: String?
    let latestMessageSequence: Int64
    let createdAt: String
    let updatedAt: String
    let members: [WireMemberSnapshot]
    let botMembers: [WireBotMemberSnapshot]
    let preferences: WireConversationPreferences?

    enum CodingKeys: String, CodingKey {
        case id, kind, version, origin, members, preferences
        case createdByAccountId = "created_by_account_id"
        case groupTitle = "group_title"
        case groupAvatarAsset = "group_avatar_asset"
        case speakingMode = "speaking_mode"
        case closedAt = "closed_at"
        case closedByAccountId = "closed_by_account_id"
        case latestMessageSequence = "latest_message_sequence"
        case createdAt = "created_at"
        case updatedAt = "updated_at"
        case botMembers = "bot_members"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(WireConversationKind.self, forKey: .kind)
        version = try c.decode(Int.self, forKey: .version)
        createdByAccountId = try c.decode(String.self, forKey: .createdByAccountId)
        origin = try c.decodeIfPresent(String.self, forKey: .origin) ?? "native"
        groupTitle = try c.decodeIfPresent(String.self, forKey: .groupTitle)
        groupAvatarAsset = try c.decodeIfPresent(String.self, forKey: .groupAvatarAsset)
        speakingMode = try c.decodeIfPresent(WireSpeakingMode.self, forKey: .speakingMode)
        closedAt = try c.decodeIfPresent(String.self, forKey: .closedAt)
        closedByAccountId = try c.decodeIfPresent(String.self, forKey: .closedByAccountId)
        latestMessageSequence = try c.decode(Int64.self, forKey: .latestMessageSequence)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        updatedAt = try c.decode(String.self, forKey: .updatedAt)
        members = try c.decodeIfPresent([WireMemberSnapshot].self, forKey: .members) ?? []
        botMembers = try c.decodeIfPresent([WireBotMemberSnapshot].self, forKey: .botMembers) ?? []
        preferences = try c.decodeIfPresent(WireConversationPreferences.self, forKey: .preferences)
    }
}

struct WireMention: Codable, Hashable, Sendable {
    let kind: String
    let accountId: String?
    let botId: String?
    let label: String?

    enum CodingKeys: String, CodingKey {
        case kind, label
        case accountId = "account_id"
        case botId = "bot_id"
    }
}

struct WireMessageSnapshot: Codable, Hashable, Identifiable, Sendable {
    let id: String
    let clientMessageId: String?
    let conversationId: String
    let conversationSequence: Int64
    let senderAccountId: String
    let senderKind: String
    let senderBotId: String?
    let kind: String
    let body: String
    let bodyFormat: String
    let replyToMessageId: String?
    let mentions: [WireMention]
    let version: Int
    let createdAt: String
    let editedAt: String?
    let deletedAt: String?

    enum CodingKeys: String, CodingKey {
        case id, kind, body, version, mentions
        case clientMessageId = "client_message_id"
        case conversationId = "conversation_id"
        case conversationSequence = "conversation_sequence"
        case senderAccountId = "sender_account_id"
        case senderKind = "sender_kind"
        case senderBotId = "sender_bot_id"
        case bodyFormat = "body_format"
        case replyToMessageId = "reply_to_message_id"
        case createdAt = "created_at"
        case editedAt = "edited_at"
        case deletedAt = "deleted_at"
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        clientMessageId = try c.decodeIfPresent(String.self, forKey: .clientMessageId)
        conversationId = try c.decode(String.self, forKey: .conversationId)
        conversationSequence = try c.decode(Int64.self, forKey: .conversationSequence)
        senderAccountId = try c.decode(String.self, forKey: .senderAccountId)
        senderKind = try c.decodeIfPresent(String.self, forKey: .senderKind) ?? "person"
        senderBotId = try c.decodeIfPresent(String.self, forKey: .senderBotId)
        kind = try c.decodeIfPresent(String.self, forKey: .kind) ?? "text"
        body = try c.decode(String.self, forKey: .body)
        bodyFormat = try c.decodeIfPresent(String.self, forKey: .bodyFormat) ?? "plain"
        replyToMessageId = try c.decodeIfPresent(String.self, forKey: .replyToMessageId)
        mentions = try c.decodeIfPresent([WireMention].self, forKey: .mentions) ?? []
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
        createdAt = try c.decode(String.self, forKey: .createdAt)
        editedAt = try c.decodeIfPresent(String.self, forKey: .editedAt)
        deletedAt = try c.decodeIfPresent(String.self, forKey: .deletedAt)
    }
}

struct WireConversationCursorSnapshot: Codable, Hashable, Sendable {
    let conversationId: String
    let accountId: String
    let lastDeliveredSequence: Int64
    let lastReadSequence: Int64

    enum CodingKeys: String, CodingKey {
        case conversationId = "conversation_id"
        case accountId = "account_id"
        case lastDeliveredSequence = "last_delivered_sequence"
        case lastReadSequence = "last_read_sequence"
    }
}

struct WireSyncEventPayload: Codable, Hashable, Sendable {
    let conversation: WireConversationSnapshot?
    let message: WireMessageSnapshot?
    let cursor: WireConversationCursorSnapshot?
    let accountId: String?

    enum CodingKeys: String, CodingKey {
        case conversation, message, cursor
        case accountId = "account_id"
    }
}

struct WireSyncEventSnapshot: Codable, Hashable, Sendable {
    let streamSeq: Int64
    let eventId: String
    let protocolVersion: Int
    let type: String
    let critical: Bool
    let conversationId: String?
    let entityId: String?
    let entityVersion: Int?
    let occurredAt: String
    let payload: WireSyncEventPayload

    enum CodingKeys: String, CodingKey {
        case type, critical, payload
        case streamSeq = "stream_seq"
        case eventId = "event_id"
        case protocolVersion = "protocol_version"
        case conversationId = "conversation_id"
        case entityId = "entity_id"
        case entityVersion = "entity_version"
        case occurredAt = "occurred_at"
    }
}

struct WireBootstrapResponse: Codable, Hashable, Sendable {
    let protocolVersion: Int
    let conversations: [WireConversationSnapshot]
    let latestMessages: [WireMessageSnapshot]
    let nextCursor: String
    let lastStreamSeq: Int64
    let serverTime: String

    enum CodingKeys: String, CodingKey {
        case conversations
        case protocolVersion = "protocol_version"
        case latestMessages = "latest_messages"
        case nextCursor = "next_cursor"
        case lastStreamSeq = "last_stream_seq"
        case serverTime = "server_time"
    }
}

struct WireSyncPullResponse: Codable, Hashable, Sendable {
    let protocolVersion: Int
    let events: [WireSyncEventSnapshot]
    let nextCursor: String
    let lastStreamSeq: Int64
    let hasMore: Bool
    let serverTime: String

    enum CodingKeys: String, CodingKey {
        case events
        case protocolVersion = "protocol_version"
        case nextCursor = "next_cursor"
        case lastStreamSeq = "last_stream_seq"
        case hasMore = "has_more"
        case serverTime = "server_time"
    }
}

struct WireMessageHistoryPage: Codable, Hashable, Sendable {
    let messages: [WireMessageSnapshot]
    let nextBeforeSequence: Int64?
    let hasMore: Bool

    enum CodingKeys: String, CodingKey {
        case messages
        case nextBeforeSequence = "next_before_sequence"
        case hasMore = "has_more"
    }
}

struct WireRealtimeTicketResponse: Codable, Hashable, Sendable {
    let ticket: String
    let deviceId: String
    let expiresAt: String

    enum CodingKeys: String, CodingKey {
        case ticket
        case deviceId = "device_id"
        case expiresAt = "expires_at"
    }
}

struct WireRegisteredBotSnapshot: Codable, Hashable, Identifiable, Sendable {
    let botId: String
    let ownerAccountId: String
    let displayName: String
    let avatarDescriptor: CloudBotAvatarDescriptor?
    let agentKind: String
    let accessScope: String
    let isDefaultAgent: Bool
    let hostOnline: Bool
    let updatedAt: String

    var id: String { botId }

    enum CodingKeys: String, CodingKey {
        case botId = "bot_id"
        case ownerAccountId = "owner_account_id"
        case displayName = "display_name"
        case avatarDescriptor = "avatar_descriptor"
        case agentKind = "agent_kind"
        case accessScope = "access_scope"
        case isDefaultAgent = "is_default_agent"
        case hostOnline = "host_online"
        case updatedAt = "updated_at"
    }
}

enum KnotportISO8601 {
    static func parse(_ raw: String?) -> Date? {
        guard let raw, !raw.isEmpty else { return nil }
        let fractional = ISO8601DateFormatter()
        fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = fractional.date(from: raw) { return date }
        return ISO8601DateFormatter().date(from: raw)
    }
}

struct CloudNativeToken: Decodable, Sendable {
    let accessToken: String
    let refreshToken: String
    let expiresIn: Int
    let deviceId: String
    let account: CloudAccount?

    enum CodingKeys: String, CodingKey {
        case accessToken = "access_token"
        case refreshToken = "refresh_token"
        case expiresIn = "expires_in"
        case deviceId = "device_id"
        case account
    }

    var expiresAt: String {
        ISO8601DateFormatter().string(from: Date.now.addingTimeInterval(Double(expiresIn)))
    }
}
