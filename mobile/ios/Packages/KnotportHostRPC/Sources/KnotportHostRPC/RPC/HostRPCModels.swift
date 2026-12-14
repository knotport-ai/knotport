import Foundation

/// Provider usage and rate-limit snapshot reported by the paired Mac host.
public struct ProviderUsageSummary: Codable, Equatable, Identifiable, Sendable {
    public var id: String { "\(provider):\(accountLabel ?? "default")" }
    public let provider: String
    public let accountLabel: String?
    public let utilizationPercent: Double?
    public let resetAt: Date?
    public let isActive: Bool
    public let isRateLimited: Bool

    public init(
        provider: String,
        accountLabel: String? = nil,
        utilizationPercent: Double? = nil,
        resetAt: Date? = nil,
        isActive: Bool = false,
        isRateLimited: Bool = false
    ) {
        self.provider = provider
        self.accountLabel = accountLabel
        self.utilizationPercent = utilizationPercent
        self.resetAt = resetAt
        self.isActive = isActive
        self.isRateLimited = isRateLimited
    }
}

/// Auto-failover configuration and state across AI providers on the paired Mac.
public struct AutoFailoverState: Codable, Equatable, Sendable {
    public let enabled: Bool
    public let activeProvider: String?
    public let fallbackProviders: [String]
    public let lastFailoverAt: Date?
    public let lastFailoverReason: String?

    public init(
        enabled: Bool,
        activeProvider: String? = nil,
        fallbackProviders: [String] = [],
        lastFailoverAt: Date? = nil,
        lastFailoverReason: String? = nil
    ) {
        self.enabled = enabled
        self.activeProvider = activeProvider
        self.fallbackProviders = fallbackProviders
        self.lastFailoverAt = lastFailoverAt
        self.lastFailoverReason = lastFailoverReason
    }
}

/// Combined host status, paired Mac identity, and provider/failover snapshot.
public struct HostSnapshot: Codable, Equatable, Sendable {
    public let hostId: String
    public let machineName: String
    public let platform: String?
    public let appVersion: String?
    public let protocolVersion: Int?
    public let capabilities: [String]
    public let providers: [ProviderUsageSummary]
    public let autoFailover: AutoFailoverState?
    public let connectionPath: HostConnectionPath

    public init(
        hostId: String,
        machineName: String,
        platform: String? = nil,
        appVersion: String? = nil,
        protocolVersion: Int? = nil,
        capabilities: [String] = [],
        providers: [ProviderUsageSummary] = [],
        autoFailover: AutoFailoverState? = nil,
        connectionPath: HostConnectionPath
    ) {
        self.hostId = hostId
        self.machineName = machineName
        self.platform = platform
        self.appVersion = appVersion
        self.protocolVersion = protocolVersion
        self.capabilities = capabilities
        self.providers = providers
        self.autoFailover = autoFailover
        self.connectionPath = connectionPath
    }
}

/// High-level bot activity status for list rows and badges.
public enum BotStatus: String, Codable, Equatable, Sendable {
    case idle
    case working
    case needsYou = "needs_you"
    case paused
    case offline

    public init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self))?.lowercased() ?? "idle"
        switch raw {
        case "working", "running", "active": self = .working
        case "needs_you", "needsyou", "attention", "waiting_owner": self = .needsYou
        case "paused": self = .paused
        case "offline": self = .offline
        default: self = .idle
        }
    }
}

/// Summary card for a Knotport Bot hosted on the paired Mac.
public struct BotSummary: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let handle: String?
    public let role: String?
    public let avatarURL: String?
    public let status: BotStatus
    public let unreadCount: Int
    public let needsYouCount: Int
    public let folderWorkspaceId: String?
    public let lastActivityAt: Date?

    public init(
        id: String,
        name: String,
        handle: String? = nil,
        role: String? = nil,
        avatarURL: String? = nil,
        status: BotStatus = .idle,
        unreadCount: Int = 0,
        needsYouCount: Int = 0,
        folderWorkspaceId: String? = nil,
        lastActivityAt: Date? = nil
    ) {
        self.id = id
        self.name = name
        self.handle = handle
        self.role = role
        self.avatarURL = avatarURL
        self.status = status
        self.unreadCount = unreadCount
        self.needsYouCount = needsYouCount
        self.folderWorkspaceId = folderWorkspaceId
        self.lastActivityAt = lastActivityAt
    }
}

/// File or image attachment sent with or received on a Bot chat message.
public struct BotAttachment: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let fileName: String
    public let mimeType: String
    public let byteSize: Int?
    public let remotePath: String?
    public let dataBase64: String?

    public init(
        id: String = UUID().uuidString,
        fileName: String,
        mimeType: String,
        byteSize: Int? = nil,
        remotePath: String? = nil,
        dataBase64: String? = nil
    ) {
        self.id = id
        self.fileName = fileName
        self.mimeType = mimeType
        self.byteSize = byteSize
        self.remotePath = remotePath
        self.dataBase64 = dataBase64
    }
}

/// Sender role for a message in a Bot chat transcript.
public enum BotMessageSender: String, Codable, Equatable, Sendable {
    case owner
    case bot
    case worker
    case system

    public init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self))?.lowercased() ?? "bot"
        switch raw {
        case "owner", "user", "human": self = .owner
        case "worker", "agent": self = .worker
        case "system": self = .system
        default: self = .bot
        }
    }
}

/// A single chat message in a Bot conversation.
public struct BotChatMessage: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let botId: String
    public let chatId: String?
    public let sender: BotMessageSender
    public let text: String
    public let createdAt: Date
    public let attachments: [BotAttachment]

    public init(
        id: String,
        botId: String,
        chatId: String? = nil,
        sender: BotMessageSender,
        text: String,
        createdAt: Date,
        attachments: [BotAttachment] = []
    ) {
        self.id = id
        self.botId = botId
        self.chatId = chatId
        self.sender = sender
        self.text = text
        self.createdAt = createdAt
        self.attachments = attachments
    }
}

/// Paginated Bot chat history page.
public struct BotChatHistoryPage: Codable, Equatable, Sendable {
    public let botId: String
    public let messages: [BotChatMessage]
    public let nextCursor: String?
    public let hasMore: Bool

    public init(
        botId: String,
        messages: [BotChatMessage],
        nextCursor: String? = nil,
        hasMore: Bool = false
    ) {
        self.botId = botId
        self.messages = messages
        self.nextCursor = nextCursor
        self.hasMore = hasMore
    }
}

/// Delivery state for an outbound bot message or item decision command.
public enum BotCommandDeliveryStatus: String, Codable, Equatable, Sendable {
    case sent
    case queuedOffline
    case deliveryAmbiguous
}

/// Receipt returned by `sendBotMessage`.
public struct BotMessageReceipt: Codable, Equatable, Sendable {
    public let requestId: String
    public let messageId: String?
    public let status: BotCommandDeliveryStatus

    public init(
        requestId: String,
        messageId: String? = nil,
        status: BotCommandDeliveryStatus
    ) {
        self.requestId = requestId
        self.messageId = messageId
        self.status = status
    }
}

/// Lifecycle status of a Bot work item.
public enum BotItemStatus: String, Codable, Equatable, Sendable {
    case open
    case needsYou = "needs_you"
    case working
    case waiting
    case done
    case cancelled
    case snoozed

    public init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self))?.lowercased() ?? "open"
        switch raw {
        case "needs_you", "needsyou", "needs_owner", "ask": self = .needsYou
        case "working", "in_progress": self = .working
        case "waiting": self = .waiting
        case "done", "closed", "completed": self = .done
        case "cancelled", "canceled": self = .cancelled
        case "snoozed": self = .snoozed
        default: self = .open
        }
    }
}

/// One quick-reply button choice on a `Needs you` item prompt.
public struct BotItemQuickReplyOption: Codable, Equatable, Identifiable, Sendable {
    public var id: Int { index }
    public let index: Int
    public let label: String
    public let detail: String?
    public let style: String?

    public init(index: Int, label: String, detail: String? = nil, style: String? = nil) {
        self.index = index
        self.label = label
        self.detail = detail
        self.style = style
    }
}

/// A Bot work item, including `Needs you` decision prompts and quick-reply choices.
public struct BotItemSummary: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let botId: String
    public let title: String
    public let summary: String?
    public let status: BotItemStatus
    public let questionId: String?
    public let questionPrompt: String?
    public let quickReplyOptions: [BotItemQuickReplyOption]
    public let updatedAt: Date?
    public let unread: Bool

    public init(
        id: String,
        botId: String,
        title: String,
        summary: String? = nil,
        status: BotItemStatus,
        questionId: String? = nil,
        questionPrompt: String? = nil,
        quickReplyOptions: [BotItemQuickReplyOption] = [],
        updatedAt: Date? = nil,
        unread: Bool = false
    ) {
        self.id = id
        self.botId = botId
        self.title = title
        self.summary = summary
        self.status = status
        self.questionId = questionId
        self.questionPrompt = questionPrompt
        self.quickReplyOptions = quickReplyOptions
        self.updatedAt = updatedAt
        self.unread = unread
    }

    public var needsOwnerDecision: Bool {
        status == .needsYou || !quickReplyOptions.isEmpty
    }
}

/// Open and closed items returned by `listBotItems`.
public struct BotItemListPage: Codable, Equatable, Sendable {
    public let botId: String
    public let openItems: [BotItemSummary]
    public let closedItems: [BotItemSummary]
    public let closedCursor: String?

    public init(
        botId: String,
        openItems: [BotItemSummary],
        closedItems: [BotItemSummary] = [],
        closedCursor: String? = nil
    ) {
        self.botId = botId
        self.openItems = openItems
        self.closedItems = closedItems
        self.closedCursor = closedCursor
    }
}

/// Receipt returned by `submitItemDecision`.
public struct ItemDecisionReceipt: Codable, Equatable, Sendable {
    public let requestId: String
    public let itemId: String
    public let eventId: String?
    public let status: BotCommandDeliveryStatus

    public init(
        requestId: String,
        itemId: String,
        eventId: String? = nil,
        status: BotCommandDeliveryStatus
    ) {
        self.requestId = requestId
        self.itemId = itemId
        self.eventId = eventId
        self.status = status
    }
}

/// Lifecycle state for an active orchestrated worker agent.
public enum ActiveWorkerState: String, Codable, Equatable, Sendable {
    case working
    case needsYou = "needs_you"
    case completed
    case failed
    case stopped
    case unknown

    public init(from decoder: Decoder) throws {
        let raw = (try? decoder.singleValueContainer().decode(String.self))?.lowercased() ?? "unknown"
        switch raw {
        case "working", "running": self = .working
        case "needs_you", "needsyou", "waiting": self = .needsYou
        case "completed", "done", "succeeded": self = .completed
        case "failed", "error": self = .failed
        case "stopped", "cancelled": self = .stopped
        default: self = .unknown
        }
    }
}

/// Active worker entry displayed in Live Activity and the iOS Activity tab.
public struct ActiveWorkerSummary: Codable, Equatable, Identifiable, Sendable {
    public let id: String
    public let botId: String?
    public let title: String
    public let agent: String?
    public let state: ActiveWorkerState
    public let hostLabel: String?
    public let startedAt: Date?
    public let updatedAt: Date?
    public let summary: String?

    public init(
        id: String,
        botId: String? = nil,
        title: String,
        agent: String? = nil,
        state: ActiveWorkerState,
        hostLabel: String? = nil,
        startedAt: Date? = nil,
        updatedAt: Date? = nil,
        summary: String? = nil
    ) {
        self.id = id
        self.botId = botId
        self.title = title
        self.agent = agent
        self.state = state
        self.hostLabel = hostLabel
        self.startedAt = startedAt
        self.updatedAt = updatedAt
        self.summary = summary
    }
}

/// Directory or file entry returned for the Bot `Files` tab.
public struct BotFileEntry: Codable, Equatable, Identifiable, Sendable {
    public var id: String { path }
    public let name: String
    public let path: String
    public let isDirectory: Bool
    public let byteSize: Int64?
    public let modifiedAt: Date?

    public init(
        name: String,
        path: String,
        isDirectory: Bool,
        byteSize: Int64? = nil,
        modifiedAt: Date? = nil
    ) {
        self.name = name
        self.path = path
        self.isDirectory = isDirectory
        self.byteSize = byteSize
        self.modifiedAt = modifiedAt
    }
}

/// Typed streaming event pushed from the paired Mac host.
public enum HostRPCEvent: Equatable, Sendable {
    case botActivity(botId: String, summary: String?)
    case itemUpdated(botId: String?, itemId: String)
    case workerUpdated(ActiveWorkerSummary)
    case chatMessage(BotChatMessage)
    case raw(type: String, payload: Data)
}
