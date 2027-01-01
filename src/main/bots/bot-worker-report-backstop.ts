// An owner who asked for work in chat hears how it ended, also when the bot says nothing. Each worker's
// report is a row of its own from the moment it arrives, and only two things settle it: a reply its owner
// could read, given after the report reached that turn, or the report itself posted in the chat. A turn that
// had it and said nothing is asked once, as item mail, to tell them; when that says nothing either, or never
// runs, Knotport posts it.
//
//   waiting ── its turn ended without word of it ──▶ asked ── the same again, or no turn by then ──▶ posting
//      │   └─ no turn ever took it, or its owner stopped the one that did ─────────────────────────────▶ │
//      └──────────── told: a reply spoke of it ◀───────┘                 posted: the chat holds it ◀────┘
//
// A chat's turn ends move only the reports those turns had; everything else waits for the report's own time.
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  openOwnerWorkerReports,
  workerRequestOf,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import {
  askForReports,
  moveReport,
  postReport,
  type OpenReport,
  type ReportChat,
  type ReportDeliveryRuntime
} from './bot-worker-report-delivery'
import {
  chatRootOf,
  openedByAutomationRun,
  ownersWorkerReport,
  requestStillRuns
} from './bot-worker-report-read'
import { readReportFates, type ReportsRead } from './bot-worker-report-fates'

/** A silent report is held this long at most for the rest of its request, looked at this often. */
export const REPORT_HELD_MS = 30 * 60_000
export const REPORT_RELOOK_MS = 60_000
/** A report whose turn never ends, in a chat that never rests, is posted by then all the same: time this
 *  app ran, so a chat restored after a night takes its mail first. */
export const REPORT_OVERDUE_MS = 60 * 60_000
/** Turns that began this long before the first report are read too: clocks and long turns. */
const READ_BEFORE_MS = 60_000

export type ReportBackstopRuntime = ReportDeliveryRuntime &
  Pick<KnotportRuntimeService, 'bots' | 'botSessions'>

export type ReportLook =
  /** A turn's reply is final, but work it started may go on: only a telling reply counts yet. */
  | { on: 'reply'; turnId: string }
  /** The turn and its work are over. */
  | { on: 'end'; turnId: string }
  /** Reports whose own time came. */
  | { on: 'due' }

const queues = new Map<string, Promise<void>>()
/** Since when this app looks at reports as they come due, and what plans its next look. */
type ReportSchedule = { since: number; plan: () => void }
const schedules = new WeakMap<ReportBackstopRuntime, ReportSchedule>()

export function setReportSchedule(runtime: ReportBackstopRuntime, schedule: ReportSchedule): void {
  schedules.set(runtime, schedule)
}

const openIn = (runtime: ReportBackstopRuntime, sessionId: string): OwnerWorkerReportRow[] => {
  const root = chatRootOf(sessionId)
  return openOwnerWorkerReports(runtime.getOrchestrationDb()).filter(
    (row) => chatRootOf(row.session_id) === root
  )
}

/** Looks at the chat's open reports, one look of a chat at a time; true when it asked its bot again or
 *  posted a report. */
export async function backUpWorkerReports(
  runtime: ReportBackstopRuntime,
  chat: ReportChat,
  look: ReportLook
): Promise<boolean> {
  if (openIn(runtime, chat.sessionId).length === 0) {
    return false
  }
  return runKeyedSerializedOperation(queues, chatRootOf(chat.sessionId), async () => {
    try {
      const host = getStructuredAgentSessionHost()
      return host ? await lookAt(runtime, host, chat, look) : false
    } finally {
      schedules.get(runtime)?.plan()
    }
  })
}

async function lookAt(
  runtime: ReportBackstopRuntime,
  host: StructuredAgentSessionHost,
  chat: ReportChat,
  look: ReportLook
): Promise<boolean> {
  const db = runtime.getOrchestrationDb()
  const { sessionId } = chat
  let rows = openIn(runtime, sessionId)
  if (rows.length === 0) {
    return false
  }
  if (!runtime.botSessions.ownerOnlyChat(sessionId) || openedByAutomationRun(db, sessionId)) {
    // Nobody waits in it: its people hear another way.
    rows.forEach((row) => moveReport(db, row, { state: 'dropped' }))
    return false
  }
  const since = Math.min(...rows.map((row) => row.arrived_at)) - READ_BEFORE_MS
  const read = await readReportFates(db, await host.journalReads(sessionId), sessionId, rows, since)
  for (const id of read.told) {
    const row = rows.find(({ message_id }) => message_id === id)
    if (row) {
      moveReport(db, row, { state: 'told' })
    }
  }
  rows = openIn(runtime, sessionId)
  const now = Date.now()
  const looked =
    look.on === 'due'
      ? rows.filter((row) => row.due_at <= now)
      : rowsOfTurn(rows, read, look.turnId, db)
  if (look.on === 'reply') {
    // Its end may never be told, when another turn follows before its work is over.
    for (const row of looked) {
      if (row.state !== 'posting' && read.fates.get(row.message_id)?.kind !== 'running') {
        moveReport(db, row, { dueAt: Math.min(row.due_at, now + REPORT_RELOOK_MS) })
      }
    }
    return false
  }
  const busy = host.readStatusSummary(sessionId)?.status === 'working'
  // Reports whose turns are over hold nobody back: they are dealt with in this very look.
  const over = new Set(
    rows.flatMap((row) =>
      ['silent', 'replied'].includes(read.fates.get(row.message_id)?.kind ?? '')
        ? [row.dispatch_id]
        : []
    )
  )
  const ask: OpenReport[] = []
  let posted = false
  for (const row of looked) {
    const step = nextStep(runtime, sessionId, row, read, {
      now,
      busy,
      over,
      ended: look.on === 'end'
    })
    if (step.do === 'ask') {
      ask.push({ row, report: step.report })
    } else if (step.do === 'post') {
      posted = (await postReport(runtime, chat, { row, report: step.report })) || posted
    } else if (step.do === 'move') {
      moveReport(db, row, step.move)
    }
  }
  return (ask.length > 0 && askForReports(runtime, chat, ask)) || posted
}

/** The open reports that turn had, and those held for one it had. */
function rowsOfTurn(
  rows: readonly OwnerWorkerReportRow[],
  read: ReportsRead,
  turnId: string,
  db: ReturnType<ReportBackstopRuntime['getOrchestrationDb']>
): OwnerWorkerReportRow[] {
  const had = new Set(read.reportsOf(turnId))
  const requests = new Set(
    [...had].flatMap((id) => {
      const dispatchId = read.dispatchOf(id)
      return (dispatchId && workerRequestOf(db, dispatchId)?.turnItemId) || []
    })
  )
  return rows.filter(
    (row) =>
      had.has(row.message_id) ||
      (row.state === 'waiting' &&
        row.silent_at !== null &&
        requests.has(workerRequestOf(db, row.dispatch_id)?.turnItemId ?? ''))
  )
}

type Step =
  | { do: 'ask' | 'post'; report: OpenReport['report'] }
  | { do: 'move'; move: Parameters<typeof moveReport>[2] }
  | { do: 'nothing' }

function nextStep(
  runtime: ReportBackstopRuntime,
  sessionId: string,
  row: OwnerWorkerReportRow,
  read: ReportsRead,
  at: { now: number; busy: boolean; over: ReadonlySet<string>; ended: boolean }
): Step {
  const db = runtime.getOrchestrationDb()
  const report = ownersWorkerReport(db, sessionId, row.message_id)
  if (!report) {
    // A worker that asked for help and went on reports again; a deleted report has no words.
    return { do: 'move', move: { state: 'dropped' } }
  }
  if (row.state === 'posting') {
    return at.ended ? { do: 'nothing' } : { do: 'post', report }
  }
  const later = (wait: number): Step =>
    at.ended ? { do: 'nothing' } : { do: 'move', move: { dueAt: at.now + wait } }
  if (!runtime.bots.enabled()) {
    return later(REPORT_HELD_MS)
  }
  const fate = read.fates.get(row.message_id)
  if (fate?.kind === 'stopped') {
    // Its owner stopped the turn, so no other one starts for it: the report itself says how the work ended.
    return { do: 'post', report }
  }
  const goesOn =
    fate?.kind === 'running' ||
    // Its last turn's own work goes on, or the agent is about to take the mail.
    (at.busy && !at.ended && (fate?.kind === 'unread' || fate?.newest === true))
  const waitedFrom = Math.max(
    row.arrived_at,
    row.silent_at ?? 0,
    schedules.get(runtime)?.since ?? 0
  )
  if (goesOn && at.now - waitedFrom < REPORT_OVERDUE_MS) {
    return later(REPORT_RELOOK_MS)
  }
  if (goesOn || row.state === 'asked' || !fate || fate.kind === 'unread' || fate.lost) {
    return { do: 'post', report }
  }
  const silentAt = row.silent_at ?? at.now
  return requestStillRuns(db, row.dispatch_id, at.over) && at.now < silentAt + REPORT_HELD_MS
    ? {
        do: 'move',
        move: { silentAt, dueAt: Math.min(at.now + REPORT_RELOOK_MS, silentAt + REPORT_HELD_MS) }
      }
    : { do: 'ask', report }
}
