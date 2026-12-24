// SQLite helpers for applying fetched history pages and tracking local read/delivered cursors.
import { ConversationIdSchema, type ConversationId } from '../../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import { getStoredConversationInDb, upsertServerMessageInDb } from './chat-store-upsert'

export function applyHistoryPageInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  messages: readonly MessageSnapshot[],
  hasMore: boolean,
  requestedBeforeSequence: number | null
): void {
  for (const msg of messages) {
    upsertServerMessageInDb(db, msg)
  }
  const conv = getStoredConversationInDb(db, conversationId)
  if (!conv) {
    return
  }
  if (!hasMore) {
    if (requestedBeforeSequence === null || requestedBeforeSequence <= conv.historyFloorSeq) {
      db.prepare('UPDATE conversation SET history_floor_seq = 1 WHERE id = ?').run(conversationId)
    }
    return
  }
  const minSeq = messages.reduce(
    (min, m) => Math.min(min, m.conversation_sequence),
    Number.MAX_SAFE_INTEGER
  )
  if (
    Number.isSafeInteger(minSeq) &&
    (requestedBeforeSequence === null || requestedBeforeSequence <= conv.historyFloorSeq)
  ) {
    db.prepare(
      'UPDATE conversation SET history_floor_seq = MIN(history_floor_seq, ?) WHERE id = ?'
    ).run(minSeq, conversationId)
  }
}

export function advanceLocalReadSequenceInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  sequence: number
): { moved: boolean; targetSequence: number; clearedMark?: boolean } {
  const conv = getStoredConversationInDb(db, conversationId)
  if (!conv) {
    return { moved: false, targetSequence: 0 }
  }
  const clamped = Math.max(0, Math.min(Math.trunc(sequence), conv.lastSeq))
  // Reading to the end also takes back "mark as unread". A cursor already there sends no receipt, so the
  // caller has to say so.
  if (conv.markedUnreadAt && clamped >= conv.lastSeq) {
    db.prepare('UPDATE conversation SET marked_unread_at = NULL WHERE id = ?').run(conversationId)
    if (clamped <= conv.readSeq) {
      return { moved: true, targetSequence: conv.readSeq, clearedMark: true }
    }
  }
  if (clamped <= conv.readSeq && clamped <= conv.ackedReadSeq) {
    return { moved: false, targetSequence: conv.readSeq }
  }
  const nextRead = Math.max(conv.readSeq, clamped)
  const nextDelivered = Math.max(conv.deliveredSeq, nextRead)
  const moved = nextRead !== conv.readSeq || nextDelivered !== conv.deliveredSeq
  if (moved) {
    db.prepare('UPDATE conversation SET delivered_seq = ?, read_seq = ? WHERE id = ?').run(
      nextDelivered,
      nextRead,
      conversationId
    )
  }
  return { moved, targetSequence: nextRead }
}

export function listPendingCursorAcksInDb(db: SyncDatabase) {
  return db
    .prepare(
      `SELECT id, last_seq, delivered_seq, read_seq, acked_delivered_seq, acked_read_seq
       FROM conversation
       WHERE sync_state = 'synced' AND (last_seq > acked_delivered_seq OR read_seq > acked_read_seq)`
    )
    .all()
    .map((row) => {
      const lastSeq = Number(row.last_seq)
      const readSeq = Math.min(lastSeq, Number(row.read_seq))
      return {
        conversationId: ConversationIdSchema.parse(String(row.id)),
        targetDeliveredSeq: Math.min(
          lastSeq,
          Math.max(Number(row.delivered_seq), lastSeq, readSeq)
        ),
        ackedDeliveredSeq: Number(row.acked_delivered_seq),
        targetReadSeq: readSeq,
        ackedReadSeq: Number(row.acked_read_seq)
      }
    })
}
