// What became of a chat's reports, each on its own: read once from the journal for all of them. Which of them
// a reply told is never read from its words, which may be in another language than the report: its bot names
// them (`bot report-told`), unless that one report was all its reply could be about.
import type { JournalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import { otherMailReadSince } from '../runtime/orchestration/db/bot-requests/owner-report-other-mail'
import {
  getOwnerWorkerReport,
  ownerReportTellingsSince,
  ownerWorkerReportsAskedIn,
  ownerWorkerReportsBeside,
  ownerWorkerReportsReadSince,
  workerRequestOf,
  type OwnerWorkerReportRow
} from '../runtime/orchestration/db/bot-requests/owner-worker-reports'
import { readMessageSenderDispatch } from '../runtime/orchestration/db/messages/message-sender-dispatch'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { chatRootOf } from './bot-worker-report-read'
import {
  carriedFrom,
  endedQuietly,
  mailIdsOf,
  ownersOpening,
  readReportJournal,
  replyIn,
  reportFate,
  reportTurns,
  turnAt,
  turnBeganAt,
  turnReading,
  type ReportFate,
  type ReportJournal,
  type ReportMail,
  type ReportTurn
} from './bot-worker-report-turns'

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
  // The window opens with the turn that ran then, which may have begun long before.
  const from = Math.min(since, ...turns.flatMap((turn) => turnBeganAt(turn) ?? []))
  const followed = everyReport(db, turns, open, sessionId, from).map((row): Followed => {
    const { ask_id: ask, ask_read_at: readAt } = row
    return {
      row,
      own: reportFate(journal, turns, { id: row.message_id, readAt: row.read_at }),
      asked: ask ? askFate(db, journal, turns, { id: ask, readAt }) : null
    }
  })
  const byCommand = mailReadByCommand(db, turns, followed, sessionId, from)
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
    told: toldReports(
      db,
      turns,
      followed,
      tellingsOf(db, turns, sessionId, from, byCommand),
      byCommand
    ),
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

/** The open reports and every other one these turns had, told or not: each is one more thing a reply may be
 *  about. Mail the agent read itself is no row of the chat, so those go by when it did. */
function everyReport(
  db: OrchestrationDb,
  turns: readonly ReportTurn[],
  open: readonly OwnerWorkerReportRow[],
  sessionId: string,
  from: number
): OwnerWorkerReportRow[] {
  const read = ownerWorkerReportsReadSince(db, from).filter(
    (row) => chatRootOf(row.session_id) === chatRootOf(sessionId)
  )
  const rows = new Map([...open, ...read].map((row) => [row.message_id, row]))
  for (const id of turns.flatMap(({ messages }) => messages.flatMap(mailIdsOf))) {
    const own = getOwnerWorkerReport(db, id)
    for (const row of own ? [own] : ownerWorkerReportsAskedIn(db, id)) {
      rows.set(row.message_id, row)
    }
  }
  return [...rows.values()]
}

/** By turn, the mail its agent read by command: the chat shows no message of it. */
type ReadByCommand = ReadonlyMap<string, readonly string[]>

function mailReadByCommand(
  db: OrchestrationDb,
  turns: readonly ReportTurn[],
  followed: readonly Followed[],
  sessionId: string,
  from: number
): ReadByCommand {
  const shown = new Set(turns.flatMap(({ messages }) => messages.flatMap(mailIdsOf)))
  const read = new Map<string, string[]>()
  const add = (id: string | null, readAt: number | null): void => {
    const turn = id && readAt !== null && !shown.has(id) ? turns[turnReading(turns, readAt)] : null
    if (id && turn) {
      read.set(turn.itemId, [...(read.get(turn.itemId) ?? []), id])
    }
  }
  for (const { row } of followed) {
    add(row.message_id, row.read_at)
    add(row.ask_id, row.ask_read_at)
  }
  for (const other of otherMailReadSince(db, chatRootOf(sessionId), from)) {
    add(other.message_id, other.read_at)
  }
  return read
}

/** What a bot said one turn's reply tells, and the turns that reply may come in. */
type Telling = { told: ReadonlySet<string>; turns: readonly ReportTurn[] }

/** What the chat's bot said of each turn, the turn known by its id, or else by when it said so. It holds for
 *  the turns that carry on from that one, up to the first that names reports itself or was given anything
 *  new: what that one says answers that. */
function tellingsOf(
  db: OrchestrationDb,
  turns: readonly ReportTurn[],
  sessionId: string,
  since: number,
  byCommand: ReadByCommand
): Telling[] {
  const named = new Map<number, Set<string>>()
  for (const telling of ownerReportTellingsSince(db, since)) {
    const at =
      telling.turn_item_id === null
        ? turnAt(turns, telling.told_at)
        : turns.findIndex(({ itemId }) => itemId === telling.turn_item_id)
    if (at !== -1 && chatRootOf(telling.session_id) === chatRootOf(sessionId)) {
      named.set(at, (named.get(at) ?? new Set()).add(telling.message_id))
    }
  }
  return [...named].map(([at, told]) => {
    const carried = carriedFrom(turns, at)
    const next = carried.findIndex(
      ({ itemId, messages }, index) =>
        index > 0 && (named.has(at + index) || messages.length > 0 || byCommand.has(itemId))
    )
    return { told, turns: next === -1 ? carried : carried.slice(0, next) }
  })
}

function toldReports(
  db: OrchestrationDb,
  turns: readonly ReportTurn[],
  followed: readonly Followed[],
  tellings: readonly Telling[],
  byCommand: ReadByCommand
): Set<string> {
  // Each with the first turn known to tell it.
  const told = new Map<string, number>()
  const tell = ({ row }: Followed, at: number): void => {
    told.set(row.message_id, Math.min(at, told.get(row.message_id) ?? at))
  }
  for (const telling of tellings) {
    followed
      .filter((one) => toldByItsBot(turns, one, telling))
      .forEach((one) => tell(one, turns.indexOf(telling.turns[0]!)))
  }
  // A turn whose bot named any report told only those it named.
  const spokenFor = new Set(
    tellings.flatMap((telling) => telling.turns.map(({ itemId }) => itemId))
  )
  for (const [at, turn] of turns.entries()) {
    const { itemId } = turn
    const answered = followed.filter(({ own, asked }) =>
      [...own.replies, ...(asked?.replies ?? [])].some((reply) => reply.turn.itemId === itemId)
    )
    const [only] = answered
    if (
      only &&
      answered.length === 1 &&
      !spokenFor.has(itemId) &&
      !wasAskedMore(db, turnsUpTo(only, itemId), only.row, byCommand) &&
      !heldBackBeside(db, only.row, turn, (id) => (told.get(id) ?? at) < at)
    ) {
      tell(only, at)
    }
  }
  return new Set(told.keys())
}

/** Whether another report of its request, taken before this turn, was still to be told when the turn began:
 *  the reply may be about that one. Settled later, it still was, so no later look finds the reply clear. */
function heldBackBeside(
  db: OrchestrationDb,
  { dispatch_id: dispatchId }: OwnerWorkerReportRow,
  turn: ReportTurn,
  toldBefore: (messageId: string) => boolean
): boolean {
  const began = turnBeganAt(turn) ?? Infinity
  return ownerWorkerReportsBeside(db, dispatchId).some(
    (other) =>
      other.read_at !== null &&
      other.read_at < began &&
      (other.settled_at === null || other.settled_at > began) &&
      // An earlier turn's reply may be found to have told it only once this turn runs.
      !toldBefore(other.message_id)
  )
}

/** Whether its bot named this report and its owner could read the reply that tells it: one of the turns it
 *  was named for, given with the report in hand. Only a bot asked for it may name it and say no more, when a
 *  reply it gave before it was asked already told it. */
function toldByItsBot(
  turns: readonly ReportTurn[],
  { row, own, asked }: Followed,
  telling: Telling
): boolean {
  const since = own.receivedAt ?? row.read_at
  if (!telling.told.has(row.message_id) || since === null) {
    return false
  }
  const replied = (turn: ReportTurn): boolean =>
    replyIn(turn, (item) => item.observedAt >= since) !== null
  if (telling.turns.some(replied)) {
    return true
  }
  const askedIn = asked?.turns ?? []
  return (
    askedIn.some(({ itemId }) => itemId === telling.turns[0]?.itemId) &&
    endedQuietly(telling.turns.at(-1)!) &&
    turns.slice(0, turns.indexOf(askedIn[0]!)).some(replied)
  )
}

/** The turns that had it, by its own mail or its ask, through this one. */
function turnsUpTo({ own, asked }: Followed, itemId: string): ReportTurn[] {
  const had = [asked?.turns ?? [], own.turns].find((turns) =>
    turns.some((turn) => turn.itemId === itemId)
  )
  return (had ?? []).slice(0, (had ?? []).findIndex((turn) => turn.itemId === itemId) + 1)
}

/** Whether its turns had more to answer than reports. What its owner opened the turn that started the worker
 *  with asked for this very work; whatever joined that turn later did not. */
function wasAskedMore(
  db: OrchestrationDb,
  had: readonly ReportTurn[],
  row: OwnerWorkerReportRow,
  byCommand: ReadByCommand
): boolean {
  const asked = workerRequestOf(db, row.dispatch_id)?.turnItemId
  const isMore = (id: string): boolean =>
    getOwnerWorkerReport(db, id) === undefined &&
    ownerWorkerReportsAskedIn(db, id).length === 0 &&
    readMessageSenderDispatch(db, id)?.dispatchId !== row.dispatch_id
  return had.some((turn) => {
    const request = turn.itemId === asked ? ownersOpening(turn) : null
    return (
      byCommand.get(turn.itemId)?.some(isMore) ||
      turn.messages
        .filter((message) => message !== request)
        .some((message) => {
          const mail = mailIdsOf(message)
          return mail.length === 0 || mail.some(isMore)
        })
    )
  })
}
