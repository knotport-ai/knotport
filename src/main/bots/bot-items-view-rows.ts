// Bulk item-view query: rows, links, Needs you questions, waits, unseen marks and waiting asks in one round trip.
import { botItemEventId, isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { botItemQuestionPairing } from '../../shared/bots/bot-item-question-answers'
import { isBackgroundSharedBotSession } from '../../shared/bots/bot-group'
import type SyncDatabase from '../sqlite/sync-database'
import { BOT_ITEM_EVENT_NOT_BY_VIEWER, BOT_ITEM_OWNER_VIEWER } from './bot-item-author'
import { readBotItemLineage } from './bot-item-lineage-table'
import type { BotItemLineage } from '../../shared/bots/bot-item-lineage'
import {
  ITEM_DISPLAY_STATUS,
  eventRecordOf,
  eventViewOf,
  integer,
  itemRecordOf,
  linkRecordOf,
  text
} from './bot-items-rows'
import type { BotItemEventRecord, BotItemLinkRecord, BotItemRecord } from './bot-items-schema'

export type BotItemViewRows = {
  items: BotItemRecord[]
  links: Record<string, BotItemLinkRecord[]>
  reviews?: Record<string, string>
  /** In progress items whose latest status change is the owner dismissing their question. */
  dismissed?: string[]
  questions: Record<string, BotItemEventRecord & { openLines?: number[] }>
  /** Waiting items' status events, whose note says what each waits on. */
  waits: Record<string, BotItemEventRecord>
  othersLast: Record<string, number>
  waitingAsks: Record<string, string>
  /** Originating conversation (`dm:<id>` / `group:<id>`) from `made` events of shared-session items. */
  startedIns?: Record<string, string>
  /** What each item came from; the owner's alone to read. */
  lineage?: Record<string, BotItemLineage>
}

/** Only multi-line asks with replies need pairing for list previews. Read them in one batch,
 * including prior prompts for legacy replies that identify their line by text. */
export function partialQuestionLines(db: SyncDatabase, ids: number[]): Map<number, number[]> {
  const pending = new Map<number, number[]>()
  if (!ids.length) {
    return pending
  }
  const history = new Map<number, BotItemEventRecord[]>()
  const rows = db
    .prepare(`SELECT q.id AS ask_id, e.* FROM item_events q
    JOIN item_events e ON e.item_uid = q.item_uid
    WHERE q.id IN (SELECT value FROM json_each(?))
      AND json_valid(q.data) AND json_array_length(q.data, '$.ask.questions') > 1
      AND EXISTS (SELECT 1 FROM item_events r WHERE r.item_uid = q.item_uid AND r.id > q.id
        AND r.kind = 'commented' AND json_valid(r.actor) AND json_extract(r.actor, '$.kind') = 'owner')
      AND (e.id >= q.id OR (e.kind = 'commented' AND json_valid(e.data) AND json_extract(e.data, '$.ask') IS NOT NULL))
    ORDER BY q.id, e.id`)
    .all(JSON.stringify(ids))
  for (const row of rows) {
    const id = integer(row, 'ask_id')
    const events = history.get(id) ?? []
    events.push(eventRecordOf(row))
    history.set(id, events)
  }
  for (const [id, events] of history) {
    const entry = botItemQuestionPairing(
      { status: 'needs_you' },
      events.map(eventViewOf)
    ).questions.get(botItemEventId(id))
    if (entry?.waiting && entry.answers.some(Boolean)) {
      pending.set(
        id,
        entry.answers.flatMap((answer, index) => (answer ? [] : [index]))
      )
    }
  }
  return pending
}

export function readBotItemViewRows(
  db: SyncDatabase,
  uids: readonly string[],
  waitingAskOf: (item: BotItemRecord) => number | null,
  withWaitingAsks = false,
  viewer = BOT_ITEM_OWNER_VIEWER
): BotItemViewRows {
  const ids = JSON.stringify(uids)
  const rows = db
    .prepare(
      `SELECT *, ${ITEM_DISPLAY_STATUS} AS display_status FROM items WHERE uid IN (SELECT value FROM json_each(?))`
    )
    .all(ids)
  const items = rows.map(itemRecordOf)
  const othersLast: Record<string, number> = {}
  const teammates =
    viewer === BOT_ITEM_OWNER_VIEWER
      ? null
      : db
          .prepare(
            `SELECT item_uid AS uid, MAX(id) AS others_last_event_id FROM item_events
               WHERE item_uid IN (SELECT value FROM json_each(?)) AND ${BOT_ITEM_EVENT_NOT_BY_VIEWER}
               GROUP BY item_uid`
          )
          .all(ids, viewer)
  for (const row of teammates ?? rows) {
    const id = integer(row, 'others_last_event_id')
    if (id > 0) {
      othersLast[text(row, 'uid')] = id
    }
  }
  const links: Record<string, BotItemLinkRecord[]> = {}
  for (const row of db
    .prepare(
      `SELECT l.*, CASE WHEN l.kind = 'dispatch' THEN
          (SELECT json_extract(e.data, '$.starterBotId') FROM item_events e
            WHERE e.id = l.added_event AND e.item_uid = l.item_uid AND e.kind = 'linked')
          END AS starter_bot_id FROM item_links l WHERE l.item_uid IN (SELECT value FROM json_each(?))
        ORDER BY added_event, ref`
    )
    .all(ids)) {
    const record = linkRecordOf(row)
    if (record) {
      ;(links[record.itemUid] ??= []).push(record)
    }
  }
  const reviews: Record<string, string> = {}
  if (
    items.some((item) => item.status === 'working') &&
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='item_reviews'").get()
  ) {
    for (const row of db
      .prepare(
        'SELECT item_uid, revision FROM item_reviews WHERE item_uid IN (SELECT value FROM json_each(?))'
      )
      .all(ids)) {
      reviews[text(row, 'item_uid')] = text(row, 'revision')
    }
  }
  const working = items.flatMap((item) => (item.status === 'working' ? [item.uid] : []))
  const dismissed =
    working.length === 0
      ? []
      : db
          .prepare(
            `SELECT value AS uid FROM json_each(?) WHERE (
               SELECT json_extract(data, '$.cause') FROM item_events
                WHERE item_uid = value AND kind = 'status' ORDER BY id DESC LIMIT 1
             ) = 'dismissed'`
          )
          .all(JSON.stringify(working))
          .map((row) => text(row, 'uid'))
  const questions: BotItemViewRows['questions'] = {}
  const waits: Record<string, BotItemEventRecord> = {}
  const questionIds = new Set(items.flatMap((item) => item.questionEvent ?? []))
  const waitIds = items.flatMap((item) => (item.status === 'waiting' ? (item.waitEvent ?? []) : []))
  for (const row of db
    .prepare('SELECT * FROM item_events WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify([...questionIds, ...waitIds]))) {
    const event = eventRecordOf(row)
    ;(questionIds.has(event.id) ? questions : waits)[event.itemUid] = event
  }
  const pending = partialQuestionLines(
    db,
    Object.values(questions).map((q) => q.id)
  )
  for (const question of Object.values(questions)) {
    const lines = pending.get(question.id)
    if (lines) {
      question.openLines = lines
    }
  }
  const waitingAsks: Record<string, string> = {}
  for (const item of withWaitingAsks ? items : []) {
    const ask = isOpenBotItemStatus(item.status) ? waitingAskOf(item) : null
    if (ask !== null) {
      waitingAsks[item.uid] = botItemEventId(ask)
    }
  }
  const sharedUids = items
    .filter((item) => isBackgroundSharedBotSession(item.chatId))
    .map((item) => item.uid)
  const startedIns: Record<string, string> = {}
  if (sharedUids.length > 0) {
    for (const row of db
      .prepare(
        `SELECT item_uid, json_extract(data, '$.startedIn') AS started_in
           FROM item_events
           WHERE item_uid IN (SELECT value FROM json_each(?)) AND kind = 'made'
           ORDER BY id ASC`
      )
      .all(JSON.stringify(sharedUids))) {
      const uid = text(row, 'item_uid')
      if (!startedIns[uid] && typeof row.started_in === 'string' && row.started_in.trim()) {
        startedIns[uid] = row.started_in.trim()
      }
    }
  }
  const lineage =
    viewer === BOT_ITEM_OWNER_VIEWER
      ? readBotItemLineage(
          db,
          items.map((item) => item.uid)
        )
      : {}
  return {
    items,
    links,
    ...(Object.keys(reviews).length ? { reviews } : {}),
    questions,
    waits,
    othersLast,
    waitingAsks,
    ...(dismissed.length > 0 ? { dismissed } : {}),
    ...(Object.keys(startedIns).length > 0 ? { startedIns } : {}),
    ...(Object.keys(lineage).length > 0 ? { lineage } : {})
  }
}
