// SQLite schema DDL and strict row mappers for the account-isolated Private Copilot store.
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type {
  PrivateCopilotConversationConfig,
  PrivateCopilotConversationKind,
  PrivateCopilotNotification,
  PrivateCopilotSuggestion,
  PrivateCopilotSuggestionStatus,
  PrivateCopilotTask,
  PrivateCopilotTaskStatus
} from '../../../shared/conversations/private-copilot'
import type { SqliteRow } from '../../sqlite/sqlite-statement'

export const PRIVATE_COPILOT_DDL = `
  CREATE TABLE IF NOT EXISTS copilot_configs (
    conversation_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    paused INTEGER NOT NULL DEFAULT 0,
    preferred_bot_id TEXT,
    enabled_at_seq INTEGER NOT NULL DEFAULT 0,
    enabled_at_ms INTEGER,
    updated_at_ms INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS processed_messages (
    conversation_id TEXT NOT NULL,
    source_message_key TEXT NOT NULL,
    server_id TEXT,
    client_id TEXT,
    server_seq INTEGER,
    outcome TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, source_message_key)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pc_proc_server
    ON processed_messages(conversation_id, server_id) WHERE server_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pc_proc_client
    ON processed_messages(conversation_id, client_id) WHERE client_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_pc_proc_seq
    ON processed_messages(conversation_id, server_seq) WHERE server_seq IS NOT NULL;

  CREATE TABLE IF NOT EXISTS private_suggestions (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    conversation_kind TEXT NOT NULL CHECK(conversation_kind IN ('group','direct')),
    source_message_key TEXT NOT NULL,
    source_server_id TEXT,
    source_client_id TEXT NOT NULL,
    source_server_seq INTEGER,
    source_sender_id TEXT NOT NULL,
    source_sender_name TEXT NOT NULL,
    source_excerpt TEXT NOT NULL,
    source_link TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    evidence TEXT NOT NULL,
    suggested_scope TEXT NOT NULL,
    draft_reply TEXT,
    status TEXT NOT NULL CHECK(status IN ('pending','saved','delegated','dismissed')),
    estimated_cost_micro_usd INTEGER NOT NULL DEFAULT 0,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    UNIQUE(conversation_id, source_message_key)
  );
  CREATE INDEX IF NOT EXISTS idx_pc_suggestions_conv
    ON private_suggestions(conversation_id, created_at_ms DESC);

  CREATE TABLE IF NOT EXISTS private_tasks (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    conversation_kind TEXT NOT NULL CHECK(conversation_kind IN ('group','direct')),
    suggestion_id TEXT,
    source_message_key TEXT NOT NULL,
    source_link TEXT NOT NULL,
    source_client_id TEXT,
    bot_item_uid TEXT NOT NULL,
    target_bot_id TEXT NOT NULL,
    target_bot_name TEXT NOT NULL,
    delegated_session_id TEXT,
    provider_agent TEXT,
    provider_model TEXT,
    title TEXT NOT NULL,
    scope TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('planned','working','done','canceled')),
    progress_note TEXT,
    result_summary TEXT,
    created_at_ms INTEGER NOT NULL,
    updated_at_ms INTEGER NOT NULL,
    UNIQUE(conversation_id, source_message_key)
  );
  CREATE INDEX IF NOT EXISTS idx_pc_tasks_conv
    ON private_tasks(conversation_id, updated_at_ms DESC);

  CREATE TABLE IF NOT EXISTS private_notifications (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('suggestion','task_update','task_done')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    source_link TEXT NOT NULL,
    created_at_ms INTEGER NOT NULL,
    read_at_ms INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_pc_notifications_conv
    ON private_notifications(conversation_id, created_at_ms DESC);

  CREATE TABLE IF NOT EXISTS budget_ledger (
    day_key TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    eval_count INTEGER NOT NULL DEFAULT 0,
    spent_micro_usd INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day_key, conversation_id)
  );
`

function str(row: SqliteRow, col: string): string {
  const value = row[col]
  return typeof value === 'string' ? value : String(value ?? '')
}

function optStr(row: SqliteRow, col: string): string | null {
  const value = row[col]
  return typeof value === 'string' ? value : null
}

function num(row: SqliteRow, col: string): number {
  const value = row[col]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : 0
}

function optNum(row: SqliteRow, col: string): number | null {
  const value = row[col]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : null
}

function convKind(raw: string): PrivateCopilotConversationKind {
  return raw === 'direct' ? 'direct' : 'group'
}

const SUGGESTION_STATUSES: readonly PrivateCopilotSuggestionStatus[] = [
  'pending',
  'saved',
  'delegated',
  'dismissed'
]

const TASK_STATUSES: readonly PrivateCopilotTaskStatus[] = [
  'planned',
  'working',
  'done',
  'canceled'
]

const NOTIFICATION_KINDS: readonly PrivateCopilotNotification['kind'][] = [
  'suggestion',
  'task_update',
  'task_done'
]

export function mapConfigRow(row: SqliteRow): PrivateCopilotConversationConfig {
  const preferred = optStr(row, 'preferred_bot_id')
  return {
    conversationId: ConversationIdSchema.parse(str(row, 'conversation_id')),
    enabled: num(row, 'enabled') === 1,
    paused: num(row, 'paused') === 1,
    preferredBotId: preferred ? BotIdSchema.parse(preferred) : null,
    enabledAtSequence: num(row, 'enabled_at_seq'),
    enabledAtMs: optNum(row, 'enabled_at_ms'),
    updatedAtMs: num(row, 'updated_at_ms')
  }
}

export function mapSuggestionRow(row: SqliteRow): PrivateCopilotSuggestion {
  const serverId = optStr(row, 'source_server_id')
  const rawStatus = str(row, 'status')
  return {
    id: str(row, 'id'),
    conversationId: ConversationIdSchema.parse(str(row, 'conversation_id')),
    conversationKind: convKind(str(row, 'conversation_kind')),
    sourceMessageKey: str(row, 'source_message_key'),
    sourceServerId: serverId ? ServerMessageIdSchema.parse(serverId) : null,
    sourceClientId: ClientMessageIdSchema.parse(str(row, 'source_client_id')),
    sourceServerSeq: optNum(row, 'source_server_seq'),
    sourceSenderId: AccountIdSchema.parse(str(row, 'source_sender_id')),
    sourceSenderName: str(row, 'source_sender_name'),
    sourceExcerpt: str(row, 'source_excerpt'),
    sourceLink: str(row, 'source_link'),
    title: str(row, 'title'),
    summary: str(row, 'summary'),
    evidence: str(row, 'evidence'),
    suggestedScope: str(row, 'suggested_scope'),
    draftReply: optStr(row, 'draft_reply'),
    status: SUGGESTION_STATUSES.find((entry) => entry === rawStatus) ?? 'pending',
    estimatedCostMicroUsd: num(row, 'estimated_cost_micro_usd'),
    createdAtMs: num(row, 'created_at_ms'),
    updatedAtMs: num(row, 'updated_at_ms')
  }
}

export function mapTaskRow(row: SqliteRow): PrivateCopilotTask {
  const sourceClient = optStr(row, 'source_client_id')
  const rawStatus = str(row, 'status')
  return {
    id: str(row, 'id'),
    conversationId: ConversationIdSchema.parse(str(row, 'conversation_id')),
    conversationKind: convKind(str(row, 'conversation_kind')),
    suggestionId: optStr(row, 'suggestion_id'),
    sourceMessageKey: str(row, 'source_message_key'),
    sourceLink: str(row, 'source_link'),
    sourceClientId: sourceClient ? ClientMessageIdSchema.parse(sourceClient) : null,
    botItemUid: str(row, 'bot_item_uid'),
    targetBotId: str(row, 'target_bot_id'),
    targetBotName: str(row, 'target_bot_name'),
    delegatedSessionId: optStr(row, 'delegated_session_id'),
    providerAgent: optStr(row, 'provider_agent'),
    providerModel: optStr(row, 'provider_model'),
    title: str(row, 'title'),
    scope: str(row, 'scope'),
    status: TASK_STATUSES.find((entry) => entry === rawStatus) ?? 'planned',
    progressNote: optStr(row, 'progress_note'),
    resultSummary: optStr(row, 'result_summary'),
    createdAtMs: num(row, 'created_at_ms'),
    updatedAtMs: num(row, 'updated_at_ms')
  }
}

export function mapNotificationRow(row: SqliteRow): PrivateCopilotNotification {
  const rawKind = str(row, 'kind')
  return {
    id: str(row, 'id'),
    conversationId: ConversationIdSchema.parse(str(row, 'conversation_id')),
    kind: NOTIFICATION_KINDS.find((entry) => entry === rawKind) ?? 'suggestion',
    title: str(row, 'title'),
    body: str(row, 'body'),
    sourceLink: str(row, 'source_link'),
    createdAtMs: num(row, 'created_at_ms'),
    readAtMs: optNum(row, 'read_at_ms')
  }
}
