// Group-specific SQLite helpers: member & bot-member persistence, offline pending_create groups,
// leave cleanup, bot session bindings, and legacy bot_groups migration tracking.
import type { AccountId } from '../../../shared/conversations/people'
import {
  ConversationIdSchema,
  type BotId,
  type BotMemberSpeakingModeView,
  type BotMentionableByView,
  type ConversationId,
  type GroupBotMemberView,
  type GroupPersonMemberView,
  type GroupSpeakingModeView
} from '../../../shared/conversations/chat-view'
import type { BotMemberSnapshot, MemberSnapshot } from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  parseBotMemberRow,
  parsePersonMemberRow,
  type StoredGroupCreateOutboxRow
} from './chat-store-schema'

export function replaceConversationMembersInDb(
  db: SyncDatabase,
  convId: ConversationId,
  members: readonly MemberSnapshot[]
): void {
  db.prepare('DELETE FROM conversation_member WHERE conv_id = ?').run(convId)
  const insert = db.prepare(
    `INSERT INTO conversation_member (
       conv_id, account_id, display_name, avatar_url, role, membership_state,
       version, last_delivered_seq, last_read_seq, joined_at, left_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const m of members) {
    insert.run(
      convId,
      m.account_id,
      m.display_name ?? '',
      m.avatar_url,
      m.role,
      m.membership_state,
      m.version,
      m.last_delivered_sequence,
      m.last_read_sequence,
      m.joined_at,
      m.left_at
    )
  }
}

export function replaceConversationBotMembersInDb(
  db: SyncDatabase,
  convId: ConversationId,
  botMembers: readonly BotMemberSnapshot[]
): void {
  db.prepare('DELETE FROM conversation_bot_member WHERE conv_id = ?').run(convId)
  const insert = db.prepare(
    `INSERT INTO conversation_bot_member (
       conv_id, bot_id, owner_account_id, invited_by_account_id, display_name,
       avatar_descriptor_json, agent_kind, access_scope, mentionable_by,
       speaking_mode, membership_state, version, host_online, joined_at, left_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const b of botMembers) {
    insert.run(
      convId,
      b.bot_id,
      b.owner_account_id,
      b.invited_by_account_id,
      b.display_name,
      JSON.stringify({
        source: b.avatar_descriptor.source,
        style: b.avatar_descriptor.style,
        seed: b.avatar_descriptor.seed,
        rendererVersion: b.avatar_descriptor.renderer_version ?? null,
        uploadedAsset: b.avatar_descriptor.uploaded_asset ?? null,
        version: b.avatar_descriptor.version ?? 1
      }),
      b.agent_kind,
      b.access_scope,
      b.mentionable_by,
      b.speaking_mode,
      b.membership_state,
      b.version,
      b.host_online ? 1 : 0,
      b.joined_at,
      b.left_at
    )
  }
}

export function listConversationMembersInDb(
  db: SyncDatabase,
  convId: ConversationId
): GroupPersonMemberView[] {
  return db
    .prepare(
      `SELECT account_id, display_name, avatar_url, role, membership_state,
              version, last_delivered_seq, last_read_seq, joined_at, left_at
       FROM conversation_member
       WHERE conv_id = ?
       ORDER BY joined_at ASC, account_id ASC`
    )
    .all(convId)
    .map(parsePersonMemberRow)
}

export function listConversationBotMembersInDb(
  db: SyncDatabase,
  convId: ConversationId
): GroupBotMemberView[] {
  return db
    .prepare(
      `SELECT bot_id, owner_account_id, invited_by_account_id, display_name,
              avatar_descriptor_json, agent_kind, access_scope, mentionable_by,
              speaking_mode, membership_state, version, host_online, joined_at, left_at
       FROM conversation_bot_member
       WHERE conv_id = ?
       ORDER BY joined_at ASC, bot_id ASC`
    )
    .all(convId)
    .map(parseBotMemberRow)
}

const CONV_CHILD_TABLES = [
  'outbox',
  'group_create_outbox',
  'message',
  'conversation_member',
  'conversation_bot_member',
  'group_bot_session_binding',
  'delegation'
] as const

export function deleteLocalConversationInDb(db: SyncDatabase, convId: ConversationId): boolean {
  for (const table of CONV_CHILD_TABLES) {
    db.prepare(`DELETE FROM ${table} WHERE conv_id = ?`).run(convId)
  }
  return db.prepare('DELETE FROM conversation WHERE id = ?').run(convId).changes > 0
}

export function createPendingGroupInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  args: {
    conversationId: ConversationId
    clientOperationId: string
    title: string
    speakingMode: GroupSpeakingModeView
    origin: 'native' | 'imported'
    folderWorkspaceId: string | null
    sidebarOrder: number | null
    memberAccountIds: readonly AccountId[]
    botMembers: readonly {
      botId: BotId
      displayName: string
      agentKind: string
      avatarSeed: string
      mentionableBy?: BotMentionableByView
      speakingMode?: BotMemberSpeakingModeView
      sessionId?: string
    }[]
    createdAt: string
    payloadJson: string
  }
): void {
  db.prepare(
    `INSERT INTO conversation (
       id, kind, peer_account_id, peer_active, version, last_seq,
       delivered_seq, read_seq, acked_delivered_seq, acked_read_seq,
       peer_delivered_seq, peer_read_seq, read_outbox_seq, history_floor_seq,
       updated_at, group_title, group_avatar_asset, speaking_mode, origin,
       sync_state, client_operation_id, folder_workspace_id, closed_at,
       closed_by_account_id, sidebar_order
     ) VALUES (?, 'group', NULL, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, ?, ?, NULL, ?, ?, 'pending_create', ?, ?, NULL, NULL, ?)`
  ).run(
    args.conversationId,
    args.createdAt,
    args.title,
    args.speakingMode,
    args.origin,
    args.clientOperationId,
    args.folderWorkspaceId,
    args.sidebarOrder
  )

  const insertMember = db.prepare(
    `INSERT OR IGNORE INTO conversation_member (
       conv_id, account_id, display_name, avatar_url, role, membership_state,
       version, last_delivered_seq, last_read_seq, joined_at, left_at
     ) VALUES (?, ?, '', NULL, ?, 'active', 1, 0, 0, ?, NULL)`
  )
  insertMember.run(args.conversationId, viewerAccountId, 'owner', args.createdAt)
  for (const accountId of args.memberAccountIds) {
    if (accountId !== viewerAccountId) {
      insertMember.run(args.conversationId, accountId, 'member', args.createdAt)
    }
  }

  const insertBot = db.prepare(
    `INSERT OR REPLACE INTO conversation_bot_member (
       conv_id, bot_id, owner_account_id, invited_by_account_id, display_name,
       avatar_descriptor_json, agent_kind, access_scope, mentionable_by,
       speaking_mode, membership_state, version, host_online, joined_at, left_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'participant_conversations', ?, ?, 'active', 1, 1, ?, NULL)`
  )
  const insertBinding = db.prepare(
    `INSERT OR REPLACE INTO group_bot_session_binding (conv_id, bot_id, session_id)
     VALUES (?, ?, ?)`
  )
  for (const bot of args.botMembers) {
    insertBot.run(
      args.conversationId,
      bot.botId,
      viewerAccountId,
      viewerAccountId,
      bot.displayName,
      JSON.stringify({
        source: 'generated',
        style: 'gaze-3d',
        seed: bot.avatarSeed,
        rendererVersion: null,
        uploadedAsset: null,
        version: 1
      }),
      bot.agentKind,
      bot.mentionableBy ?? 'members',
      bot.speakingMode ?? 'conversation',
      args.createdAt
    )
    if (bot.sessionId) {
      insertBinding.run(args.conversationId, bot.botId, bot.sessionId)
    }
  }

  db.prepare(
    `INSERT OR REPLACE INTO group_create_outbox (
       conv_id, client_operation_id, payload_json, attempts, next_at, last_error
     ) VALUES (?, ?, ?, 0, 0, NULL)`
  ).run(args.conversationId, args.clientOperationId, args.payloadJson)
}

export function listGroupCreateOutboxInDb(db: SyncDatabase): StoredGroupCreateOutboxRow[] {
  return db
    .prepare(
      `SELECT conv_id, client_operation_id, payload_json, attempts, next_at, last_error
       FROM group_create_outbox
       ORDER BY next_at ASC`
    )
    .all()
    .map((row) => ({
      convId: ConversationIdSchema.parse(String(row.conv_id)),
      clientOperationId: String(row.client_operation_id),
      payloadJson: String(row.payload_json),
      attempts: Number(row.attempts),
      nextAt: Number(row.next_at),
      lastError: row.last_error ? String(row.last_error) : null
    }))
}

export function completePendingGroupCreateInDb(
  db: SyncDatabase,
  provisionalConvId: ConversationId,
  canonicalConvId: ConversationId
): void {
  db.prepare('DELETE FROM group_create_outbox WHERE conv_id = ?').run(provisionalConvId)
  if (provisionalConvId !== canonicalConvId) {
    db.prepare('UPDATE message SET conv_id = ? WHERE conv_id = ?').run(
      canonicalConvId,
      provisionalConvId
    )
    db.prepare('UPDATE outbox SET conv_id = ? WHERE conv_id = ?').run(
      canonicalConvId,
      provisionalConvId
    )
    db.prepare('UPDATE group_bot_session_binding SET conv_id = ? WHERE conv_id = ?').run(
      canonicalConvId,
      provisionalConvId
    )
    db.prepare(
      'UPDATE legacy_bot_group_migration SET conversation_id = ? WHERE conversation_id = ?'
    ).run(canonicalConvId, provisionalConvId)
    db.prepare('DELETE FROM conversation_member WHERE conv_id = ?').run(provisionalConvId)
    db.prepare('DELETE FROM conversation_bot_member WHERE conv_id = ?').run(provisionalConvId)
    db.prepare('DELETE FROM conversation WHERE id = ?').run(provisionalConvId)
  } else {
    db.prepare("UPDATE conversation SET sync_state = 'synced' WHERE id = ?").run(canonicalConvId)
  }
}

export function recordGroupCreateRetryInDb(
  db: SyncDatabase,
  convId: ConversationId,
  attempts: number,
  nextAt: number,
  lastError: string
): void {
  db.prepare(
    'UPDATE group_create_outbox SET attempts = ?, next_at = ?, last_error = ? WHERE conv_id = ?'
  ).run(attempts, nextAt, lastError, convId)
}
