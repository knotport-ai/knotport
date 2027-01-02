// SQLite delegation persistence operations for `chat_store.sqlite` (runs inside the store worker).
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema,
  type ConversationId,
  type DelegationId
} from '../../../shared/conversations/chat-view'
import {
  DelegationParticipantKindWire,
  DelegationPurposeWire,
  DelegationResumeStateWire,
  DelegationStateWire,
  type DelegationSnapshot,
  type DelegationView
} from '../../../shared/conversations/delegation-wire'
import { isOpenDelegationState } from '../../../shared/conversations/delegation-state'
import {
  DiscussionSnapshotWire,
  toDiscussionView,
  type DiscussionView
} from '../../../shared/conversations/discussion'
import type SyncDatabase from '../../sqlite/sync-database'
import { currentChatIdInDb } from './chat-store-direct-replacement'

function parseAttachmentIds(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

function parseDiscussion(raw: unknown, delegationOpen: boolean): DiscussionView | null {
  if (typeof raw !== 'string' || !raw) {
    return null
  }
  try {
    const parsed = DiscussionSnapshotWire.safeParse(JSON.parse(raw))
    return parsed.success ? toDiscussionView(parsed.data, delegationOpen) : null
  } catch {
    return null
  }
}

function parseDelegationRow(row: Record<string, unknown>): DelegationView {
  const state = DelegationStateWire.parse(String(row.state))
  const discussion = parseDiscussion(row.discussion_json, isOpenDelegationState(state))
  return {
    id: DelegationIdSchema.parse(String(row.id)),
    conversationId: ConversationIdSchema.parse(String(row.conv_id)),
    originMessageId: ServerMessageIdSchema.parse(String(row.origin_message_id)),
    clientOperationId: String(row.client_operation_id),
    fromKind: DelegationParticipantKindWire.parse(String(row.from_kind)),
    fromAccountId: AccountIdSchema.parse(String(row.from_account_id)),
    fromBotId: row.from_bot_id ? BotIdSchema.parse(String(row.from_bot_id)) : null,
    toKind: DelegationParticipantKindWire.parse(String(row.to_kind)),
    toAccountId: AccountIdSchema.parse(String(row.to_account_id)),
    toBotId: row.to_bot_id ? BotIdSchema.parse(String(row.to_bot_id)) : null,
    passedFromBotId: row.passed_from_bot_id
      ? BotIdSchema.parse(String(row.passed_from_bot_id))
      : null,
    purpose: DelegationPurposeWire.parse(String(row.purpose)),
    subject: String(row.subject),
    details: String(row.details ?? ''),
    passToOwner: Number(row.pass_to_owner) !== 0,
    state,
    resumeTo: row.resume_to ? DelegationResumeStateWire.parse(String(row.resume_to)) : null,
    questionText: row.question_text ? String(row.question_text) : null,
    questionAskerKind: row.question_asker_kind
      ? DelegationParticipantKindWire.parse(String(row.question_asker_kind))
      : null,
    questionAskerId: row.question_asker_id ? String(row.question_asker_id) : null,
    resultText: row.result_text ? String(row.result_text) : null,
    resultAttachmentIds: parseAttachmentIds(row.result_attachment_ids_json),
    declineReason: row.decline_reason ? String(row.decline_reason) : null,
    version: Number(row.version),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    settledAt: row.settled_at ? String(row.settled_at) : null,
    ...(row.item_number ? { itemNumber: Number(row.item_number) } : {}),
    ...(discussion ? { discussion } : {})
  }
}

export function upsertDelegationInDb(
  db: SyncDatabase,
  snapshot: DelegationSnapshot
): DelegationView {
  db.prepare(
    `INSERT INTO delegation (
       id, conv_id, origin_message_id, client_operation_id,
       from_kind, from_account_id, from_bot_id,
       to_kind, to_account_id, to_bot_id, passed_from_bot_id,
       purpose, subject, details, pass_to_owner,
       state, resume_to, question_text, question_asker_kind, question_asker_id,
       result_text, result_attachment_ids_json, decline_reason,
       version, created_at, updated_at, settled_at, discussion_json,
       item_number
     ) VALUES (
       ?, ?, ?, ?,
       ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?
     )
     ON CONFLICT(id) DO UPDATE SET
       to_kind = excluded.to_kind,
       to_account_id = excluded.to_account_id,
       to_bot_id = excluded.to_bot_id,
       passed_from_bot_id = excluded.passed_from_bot_id,
       pass_to_owner = excluded.pass_to_owner,
       state = excluded.state,
       resume_to = excluded.resume_to,
       question_text = excluded.question_text,
       question_asker_kind = excluded.question_asker_kind,
       question_asker_id = excluded.question_asker_id,
       result_text = excluded.result_text,
       result_attachment_ids_json = excluded.result_attachment_ids_json,
       decline_reason = excluded.decline_reason,
       version = excluded.version,
       updated_at = excluded.updated_at,
       settled_at = excluded.settled_at,
       discussion_json = COALESCE(excluded.discussion_json, delegation.discussion_json),
       item_number = COALESCE(excluded.item_number, delegation.item_number)
     WHERE excluded.version >= delegation.version`
  ).run(
    snapshot.delegation_id,
    currentChatIdInDb(db, snapshot.conversation_id),
    snapshot.origin_message_id,
    snapshot.client_operation_id,
    snapshot.from_kind,
    snapshot.from_account_id,
    snapshot.from_bot_id,
    snapshot.to_kind,
    snapshot.to_account_id,
    snapshot.to_bot_id,
    snapshot.passed_from_bot_id,
    snapshot.purpose,
    snapshot.subject,
    snapshot.details,
    snapshot.pass_to_owner ? 1 : 0,
    snapshot.state,
    snapshot.resume_to,
    snapshot.question_text,
    snapshot.question_asker_kind,
    snapshot.question_asker_id,
    snapshot.result_text,
    JSON.stringify(snapshot.result_attachment_ids),
    snapshot.decline_reason,
    snapshot.version,
    snapshot.created_at,
    snapshot.updated_at,
    snapshot.settled_at,
    snapshot.discussion ? JSON.stringify(snapshot.discussion) : null,
    snapshot.item_number ?? null
  )
  return getDelegationInDb(db, snapshot.delegation_id)!
}

export function getDelegationInDb(
  db: SyncDatabase,
  delegationId: DelegationId
): DelegationView | null {
  const row = db.prepare('SELECT * FROM delegation WHERE id = ?').get(delegationId)
  return row ? parseDelegationRow(row) : null
}

export function listDelegationsInDb(
  db: SyncDatabase,
  conversationId: ConversationId,
  stateFilter: 'open' | 'settled' | 'all' = 'all',
  limit = 100
): DelegationView[] {
  const clamped = Math.max(1, Math.min(200, Math.trunc(limit)))
  const whereState =
    stateFilter === 'open'
      ? "AND state IN ('requested', 'accepted', 'asked_back')"
      : stateFilter === 'settled'
        ? "AND state IN ('done', 'declined', 'withdrawn', 'failed')"
        : ''
  const rows = db
    .prepare(
      `SELECT * FROM delegation
       WHERE conv_id = ? ${whereState}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
    .all(conversationId, clamped)
  return rows.map((row) => parseDelegationRow(row))
}

export function countNeedsYouDelegationsInDb(
  db: SyncDatabase,
  viewerAccountId: AccountId,
  conversationId: ConversationId
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM delegation
       WHERE conv_id = ?
         AND (
           (state = 'requested' AND to_kind = 'person' AND to_account_id = ?)
           OR (state = 'asked_back' AND from_account_id = ?)
         )`
    )
    .get(conversationId, viewerAccountId, viewerAccountId)
  return Number(row?.cnt ?? 0)
}
