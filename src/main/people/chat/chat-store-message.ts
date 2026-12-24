import type { MessageSnapshot } from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import { wireMentionsToView, parseJsonSafe } from './chat-store-schema'

export const MESSAGE_COLUMNS =
  'conv_id, client_id, server_id, server_seq, local_order, sender, sender_kind, sender_bot_id, kind, body, mentions_json, metadata_json, created_at, state, failure_reason, version, edited_at, body_format, reply_to_message_id, failed_bots_json'

export function nextLocalOrderInDb(db: SyncDatabase): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(local_order), 0) + 1 AS next_order FROM message')
    .get()
  return Number(row?.next_order ?? 1)
}

export function upsertServerMessageInDb(db: SyncDatabase, msg: MessageSnapshot): boolean {
  if (db.prepare('SELECT 1 FROM message_tombstone WHERE server_id = ?').get(msg.id)) {
    return false
  }
  const row = db
    .prepare(
      'SELECT local_order, metadata_json, version, server_id, reply_to_message_id FROM message WHERE client_id = ?'
    )
    .get(msg.client_message_id)
  if (row?.server_id === msg.id && Number(row.version) >= msg.version) {
    // Rows stored before this column existed learn their reply target when the server sends them again.
    if (msg.reply_to_message_id && !row.reply_to_message_id && msg.deleted_at === null) {
      db.prepare('UPDATE message SET reply_to_message_id = ? WHERE client_id = ?').run(
        msg.reply_to_message_id,
        msg.client_message_id
      )
      return true
    }
    return false
  }
  if (msg.deleted_at !== null) {
    db.prepare('INSERT INTO message_tombstone (server_id, version) VALUES (?, ?)').run(
      msg.id,
      msg.version
    )
    db.prepare('DELETE FROM outbox WHERE client_id = ?').run(msg.client_message_id)
    db.prepare('DELETE FROM message WHERE client_id = ? OR (conv_id = ? AND server_seq = ?)').run(
      msg.client_message_id,
      msg.conversation_id,
      msg.conversation_sequence
    )
    return true
  }

  db.prepare('DELETE FROM outbox WHERE client_id = ?').run(msg.client_message_id)
  const localOrder = row ? Number(row.local_order) : nextLocalOrderInDb(db)
  const mergedMetadata = {
    ...parseJsonSafe<Record<string, unknown>>(row?.metadata_json, {}),
    ...msg.metadata,
    ...(msg.body_format === 'e2e-v1' ? { body_format: msg.body_format } : {})
  }

  db.prepare('DELETE FROM message WHERE conv_id = ? AND server_seq = ? AND client_id != ?').run(
    msg.conversation_id,
    msg.conversation_sequence,
    msg.client_message_id
  )

  db.prepare(
    `INSERT INTO message (${MESSAGE_COLUMNS})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', NULL, ?, ?, ?, ?, NULL)
     ON CONFLICT(client_id) DO UPDATE SET
       conv_id = excluded.conv_id,
       server_id = excluded.server_id,
       server_seq = excluded.server_seq,
       sender = excluded.sender,
       sender_kind = excluded.sender_kind,
       sender_bot_id = excluded.sender_bot_id,
       kind = excluded.kind,
       body = excluded.body,
       version = excluded.version,
       edited_at = excluded.edited_at,
       body_format = excluded.body_format,
       mentions_json = excluded.mentions_json,
       metadata_json = excluded.metadata_json,
       created_at = excluded.created_at,
       reply_to_message_id = excluded.reply_to_message_id,
       state = 'sent',
       failure_reason = NULL,
       failed_bots_json = NULL`
  ).run(
    msg.conversation_id,
    msg.client_message_id,
    msg.id,
    msg.conversation_sequence,
    localOrder,
    msg.sender_account_id,
    msg.sender_kind ?? 'person',
    msg.sender_bot_id ?? null,
    msg.kind ?? 'text',
    msg.body,
    JSON.stringify(wireMentionsToView(msg.mentions ?? [])),
    JSON.stringify(mergedMetadata),
    msg.created_at,
    msg.version,
    msg.edited_at,
    msg.body_format,
    msg.reply_to_message_id
  )

  db.prepare(
    `UPDATE conversation
     SET last_seq = MAX(last_seq, ?),
         updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END
     WHERE id = ?`
  ).run(msg.conversation_sequence, msg.created_at, msg.created_at, msg.conversation_id)
  return true
}
