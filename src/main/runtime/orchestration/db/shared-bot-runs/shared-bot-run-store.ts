// This computer's own record of each shared run it took on: one row a run, moved by the same rules as the
// run a chat shows. It outlives a restart, so a run is found again with its session, and a chat's earlier
// requests stay known. It holds references only: what was said stays in the chat, where it can be deleted.
import {
  agentRunEvidenceCounts,
  isOlderRunVersion,
  isAgentRunPhaseEnded,
  type AgentRunEvidence,
  type AgentRunPhase
} from '../../../../../shared/conversations/agent-run-lifecycle'
import type { SqliteRow } from '../../../../sqlite/sqlite-statement'
import type { OrchestrationDb } from '../orchestration-db'

export const SHARED_BOT_RUN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS shared_bot_runs (
  run_id               TEXT PRIMARY KEY,
  conversation_id      TEXT NOT NULL,
  bot_id               TEXT NOT NULL,
  owner_account_id     TEXT NOT NULL,
  requester_account_id TEXT NOT NULL,
  trigger_message_id   TEXT NOT NULL,
  trigger_sequence     INTEGER NOT NULL,
  kind                 TEXT NOT NULL,
  delegation_id        TEXT,
  parent_run_id        TEXT,
  session_id           TEXT,
  phase                TEXT NOT NULL,
  version              INTEGER,
  failure_code         TEXT,
  cancel_code          TEXT,
  reply_sequence       INTEGER,
  claimed_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shared_bot_runs_chat
  ON shared_bot_runs(owner_account_id, conversation_id, bot_id, trigger_sequence);
CREATE INDEX IF NOT EXISTS idx_shared_bot_runs_session ON shared_bot_runs(session_id);
CREATE TABLE IF NOT EXISTS shared_bot_run_delegations (
  delegation_id TEXT PRIMARY KEY,
  run_id        TEXT,
  parent_item   TEXT,
  created_at    INTEGER NOT NULL
);
`

/** Long past any run's life, and what a chat's memory reaches back to. */
const KEPT_MS = 180 * 24 * 60 * 60_000

/** `turn`: someone's request; `discussion` and `commerce` runs remember nothing of the chat, nor it of them. */
export type SharedBotRunKind = 'turn' | 'discussion' | 'commerce'

export type SharedBotRunClaim = {
  runId: string
  conversationId: string
  botId: string
  ownerAccountId: string
  requesterAccountId: string
  triggerMessageId: string
  triggerSequence: number
  kind: SharedBotRunKind
  delegationId: string | null
  parentRunId: string | null
  /** The server's count of the run's changes; older servers send none. */
  version?: number
}

export type SharedBotRun = Omit<SharedBotRunClaim, 'version'> & {
  version: number | null
  sessionId: string | null
  phase: AgentRunPhase
  failureCode: string | null
  /** Why the server says it was canceled. */
  cancelCode: string | null
  replySequence: number | null
  claimedAt: number
}

const optionalText = (value: unknown): string | null => (typeof value === 'string' ? value : null)

function kindOf(value: unknown): SharedBotRunKind {
  return value === 'discussion' || value === 'commerce' ? value : 'turn'
}

function phaseOf(value: unknown): AgentRunPhase {
  switch (value) {
    case 'queued':
    case 'awaiting_host':
    case 'starting':
    case 'running':
    case 'awaiting_approval':
    case 'completed':
    case 'quiet':
    case 'failed':
    case 'canceled':
      return value
    default:
      return 'ended'
  }
}

function runOf(row: SqliteRow): SharedBotRun {
  return {
    runId: String(row.run_id),
    conversationId: String(row.conversation_id),
    botId: String(row.bot_id),
    ownerAccountId: String(row.owner_account_id),
    requesterAccountId: String(row.requester_account_id),
    triggerMessageId: String(row.trigger_message_id),
    triggerSequence: Number(row.trigger_sequence),
    kind: kindOf(row.kind),
    delegationId: optionalText(row.delegation_id),
    parentRunId: optionalText(row.parent_run_id),
    sessionId: optionalText(row.session_id),
    phase: phaseOf(row.phase),
    version: row.version === null ? null : Number(row.version),
    failureCode: optionalText(row.failure_code),
    cancelCode: optionalText(row.cancel_code),
    replySequence: row.reply_sequence === null ? null : Number(row.reply_sequence),
    claimedAt: Number(row.claimed_at)
  }
}

const OPEN = `phase IN ('queued', 'awaiting_host', 'starting', 'running', 'awaiting_approval')`

/** The server gave this computer the run, for the first time or again after it was let go. */
export function claimSharedBotRun(
  this: OrchestrationDb,
  run: SharedBotRunClaim,
  now = Date.now()
): void {
  this.db.prepare('DELETE FROM shared_bot_runs WHERE updated_at < ?').run(now - KEPT_MS)
  this.db.prepare('DELETE FROM shared_bot_run_delegations WHERE created_at < ?').run(now - KEPT_MS)
  this.db
    .prepare(
      `INSERT INTO shared_bot_runs (run_id, conversation_id, bot_id, owner_account_id,
         requester_account_id, trigger_message_id, trigger_sequence, kind, delegation_id,
         parent_run_id, version, phase, claimed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'starting', ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET phase = 'starting',
         version = COALESCE(excluded.version, version),
         parent_run_id = COALESCE(parent_run_id, excluded.parent_run_id), kind = excluded.kind,
         trigger_message_id = excluded.trigger_message_id,
         trigger_sequence = excluded.trigger_sequence, failure_code = NULL, cancel_code = NULL,
         reply_sequence = NULL, claimed_at = excluded.claimed_at, updated_at = excluded.updated_at`
    )
    .run(
      run.runId,
      run.conversationId,
      run.botId,
      run.ownerAccountId,
      run.requesterAccountId,
      run.triggerMessageId,
      run.triggerSequence,
      run.kind,
      run.delegationId,
      run.parentRunId,
      run.version ?? null,
      now,
      now
    )
}

export function getSharedBotRun(this: OrchestrationDb, runId: string): SharedBotRun | null {
  const row = this.db.prepare('SELECT * FROM shared_bot_runs WHERE run_id = ?').get(runId)
  return row ? runOf(row) : null
}

export type SharedBotRunNews = {
  failureCode?: string | null
  cancelCode?: string | null
  replySequence?: number | null
  version?: number
}

/** Moves a recorded run on. False for a run this computer never took on, and for news older than its end. */
export function moveSharedBotRun(
  this: OrchestrationDb,
  runId: string,
  phase: AgentRunPhase,
  evidence: AgentRunEvidence,
  news: SharedBotRunNews = {},
  now = Date.now()
): boolean {
  const known = this.getSharedBotRun(runId)
  if (!known || isOlderRunVersion(known.version, news.version)) {
    return false
  }
  if (!agentRunEvidenceCounts(known.phase, evidence)) {
    return false
  }
  // A reply that reached the chat settles the run, whatever else is said of it.
  if (known.phase === 'completed' && isAgentRunPhaseEnded(phase) && phase !== 'completed') {
    return false
  }
  this.db
    .prepare(
      `UPDATE shared_bot_runs SET phase = ?, failure_code = COALESCE(?, failure_code),
         cancel_code = COALESCE(?, cancel_code), reply_sequence = COALESCE(?, reply_sequence), version = COALESCE(?, version), updated_at = ? WHERE run_id = ?`
    )
    .run(
      phase,
      news.failureCode ?? null,
      news.cancelCode ?? null,
      news.replySequence ?? null,
      news.version ?? null,
      now,
      runId
    )
  return true
}

/** Names the hidden session a recorded run works in. A run that is not recorded leaves no trace here. */
export function bindSharedBotRunSession(
  this: OrchestrationDb,
  runId: string,
  sessionId: string
): void {
  this.db
    .prepare('UPDATE shared_bot_runs SET session_id = ? WHERE run_id = ?')
    .run(sessionId, runId)
}

export function openSharedBotRuns(this: OrchestrationDb, ownerAccountId: string): SharedBotRun[] {
  return this.db
    .prepare(`SELECT * FROM shared_bot_runs WHERE owner_account_id = ? AND ${OPEN}`)
    .all(ownerAccountId)
    .map(runOf)
}

/** The run a hidden session works on now; null when several wait there and none can be told. With none
 *  open, the last one if it was cut short: a call its turn still makes belongs to it, and the server
 *  says whether it may go on. Null after one that completed. */
export function sharedBotRunInSession(
  this: OrchestrationDb,
  sessionId: string
): SharedBotRun | null {
  const rows = this.db
    .prepare(`SELECT * FROM shared_bot_runs WHERE session_id = ? AND ${OPEN} LIMIT 2`)
    .all(sessionId)
  if (rows.length > 0) {
    return rows.length === 1 ? runOf(rows[0]!) : null
  }
  const last = this.db
    .prepare('SELECT * FROM shared_bot_runs WHERE session_id = ? ORDER BY claimed_at DESC LIMIT 1')
    .get(sessionId)
  const run = last ? runOf(last) : null
  return run?.phase === 'completed' ? null : run
}

/** The bot's requests in a chat that it answered, before `beforeSequence`, the latest first. */
export function answeredSharedBotTurns(
  this: OrchestrationDb,
  chat: { ownerAccountId: string; conversationId: string; botId: string },
  beforeSequence: number,
  limit: number
): SharedBotRun[] {
  return this.db
    .prepare(
      `SELECT * FROM shared_bot_runs
         WHERE owner_account_id = ? AND conversation_id = ? AND bot_id = ? AND trigger_sequence < ?
           AND kind = 'turn' AND phase = 'completed' AND reply_sequence IS NOT NULL
         ORDER BY trigger_sequence DESC LIMIT ?`
    )
    .all(chat.ownerAccountId, chat.conversationId, chat.botId, beforeSequence, limit)
    .map(runOf)
}

/** What a delegation this computer's bot sent is part of: the shared run it was sent from, and the item
 *  that work is kept under. */
export type SharedDelegationParent = { run: SharedBotRun | null; itemUid: string | null }

export function recordSharedDelegationParent(
  this: OrchestrationDb,
  delegationId: string,
  parent: { runId?: string; itemUid?: string },
  now = Date.now()
): void {
  this.db
    .prepare(
      `INSERT OR IGNORE INTO shared_bot_run_delegations (delegation_id, run_id, parent_item, created_at)
         VALUES (?, ?, ?, ?)`
    )
    .run(delegationId, parent.runId ?? null, parent.itemUid ?? null, now)
}

export function sharedDelegationParent(
  this: OrchestrationDb,
  delegationId: string
): SharedDelegationParent | null {
  const row = this.db
    .prepare('SELECT * FROM shared_bot_run_delegations WHERE delegation_id = ?')
    .get(delegationId)
  if (!row) {
    return null
  }
  const runId = optionalText(row.run_id)
  return { run: runId ? this.getSharedBotRun(runId) : null, itemUid: optionalText(row.parent_item) }
}

export type SharedBotRunMethods = {
  claimSharedBotRun: typeof claimSharedBotRun
  getSharedBotRun: typeof getSharedBotRun
  moveSharedBotRun: typeof moveSharedBotRun
  bindSharedBotRunSession: typeof bindSharedBotRunSession
  openSharedBotRuns: typeof openSharedBotRuns
  sharedBotRunInSession: typeof sharedBotRunInSession
  answeredSharedBotTurns: typeof answeredSharedBotTurns
  recordSharedDelegationParent: typeof recordSharedDelegationParent
  sharedDelegationParent: typeof sharedDelegationParent
}

/** The same record as its readers hold it, without the database behind it. */
export type SharedRunLedger = {
  [K in keyof SharedBotRunMethods]: OmitThisParameter<SharedBotRunMethods[K]>
}

export function attachSharedBotRunStore(ctor: { prototype: object }): void {
  Object.assign(ctor.prototype, {
    claimSharedBotRun,
    getSharedBotRun,
    moveSharedBotRun,
    bindSharedBotRunSession,
    openSharedBotRuns,
    sharedBotRunInSession,
    answeredSharedBotTurns,
    recordSharedDelegationParent,
    sharedDelegationParent
  })
}
