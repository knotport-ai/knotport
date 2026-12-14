import Foundation
import SwiftData

private func scopedRecordID(accountId: String, entityId: String) -> String {
    "\(accountId.count):\(accountId):\(entityId)"
}

@Model
final class CachedSyncCursorRecord {
    @Attribute(.unique) var accountId: String
    var cursor: String
    var lastStreamSequence: Int64
    var updatedAt: Date
    var chatProjection: Data?

    init(accountId: String, cursor: String, lastStreamSequence: Int64, updatedAt: Date = Date()) {
        self.accountId = accountId
        self.cursor = cursor
        self.lastStreamSequence = lastStreamSequence
        self.updatedAt = updatedAt
    }
}

@Model
final class CachedMessageRecord {
    @Attribute(.unique) var id: String
    var accountId: String
    var messageId: String
    var clientMessageId: String?
    var conversationId: String
    var threadId: String?
    var conversationSequence: Int64?
    var authorKind: String
    var authorAccountId: String
    var authorName: String
    var authorSeed: String
    var botOwnerName: String?
    var kind: String
    var text: String
    var createdAt: Date
    var deliveryState: String
    var replyToMessageId: String?
    var replyToPreviewText: String?
    var replyToAuthorName: String?
    var isPinned: Bool

    init(accountId: String, message: ChatMessage) {
        self.id = scopedRecordID(accountId: accountId, entityId: message.id)
        self.accountId = accountId
        self.messageId = message.id
        self.clientMessageId = message.clientMessageId
        self.conversationId = message.conversationId
        self.threadId = message.threadId
        self.conversationSequence = message.conversationSequence
        self.authorKind = message.authorKind.rawValue
        self.authorAccountId = message.authorAccountId
        self.authorName = message.authorName
        self.authorSeed = message.authorSeed
        self.botOwnerName = message.botOwnerName
        self.kind = message.kind.rawValue
        self.text = message.text
        self.createdAt = message.createdAt
        self.deliveryState = message.deliveryState.rawValue
        self.replyToMessageId = message.replyToMessageId
        self.replyToPreviewText = message.replyToPreviewText
        self.replyToAuthorName = message.replyToAuthorName
        self.isPinned = message.isPinned
    }

    func update(from message: ChatMessage) {
        clientMessageId = message.clientMessageId
        threadId = message.threadId
        conversationSequence = message.conversationSequence
        authorKind = message.authorKind.rawValue
        authorName = message.authorName
        botOwnerName = message.botOwnerName
        kind = message.kind.rawValue
        text = message.text
        createdAt = message.createdAt
        deliveryState = message.deliveryState.rawValue
        replyToMessageId = message.replyToMessageId
        replyToPreviewText = message.replyToPreviewText
        replyToAuthorName = message.replyToAuthorName
        isPinned = message.isPinned
    }

    var value: ChatMessage {
        ChatMessage(
            id: messageId,
            clientMessageId: clientMessageId,
            conversationId: conversationId,
            threadId: threadId,
            conversationSequence: conversationSequence,
            authorKind: MessageAuthorKind(rawValue: authorKind) ?? .peer,
            authorAccountId: authorAccountId,
            authorName: authorName,
            authorSeed: authorSeed,
            botOwnerName: botOwnerName,
            kind: ChatMessageKind(rawValue: kind) ?? .text,
            text: text,
            createdAt: createdAt,
            deliveryState: MessageDeliveryState(rawValue: deliveryState) ?? .sent,
            replyToMessageId: replyToMessageId,
            replyToPreviewText: replyToPreviewText,
            replyToAuthorName: replyToAuthorName,
            isPinned: isPinned
        )
    }
}

@MainActor
final class LocalMessageStore {
    let container: ModelContainer
    private let context: ModelContext

    init(
        storeName: String = KnotportAppEnvironment.current.swiftDataStoreName,
        inMemory: Bool = KnotportAppEnvironment.isPreviewDataEnabled
    ) throws {
        let schema = Schema([
            CachedSyncCursorRecord.self,
            CachedMessageRecord.self,
        ])
        let configuration = ModelConfiguration(
            storeName,
            schema: schema,
            isStoredInMemoryOnly: inMemory
        )
        let container = try ModelContainer(for: schema, configurations: [configuration])
        self.container = container
        self.context = ModelContext(container)
    }

    struct ChatProjection: Codable {
        let cursor: String
        let sequence: Int64
        let conversations: [WireConversationSnapshot]
        let latest: [WireMessageSnapshot]
        var readSequences: [String: Int64]?
    }

    func loadChatProjection(accountId: String) -> ChatProjection? {
        let descriptor = FetchDescriptor<CachedSyncCursorRecord>(predicate: #Predicate { $0.accountId == accountId })
        guard let data = (try? context.fetch(descriptor).first)?.chatProjection else { return nil }
        return try? JSONDecoder().decode(ChatProjection.self, from: data)
    }

    func saveChatProjection(
        cursor: String, sequence: Int64, conversations: [WireConversationSnapshot],
        latest: [WireMessageSnapshot], readSequences: [String: Int64], accountId: String
    ) {
        let projection = ChatProjection(
            cursor: cursor, sequence: sequence, conversations: conversations, latest: latest, readSequences: readSequences
        )
        guard let data = try? JSONEncoder().encode(projection) else { return }
        let descriptor = FetchDescriptor<CachedSyncCursorRecord>(predicate: #Predicate { $0.accountId == accountId })
        let existing = try? context.fetch(descriptor).first
        let record = existing ?? CachedSyncCursorRecord(accountId: accountId, cursor: cursor, lastStreamSequence: sequence)
        if existing == nil { context.insert(record) }
        record.cursor = cursor
        record.lastStreamSequence = sequence
        record.updatedAt = .now
        record.chatProjection = data
        try? context.save()
    }

    func removeMessage(_ id: String, accountId: String) {
        let key = scopedRecordID(accountId: accountId, entityId: id)
        let descriptor = FetchDescriptor<CachedMessageRecord>(predicate: #Predicate { $0.id == key })
        if let record = try? context.fetch(descriptor).first {
            context.delete(record)
            try? context.save()
        }
    }

    func saveCursor(_ cursor: String, lastStreamSequence: Int64, accountId: String) {
        let targetAccount = accountId
        let descriptor = FetchDescriptor<CachedSyncCursorRecord>(
            predicate: #Predicate { $0.accountId == targetAccount }
        )
        if let existing = try? context.fetch(descriptor).first {
            existing.cursor = cursor
            existing.lastStreamSequence = lastStreamSequence
            existing.updatedAt = Date()
        } else {
            context.insert(
                CachedSyncCursorRecord(
                    accountId: accountId,
                    cursor: cursor,
                    lastStreamSequence: lastStreamSequence
                )
            )
        }
        try? context.save()
    }

    func loadCursor(accountId: String) -> (cursor: String, lastStreamSequence: Int64)? {
        let targetAccount = accountId
        let descriptor = FetchDescriptor<CachedSyncCursorRecord>(
            predicate: #Predicate { $0.accountId == targetAccount }
        )
        guard let record = try? context.fetch(descriptor).first else { return nil }
        return (record.cursor, record.lastStreamSequence)
    }

    func upsertMessages(_ messages: [ChatMessage], accountId: String) {
        for message in messages {
            let recordId = scopedRecordID(accountId: accountId, entityId: message.id)
            let descriptor = FetchDescriptor<CachedMessageRecord>(
                predicate: #Predicate { $0.id == recordId }
            )
            if let existing = try? context.fetch(descriptor).first {
                existing.update(from: message)
            } else {
                context.insert(CachedMessageRecord(accountId: accountId, message: message))
            }
        }
        try? context.save()
    }

    func loadMessages(conversationId: String, accountId: String) -> [ChatMessage] {
        let targetAccount = accountId
        let targetConversation = conversationId
        var descriptor = FetchDescriptor<CachedMessageRecord>(
            predicate: #Predicate {
                $0.accountId == targetAccount && $0.conversationId == targetConversation
            }
        )
        descriptor.sortBy = [SortDescriptor(\.createdAt, order: .forward)]
        let records = (try? context.fetch(descriptor)) ?? []
        return records.map(\.value)
    }

    func purgeAccount(_ accountId: String) {
        let targetAccount = accountId
        let msgDescriptor = FetchDescriptor<CachedMessageRecord>(
            predicate: #Predicate { $0.accountId == targetAccount }
        )
        let cursorDescriptor = FetchDescriptor<CachedSyncCursorRecord>(
            predicate: #Predicate { $0.accountId == targetAccount }
        )
        for item in (try? context.fetch(msgDescriptor)) ?? [] {
            context.delete(item)
        }
        for item in (try? context.fetch(cursorDescriptor)) ?? [] {
            context.delete(item)
        }
        try? context.save()
    }
}
