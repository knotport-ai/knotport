// When the owner did something, from the databases that already record it. Times and nothing else: no
// query here selects what anyone wrote, and what leaves this file is counts by five minutes. Runs only
// in the bots DB worker, a page at a time, so it never holds up another store's call for long.
import { existsSync } from 'node:fs'
import SyncDatabase from '../sqlite/sync-database'
import { zoneOffsetMinutes } from '../../shared/attention/zoned-clock'

/** Where this computer keeps what is read. Null: it has none of that. */
export type RhythmSourceFiles = {
  journal: string
  items: string
  orchestration: string
  people: { path: string; accountId: string } | null
}

/** The last row read of each source, by its name; a person's chats go by their account too. */
export type RhythmCursors = Record<string, number>

export type RhythmSignalKind = 'active' | 'decided' | 'asked' | 'answered_soon'
export type RhythmSignal = { kind: RhythmSignalKind; at: number }

export const SLOT_MS = 5 * 60_000
const PAGE_ROWS = 2_000
const SOON_MS = 30 * 60_000

type Page = { signals: RhythmSignal[]; last: number; full: boolean }

/** What a submitted message carries when someone or something other than the owner's own typing sent
 *  it, as the nightly tidy-up of a bot's memory tells them apart. */
const NOT_TYPED = [
  'from',
  'origin',
  'asker',
  'itemOwner',
  'memorySource',
  'triggeredBy',
  'automationTaint',
  'connectorDelivery',
  'connectorClaim',
  'inheritedContext',
  'sentAs'
]
const TYPED_BY_OWNER = `(json_extract(admission_body_json, '$.typedBy.by') = 'host'
    OR (json_extract(admission_body_json, '$.typedBy.by') = 'device'
      AND json_extract(admission_body_json, '$.typedBy.own') = 1))
  AND ${NOT_TYPED.map((key) => `json_type(admission_body_json, '$.${key}') IS NULL`).join(' AND ')}`

/** Runs `read` over a database that is there, without ever writing to it. */
export function readSource<T>(path: string, read: (db: SyncDatabase) => T): T | null {
  if (!existsSync(path)) {
    return null
  }
  const db = new SyncDatabase(path, { readonly: true, fileMustExist: true, timeout: 250 })
  try {
    return read(db)
  } finally {
    db.close()
  }
}

/** Where to go on in a table whose row numbers SQLite may give out again: rows deleted at its end, or a
 *  file packed anew, leave the last one read past the end, and nothing after it would ever be seen. */
function goOnFrom(
  db: SyncDatabase,
  table: 'journal_submission_attempts' | 'message',
  after: number
) {
  const newest = db.prepare(`SELECT MAX(rowid) AS seq FROM ${table}`).get()?.seq
  return Math.min(after, Number(newest ?? 0))
}

function pageOf(
  rows: readonly Record<string, unknown>[],
  signalsOf: (row: Record<string, unknown>, at: number) => RhythmSignal[],
  since: number,
  after: number
): Page {
  return {
    signals: rows.flatMap((row) => {
      const at = Number(row.at)
      return Number.isFinite(at) && at >= since ? signalsOf(row, at) : []
    }),
    last: Number(rows.at(-1)?.seq ?? after),
    full: rows.length === PAGE_ROWS
  }
}

const active = (row: Record<string, unknown>, at: number): RhythmSignal[] =>
  row.own === 1 ? [{ kind: 'active', at }] : []

function journalPage(db: SyncDatabase, read: number, since: number): Page {
  const after = goOnFrom(db, 'journal_submission_attempts', read)
  const rows = db
    .prepare(
      `SELECT rowid AS seq, submitted_at AS at,
          CASE WHEN current = 1 AND admitted_personal = 1 AND submitted_at >= ?
              AND json_valid(admission_body_json) THEN ${TYPED_BY_OWNER} ELSE 0 END AS own
         FROM journal_submission_attempts WHERE rowid > ? ORDER BY rowid LIMIT ?`
    )
    .all(since, after, PAGE_ROWS)
  return pageOf(rows, active, since, after)
}

function itemsPage(db: SyncDatabase, after: number, since: number): Page {
  const rows = db
    .prepare(
      `SELECT id AS seq, item_uid, created_at AS at,
          json_extract(actor, '$.kind') = 'owner'
            AND json_type(actor, '$.person') IS NULL AS own,
          json_extract(actor, '$.kind') <> 'owner' AND kind = 'status'
            AND json_extract(data, '$.to') = 'needs_you' AS asks
         FROM item_events WHERE id > ? ORDER BY id LIMIT ?`
    )
    .all(after, PAGE_ROWS)
  // The question an owner's move answers: the newest before it that they had not reacted to yet.
  const question = db.prepare(
    `SELECT asked.created_at AS at FROM item_events AS asked
      WHERE asked.item_uid = ? AND asked.kind = 'status' AND asked.id < ?
        AND json_extract(asked.data, '$.to') = 'needs_you'
        AND NOT EXISTS (SELECT 1 FROM item_events AS between_them
          WHERE between_them.item_uid = asked.item_uid AND between_them.id > asked.id
            AND between_them.id < ? AND json_extract(between_them.actor, '$.kind') = 'owner')
      ORDER BY asked.id DESC LIMIT 1`
  )
  return pageOf(
    rows,
    (row, at) => {
      if (row.asks === 1) {
        return [{ kind: 'asked', at }]
      }
      if (row.own !== 1) {
        return []
      }
      const seq = Number(row.seq)
      const askedAt = question.get(String(row.item_uid), seq, seq)?.at
      const signals: RhythmSignal[] = [{ kind: 'active', at }]
      if (typeof askedAt === 'number') {
        signals.push({ kind: 'decided', at })
        if (askedAt >= since && at - askedAt <= SOON_MS) {
          signals.push({ kind: 'answered_soon', at: askedAt })
        }
      }
      return signals
    },
    since,
    after
  )
}

function peoplePage(db: SyncDatabase, read: number, since: number, accountId: string): Page {
  const after = goOnFrom(db, 'message', read)
  const rows = db
    .prepare(
      `SELECT rowid AS seq, CAST(strftime('%s', created_at) AS INTEGER) * 1000 AS at,
          sender_kind = 'person' AND sender = ? AS own
         FROM message WHERE rowid > ? ORDER BY rowid LIMIT ?`
    )
    .all(accountId, after, PAGE_ROWS)
  return pageOf(rows, active, since, after)
}

/** What the owner said of proposals. One that sits on an item left its mark there already. */
function goalsPage(db: SyncDatabase, after: number, since: number): Page {
  const rows = db
    .prepare(
      `SELECT feedback.id AS seq, feedback.at AS at, proposal.item_uid IS NULL AS own
         FROM goal_feedback AS feedback
         LEFT JOIN goal_proposals AS proposal ON proposal.id = feedback.proposal_id
        WHERE feedback.id > ? ORDER BY feedback.id LIMIT ?`
    )
    .all(after, PAGE_ROWS)
  return pageOf(
    rows,
    (row, at) =>
      row.own === 1
        ? [
            { kind: 'active', at },
            { kind: 'decided', at }
          ]
        : [],
    since,
    after
  )
}

/** The next page of every source, and whether any has more. A source that can't be read now is left
 *  where it was, for the next time. `goals` is the store's own database. */
export function readRhythmPage(
  files: RhythmSourceFiles,
  goals: SyncDatabase | null,
  cursors: RhythmCursors,
  since: number
): { signals: RhythmSignal[]; cursors: RhythmCursors; more: boolean } {
  const { people } = files
  const reads: [source: string, read: (after: number) => Page | null][] = [
    ['journal', (after) => readSource(files.journal, (db) => journalPage(db, after, since))],
    ['items', (after) => readSource(files.items, (db) => itemsPage(db, after, since))],
    ['goals', (after) => goals && goalsPage(goals, after, since)]
  ]
  if (people) {
    const { path, accountId } = people
    reads.push([
      `people:${accountId}`,
      (after) => readSource(path, (db) => peoplePage(db, after, since, accountId))
    ])
  }
  const next: RhythmCursors = { ...cursors }
  const signals: RhythmSignal[] = []
  let more = false
  for (const [source, read] of reads) {
    try {
      const page = read(cursors[source] ?? 0)
      if (page) {
        signals.push(...page.signals)
        next[source] = page.last
        more ||= page.full
      }
    } catch {
      console.warn(`[attention] the owner's rhythm could not be read from ${source.split(':')[0]}`)
    }
  }
  return { signals, cursors: next, more }
}

/** Signals counted by five minutes, each with the zone's lead on UTC at that time. */
export function slotCounts(
  signals: readonly RhythmSignal[],
  timeZone: string
): { kind: RhythmSignalKind; slot: number; offset: number; count: number }[] {
  const counts = new Map<string, { kind: RhythmSignalKind; slot: number; count: number }>()
  for (const { kind, at } of signals) {
    const slot = Math.floor(at / SLOT_MS)
    const known = counts.get(`${kind}:${slot}`)
    counts.set(`${kind}:${slot}`, { kind, slot, count: (known?.count ?? 0) + 1 })
  }
  return [...counts.values()].map((entry) => ({
    ...entry,
    offset: zoneOffsetMinutes(timeZone, entry.slot * SLOT_MS)
  }))
}
