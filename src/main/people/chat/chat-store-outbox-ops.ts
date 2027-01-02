// SQLite outbox state transitions for local message queueing, retry scheduling, failure, and discard.
import type { AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type BotId,
  type ClientMessageId,
  type ConversationId,
  type MessageFailedBotView,
  type MessageFailureReason,
  type MessageMentionView,
  type MessageView
} from '../../../shared/conversations/chat-view'
import { messageWithoutBots } from '../../../shared/conversations/message-without-bots'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  parseMessageRow,
  projectMessageView,
  type StoredMessageRow,
  type StoredOutboxRow
} from './chat-store-schema'
import { currentChatIdInDb } from './chat-store-direct-replacement'
import { resolveOutboundReferencesInDb } from './chat-store-outbound-references'
import {
  getStoredConversationInDb,
  MESSAGE_COLUMNS,
  nextLocalOrderInDb,
  upsertServerMessageInDb
} from './chat-store-upsert'

export function getStoredMessageInDb(
  db: SyncDatabase,
  clientId: ClientMessageId
): StoredMessageRow | null {
  const row = db.prepare(`SELECT ${MESSAGE_COLUMNS} FROM message WHERE client_id = ?`).get(clientId)
  return row ? parseMessageRow(row) : null
}

/** Null once the service has the message, in this chat or in one that was replaced since. */
function getUnsentMessageInDb(
  db: SyncDatabase,
  clientId: ClientMessageId
): StoredMessageRow | null {
  const msg = getStoredMessageInDb(db, clientId)
  return msg && msg.serverSeq === null && msg.state !== 'local' ? msg : null
}

export function enqueueOutboxMessageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  args: {
    conversationId: ConversationId
    clientId: ClientMessageId
    body: string
    createdAt: string
    senderKind?: 'person' | 'bot'
    senderBotId?: BotId | null
    kind?: 'text' | 'bot_reply'
    mentions?: readonly MessageMentionView[]
    metadata?: Record<string, unknown>
  }
): MessageView {
  const conversationId = currentChatIdInDb(db, args.conversationId)
  const conv = getStoredConversationInDb(db, conversationId)
  if (!conv) {
    throw new Error(`Unknown conversation: ${args.conversationId}`)
  }
  const existing = getStoredMessageInDb(db, args.clientId)
  if (existing) {
    return projectMessageView(existing, conv, accountId)
  }
  const localOrder = nextLocalOrderInDb(db)
  const outbound = resolveOutboundReferencesInDb(db, conversationId, args.metadata ?? {})
  db.prepare(
    `INSERT INTO message (${MESSAGE_COLUMNS})
     VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', NULL, 0, NULL, NULL, ?, NULL)`
  ).run(
    conversationId,
    args.clientId,
    localOrder,
    accountId,
    args.senderKind ?? 'person',
    args.senderBotId ?? null,
    args.kind ?? 'text',
    args.body,
    JSON.stringify(args.mentions ?? []),
    JSON.stringify(outbound.metadata),
    args.createdAt,
    outbound.replyToMessageId
  )
  db.prepare(
    `INSERT INTO outbox (client_id, conv_id, local_order, attempts, next_at, last_error)
     VALUES (?, ?, ?, 0, 0, NULL)`
  ).run(args.clientId, conversationId, localOrder)
  db.prepare(
    'UPDATE conversation SET updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END WHERE id = ?'
  ).run(args.createdAt, args.createdAt, conversationId)
  return projectMessageView(getStoredMessageInDb(db, args.clientId)!, conv, accountId)
}

export function markOutboxSendingInDb(
  db: SyncDatabase,
  clientId: ClientMessageId,
  mentions?: readonly MessageMentionView[]
): ConversationId | null {
  const msg = getUnsentMessageInDb(db, clientId)
  if (!msg) {
    return null
  }
  db.prepare(
    `UPDATE message SET state = 'sending', mentions_json = COALESCE(?, mentions_json)
     WHERE client_id = ?`
  ).run(mentions ? JSON.stringify(mentions) : null, clientId)
  return msg.convId
}

export function acknowledgeSentMessageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  snapshot: MessageSnapshot
): MessageView | null {
  upsertServerMessageInDb(db, snapshot)
  const msg = getStoredMessageInDb(db, snapshot.client_message_id)
  const conv = msg && getStoredConversationInDb(db, msg.convId)
  return conv && msg ? projectMessageView(msg, conv, accountId) : null
}

export function recordOutboxRetryInDb(
  db: SyncDatabase,
  clientId: ClientMessageId,
  attempts: number,
  nextAt: number,
  lastError: string
): ConversationId | null {
  const msg = getUnsentMessageInDb(db, clientId)
  if (!msg) {
    return null
  }
  db.prepare(`UPDATE message SET state = 'queued' WHERE client_id = ?`).run(clientId)
  db.prepare('UPDATE outbox SET attempts = ?, next_at = ?, last_error = ? WHERE client_id = ?').run(
    attempts,
    nextAt,
    lastError,
    clientId
  )
  return msg.convId
}

export function markOutboxTerminalFailedInDb(
  db: SyncDatabase,
  accountId: AccountId,
  clientId: ClientMessageId,
  reason: MessageFailureReason,
  failedBots: readonly MessageFailedBotView[] = [],
  sentTo?: ConversationId
): MessageView | null {
  const msg = getUnsentMessageInDb(db, clientId)
  if (!msg) {
    return null
  }
  if (sentTo && sentTo !== msg.convId) {
    // A newer chat took that one's place during the send, so the refusal says nothing about this message.
    recordOutboxRetryInDb(db, clientId, 0, 0, 'chat_replaced')
  } else {
    db.prepare('DELETE FROM outbox WHERE client_id = ?').run(clientId)
    db.prepare(
      `UPDATE message SET state = 'failed', failure_reason = ?, failed_bots_json = ? WHERE client_id = ?`
    ).run(reason, failedBots.length > 0 ? JSON.stringify(failedBots) : null, clientId)
  }
  const conv = getStoredConversationInDb(db, msg.convId)
  const updated = getStoredMessageInDb(db, clientId)
  return conv && updated ? projectMessageView(updated, conv, accountId) : null
}

export function retryFailedMessageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  clientId: ClientMessageId,
  withoutBotIds: readonly BotId[] = []
): MessageView | null {
  const msg = getUnsentMessageInDb(db, clientId)
  if (!msg) {
    return null
  }
  // The server never stored a refused message, so its ID may carry the shorter one.
  const next = withoutBotIds.length > 0 ? messageWithoutBots(msg, withoutBotIds) : msg
  if (!next) {
    return null
  }
  db.prepare(
    `UPDATE message SET state = 'queued', failure_reason = NULL, failed_bots_json = NULL,
       body = ?, mentions_json = ?, metadata_json = ?
     WHERE client_id = ?`
  ).run(next.body, JSON.stringify(next.mentions), JSON.stringify(next.metadata), clientId)
  db.prepare(
    `INSERT INTO outbox (client_id, conv_id, local_order, attempts, next_at, last_error)
     VALUES (?, ?, ?, 0, 0, NULL)
     ON CONFLICT(client_id) DO UPDATE SET attempts = 0, next_at = 0, last_error = NULL`
  ).run(clientId, msg.convId, msg.localOrder)
  const conv = getStoredConversationInDb(db, msg.convId)
  return conv ? projectMessageView(getStoredMessageInDb(db, clientId)!, conv, accountId) : null
}

export function discardUnsentMessageInDb(
  db: SyncDatabase,
  clientId: ClientMessageId
): ConversationId | null {
  const msg = getUnsentMessageInDb(db, clientId)
  if (!msg) {
    return null
  }
  db.prepare('DELETE FROM outbox WHERE client_id = ?').run(clientId)
  db.prepare('DELETE FROM message WHERE client_id = ? AND server_seq IS NULL').run(clientId)
  return msg.convId
}

export function listOutboxHeadsInDb(db: SyncDatabase): StoredOutboxRow[] {
  const rows = db
    .prepare(
      `SELECT o.client_id, o.conv_id, m.body, m.mentions_json, m.metadata_json, m.kind, m.sender_bot_id, m.reply_to_message_id,
              o.local_order, o.attempts, o.next_at, o.last_error
       FROM outbox o
       JOIN message m ON m.client_id = o.client_id
       JOIN conversation c ON c.id = o.conv_id
       WHERE c.sync_state = 'synced'
         AND o.local_order = (
           SELECT MIN(o2.local_order) FROM outbox o2 WHERE o2.conv_id = o.conv_id
         )
       ORDER BY o.local_order ASC`
    )
    .all()
  return rows.map((row) => {
    let mentions: MessageMentionView[] = []
    let metadata: Record<string, unknown> = {}
    try {
      const parsed: unknown = JSON.parse(String(row.mentions_json ?? '[]'))
      if (Array.isArray(parsed)) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mentions_json is serialized exclusively from MessageMentionView[] by enqueueOutboxMessageInDb.
        mentions = parsed as MessageMentionView[]
      }
    } catch {
      mentions = []
    }
    try {
      const parsed: unknown = JSON.parse(String(row.metadata_json ?? '{}'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated non-null plain object from metadata_json.
        metadata = parsed as Record<string, unknown>
      }
    } catch {
      metadata = {}
    }
    return {
      clientId: ClientMessageIdSchema.parse(String(row.client_id)),
      convId: ConversationIdSchema.parse(String(row.conv_id)),
      body: String(row.body),
      mentions,
      metadata,
      replyToMessageId: row.reply_to_message_id
        ? ServerMessageIdSchema.parse(String(row.reply_to_message_id))
        : null,
      kind: String(row.kind) === 'bot_reply' ? 'bot_reply' : 'text',
      senderBotId: row.sender_bot_id ? BotIdSchema.parse(String(row.sender_bot_id)) : null,
      localOrder: Number(row.local_order),
      attempts: Number(row.attempts),
      nextAt: Number(row.next_at),
      lastError: row.last_error ? String(row.last_error) : null
    }
  })
}
