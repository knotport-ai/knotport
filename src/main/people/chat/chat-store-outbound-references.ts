// Resolves the messages an outgoing message points at to the server IDs other clients index by.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type SyncDatabase from '../../sqlite/sync-database'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function findServerMessage(
  db: SyncDatabase,
  conversationId: ConversationId,
  messageId: unknown
): { id: string; archived: boolean } | null {
  if (typeof messageId !== 'string' || !messageId) {
    return null
  }
  const row = db
    .prepare(
      `SELECT server_id, state FROM message
       WHERE conv_id = ? AND server_id IS NOT NULL AND (client_id = ? OR server_id = ?)
       LIMIT 1`
    )
    .get(conversationId, messageId, messageId)
  return row ? { id: String(row.server_id), archived: row.state === 'local' } : null
}

/** Runs once, at enqueue: the server fingerprints a send, so every retry has to carry the same payload.
 *  A target that is not synced yet keeps its client ID. An archived one was sent in an older chat, and the
 *  service refuses a reply across chats: only the quoted text goes along. */
export function resolveOutboundReferencesInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  metadata: Record<string, unknown>
): { metadata: Record<string, unknown>; replyToMessageId: string | null } {
  const target = findServerMessage(
    db,
    conversationId,
    isRecord(metadata.quote) ? metadata.quote.message_id : null
  )
  const { reply_to_message_id: _archived, ...quotedOnly } = metadata
  const sent = target?.archived ? quotedOnly : metadata
  const thread = isRecord(metadata.thread) ? metadata.thread : null
  const anchor = findServerMessage(db, conversationId, thread?.anchor_message_id)
  return {
    metadata:
      thread && anchor ? { ...sent, thread: { ...thread, anchor_message_id: anchor.id } } : sent,
    replyToMessageId: target && !target.archived ? target.id : null
  }
}
