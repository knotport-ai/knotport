// Transactional application of `/v2/chat` bootstrap snapshots and sync event batches.
import type { AccountId } from '../../../shared/conversations/people'
import {
  ConversationIdSchema,
  type ConversationId,
  type MessageView
} from '../../../shared/conversations/chat-view'
import {
  parseSyncEventPayloadTolerant,
  type ChatBootstrapResponse,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import type SyncDatabase from '../../sqlite/sync-database'
import { upsertDelegationInDb } from './chat-store-delegation-ops'
import {
  currentChatIdInDb,
  replacedDirectChatInDb,
  unsettledDirectChatInDb,
  type UnsettledDirectChat
} from './chat-store-direct-replacement'
import { deleteLocalConversationInDb } from './chat-store-group-ops'
import { getStoredMessageInDb } from './chat-store-outbox-ops'
import { projectDeletedMessageView } from './chat-store-projectors'
import { projectMessageView } from './chat-store-schema'
import {
  applyConversationPreferencesInDb,
  applyCursorEventInDb,
  getStoredConversationInDb,
  upsertConversationSnapshotInDb,
  upsertServerMessageInDb
} from './chat-store-upsert'

export type SyncApplyOutcome = {
  touchedConversationIds: ConversationId[]
  appliedMessages?: MessageView[]
  incomingDeliveries: { conversationId: ConversationId; sequence: number }[]
  conversationsNeedingHistoryFill: ConversationId[]
  historyFloors?: Record<string, number>
  requiresBootstrap: boolean
  /** Settling which chat exists now lets the same batch apply, with nothing in it lost to a bootstrap. */
  unsettledChat?: UnsettledDirectChat
}

// A sync head says nothing about history downloads that failed after it was committed.
// Keep the database floor as the sole resume point, including after a process restart.
function unreadHistoryGaps(
  db: SyncDatabase
): Pick<SyncApplyOutcome, 'conversationsNeedingHistoryFill' | 'historyFloors'> {
  const rows = db
    .prepare(
      'SELECT id,history_floor_seq,last_seq FROM conversation WHERE history_floor_seq > read_seq + 1 AND last_seq > read_seq'
    )
    .all()
  const ids: ConversationId[] = []
  const floors: Record<string, number> = {}
  for (const row of rows) {
    const id = ConversationIdSchema.parse(row.id)
    ids.push(id)
    // Before the first history page, the bootstrap may have omitted the newest message.
    if (Number(row.history_floor_seq) < Number(row.last_seq)) {
      floors[id] = Number(row.history_floor_seq)
    }
  }
  return { conversationsNeedingHistoryFill: ids, ...(ids.length ? { historyFloors: floors } : {}) }
}

export function applyBootstrapInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  bootstrap: ChatBootstrapResponse
): SyncApplyOutcome {
  const touched = new Set<ConversationId>()
  const deliveries = new Map<ConversationId, number>()

  for (const snapshot of bootstrap.conversations) {
    const upserted = upsertConversationSnapshotInDb(db, viewerAccountId, snapshot, {
      allowHistoryGapReset: true,
      isCurrent: true
    })
    if (!upserted) {
      continue
    }
    touched.add(snapshot.id)
    if (upserted.row.lastSeq > upserted.row.ackedDeliveredSeq) {
      deliveries.set(snapshot.id, upserted.row.lastSeq)
    }
  }
  for (const latest of bootstrap.latest_messages) {
    upsertServerMessageInDb(db, latest)
    touched.add(latest.conversation_id)
  }
  db.prepare(
    `INSERT INTO sync_head(account, cursor, stream_seq) VALUES (?, ?, ?)
     ON CONFLICT(account) DO UPDATE SET cursor = excluded.cursor, stream_seq = excluded.stream_seq`
  ).run(viewerAccountId, bootstrap.next_cursor, bootstrap.last_stream_seq)

  return {
    touchedConversationIds: [...touched],
    incomingDeliveries: [...deliveries.entries()].map(([conversationId, sequence]) => ({
      conversationId,
      sequence
    })),
    ...unreadHistoryGaps(db),
    requiresBootstrap: false
  }
}

const BOOTSTRAP_REQUIRED: SyncApplyOutcome = {
  touchedConversationIds: [],
  incomingDeliveries: [],
  conversationsNeedingHistoryFill: [],
  requiresBootstrap: true
}

/** Applies all of the events and moves the cursor past them, or changes nothing and asks for a bootstrap. */
export function applySyncBatchInDb(
  ...args: Parameters<typeof applySyncEventsInDb>
): SyncApplyOutcome {
  const [db] = args
  db.exec('SAVEPOINT chat_sync_batch')
  const outcome = applySyncEventsInDb(...args)
  if (outcome.requiresBootstrap) {
    db.exec('ROLLBACK TO chat_sync_batch')
  }
  db.exec('RELEASE chat_sync_batch')
  return outcome
}

function applySyncEventsInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  events: readonly SyncEventSnapshot[],
  nextCursor: string,
  lastStreamSeq: number
): SyncApplyOutcome {
  const touched = new Set<ConversationId>()
  const appliedMessages: MessageView[] = []
  const deliveries = new Map<ConversationId, number>()

  for (const event of events) {
    const parsed = parseSyncEventPayloadTolerant(event, (failure) =>
      console.warn('[people-chat] sync event payload not readable:', failure)
    )
    if (parsed.kind === 'unknown') {
      if (parsed.critical) {
        return BOOTSTRAP_REQUIRED
      }
      continue
    }
    const unsettledChat =
      'conversation' in parsed
        ? unsettledDirectChatInDb(db, viewerAccountId, parsed.conversation)
        : null
    if (unsettledChat) {
      return { ...BOOTSTRAP_REQUIRED, unsettledChat }
    }
    if (parsed.kind === 'conversation.created' || parsed.kind === 'conversation.updated') {
      if (upsertConversationSnapshotInDb(db, viewerAccountId, parsed.conversation)) {
        touched.add(parsed.conversation.id)
      }
    } else if (parsed.kind === 'message.edited') {
      const message = parsed.message
      const conv = getStoredConversationInDb(db, currentChatIdInDb(db, message.conversation_id))
      if (conv && upsertServerMessageInDb(db, message)) {
        touched.add(conv.id)
        const stored = getStoredMessageInDb(db, message.client_message_id)
        if (stored) {
          appliedMessages.push(projectMessageView(stored, conv, viewerAccountId))
        } else if (message.deleted_at) {
          appliedMessages.push(projectDeletedMessageView(message, conv.id))
        }
      }
    } else if (parsed.kind === 'message.created') {
      const replacedBy = replacedDirectChatInDb(db, parsed.message.conversation_id)
      const conv = replacedBy
        ? getStoredConversationInDb(db, replacedBy.id)
        : (upsertConversationSnapshotInDb(db, viewerAccountId, parsed.conversation)?.row ?? null)
      upsertServerMessageInDb(db, parsed.message)
      touched.add(replacedBy?.id ?? parsed.message.conversation_id)
      if (parsed.message.deleted_at === null && conv) {
        const storedMsg = getStoredMessageInDb(db, parsed.message.client_message_id)
        if (storedMsg) {
          appliedMessages.push(projectMessageView(storedMsg, conv, viewerAccountId))
        }
      }
      if (
        !replacedBy &&
        (parsed.message.sender_account_id !== viewerAccountId ||
          parsed.message.sender_kind !== 'person') &&
        parsed.message.conversation_sequence > (conv?.ackedDeliveredSeq ?? 0)
      ) {
        const prev = deliveries.get(parsed.message.conversation_id) ?? 0
        deliveries.set(
          parsed.message.conversation_id,
          Math.max(prev, parsed.message.conversation_sequence)
        )
      }
    } else if (parsed.kind === 'message.deleted') {
      upsertConversationSnapshotInDb(db, viewerAccountId, parsed.conversation)
      upsertServerMessageInDb(db, parsed.message)
      const chatId = currentChatIdInDb(db, parsed.message.conversation_id)
      touched.add(chatId)
      // Windows know a message by its client ID, which a copy in the newer chat shares.
      if (!getStoredMessageInDb(db, parsed.message.client_message_id)) {
        appliedMessages.push(projectDeletedMessageView(parsed.message, chatId))
      }
    } else if (parsed.kind === 'conversation.preferences_updated') {
      if (
        parsed.preferences.account_id === viewerAccountId &&
        applyConversationPreferencesInDb(db, parsed.preferences)
      ) {
        touched.add(parsed.preferences.conversation_id)
      }
    } else if (parsed.kind === 'delivery_cursor.updated') {
      if (applyCursorEventInDb(db, viewerAccountId, parsed.cursor, null)) {
        touched.add(parsed.cursor.conversation_id)
      }
    } else if (parsed.kind === 'read_cursor.updated') {
      if (
        applyCursorEventInDb(
          db,
          viewerAccountId,
          parsed.cursor,
          parsed.readOutbox?.sequence ?? null
        )
      ) {
        touched.add(parsed.cursor.conversation_id)
      }
    } else if (
      parsed.kind === 'delegation.created' ||
      parsed.kind === 'delegation.updated' ||
      parsed.kind === 'discussion.updated'
    ) {
      touched.add(upsertDelegationInDb(db, parsed.delegation).conversationId)
    } else if (parsed.kind === 'membership.left' || parsed.kind === 'membership.removed') {
      const existing = getStoredConversationInDb(db, parsed.conversation_id)
      if (existing?.kind === 'group') {
        if (parsed.account_id === viewerAccountId) {
          // Only drop the local copy when the viewer themselves left or was removed.
          deleteLocalConversationInDb(db, parsed.conversation_id)
        } else {
          // Another member departed: keep the group visible and mark that member and their bots inactive.
          const nextState = parsed.kind === 'membership.left' ? 'left' : 'removed'
          db.prepare(
            `UPDATE conversation_member
             SET membership_state = ?, version = MAX(version, ?)
             WHERE conv_id = ? AND account_id = ?`
          ).run(nextState, parsed.version, parsed.conversation_id, parsed.account_id)
          db.prepare(
            `UPDATE conversation_bot_member
             SET membership_state = ?, version = MAX(version, ?)
             WHERE conv_id = ? AND owner_account_id = ? AND membership_state = 'active'`
          ).run(nextState, parsed.version, parsed.conversation_id, parsed.account_id)
          for (const botId of parsed.removed_bot_ids ?? []) {
            db.prepare(
              `UPDATE conversation_bot_member
               SET membership_state = ?, version = MAX(version, ?)
               WHERE conv_id = ? AND bot_id = ?`
            ).run(nextState, parsed.version, parsed.conversation_id, botId)
          }
          db.prepare('UPDATE conversation SET version = MAX(version, ?) WHERE id = ?').run(
            parsed.version,
            parsed.conversation_id
          )
        }
        touched.add(parsed.conversation_id)
      } else {
        db.prepare(
          'UPDATE conversation SET peer_active = 0, version = MAX(version, ?) WHERE id = ?'
        ).run(parsed.version, parsed.conversation_id)
        touched.add(parsed.conversation_id)
      }
    }
  }

  db.prepare(
    `INSERT INTO sync_head(account, cursor, stream_seq) VALUES (?, ?, ?)
     ON CONFLICT(account) DO UPDATE SET cursor = excluded.cursor, stream_seq = excluded.stream_seq`
  ).run(viewerAccountId, nextCursor, lastStreamSeq)

  return {
    touchedConversationIds: [...touched],
    ...(appliedMessages.length > 0 ? { appliedMessages } : {}),
    incomingDeliveries: [...deliveries.entries()].map(([conversationId, sequence]) => ({
      conversationId,
      sequence
    })),
    ...unreadHistoryGaps(db),
    requiresBootstrap: false
  }
}
