// Workers' final reports that a chat's owner is still to hear of. Each report is a row of its own, kept
// until its chat's reply told the owner or Knotport posted it there: nothing said about other work settles
// it, and a restart finds it again. What each state means, and every move, is in
// `bots/bot-worker-report-backstop.ts`.
import type { OrchestrationDb } from '../orchestration-db'
import { getRemoteDispatch } from '../remote-owned/remote-dispatch-records'

export const OWNER_WORKER_REPORT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS owner_worker_reports (
  message_id  TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL,
  dispatch_id TEXT NOT NULL,
  state       TEXT NOT NULL,
  arrived_at  INTEGER NOT NULL,
  read_at     INTEGER,
  silent_at   INTEGER,
  due_at      INTEGER NOT NULL,
  ask_id      TEXT,
  ask_read_at INTEGER,
  attempts    INTEGER NOT NULL DEFAULT 0,
  settled_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_owner_worker_reports_open
  ON owner_worker_reports(due_at) WHERE settled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_owner_worker_reports_ask
  ON owner_worker_reports(ask_id) WHERE ask_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS owner_report_tellings (
  message_id   TEXT NOT NULL,
  turn_item_id TEXT,
  told_at      INTEGER NOT NULL,
  PRIMARY KEY (message_id, turn_item_id)
);
CREATE TABLE IF NOT EXISTS owner_report_other_mail (
  message_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  read_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_owner_report_other_mail_chat
  ON owner_report_other_mail(session_id, read_at);
CREATE TABLE IF NOT EXISTS worker_request_turns (
  dispatch_id  TEXT PRIMARY KEY,
  turn_item_id TEXT NOT NULL,
  started_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_worker_request_turns_turn ON worker_request_turns(turn_item_id);
`

/** `waiting`: no reply told it yet; `asked`: its bot was asked once more to tell it; `posting`: Knotport
 *  posts it itself; the rest are over. */
export type OpenOwnerReportState = 'waiting' | 'asked' | 'posting'
export type OwnerReportState = OpenOwnerReportState | 'told' | 'posted' | 'dropped'

export type OwnerWorkerReportRow = {
  message_id: string
  /** The chat that started the worker, as its Dispatch names it. */
  session_id: string
  dispatch_id: string
  state: OwnerReportState
  arrived_at: number
  /** When the chat's agent took the mail. */
  read_at: number | null
  /** When a turn that had the report first ended without a word of it. */
  silent_at: number | null
  /** When this report is looked at next, whatever the chat does. */
  due_at: number
  /** The one mail that asked its bot to tell it. */
  ask_id: string | null
  /** When the chat's agent took that one. */
  ask_read_at: number | null
  /** Posts that failed. */
  attempts: number
  settled_at: number | null
}

/** A bot said that the reply of one turn tells this report. */
export type OwnerReportTelling = {
  message_id: string
  session_id: string
  /** The turn that ran then; null when the chat's host didn't say. */
  turn_item_id: string | null
  told_at: number
}

/** A report nobody took by then is posted as it stands. */
export const OWNER_REPORT_WAIT_MS = 10 * 60_000

const listeners = new Set<(messageId: string) => void>()

/** Told once a new report's write is over, or rolled back: read the row before trusting it. */
export function listenForOwnerWorkerReports(listener: (messageId: string) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Keeps a worker's final report for the owner of the chat that started it; other mail is left alone. A
 *  connector's person and an agent that asked hear their own way. Called once the mail and its sender
 *  are stored, in the same write. */
export function recordOwnerWorkerReport(
  db: OrchestrationDb,
  message: { id: string; type: string; dispatchId: string },
  now = Date.now()
): void {
  if (message.type !== 'worker_done' && message.type !== 'escalation') {
    return
  }
  const local = db.getDispatchContextById(message.dispatchId)
  const dispatch = local ?? getRemoteDispatch(db, message.dispatchId)
  const sessionId = dispatch?.creator_knotport_session_id
  if (!sessionId || dispatch.creator_turn_source === 'connector' || local?.for_message_id) {
    return
  }
  const { changes } = db.db
    .prepare(
      `INSERT OR IGNORE INTO owner_worker_reports
         (message_id, session_id, dispatch_id, state, arrived_at, due_at)
       VALUES (?, ?, ?, 'waiting', ?, ?)`
    )
    .run(message.id, sessionId, message.dispatchId, now, now + OWNER_REPORT_WAIT_MS)
  if (changes > 0 && listeners.size > 0) {
    queueMicrotask(() => listeners.forEach((listener) => listener(message.id)))
  }
}

/** Stamps when a chat's agent took these mails, reports and asks alike, in the write that reads them. */
export function stampOwnerWorkerReportsRead(
  db: OrchestrationDb,
  messageIds: readonly string[],
  now = Date.now()
): void {
  const ids = messageIds.map(() => '?').join(',')
  for (const [mail, readAt] of [
    ['message_id', 'read_at'],
    ['ask_id', 'ask_read_at']
  ]) {
    db.db
      .prepare(
        `UPDATE owner_worker_reports SET ${readAt} = ? WHERE ${readAt} IS NULL AND ${mail} IN (${ids})`
      )
      .run(now, ...messageIds)
  }
}

/** Keeps which reports a bot said its turn's reply tells, once a turn, settled ones too: naming any says what
 *  that reply is about. Only what it said: whether its owner could read such a reply is the journal's to say. */
export function recordOwnerReportTellings(
  db: OrchestrationDb,
  messageIds: readonly string[],
  turnItemId: string | null,
  now = Date.now()
): void {
  db.db
    .prepare(
      `INSERT OR REPLACE INTO owner_report_tellings (message_id, turn_item_id, told_at)
       VALUES ${messageIds.map(() => '(?, ?, ?)').join(',')}`
    )
    .run(...messageIds.flatMap((id) => [id, turnItemId, now]))
}

/** What bots said their replies tell, from then on. */
export function ownerReportTellingsSince(db: OrchestrationDb, since: number): OwnerReportTelling[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the query selects exactly this row shape.
  return db.db
    .prepare(
      `SELECT told.message_id, report.session_id, told.turn_item_id, told.told_at
       FROM owner_report_tellings told JOIN owner_worker_reports report USING (message_id)
       WHERE told.told_at >= ? ORDER BY told.told_at`
    )
    .all(since) as OwnerReportTelling[]
}

/** The reports a chat's agent took from then on, by their own mail or their ask's, settled ones too. */
export function ownerWorkerReportsReadSince(
  db: OrchestrationDb,
  since: number
): OwnerWorkerReportRow[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT * over this table returns exactly its row shape.
  return db.db
    .prepare('SELECT * FROM owner_worker_reports WHERE read_at >= ? OR ask_read_at >= ?')
    .all(since, since) as OwnerWorkerReportRow[]
}

/** Whether an ask still waits to be answered for a report it named. */
export function isOwnerReportAskOpen(db: OrchestrationDb, askId: string): boolean {
  return (
    db.db
      .prepare(
        `SELECT EXISTS (
           SELECT 1 FROM owner_worker_reports WHERE ask_id = ? AND state = 'asked') AS open`
      )
      .get(askId)?.open === 1
  )
}

/** Every report not settled yet, the first due first. */
export function openOwnerWorkerReports(db: OrchestrationDb): OwnerWorkerReportRow[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT * over this table returns exactly its row shape.
  return db.db
    .prepare('SELECT * FROM owner_worker_reports WHERE settled_at IS NULL ORDER BY due_at')
    .all() as OwnerWorkerReportRow[]
}

export function getOwnerWorkerReport(
  db: OrchestrationDb,
  messageId: string
): OwnerWorkerReportRow | undefined {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT * over this table returns exactly its row shape.
  return db.db.prepare('SELECT * FROM owner_worker_reports WHERE message_id = ?').get(messageId) as
    | OwnerWorkerReportRow
    | undefined
}

/** The reports one ask named. */
export function ownerWorkerReportsAskedIn(
  db: OrchestrationDb,
  askId: string
): OwnerWorkerReportRow[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SELECT * over this table returns exactly its row shape.
  return db.db
    .prepare('SELECT * FROM owner_worker_reports WHERE ask_id = ?')
    .all(askId) as OwnerWorkerReportRow[]
}

type OwnerReportMove = {
  state?: OwnerReportState
  dueAt?: number
  silentAt?: number
  askId?: string
  attempts?: number
}

/** Moves one report on from the state it was read in; false when it left that state meanwhile, so every
 *  move happens once whoever decides it. */
export function moveOwnerWorkerReport(
  db: OrchestrationDb,
  { message_id, state }: Pick<OwnerWorkerReportRow, 'message_id' | 'state'>,
  move: OwnerReportMove,
  now = Date.now()
): boolean {
  const to = move.state ?? state
  const open = to === 'waiting' || to === 'asked' || to === 'posting'
  return (
    db.db
      .prepare(
        `UPDATE owner_worker_reports SET state = ?, due_at = COALESCE(?, due_at),
           silent_at = COALESCE(silent_at, ?), ask_id = COALESCE(?, ask_id),
           attempts = COALESCE(?, attempts), settled_at = ?
         WHERE message_id = ? AND state = ? AND settled_at IS NULL`
      )
      .run(
        to,
        move.dueAt ?? null,
        move.silentAt ?? null,
        move.askId ?? null,
        move.attempts ?? null,
        open ? null : now,
        message_id,
        state
      ).changes === 1
  )
}

/** Remembers which turn of a chat started a worker: workers of one turn answer one request. */
export function recordWorkerRequestTurn(
  db: OrchestrationDb,
  dispatchId: string,
  turnItemId: string,
  now = Date.now()
): void {
  db.db
    .prepare(
      'INSERT OR IGNORE INTO worker_request_turns (dispatch_id, turn_item_id, started_at) VALUES (?, ?, ?)'
    )
    .run(dispatchId, turnItemId, now)
}

/** The turn that started this worker, and every worker it started; null when no turn is known. */
export function workerRequestOf(
  db: OrchestrationDb,
  dispatchId: string
): { turnItemId: string; dispatchIds: string[] } | null {
  const turn = db.db
    .prepare('SELECT turn_item_id FROM worker_request_turns WHERE dispatch_id = ?')
    .get(dispatchId)?.turn_item_id
  return typeof turn === 'string'
    ? {
        turnItemId: turn,
        dispatchIds: db.db
          .prepare('SELECT dispatch_id FROM worker_request_turns WHERE turn_item_id = ?')
          .all(turn)
          .map((row) => String(row.dispatch_id))
      }
    : null
}

/** The reports of the other workers that turn started, settled ones too. */
export function ownerWorkerReportsBeside(
  db: OrchestrationDb,
  dispatchId: string
): OwnerWorkerReportRow[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: report.* over this table returns exactly its row shape.
  return db.db
    .prepare(
      `SELECT report.* FROM worker_request_turns own
       JOIN worker_request_turns other ON other.turn_item_id = own.turn_item_id
         AND other.dispatch_id <> own.dispatch_id
       JOIN owner_worker_reports report ON report.dispatch_id = other.dispatch_id
       WHERE own.dispatch_id = ?`
    )
    .all(dispatchId) as OwnerWorkerReportRow[]
}
