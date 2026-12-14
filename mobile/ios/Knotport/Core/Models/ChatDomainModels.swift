import Foundation

enum ConversationKind: String, Codable, Hashable, Sendable {
    case direct
    case group
}

enum MessageAuthorKind: String, Codable, Hashable, Sendable {
    case me
    case peer
    case bot
    case system
}

enum MessageDeliveryState: String, Codable, Hashable, Sendable {
    case sending
    case sent
    case delivered
    case read
    case failed
}

enum ChatMessageKind: String, Codable, Hashable, Sendable {
    case text
    case botReply
    case voice
    case handoff
    case event
}

struct VoiceMessageAttachment: Codable, Hashable, Sendable {
    let id: String
    let durationMs: Int
    let waveformSamples: [Double]
    var transcript: String?
    var isTranscribing: Bool = false
    let localFileURL: URL?

    var formattedDuration: String {
        let totalSeconds = max(1, Int((Double(durationMs) / 1000.0).rounded()))
        let mins = totalSeconds / 60
        let secs = totalSeconds % 60
        return String(format: "%d:%02d", mins, secs)
    }
}

struct HandoffCardPayload: Codable, Hashable, Sendable {
    let handoffId: String
    let senderName: String
    let senderSeed: String
    let senderKind: KnotportAvatarEntityKind
    let receiverBotName: String
    let receiverBotSeed: String
    let subject: String
    let brief: String
    let workingSeconds: Int
    let sanitizedToolStep: String
    let isCompleted: Bool
}

struct GroupThreadSummary: Identifiable, Codable, Hashable, Sendable {
    let id: String
    var title: String
    let createdAt: Date
    var messageCount: Int
    var unreadCount: Int
}

struct ChatMentionTarget: Identifiable, Hashable, Sendable {
    let id: String
    let displayName: String
    let kind: KnotportAvatarEntityKind
    let seed: String
    let ownerName: String?
    let botId: String?
    let accountId: String?
    let requiresFirstTimePermission: Bool

    var formattedTitle: String {
        if kind == .bot, let ownerName, !ownerName.isEmpty {
            return "\(displayName) · \(ownerName)"
        }
        return displayName
    }
}

struct ChatMessage: Identifiable, Codable, Hashable, Sendable {
    let id: String
    var clientMessageId: String?
    let conversationId: String
    var threadId: String?
    var conversationSequence: Int64?
    let authorKind: MessageAuthorKind
    let authorAccountId: String
    let authorName: String
    let authorSeed: String
    var botOwnerName: String?
    let kind: ChatMessageKind
    var text: String
    let createdAt: Date
    var deliveryState: MessageDeliveryState
    var replyToMessageId: String?
    var replyToPreviewText: String?
    var replyToAuthorName: String?
    var isPinned: Bool = false
    var voiceAttachment: VoiceMessageAttachment?
    var handoff: HandoffCardPayload?

    var senderHeaderLabel: String {
        if authorKind == .bot, let botOwnerName, !botOwnerName.isEmpty {
            return "\(authorName) · \(botOwnerName)"
        }
        return authorName
    }
}

struct ConversationSummary: Identifiable, Hashable, Sendable {
    let id: String
    let kind: ConversationKind
    let title: String
    let peerAccountId: String?
    let avatarSeed: String
    let mosaicMembers: [KnotportAvatarDescriptor]
    var lastMessagePreview: String
    var lastActivityAt: Date
    var unreadCount: Int
    var isPinned: Bool
    var isMuted: Bool
    var isPrivateP2P: Bool
    var isNewlyConnectedEmptyDM: Bool
    var membersCount: Int
    var botMentionTargets: [ChatMentionTarget]
    var personMentionTargets: [ChatMentionTarget]
    var threads: [GroupThreadSummary]
    var activeThreadId: String?
    var lastReadSequence: Int64
}

// MARK: - Bots & Decisions

enum BotStatus: String, Codable, Hashable, Sendable {
    case inProgress = "In progress"
    case needsYou = "Needs you"
    case waiting = "Waiting"
}

struct BotDecisionOption: Identifiable, Hashable, Sendable {
    let id: String
    let label: String
    let isPrimary: Bool
}

struct BotDecisionCard: Identifiable, Hashable, Sendable {
    let id: String
    let botId: String
    let botName: String
    let botSeed: String
    let title: String
    let summary: String
    let options: [BotDecisionOption]
    var resolvedOptionLabel: String?
    let createdAt: Date
}

struct BotWorkspaceItem: Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let status: BotStatus
    let updatedLabel: String
    let detail: String
}

struct BotFileEntry: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let kindLabel: String
    let sizeLabel: String
    let modifiedLabel: String
}

struct BotSummary: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let ownerName: String
    let seed: String
    let agentKind: String
    var status: BotStatus
    var activeWorkerSummary: String
    var lastActivityLabel: String
    var hostOnline: Bool
    var items: [BotWorkspaceItem]
    var files: [BotFileEntry]
}

// MARK: - Activity Inbox

enum ActivityItemKind: String, Hashable, Sendable {
    case botDecision
    case contactRequest
    case groupInvite
    case mention
    case workerRun
}

struct ActivityInboxItem: Identifiable, Hashable, Sendable {
    let id: String
    let kind: ActivityItemKind
    let title: String
    let subtitle: String
    let actorName: String
    let actorSeed: String
    let actorKind: KnotportAvatarEntityKind
    let timestampLabel: String
    var isResolved: Bool = false
    var decisionId: String? = nil
    var conversationId: String? = nil
}

// MARK: - My Card Privacy Boundary

struct ProfileCardTopic: Identifiable, Hashable, Sendable {
    let id: String
    let label: String
    let value: String
}

/// Guarantees My Card only renders clean 2–6 word topic labels and never leaks
/// private `.md` filenames, local paths, or raw memory notes.
enum ProfilePrivacySanitizer {
    static let allowedTopicLabels: [String] = [
        "Now",
        "Working on",
        "Interests",
        "Can help",
    ]

    static func sanitizeTopics(_ rawTopics: [ProfileCardTopic]) -> [ProfileCardTopic] {
        rawTopics.compactMap { topic in
            let label = topic.label.trimmingCharacters(in: .whitespacesAndNewlines)
            let value = topic.value.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !label.isEmpty, !value.isEmpty else { return nil }
            guard !containsPrivateArtifact(label), !containsPrivateArtifact(value) else { return nil }
            let wordCount = label.split(whereSeparator: \.isWhitespace).count
            guard wordCount >= 1 && wordCount <= 6 else { return nil }
            return ProfileCardTopic(id: topic.id, label: label, value: value)
        }
    }

    static func containsPrivateArtifact(_ text: String) -> Bool {
        let lowered = text.lowercased()
        let forbiddenTokens = [
            ".md",
            "memory/",
            "/users/",
            "/home/",
            "file://",
            "~/.knotport",
            "soul.md",
            "journal.md",
            "notes.md",
        ]
        return forbiddenTokens.contains { lowered.contains($0) }
    }
}
