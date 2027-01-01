// What became of a chat's reports, each on its own: read once from the journal for all of them, since what
// one reply told depends on every report that turn had.
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import {
  getOwnerWorkerReport,
  ownerWorkerReportsAskedIn,
  workerRequestOf,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { readMessageSenderDispatch } from '../runtime/orchestration/db/messages/message-sender-dispatch'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { assistantText } from './bot-turn-rows'
import { ownersWorkerReport } from './bot-worker-report-read'
import {
  mailIdsOf,
  readReportJournal,
  reportFate,
  reportTurns,
  turnBeganAt,
  type ReportFate,
  type ReportJournal,
  type ReportMail,
  type ReportTurn
} from './bot-worker-report-turns'
import { reportsToldBy, type ReportWords } from './bot-worker-report-words'

/** Where one report stands: by its ask once it was asked for, by its own mail until then. */
export type ReportStanding = {
  kind: ReportFate['kind']
  /** Its last turn is the chat's newest. */
  newest: boolean
  /** It was taken, but no turn of this chat is known to have it: its bot can't say what it was. */
  lost: boolean
}

export type ReportsRead = {
  fates: ReadonlyMap<string, ReportStanding>
  /** Reports a reply told the owner of. */
  told: ReadonlySet<string>
  /** The reports a turn had, settled ones too. */
  reportsOf: (turnId: string) => string[]
  dispatchOf: (messageId: string) => string | undefined
}

type Followed = { row: OwnerWorkerReportRow; own: ReportFate; asked: ReportFate | null }

export async function readReportFates(
  db: OrchestrationDb,
  reads: Pick<JournalSqlReads, 'operationWindow'>,
  sessionId: string,
  open: readonly OwnerWorkerReportRow[],
  since: number
): Promise<ReportsRead> {
  const journal = await readReportJournal(reads, since)
  const turns = reportTurns(journal)
  const followed = everyReport(db, turns, open).map((row): Followed => {
    const { ask_id: ask, ask_read_at: readAt } = row
    return {
      row,
      own: reportFate(journal, turns, { id: row.message_id, readAt: row.read_at }),
      asked: ask ? askFate(db, journal, turns, { id: ask, readAt }) : null
    }
  })
  const newest = turns.at(-1)?.itemId
  return {
    fates: new Map(
      followed.map(({ row, own, asked }) => {
        const fate = asked ?? own
        return [
          row.message_id,
          {
            kind: fate.kind,
            newest: newest !== undefined && fate.turns.at(-1)?.itemId === newest,
            lost: fate.kind === 'silent' && fate.turns.length === 0
          }
        ]
      })
    ),
    told: toldReports(db, sessionId, turns, followed),
    reportsOf: (turnId) =>
      followed
        .filter(({ own, asked }) => (asked ?? own).turns.at(-1)?.turn.turnId === turnId)
        .map(({ row }) => row.message_id),
    dispatchOf: (messageId) =>
      followed.find(({ row }) => row.message_id === messageId)?.row.dispatch_id
  }
}

/** An ask read without a turn to show for it is over: nobody will answer it. */
function askFate(
  db: OrchestrationDb,
  journal: ReportJournal,
  turns: readonly ReportTurn[],
  ask: ReportMail
): ReportFate {
  const fate = reportFate(journal, turns, ask)
  return fate.kind === 'unread' && db.getMessageById(ask.id)?.read !== 0
    ? { kind: 'silent', receivedAt: ask.readAt, turns: [], replies: [] }
    : fate
}

/** The open reports and every other one these turns had, so a reply is weighed against all it could be
 *  about, told or not. */
function everyReport(
  db: OrchestrationDb,
  turns: readonly ReportTurn[],
  open: readonly OwnerWorkerReportRow[]
): OwnerWorkerReportRow[] {
  const rows = new Map(open.map((row) => [row.message_id, row]))
  for (const id of turns.flatMap(({ messages }) => messages.flatMap(mailIdsOf))) {
    const own = getOwnerWorkerReport(db, id)
    for (const row of own ? [own] : ownerWorkerReportsAskedIn(db, id)) {
      rows.set(row.message_id, row)
    }
  }
  return [...rows.values()]
}

const requestOf = (db: OrchestrationDb, row: OwnerWorkerReportRow): string | undefined =>
  workerRequestOf(db, row.dispatch_id)?.turnItemId

function toldReports(
  db: OrchestrationDb,
  sessionId: string,
  turns: readonly ReportTurn[],
  followed: readonly Followed[]
): Set<string> {
  const told = new Set<string>()
  for (const turn of turns) {
    const { itemId } = turn
    const answered = followed.flatMap((one) => {
      const reply = [...one.own.replies, ...(one.asked?.replies ?? [])].find(
        (after) => after.turn.itemId === itemId
      )
      return reply ? [{ ...one, reply }] : []
    })
    if (answered.length === 0) {
      continue
    }
    const requests = new Set(answered.flatMap(({ row }) => requestOf(db, row) ?? []))
    // Its bot kept these back for the rest of their request, so this may be their answer too, but only by
    // words of their own: `beside` is never null for one of them.
    const held = followed.filter(
      ({ row, own }) =>
        row.state === 'waiting' &&
        row.silent_at !== null &&
        wasKeptBackBefore(own, turn, turns) &&
        requests.has(requestOf(db, row) ?? '')
    )
    const words = [
      ...answered.map((one) => reportWords(db, sessionId, one, turnsUpTo(one, itemId))),
      ...held.map((one) => {
        const about = reportWords(db, sessionId, one, [turn])
        return about && { ...about, beside: about.beside ?? '' }
      })
    ].filter((one) => one !== null)
    reportsToldBy(answered[0]!.reply.text, words).forEach((id) => told.add(id))
  }
  return told
}

/** Whether a report nobody told yet was in, and every turn that had it over, before this turn began. An
 *  earlier turn may have named its worker, but can't have told what it found. */
function wasKeptBackBefore(
  { receivedAt, turns: had }: ReportFate,
  turn: ReportTurn,
  turns: readonly ReportTurn[]
): boolean {
  const last = had.at(-1)
  const began = turnBeganAt(turn)
  return (
    last !== undefined &&
    turns.indexOf(last) < turns.indexOf(turn) &&
    receivedAt !== null &&
    began !== null &&
    receivedAt < began
  )
}

/** The turns that had it, by its own mail or its ask, through this one. */
function turnsUpTo({ own, asked }: Followed, itemId: string): ReportTurn[] {
  const had = [asked?.turns ?? [], own.turns].find((turns) =>
    turns.some((turn) => turn.itemId === itemId)
  )
  return (had ?? []).slice(0, (had ?? []).findIndex((turn) => turn.itemId === itemId) + 1)
}

function reportWords(
  db: OrchestrationDb,
  sessionId: string,
  { row }: Followed,
  had: readonly ReportTurn[]
): ReportWords | null {
  const report = ownersWorkerReport(db, sessionId, row.message_id)
  if (!report) {
    return null
  }
  const subject = db.getMessageById(row.message_id)?.subject ?? ''
  return {
    messageId: row.message_id,
    named: [report.worker, subject, report.path ?? ''].join('\n'),
    report: report.report,
    beside: besideReports(db, had, row)
  }
}

/** What else its turns were asked; null when they had only reports. The turn that started the worker
 *  was asked for this very work. */
function besideReports(
  db: OrchestrationDb,
  had: readonly ReportTurn[],
  row: OwnerWorkerReportRow
): string | null {
  const asked = requestOf(db, row)
  const texts = had.flatMap((turn) => {
    if (turn.itemId === asked) {
      return []
    }
    return turn.messages.flatMap((message) => {
      const mail = mailIdsOf(message)
      if (mail.length === 0) {
        return [assistantText(message) ?? '']
      }
      return mail.flatMap((id) => {
        const ours =
          getOwnerWorkerReport(db, id) !== undefined ||
          ownerWorkerReportsAskedIn(db, id).length > 0 ||
          readMessageSenderDispatch(db, id)?.dispatchId === row.dispatch_id
        const other = ours ? undefined : db.getMessageById(id)
        return other ? [`${other.subject}\n${other.body}`] : []
      })
    })
  })
  return texts.length > 0 ? texts.join('\n') : null
}
