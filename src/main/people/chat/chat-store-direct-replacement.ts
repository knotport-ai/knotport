// Two people have one direct chat at a time. When the service made a new one for them, the older chat's
// messages move into its archive here, since the service can no longer return them.
import type { AccountId } from '../../../shared/conversations/people'
import { ConversationIdSchema, type ConversationId } from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot } from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import { deleteLocalConversationInDb } from './chat-store-group-ops'

/** Sequence numbers count within one chat, so each replaced chat has a slot of this many places for its own.
 *  A slot is given once and never again, and its messages stay in it through later replacements. */
const SLOT_PLACES = 2 ** 32
/** Slots fill upward to just below zero: a chat replaced later is newer, and comes after the ones before. */
const SLOTS = 2 ** 20

const belowZero = (slot: number): number => (SLOTS - slot) * SLOT_PLACES

/** The chat that took this one's place, and how far below zero this one's messages begin. */
export type ReplacedDirectChat = { id: ConversationId; below: number }

export function replacedDirectChatInDb(
  db: SyncDatabase,
  id: ConversationId
): ReplacedDirectChat | null {
  const row = db.prepare('SELECT new_id, slot FROM replaced_direct_chat WHERE old_id = ?').get(id)
  return row
    ? {
        id: ConversationIdSchema.parse(String(row.new_id)),
        below: belowZero(Number(row.slot))
      }
    : null
}

export function currentChatIdInDb(db: SyncDatabase, id: ConversationId): ConversationId {
  return replacedDirectChatInDb(db, id)?.id ?? id
}

function otherDirectChatInDb(
  db: SyncDatabase,
  peerAccountId: AccountId,
  id: ConversationId
): { id: ConversationId; createdAt: string | null } | null {
  const row = db
    .prepare(
      `SELECT id, created_at FROM conversation
       WHERE kind = 'direct' AND peer_account_id = ? AND id != ?`
    )
    .get(peerAccountId, id)
  return row
    ? {
        id: ConversationIdSchema.parse(String(row.id)),
        createdAt: row.created_at ? String(row.created_at) : null
      }
    : null
}

export type UnsettledDirectChat = { id: ConversationId; peerAccountId: AccountId }

/** An event can name another chat with someone than the one stored, with neither known to have replaced the
 *  other. Only the service can say which one exists now. */
export function unsettledDirectChatInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  snapshot: ConversationSnapshot
): UnsettledDirectChat | null {
  const peer =
    snapshot.kind === 'direct'
      ? snapshot.members.find((member) => member.account_id !== viewerAccountId)
      : undefined
  return peer &&
    !replacedDirectChatInDb(db, snapshot.id) &&
    otherDirectChatInDb(db, peer.account_id, snapshot.id)
    ? { id: snapshot.id, peerAccountId: peer.account_id }
    : null
}

export type DirectChatAnswer = {
  /** The service returned the chat as the one that exists now, in turn with sync. Only then may it take the
   *  place of another chat with the same person. */
  isCurrent?: boolean
  /** A chat with the same person that an event named and the service no longer has. */
  insteadOf?: ConversationId
}

/** Makes this the one chat with the person, or returns false when another one is. */
export function takeDirectChatInDb(
  db: SyncDatabase,
  peerAccountId: AccountId,
  snapshot: ConversationSnapshot,
  { isCurrent, insteadOf }: DirectChatAnswer
): boolean {
  if (replacedDirectChatInDb(db, snapshot.id)) {
    return false
  }
  const other = otherDirectChatInDb(db, peerAccountId, snapshot.id)
  if (other && !isCurrent) {
    return false
  }
  // Another request can store a newer chat while this answer is on its way.
  if (other?.createdAt && Date.parse(snapshot.created_at) < Date.parse(other.createdAt)) {
    recordReplacementInDb(db, snapshot.id, other.id)
    return false
  }
  if (other) {
    moveDirectChatInDb(db, other.id, recordReplacementInDb(db, other.id, snapshot.id))
  }
  if (insteadOf && insteadOf !== snapshot.id && !replacedDirectChatInDb(db, insteadOf)) {
    recordReplacementInDb(db, insteadOf, snapshot.id)
  }
  return true
}

function recordReplacementInDb(
  db: SyncDatabase,
  from: ConversationId,
  to: ConversationId
): ReplacedDirectChat {
  db.prepare('UPDATE replaced_direct_chat SET new_id = ? WHERE new_id = ?').run(to, from)
  db.prepare(
    `INSERT INTO replaced_direct_chat (old_id, new_id, slot)
     SELECT ?, ?, COALESCE(MAX(slot), 0) + 1 FROM replaced_direct_chat`
  ).run(from, to)
  return replacedDirectChatInDb(db, from)!
}

function moveDirectChatInDb(
  db: SyncDatabase,
  from: ConversationId,
  { id: to, below }: ReplacedDirectChat
): void {
  db.prepare(
    `UPDATE message SET state = 'local', local_order = server_seq - ?, server_seq = NULL
     WHERE conv_id = ? AND server_seq IS NOT NULL`
  ).run(below, from)
  // What an unsent message answers is unknown to the newer chat, which would refuse the message over it.
  // The quoted text stays.
  db.prepare(
    `UPDATE message SET reply_to_message_id = NULL,
       metadata_json = CASE WHEN json_valid(metadata_json)
         THEN json_remove(metadata_json, '$.reply_to_message_id') ELSE metadata_json END
     WHERE conv_id = ? AND server_seq IS NULL AND state != 'local'`
  ).run(from)
  for (const table of ['message', 'outbox', 'delegation']) {
    db.prepare(`UPDATE ${table} SET conv_id = ? WHERE conv_id = ?`).run(to, from)
  }
  db.prepare('UPDATE OR IGNORE group_bot_session_binding SET conv_id = ? WHERE conv_id = ?').run(
    to,
    from
  )
  deleteLocalConversationInDb(db, from)
}
