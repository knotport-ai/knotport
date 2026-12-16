import { botItemEventId } from '../../shared/bots/bot-items'
import { botItemWaitingAsk } from '../../shared/bots/bot-item-question-answers'
import { isTransientSqliteContention } from '../sqlite/sqlite-read-failure'
import type SyncDatabase from '../sqlite/sync-database'
import { eventRecordOf, eventViewOf } from './bot-items-rows'

// The event log is append-only and its IDs autoincrement even across cleanup. A single
// watermark bounds repeat reads without hiding a later write by an older host.
const THROUGH = 'partial_answers_checked_through'

/** Older hosts moved to working on the first reply. Restore only the derived item fields
 * when the last move and its matching answer prove why. Never replay mail or edit events. */
export function restorePartialAnswers(
  db: SyncDatabase,
  transaction: (apply: () => void) => void
): void {
  const through = Number(db.prepare('SELECT max(id) AS id FROM item_events').get()?.id ?? 0)
  if (!through) {
    return
  }
  const hasMeta = db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='schema_meta'")
    .get()
  const after = hasMeta
    ? Number(db.prepare('SELECT value FROM schema_meta WHERE key=?').get(THROUGH)?.value ?? 0)
    : 0
  if (after === through) {
    return
  }
  // Use the working-items index on first open, then inspect only newly appended events.
  // Pair outside the write lock. A later edit invalidates the conditional update.
  const source = after
    ? 'item_events s CROSS JOIN items i ON i.uid = s.item_uid'
    : `items i CROSS JOIN item_events s ON s.id = (
        SELECT id FROM item_events WHERE item_uid = i.uid AND kind = 'status' ORDER BY id DESC LIMIT 1
      )`
  const candidates = db
    .prepare(`SELECT i.uid, i.last_event_id, r.id AS reply, q.id AS ask
    FROM ${source}
    JOIN item_events r ON r.id = s.action AND r.action = r.id AND r.item_uid = i.uid
    JOIN item_events q ON q.id = CAST(substr(json_extract(CASE WHEN json_valid(r.data) THEN r.data END, '$.answers'), 2) AS INTEGER)
      AND q.item_uid = i.uid
    WHERE s.id > ? AND s.id <= ? AND s.kind = 'status'
      AND i.status = 'working' AND i.closed_at IS NULL AND i.question_event IS NULL
      AND i.wait_event IS NULL AND i.reassign_event IS NULL
      AND json_valid(s.actor) AND json_valid(s.data) AND json_valid(q.actor) AND json_valid(q.data)
      AND json_extract(s.actor, '$.kind') = 'owner' AND s.actor = r.actor
      AND json_extract(s.data, '$.from') = 'needs_you' AND json_extract(s.data, '$.to') = 'working'
      AND json_extract(s.data, '$.cause') = 'answer' AND r.kind = 'commented'
      AND q.kind = 'commented' AND json_extract(q.actor, '$.kind') = 'bot'
      AND json_extract(q.actor, '$.botId') = i.owner_bot_id
      AND json_array_length(q.data, '$.ask.questions') > 1
      AND q.id < r.id AND r.id < s.id
      AND i.last_event_id = (SELECT max(id) FROM item_events WHERE item_uid = i.uid)
      AND NOT EXISTS (SELECT 1 FROM item_events WHERE item_uid = i.uid AND kind = 'status' AND id > s.id)
      AND EXISTS (SELECT 1 FROM item_events t WHERE t.item_uid=i.uid AND t.action=q.action
        AND t.kind='status' AND t.actor=q.actor AND t.id<r.id AND json_valid(t.data)
        AND json_extract(t.data,'$.to')='needs_you')
      AND json_type(r.data, '$.text') = 'text'
      AND json_extract(r.data, '$.answers') = 'e' || q.id`)
    .all(after, through)
  const repairs: typeof candidates = []
  for (const row of candidates) {
    const events = db
      .prepare('SELECT * FROM item_events WHERE item_uid = ? ORDER BY id')
      .all(row.uid)
      .map((record) => eventViewOf(eventRecordOf(record)))
    if (events[0]?.kind !== 'made') {
      continue
    }
    const ask = botItemWaitingAsk({ status: 'working' }, events)
    if (!ask || ask.askId !== botItemEventId(Number(row.ask))) {
      continue
    }
    const index = ask.answers.findIndex(
      (answer) => answer?.id === botItemEventId(Number(row.reply))
    )
    if (index === -1 || ask.byOrder.some(Boolean)) {
      continue
    }
    repairs.push(row)
  }
  // Rechecking a short tail on the next open costs less than a write on every small edit.
  const checkpoint = hasMeta && (through - after >= 256 || repairs.length > 0)
  if (!repairs.length && !checkpoint) {
    return
  }
  const timeout = Number(db.pragma('busy_timeout', { simple: true }))
  db.pragma('busy_timeout = 0')
  try {
    transaction(() => {
      for (const row of repairs) {
        const { changes } = db
          .prepare(`UPDATE items SET status='needs_you', question_event=?, version=version+1
          WHERE uid=? AND status='working' AND last_event_id=? AND question_event IS NULL`)
          .run(row.ask, row.uid, row.last_event_id)
        if (!changes) {
          return
        }
      }
      if (checkpoint) {
        db.prepare(`INSERT INTO schema_meta(key,value) VALUES(?,?)
          ON CONFLICT(key) DO UPDATE SET value=max(value, excluded.value)`).run(THROUGH, through)
      }
    })
  } catch (error) {
    // A busy writer leaves the watermark untouched. Retry at the next open.
    if (!isTransientSqliteContention(error)) {
      throw error
    }
  } finally {
    db.pragma(`busy_timeout = ${timeout}`)
  }
}
