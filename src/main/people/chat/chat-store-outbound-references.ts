// Resolves the messages an outgoing message points at to the server IDs other clients index by.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type SyncDatabase from '../../sqlite/sync-database'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function findServerMessageId(
  db: SyncDatabase,
  conversationId: ConversationId,
  messageId: unknown
): string | null {
  if (typeof messageId !== 'string' || !messageId) {
    return null
  }
  const row = db
    .prepare(
      `SELECT server_id FROM message
       WHERE conv_id = ? AND server_id IS NOT NULL AND (client_id = ? OR server_id = ?)
       LIMIT 1`
    )
    .get(conversationId, messageId, messageId)
  return row ? String(row.server_id) : null
}

/** Runs once, at enqueue: the server fingerprints a send, so every retry has to carry the same payload.
 *  A target that is not synced yet keeps its client ID. */
export function resolveOutboundReferencesInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  metadata: Record<string, unknown>
): { metadata: Record<string, unknown>; replyToMessageId: string | null } {
  const replyToMessageId = findServerMessageId(
    db,
    conversationId,
    isRecord(metadata.quote) ? metadata.quote.message_id : null
  )
  const thread = isRecord(metadata.thread) ? metadata.thread : null
  const anchorId = findServerMessageId(db, conversationId, thread?.anchor_message_id)
  return {
    metadata:
      thread && anchorId
        ? { ...metadata, thread: { ...thread, anchor_message_id: anchorId } }
        : metadata,
    replyToMessageId
  }
}
