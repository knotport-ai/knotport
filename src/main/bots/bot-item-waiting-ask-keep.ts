// The ask waiting on each item's owner, kept beside the items so an open reads only the events since it.
// Writes never touch it, so it costs them nothing; a side table, not a migration step, so older builds keep
// writing the file, and their events are checked like any other.
import { BotItemError } from './bot-item-error'
import type { BotItemRecord } from './bot-items-schema'
import { isTransientSqliteContention } from '../sqlite/sqlite-read-failure'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type SyncDatabase from '../sqlite/sync-database'
import {
  botItemQuestionPairing,
  botItemWaitingAsk
} from '../../shared/bots/bot-item-question-answers'
import { botItemQuestionLine, botItemQuestionShape } from '../../shared/bots/bot-item-ask'
import {
  botItemEventId,
  isOpenBotItemStatus,
  parseBotItemEventId,
  type BotItemActor
} from '../../shared/bots/bot-items'
import { eventRecordOf, eventViewOf, optionalInteger } from './bot-items-rows'

/** The pairing rules a kept ask was worked out by; bump it with any change to what
 *  `botItemQuestionPairing` pairs. Kept asks are also keyed by the build (its commit, or on the server,
 *  whose bundle names none, its version), so any other build's are worked out again. */
export const WAITING_ASK_RULES = 9

let keptBy: string | null = null

function keptByThisBuild(): string {
  keptBy ??= `${WAITING_ASK_RULES}:${
    typeof KNOTPORT_BUILD_COMMIT === 'string'
      ? KNOTPORT_BUILD_COMMIT
      : (process.env.KNOTPORT_APP_VERSION ?? '')
  }`
  return keptBy
}

/** An ask (0: none) as pairing the item's events up to `at` found it. */
export type PairedWaitingAsk = { ask: number | null; at: number }

/** What one event can do to a kept ask, as pairing reads it: a question by anyone but the owner can make
 *  one wait; an owner comment, an answer's move or a move off Needs you can only answer or end one, so a
 *  kept "none" still holds after it; anything else (a bot comment that asks nothing, a move onto Needs you
 *  that answers nothing) pairs nothing. */
export function waitingAskChange(
  kind: string,
  actor: BotItemActor,
  data: Record<string, unknown>
): 'asks' | 'answers' | null {
  if (kind === 'commented') {
    if (actor.kind === 'owner') {
      return 'answers'
    }
    return botItemQuestionShape(data).decisions.length > 0 ? 'asks' : null
  }
  if (kind === 'status') {
    return data.to === 'needs_you' && data.cause !== 'answer' ? null : 'answers'
  }
  return null
}

/** Makes the table on a file this build may write; false when the disk refuses. */
export function ensureKeptWaitingAsks(db: SyncDatabase): boolean {
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS item_waiting_asks (
      item_uid TEXT PRIMARY KEY,
      ask INTEGER NOT NULL,
      at INTEGER NOT NULL,
      rules TEXT NOT NULL
    ) WITHOUT ROWID`)
    return true
  } catch (error) {
    console.warn('[bots] items: waiting asks are not kept this run; opens read every event', error)
    return false
  }
}

export function hasKeptWaitingAsks(db: SyncDatabase): boolean {
  return Boolean(
    db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item_waiting_asks'")
      .get()
  )
}

/** The item's waiting ask from all its events, as clients pair them, while it is open. */
export function pairWaitingAsk(db: SyncDatabase, uid: string): PairedWaitingAsk {
  const records = itemEventRecords(db, uid)
  // Any open status pairs alike; readers drop the ask once the item closes.
  const ask = botItemWaitingAsk({ status: 'working' }, records.map(eventViewOf))
  return { ask: ask ? parseBotItemEventId(ask.askId) : null, at: records.at(-1)?.id ?? 0 }
}

function itemEventRecords(db: SyncDatabase, uid: string) {
  return db
    .prepare('SELECT * FROM item_events WHERE item_uid = ? ORDER BY id')
    .all(uid)
    .map(eventRecordOf)
}

function askEvents(db: SyncDatabase, uid: string, ask: number) {
  // Events before the ask pair into its entry only through the lines earlier asks asked.
  return db
    .prepare(
      `SELECT * FROM item_events WHERE item_uid = ?
         AND (id >= ? OR (kind = 'commented' AND json_extract(data, '$.ask') IS NOT NULL))
       ORDER BY id`
    )
    .all(uid, ask)
    .map((row) => eventViewOf(eventRecordOf(row)))
}

/** Called inside the comment transaction. An earlier request for this line may have committed
 *  while another device was typing, or while the host was admitting attachments. */
function openQuestionLine(db: SyncDatabase, uid: string, ask: number, index: number): boolean {
  const entry = botItemWaitingAsk({ status: 'working' }, askEvents(db, uid, ask))
  return entry?.askId === botItemEventId(ask) && entry.answers[index] === null
}

/** A legacy reply may address the Needs you comment itself. An independent answer
 *  must name a still-open line of the live ask. */
export function assertAnswerTarget(
  db: SyncDatabase,
  item: BotItemRecord,
  questionId: number | undefined,
  waitingAsk: number | null,
  {
    questionEventId,
    questionLine,
    plain,
    skipped
  }: {
    questionEventId?: number
    questionLine?: number
    plain: boolean
    skipped: readonly number[]
  }
): void {
  if (questionEventId !== undefined) {
    if (!isOpenBotItemStatus(item.status)) {
      throw new BotItemError('item_closed', `Item ${item.number} is closed.`)
    }
    if (questionId === undefined && waitingAsk === null) {
      throw new BotItemError(
        'item_changed',
        `Item ${item.number} is no longer waiting on that question.`
      )
    }
    if (questionId !== questionEventId && waitingAsk !== questionEventId) {
      throw new BotItemError(
        'item_changed',
        `Item ${item.number} has a new question. Read it, then reply.`
      )
    }
  }
  if (questionLine !== undefined) {
    if (
      questionEventId === undefined ||
      plain ||
      skipped.length ||
      !Number.isSafeInteger(questionLine) ||
      questionLine < 0
    ) {
      throw new BotItemError('invalid_argument', 'Name one question and line to answer.')
    }
    if (
      waitingAsk !== questionEventId ||
      !openQuestionLine(db, item.uid, questionEventId, questionLine)
    ) {
      throw new BotItemError('item_changed', 'That question is no longer open.')
    }
  }
}

/** The ask's questions, by their first line, at the skipped indices still open once the owner's
 *  `answer` lands, as clients pair the item's events: a line any comment answered is never skipped. */
export function skippedQuestionsOf(
  db: SyncDatabase,
  uid: string,
  ask: number,
  skipped: readonly number[],
  answer: Record<string, unknown>
): string[] {
  const events = askEvents(db, uid, ask)
  const next = (parseBotItemEventId(events.at(-1)?.id ?? '') ?? 0) + 1
  events.push({
    id: botItemEventId(next),
    kind: 'commented',
    actor: { kind: 'owner' },
    data: answer,
    at: 0
  })
  const entry = botItemQuestionPairing({ status: 'working' }, events).questions.get(
    botItemEventId(ask)
  )
  return [...new Set(skipped)].flatMap((index) => {
    const decision = entry?.shape.decisions[index]
    return decision && entry.answers[index] === null ? [botItemQuestionLine(decision.question)] : []
  })
}

/** The ask's questions no answer closed, by their first line: what a dismissal ends unanswered. */
export function openQuestionsOf(db: SyncDatabase, uid: string, ask: number): string[] {
  const entry = botItemQuestionPairing(
    { status: 'working' },
    askEvents(db, uid, ask)
  ).questions.get(botItemEventId(ask))
  return (entry?.shape.decisions ?? []).flatMap((decision, index) =>
    entry?.answers[index] === null ? [botItemQuestionLine(decision.question)] : []
  )
}

/** Keeps a pairing only while it read the item's newest event: one a write landed after stays unkept. */
function keepWaitingAsk(db: SyncDatabase, uid: string, paired: PairedWaitingAsk): void {
  db.prepare(
    `INSERT INTO item_waiting_asks (item_uid, ask, at, rules)
       SELECT ?, ?, ?, ? WHERE (SELECT last_event_id FROM items WHERE uid = ?) = ?
     ON CONFLICT(item_uid) DO UPDATE SET ask = excluded.ask, at = excluded.at, rules = excluded.rules`
  ).run(uid, paired.ask ?? 0, paired.at, keptByThisBuild(), uid, paired.at)
}

let keepFailureTold = false

/** Outside any write and never waiting on another writer; a keep that fails (busy, a full disk) leaves the
 *  last kept ask, and a later open checks or pairs again. */
function quietly(db: SyncDatabase, keep: () => void): void {
  const timeout = Number(db.pragma('busy_timeout', { simple: true }) ?? 0)
  db.pragma('busy_timeout = 0')
  try {
    keep()
  } catch (error) {
    // Another writer is routine. Anything else is told once per run: a file the disk won't let us write
    // fails every keep, and each open still reads right.
    if (!isTransientSqliteContention(error) && !keepFailureTold) {
      keepFailureTold = true
      console.warn('[bots] items: keeping a waiting ask failed', error)
    }
  } finally {
    db.pragma(`busy_timeout = ${timeout}`)
  }
}

/** Events after a kept ask that an open checks before pairing every event again. Past it the open pairs
 *  them all and keeps the result, so the next open's check is short again. */
const CHECKED_EVENTS = 64

/** The item's kept row under these rules; none when the table can't be read (a shape another build left),
 *  so the open pairs every event as main does. */
function keptRow(db: SyncDatabase, uid: string): SqliteRow | undefined {
  try {
    return db
      .prepare('SELECT ask, at FROM item_waiting_asks WHERE item_uid = ? AND rules = ?')
      .get(uid, keptByThisBuild())
  } catch {
    return undefined
  }
}

/** What a reader may still fetch of items' events, for one that must stop somewhere. */
export type EventRowsLeft = { atMost: (rows: number) => number; fetched: (rows: number) => void }

/** The kept ask while no event since it can change it, from its row and at most `CHECKED_EVENTS` events;
 *  undefined when only all the item's events can tell, or when too few rows are left to check. */
export function keptWaitingAskOf(
  db: SyncDatabase,
  uid: string,
  left?: EventRowsLeft
): number | null | undefined {
  const kept = keptRow(db, uid)
  // One more than is checked tells that there are more.
  const limit = left ? left.atMost(CHECKED_EVENTS + 1) : CHECKED_EVENTS + 1
  if (!kept || limit === 0) {
    return undefined
  }
  const ask = optionalInteger(kept, 'ask') ?? 0
  const since = db
    .prepare('SELECT * FROM item_events WHERE item_uid = ? AND id > ? ORDER BY id LIMIT ?')
    .all(uid, optionalInteger(kept, 'at') ?? 0, limit)
    .map(eventRecordOf)
  left?.fetched(since.length)
  const changes = new Set(
    since.map((event) => waitingAskChange(event.kind, event.actor, event.data))
  )
  return since.length < limit && !changes.has('asks') && (ask === 0 || !changes.has('answers'))
    ? ask || null
    : undefined
}

/** The kept ask while no event since it can change it, else paired from all the item's events and kept for
 *  the next open when `store` (outside any write). */
export function waitingAskOf(
  db: SyncDatabase,
  uid: string,
  keeps: boolean,
  store: boolean
): number | null {
  const kept = keeps ? keptWaitingAskOf(db, uid) : undefined
  if (kept !== undefined) {
    return kept
  }
  const paired = pairWaitingAsk(db, uid)
  if (keeps && store) {
    quietly(db, () => keepWaitingAsk(db, uid, paired))
  }
  return paired.ask
}
