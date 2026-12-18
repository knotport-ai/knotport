// Low-level SQLite upsert helpers for direct and group conversation snapshots, server messages, and cursors.
import type { AccountId } from '../../../shared/conversations/people'
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type {
  ConversationCursorSnapshot,
  ConversationSnapshot,
  MessageSnapshot
} from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  replaceConversationBotMembersInDb,
  replaceConversationMembersInDb
} from './chat-store-group-ops'
import {
  mergeConversationPreferences,
  wireMentionsToView,
  parseConversationRow,
  parseJsonSafe,
  type StoredConversationRow
} from './chat-store-schema'

export const CONVERSATION_COLUMNS =
  'id, kind, peer_account_id, peer_active, version, last_seq, delivered_seq, read_seq, acked_delivered_seq, acked_read_seq, peer_delivered_seq, peer_read_seq, read_outbox_seq, history_floor_seq, updated_at, group_title, group_avatar_asset, speaking_mode, origin, sync_state, client_operation_id, folder_workspace_id, closed_at, closed_by_account_id, sidebar_order, muted_until, preferences_version'

export const MESSAGE_COLUMNS =
  'conv_id, client_id, server_id, server_seq, local_order, sender, sender_kind, sender_bot_id, kind, body, mentions_json, metadata_json, created_at, state, failure_reason'

export function nextLocalOrderInDb(db: SyncDatabase): number {
  const row = db
    .prepare('SELECT COALESCE(MAX(local_order), 0) + 1 AS next_order FROM message')
    .get()
  return Number(row?.next_order ?? 1)
}

export function getStoredConversationInDb(
  db: SyncDatabase,
  conversationId: ConversationId
): StoredConversationRow | null {
  const row = db
    .prepare(`SELECT ${CONVERSATION_COLUMNS} FROM conversation WHERE id = ?`)
    .get(conversationId)
  return row ? parseConversationRow(row) : null
}

export function upsertConversationSnapshotInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  snapshot: ConversationSnapshot,
  options: { allowHistoryGapReset?: boolean } = {}
): { row: StoredConversationRow; changed: boolean } | null {
  const self = snapshot.members.find((m) => m.account_id === viewerAccountId)
  const peer =
    snapshot.kind === 'direct'
      ? snapshot.members.find((m) => m.account_id !== viewerAccountId)
      : undefined
  if (snapshot.kind === 'direct' && !peer) {
    return null
  }
  const existing = getStoredConversationInDb(db, snapshot.id)
  const peerActive = snapshot.kind === 'direct' ? peer!.membership_state === 'active' : true
  const lastSeq = Math.max(existing?.lastSeq ?? 0, snapshot.latest_message_sequence)
  const ackedDelivered = Math.max(
    existing?.ackedDeliveredSeq ?? 0,
    self?.last_delivered_sequence ?? 0
  )
  const ackedRead = Math.max(existing?.ackedReadSeq ?? 0, self?.last_read_sequence ?? 0)
  const deliveredSeq = Math.max(existing?.deliveredSeq ?? 0, ackedDelivered)
  const readSeq = Math.max(existing?.readSeq ?? 0, ackedRead)
  const otherMembers = snapshot.members.filter(
    (m) => m.account_id !== viewerAccountId && m.membership_state === 'active'
  )
  const peerDeliveredSeq = Math.max(
    existing?.peerDeliveredSeq ?? 0,
    peer
      ? peer.last_delivered_sequence
      : otherMembers.reduce((max, m) => Math.max(max, m.last_delivered_sequence), 0)
  )
  const peerReadSeq = Math.max(
    existing?.peerReadSeq ?? 0,
    peer
      ? peer.last_read_sequence
      : otherMembers.reduce((max, m) => Math.max(max, m.last_read_sequence), 0)
  )
  const readOutboxSeq = Math.max(existing?.readOutboxSeq ?? 0, self?.read_outbox_sequence ?? 0)

  let historyFloorSeq: number
  if (snapshot.latest_message_sequence === 0) {
    historyFloorSeq = 1
  } else if (!existing) {
    historyFloorSeq = Math.max(1, snapshot.latest_message_sequence)
  } else if (
    options.allowHistoryGapReset &&
    snapshot.latest_message_sequence > existing.lastSeq + 1
  ) {
    db.prepare('DELETE FROM message WHERE conv_id = ? AND server_seq IS NOT NULL').run(snapshot.id)
    historyFloorSeq = snapshot.latest_message_sequence
  } else if (existing.lastSeq === 0 && snapshot.latest_message_sequence === 1) {
    historyFloorSeq = 1
  } else {
    historyFloorSeq = existing.historyFloorSeq
  }

  const version = Math.max(existing?.version ?? 1, snapshot.version)
  const updatedAt =
    existing && existing.updatedAt > snapshot.updated_at ? existing.updatedAt : snapshot.updated_at

  const prefs = mergeConversationPreferences(existing, snapshot.preferences)
  const changed =
    !existing ||
    existing.mutedUntil !== prefs.mutedUntil ||
    existing.kind !== snapshot.kind ||
    existing.peerActive !== peerActive ||
    existing.version !== version ||
    existing.lastSeq !== lastSeq ||
    existing.deliveredSeq !== deliveredSeq ||
    existing.readSeq !== readSeq ||
    existing.ackedDeliveredSeq !== ackedDelivered ||
    existing.ackedReadSeq !== ackedRead ||
    existing.peerDeliveredSeq !== peerDeliveredSeq ||
    existing.peerReadSeq !== peerReadSeq ||
    existing.readOutboxSeq !== readOutboxSeq ||
    existing.historyFloorSeq !== historyFloorSeq ||
    existing.groupTitle !== (snapshot.group_title ?? null) ||
    existing.speakingMode !== (snapshot.speaking_mode ?? 'when_mentioned') ||
    existing.closedAt !== (snapshot.closed_at ?? null) ||
    existing.closedByAccountId !== (snapshot.closed_by_account_id ?? null) ||
    existing.syncState !== 'synced'

  db.prepare(
    `INSERT INTO conversation (${CONVERSATION_COLUMNS})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'synced', ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       muted_until = excluded.muted_until,
       preferences_version = excluded.preferences_version,
       kind = excluded.kind,
       peer_account_id = excluded.peer_account_id,
       peer_active = excluded.peer_active,
       version = excluded.version,
       last_seq = excluded.last_seq,
       delivered_seq = excluded.delivered_seq,
       read_seq = excluded.read_seq,
       acked_delivered_seq = excluded.acked_delivered_seq,
       acked_read_seq = excluded.acked_read_seq,
       peer_delivered_seq = excluded.peer_delivered_seq,
       peer_read_seq = excluded.peer_read_seq,
       read_outbox_seq = excluded.read_outbox_seq,
       history_floor_seq = excluded.history_floor_seq,
       updated_at = excluded.updated_at,
       group_title = excluded.group_title,
       group_avatar_asset = excluded.group_avatar_asset,
       speaking_mode = excluded.speaking_mode,
       origin = excluded.origin,
       sync_state = 'synced',
       closed_at = excluded.closed_at,
       closed_by_account_id = excluded.closed_by_account_id`
  ).run(
    snapshot.id,
    snapshot.kind,
    peer ? peer.account_id : null,
    peerActive ? 1 : 0,
    version,
    lastSeq,
    deliveredSeq,
    readSeq,
    ackedDelivered,
    ackedRead,
    peerDeliveredSeq,
    peerReadSeq,
    readOutboxSeq,
    historyFloorSeq,
    updatedAt,
    snapshot.group_title ?? null,
    snapshot.group_avatar_asset ?? null,
    snapshot.speaking_mode ?? 'when_mentioned',
    snapshot.origin,
    existing?.clientOperationId ?? null,
    existing?.folderWorkspaceId ?? null,
    snapshot.closed_at ?? null,
    snapshot.closed_by_account_id ?? null,
    existing?.sidebarOrder ?? null,
    prefs.mutedUntil,
    prefs.preferencesVersion
  )

  replaceConversationMembersInDb(db, snapshot.id, snapshot.members)
  // A delayed sync response must not restore an older DM grant after the owner revokes it.
  const staleDirect = snapshot.kind === 'direct' && snapshot.version < version
  if (snapshot.bot_members !== undefined && !staleDirect) {
    replaceConversationBotMembersInDb(db, snapshot.id, snapshot.bot_members)
  }

  return { row: getStoredConversationInDb(db, snapshot.id)!, changed }
}

export function upsertServerMessageInDb(db: SyncDatabase, msg: MessageSnapshot): void {
  if (msg.deleted_at !== null) {
    db.prepare('DELETE FROM outbox WHERE client_id = ?').run(msg.client_message_id)
    db.prepare('DELETE FROM message WHERE client_id = ? OR (conv_id = ? AND server_seq = ?)').run(
      msg.client_message_id,
      msg.conversation_id,
      msg.conversation_sequence
    )
    return
  }

  db.prepare('DELETE FROM outbox WHERE client_id = ?').run(msg.client_message_id)
  const row = db
    .prepare('SELECT local_order, metadata_json FROM message WHERE client_id = ?')
    .get(msg.client_message_id)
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
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', NULL)
     ON CONFLICT(client_id) DO UPDATE SET
       conv_id = excluded.conv_id,
       server_id = excluded.server_id,
       server_seq = excluded.server_seq,
       sender = excluded.sender,
       sender_kind = excluded.sender_kind,
       sender_bot_id = excluded.sender_bot_id,
       kind = excluded.kind,
       body = excluded.body,
       mentions_json = excluded.mentions_json,
       metadata_json = excluded.metadata_json,
       created_at = excluded.created_at,
       state = 'sent',
       failure_reason = NULL`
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
    msg.created_at
  )

  db.prepare(
    `UPDATE conversation
     SET last_seq = MAX(last_seq, ?),
         updated_at = CASE WHEN updated_at > ? THEN updated_at ELSE ? END
     WHERE id = ?`
  ).run(msg.conversation_sequence, msg.created_at, msg.created_at, msg.conversation_id)
}

export function applyCursorEventInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  cursor: ConversationCursorSnapshot,
  readOutboxSeq: number | null
): boolean {
  const conv = getStoredConversationInDb(db, cursor.conversation_id)
  if (!conv) {
    return false
  }
  db.prepare(
    `UPDATE conversation_member
     SET last_delivered_seq = MAX(last_delivered_seq, ?),
         last_read_seq = MAX(last_read_seq, ?)
     WHERE conv_id = ? AND account_id = ?`
  ).run(
    cursor.last_delivered_sequence,
    cursor.last_read_sequence,
    cursor.conversation_id,
    cursor.account_id
  )

  if (cursor.account_id === viewerAccountId) {
    const ackedDelivered = Math.max(conv.ackedDeliveredSeq, cursor.last_delivered_sequence)
    const ackedRead = Math.max(conv.ackedReadSeq, cursor.last_read_sequence)
    const delivered = Math.max(conv.deliveredSeq, ackedDelivered)
    const read = Math.max(conv.readSeq, ackedRead)
    const outbox =
      readOutboxSeq !== null ? Math.max(conv.readOutboxSeq, readOutboxSeq) : conv.readOutboxSeq
    const changed =
      ackedDelivered !== conv.ackedDeliveredSeq ||
      ackedRead !== conv.ackedReadSeq ||
      delivered !== conv.deliveredSeq ||
      read !== conv.readSeq ||
      outbox !== conv.readOutboxSeq
    if (changed) {
      db.prepare(
        'UPDATE conversation SET delivered_seq = ?, read_seq = ?, acked_delivered_seq = ?, acked_read_seq = ?, read_outbox_seq = ? WHERE id = ?'
      ).run(delivered, read, ackedDelivered, ackedRead, outbox, conv.id)
    }
    return changed
  }
  const peerDelivered = Math.max(conv.peerDeliveredSeq, cursor.last_delivered_sequence)
  const peerRead = Math.max(conv.peerReadSeq, cursor.last_read_sequence)
  const outbox =
    readOutboxSeq !== null ? Math.max(conv.readOutboxSeq, readOutboxSeq) : conv.readOutboxSeq
  const changed =
    peerDelivered !== conv.peerDeliveredSeq ||
    peerRead !== conv.peerReadSeq ||
    outbox !== conv.readOutboxSeq
  if (changed) {
    db.prepare(
      'UPDATE conversation SET peer_delivered_seq = ?, peer_read_seq = ?, read_outbox_seq = ? WHERE id = ?'
    ).run(peerDelivered, peerRead, outbox, conv.id)
  }
  return changed
}
