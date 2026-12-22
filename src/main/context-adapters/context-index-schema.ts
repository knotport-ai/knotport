import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  CONNECTOR_PRINCIPAL_TYPES,
  type ContextAuditRecord,
  type ContextItem,
  type WriteApprovalReplay,
  type WriteApprovalRequest
} from '../../shared/context-adapters/types'

export const CONTEXT_INDEX_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS context_items (
    id TEXT PRIMARY KEY,
    connector_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    snippet TEXT NOT NULL,
    body TEXT NOT NULL,
    authors_json TEXT NOT NULL,
    participants_json TEXT NOT NULL,
    timestamp INTEGER NOT NULL,
    source_url TEXT,
    thread_id TEXT,
    metadata_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_context_items_connector_ts
    ON context_items (connector_id, timestamp DESC);

  CREATE INDEX IF NOT EXISTS idx_context_items_account
    ON context_items (connector_id, account_id);

  CREATE VIRTUAL TABLE IF NOT EXISTS context_items_fts USING fts5(
    item_id UNINDEXED,
    title,
    snippet,
    body,
    authors,
    participants,
    tokenize = 'unicode61'
  );

  CREATE TABLE IF NOT EXISTS context_sync_cursors (
    connector_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    cursor TEXT,
    last_synced_at INTEGER,
    last_error TEXT,
    PRIMARY KEY (connector_id, account_id)
  );

  CREATE TABLE IF NOT EXISTS bot_connector_permissions (
    bot_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    allowed_repos_json TEXT,
    updated_at INTEGER NOT NULL,
    principal_type TEXT NOT NULL DEFAULT 'bot',
    scope_json TEXT,
    origin TEXT NOT NULL DEFAULT 'explicit',
    PRIMARY KEY (bot_id, connector_id)
  );

  CREATE TABLE IF NOT EXISTS connector_grant_seeds (
    principal_key TEXT PRIMARY KEY,
    seeded_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS connector_grant_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS context_audit_log (
    id TEXT PRIMARY KEY,
    timestamp INTEGER NOT NULL,
    bot_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    decision TEXT NOT NULL,
    reason TEXT NOT NULL,
    caller_is_owner INTEGER NOT NULL,
    purpose TEXT,
    principal_type TEXT NOT NULL DEFAULT 'bot'
  );

  CREATE TABLE IF NOT EXISTS write_approval_requests (
    id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    connector_id TEXT NOT NULL,
    account_id TEXT,
    action TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    summary TEXT NOT NULL,
    idempotency_key TEXT,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER,
    resolved_at INTEGER,
    rejection_reason TEXT,
    execution_result_json TEXT,
    execution_error TEXT,
    principal_type TEXT NOT NULL DEFAULT 'bot',
    requester_label TEXT,
    replay_json TEXT,
    digest TEXT,
    origin_session_id TEXT
  );
`

const ContextItemKindSchema = lazyZodSchema(() =>
  z.enum([
    'email',
    'calendar_event',
    'document',
    'issue',
    'pull_request',
    'comment',
    'message',
    'chat_message',
    'memory_entry',
    'file'
  ])
)

export const ContextItemRowSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    connector_id: z.string(),
    account_id: z.string(),
    kind: ContextItemKindSchema,
    title: z.string(),
    snippet: z.string(),
    body: z.string(),
    authors_json: z.string(),
    participants_json: z.string(),
    timestamp: z.number(),
    source_url: z.string().nullable(),
    thread_id: z.string().nullable(),
    metadata_json: z.string(),
    updated_at: z.number(),
    rank: z.number().optional()
  })
)

export const SyncCursorRowSchema = lazyZodSchema(() =>
  z.object({
    connector_id: z.string(),
    account_id: z.string(),
    cursor: z.string().nullable(),
    last_synced_at: z.number().nullable(),
    last_error: z.string().nullable()
  })
)

export const AuditRowSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    timestamp: z.number(),
    bot_id: z.string(),
    connector_id: z.string(),
    operation: z.enum(['read', 'write']),
    decision: z.enum(['allow', 'deny', 'requires_approval']),
    reason: z.enum([
      'allowed',
      'requires_write_approval',
      'connector_off',
      'write_forbidden',
      'non_owner_denied',
      'repo_not_allowed',
      'account_not_allowed',
      'approval_mismatch',
      'client_revoked'
    ]),
    caller_is_owner: z.number(),
    purpose: z.string().nullable(),
    principal_type: z.enum(CONNECTOR_PRINCIPAL_TYPES)
  })
)

export const ApprovalRowSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    bot_id: z.string(),
    connector_id: z.string(),
    account_id: z.string().nullable(),
    action: z.string(),
    payload_json: z.string(),
    summary: z.string(),
    idempotency_key: z.string().nullable(),
    status: z.enum(['pending', 'approved', 'rejected', 'executed', 'failed', 'expired']),
    created_at: z.number(),
    expires_at: z.number().nullable().optional(),
    resolved_at: z.number().nullable(),
    rejection_reason: z.string().nullable().optional(),
    execution_result_json: z.string().nullable().optional(),
    execution_error: z.string().nullable().optional(),
    principal_type: z.enum(CONNECTOR_PRINCIPAL_TYPES),
    requester_label: z.string().nullable(),
    replay_json: z.string().nullable(),
    digest: z.string().nullable(),
    origin_session_id: z.string().nullable()
  })
)

const REPLAY_SCHEMA_VERSION = 1

const ReplaySchema = lazyZodSchema(() =>
  z.object({
    schemaVersion: z.literal(REPLAY_SCHEMA_VERSION),
    method: z.string(),
    params: z.record(z.string(), z.unknown())
  })
)

export function replayJson(replay: WriteApprovalReplay): string {
  return JSON.stringify({ schemaVersion: REPLAY_SCHEMA_VERSION, ...replay })
}

/** Undefined for a replay this build can't read: that request must never run as something else. */
function parseReplay(raw: string | null): WriteApprovalReplay | undefined {
  if (raw === null) {
    return undefined
  }
  try {
    const parsed = ReplaySchema.safeParse(JSON.parse(raw))
    return parsed.success ? { method: parsed.data.method, params: parsed.data.params } : undefined
  } catch {
    return undefined
  }
}

const StringArraySchema = lazyZodSchema(() => z.array(z.string()))
const RecordSchema = lazyZodSchema(() => z.record(z.string(), z.unknown()))

export function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed = StringArraySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function parseJsonRecord(raw: string): Record<string, unknown> {
  try {
    const parsed = RecordSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

export function mapItemRow(row: z.infer<typeof ContextItemRowSchema>): ContextItem {
  return {
    id: row.id,
    connectorId: row.connector_id,
    accountId: row.account_id,
    kind: row.kind,
    title: row.title,
    snippet: row.snippet,
    body: row.body,
    authors: parseJsonStringArray(row.authors_json),
    participants: parseJsonStringArray(row.participants_json),
    timestamp: row.timestamp,
    sourceUrl: row.source_url ?? undefined,
    threadId: row.thread_id ?? undefined,
    metadata: parseJsonRecord(row.metadata_json),
    updatedAt: row.updated_at
  }
}

export function mapAuditRow(row: z.infer<typeof AuditRowSchema>): ContextAuditRecord {
  return {
    id: row.id,
    timestamp: row.timestamp,
    botId: row.bot_id,
    connectorId: row.connector_id,
    operation: row.operation,
    decision: row.decision,
    reason: row.reason,
    callerIsOwner: row.caller_is_owner === 1,
    purpose: row.purpose ?? undefined,
    principalType: row.principal_type
  }
}

export function mapApprovalRow(row: z.infer<typeof ApprovalRowSchema>): WriteApprovalRequest {
  const replay = parseReplay(row.replay_json)
  return {
    id: row.id,
    botId: row.bot_id,
    connectorId: row.connector_id,
    accountId: row.account_id ?? undefined,
    action: row.action,
    payload: parseJsonRecord(row.payload_json),
    summary: row.summary,
    idempotencyKey: row.idempotency_key ?? undefined,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? undefined,
    resolvedAt: row.resolved_at ?? undefined,
    rejectionReason: row.rejection_reason ?? undefined,
    executionResult:
      row.execution_result_json !== null && row.execution_result_json !== undefined
        ? parseJsonRecord(row.execution_result_json)
        : undefined,
    executionError: row.execution_error ?? undefined,
    principalType: row.principal_type,
    ...(row.requester_label !== null ? { requesterLabel: row.requester_label } : {}),
    ...(replay ? { replay } : {}),
    ...(row.digest !== null ? { digest: row.digest } : {}),
    ...(row.origin_session_id !== null ? { originSessionId: row.origin_session_id } : {})
  }
}

export { buildFtsMatchQuery, buildSearchFilters } from './context-index-query-builders'
