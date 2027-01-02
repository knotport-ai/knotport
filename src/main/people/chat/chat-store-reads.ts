// Read-side SQLite queries for projecting `DirectConversationView`, `GroupConversationView`, and history pages.
import type { AccountId } from '../../../shared/conversations/people'
import type {
  ChatHistoryPage,
  ConversationId,
  DirectConversationView,
  GroupConversationView,
  GroupHistoryPage
} from '../../../shared/conversations/chat-view'
import { interleaveUnsentBySendTime } from '../../../shared/conversations/message-send-order'
import type SyncDatabase from '../../sqlite/sync-database'
import { countNeedsYouDelegationsInDb } from './chat-store-delegation-ops'
import { listConversationBotMembersInDb, listConversationMembersInDb } from './chat-store-group-ops'
import { DEFAULT_HISTORY_PAGE_LIMIT } from './chat-store-ops'
import {
  parseConversationRow,
  parseMessageRow,
  projectConversationView,
  projectGroupConversationView,
  projectMessageView,
  type StoredConversationRow,
  type StoredMessageRow
} from './chat-store-schema'
import {
  CONVERSATION_COLUMNS,
  getStoredConversationInDb,
  MESSAGE_COLUMNS
} from './chat-store-upsert'

export { DEFAULT_HISTORY_PAGE_LIMIT }
export {
  advanceLocalReadSequenceInDb,
  applyHistoryPageInDb,
  listPendingCursorAcksInDb
} from './chat-store-history-ops'

// Rows that count and preview as main-chat activity. A discussion's turns live inside its card, so only
// the card's own origin message (which carries `discussion_thread_id` instead) is one of them. Only the
// top-level `discussion_id` or `exclude_from_unread` marks a turn, a bot's or its owner's who took over:
// the server strips both keys from anything else, so the same word nested or in a text must never hide a
// message.
const MAIN_CHAT_ROW_SQL = `metadata_json NOT LIKE '%"bot_invite_requested"%'
         AND NOT (CASE WHEN json_valid(metadata_json)
           THEN COALESCE(json_type(metadata_json, '$.discussion_id'), '') = 'text'
             OR COALESCE(json_type(metadata_json, '$.exclude_from_unread'), '') = 'true'
           ELSE 0 END)
         AND lower(trim(body)) != 'asked to bring a bot'`

function readUnreadAndLastMessageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conv: StoredConversationRow
): { unreadCount: number; lastRow: StoredMessageRow | null } {
  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) AS count FROM message
       WHERE conv_id = ? AND server_seq IS NOT NULL AND server_seq > ?
         AND (sender != ? OR sender_kind != 'person')
         AND sender_kind != 'system'
         AND kind NOT IN ('event', 'bot_invite_request')
         AND ${MAIN_CHAT_ROW_SQL}`
    )
    .get(conv.id, conv.readSeq, accountId)
  // What history has not brought here yet is unread until it proves otherwise; the count must not start low.
  const notLoaded = Math.max(0, Math.min(conv.historyFloorSeq - 1, conv.lastSeq) - conv.readSeq)
  const unreadCount = Math.max(
    Number(unreadRow?.count ?? 0) + notLoaded,
    conv.markedUnreadAt ? 1 : 0
  )

  const newestServer = db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM message
       WHERE conv_id = ? AND server_seq IS NOT NULL
         AND kind != 'bot_invite_request'
         AND ${MAIN_CHAT_ROW_SQL}
       ORDER BY server_seq DESC LIMIT 1`
    )
    .get(conv.id)
  const newestLocal = db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM message
       WHERE conv_id = ? AND server_seq IS NULL
         AND kind != 'bot_invite_request'
         AND ${MAIN_CHAT_ROW_SQL}
       ORDER BY local_order DESC LIMIT 1`
    )
    .get(conv.id)
  const sMsg = newestServer ? parseMessageRow(newestServer) : null
  const lMsg = newestLocal ? parseMessageRow(newestLocal) : null
  // Archived messages come before every message of this chat, whatever their times say.
  const localIsLast =
    lMsg && (!sMsg || (lMsg.state !== 'local' && lMsg.createdAt >= sMsg.createdAt))
  const lastRow = localIsLast ? lMsg : sMsg
  return { unreadCount, lastRow }
}

export function buildConversationViewInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conv: StoredConversationRow
): DirectConversationView {
  const { unreadCount, lastRow } = readUnreadAndLastMessageInDb(db, accountId, conv)
  const botMembers = listConversationBotMembersInDb(db, conv.id)
  return projectConversationView(conv, unreadCount, lastRow, accountId, botMembers)
}

export function buildGroupConversationViewInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conv: StoredConversationRow
): GroupConversationView {
  const { unreadCount, lastRow } = readUnreadAndLastMessageInDb(db, accountId, conv)
  const members = listConversationMembersInDb(db, conv.id)
  const botMembers = listConversationBotMembersInDb(db, conv.id)
  const needsYouCount = countNeedsYouDelegationsInDb(db, accountId, conv.id)
  return projectGroupConversationView(
    conv,
    unreadCount,
    lastRow,
    accountId,
    members,
    botMembers,
    needsYouCount
  )
}

export function listConversationsByPeerInDb(
  db: SyncDatabase,
  accountId: AccountId
): Partial<Record<AccountId, DirectConversationView>> {
  const rows = db
    .prepare(
      `SELECT ${CONVERSATION_COLUMNS} FROM conversation
       WHERE kind = 'direct' AND peer_account_id IS NOT NULL
       ORDER BY updated_at DESC`
    )
    .all()
  const result: Partial<Record<AccountId, DirectConversationView>> = {}
  for (const raw of rows) {
    const conv = parseConversationRow(raw)
    if (conv.peerAccountId) {
      result[conv.peerAccountId] = buildConversationViewInDb(db, accountId, conv)
    }
  }
  return result
}

export function listGroupConversationsInDb(
  db: SyncDatabase,
  accountId: AccountId
): GroupConversationView[] {
  const rows = db
    .prepare(
      `SELECT ${CONVERSATION_COLUMNS} FROM conversation
       WHERE kind = 'group'
       ORDER BY COALESCE(sidebar_order, 2147483647) ASC, updated_at DESC`
    )
    .all()
  return rows.map((raw) => buildGroupConversationViewInDb(db, accountId, parseConversationRow(raw)))
}

export function hasUndeliveredOutgoingInDb(db: SyncDatabase, accountId: AccountId): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS found
       FROM message m
       JOIN conversation c ON c.id = m.conv_id
       WHERE m.sender = ?
         AND m.sender_kind = 'person'
         AND m.server_seq IS NOT NULL
         AND m.server_seq > MAX(c.peer_delivered_seq, c.peer_read_seq, c.read_outbox_seq)
       LIMIT 1`
    )
    .get(accountId)
  return Boolean(row)
}

/** Newest first. */
function readArchivedRowsInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  before: number | null,
  limit: number
): StoredMessageRow[] {
  return db
    .prepare(
      `SELECT ${MESSAGE_COLUMNS} FROM message
       WHERE conv_id = ? AND local_order < ? AND server_seq IS NULL AND state = 'local'
       ORDER BY local_order DESC LIMIT ?`
    )
    .all(conversationId, Math.min(before ?? 0, 0), limit)
    .map(parseMessageRow)
}

function readPagedMessagesInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conv: StoredConversationRow,
  options: { beforeSequence?: number | null; limit?: number } = {}
) {
  const limit = Math.max(1, Math.min(200, options.limit ?? DEFAULT_HISTORY_PAGE_LIMIT))
  const before = options.beforeSequence ?? null
  const serverRows = (
    before === null
      ? db
          .prepare(
            `SELECT ${MESSAGE_COLUMNS} FROM message
             WHERE conv_id = ? AND server_seq IS NOT NULL
             ORDER BY server_seq DESC LIMIT ?`
          )
          .all(conv.id, limit + 1)
      : db
          .prepare(
            `SELECT ${MESSAGE_COLUMNS} FROM message
             WHERE conv_id = ? AND server_seq IS NOT NULL AND server_seq < ?
             ORDER BY server_seq DESC LIMIT ?`
          )
          .all(conv.id, before, limit + 1)
  ).map(parseMessageRow)

  const hasMoreLocal = serverRows.length > limit
  const slice = serverRows.slice(0, limit).toReversed()
  // A cursor inside the archive has passed everything this chat has on the service.
  const floorSeq = before !== null && before < 0 ? 1 : conv.historyFloorSeq
  const oldestReturnedSeq = slice[0]?.serverSeq ?? before ?? conv.lastSeq + 1
  const hasUnfetchedServerGap = floorSeq > 1 && oldestReturnedSeq <= floorSeq
  const needsServerFetch =
    conv.syncState === 'synced' &&
    conv.lastSeq > 0 &&
    floorSeq > 1 &&
    !hasMoreLocal &&
    (before === null || before <= floorSeq)

  // An older chat with the same person continues where this one's messages end.
  const room = limit - slice.length
  const archivedRows =
    hasMoreLocal || floorSeq > 1 ? [] : readArchivedRowsInDb(db, conv.id, before, room + 1)
  const archive = archivedRows.slice(0, room).toReversed()
  const hasMoreArchived = archivedRows.length > room

  const pendingRows =
    before === null
      ? db
          .prepare(
            `SELECT ${MESSAGE_COLUMNS} FROM message
             WHERE conv_id = ? AND server_seq IS NULL AND state != 'local'
             ORDER BY local_order ASC`
          )
          .all(conv.id)
          .map(parseMessageRow)
      : []

  const hasMore = hasMoreLocal || (floorSeq > 1 && oldestReturnedSeq >= floorSeq)
  const nextBeforeSequence = hasMoreArchived
    ? (archive[0]?.localOrder ?? slice[0]?.serverSeq ?? before)
    : hasMore
      ? (slice[0]?.serverSeq ?? (floorSeq > 1 ? floorSeq : null))
      : null

  return {
    messages: interleaveUnsentBySendTime([...archive, ...slice], pendingRows).map((m) =>
      projectMessageView(m, conv, accountId)
    ),
    nextBeforeSequence,
    hasMore: hasMoreArchived || (hasMore && nextBeforeSequence !== null && nextBeforeSequence > 1),
    needsServerFetch: needsServerFetch || (slice.length === 0 && hasUnfetchedServerGap),
    fetchBeforeSequence: before !== null ? before : (slice[0]?.serverSeq ?? null)
  }
}

export function readHistoryPageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conversationId: ConversationId,
  options: { beforeSequence?: number | null; limit?: number } = {}
): { view: ChatHistoryPage; needsServerFetch: boolean; fetchBeforeSequence: number | null } | null {
  const conv = getStoredConversationInDb(db, conversationId)
  if (!conv || conv.kind !== 'direct') {
    return null
  }
  const paged = readPagedMessagesInDb(db, accountId, conv, options)
  return {
    view: {
      conversation: buildConversationViewInDb(db, accountId, conv),
      messages: paged.messages,
      nextBeforeSequence: paged.nextBeforeSequence,
      hasMore: paged.hasMore
    },
    needsServerFetch: paged.needsServerFetch,
    fetchBeforeSequence: paged.fetchBeforeSequence
  }
}

export function readGroupHistoryPageInDb(
  db: SyncDatabase,
  accountId: AccountId,
  conversationId: ConversationId,
  options: { beforeSequence?: number | null; limit?: number } = {}
): {
  view: GroupHistoryPage
  needsServerFetch: boolean
  fetchBeforeSequence: number | null
} | null {
  const conv = getStoredConversationInDb(db, conversationId)
  if (!conv || conv.kind !== 'group') {
    return null
  }
  const paged = readPagedMessagesInDb(db, accountId, conv, options)
  return {
    view: {
      conversation: buildGroupConversationViewInDb(db, accountId, conv),
      messages: paged.messages,
      nextBeforeSequence: paged.nextBeforeSequence,
      hasMore: paged.hasMore
    },
    needsServerFetch: paged.needsServerFetch,
    fetchBeforeSequence: paged.fetchBeforeSequence
  }
}
