// Where each item came from, kept beside the items: a side table, not a migration step, so older builds
// keep writing the file. Made on first use, as the discussions' ledger is.
import type { BotItemLineage } from '../../shared/bots/bot-item-lineage'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import type SyncDatabase from '../sqlite/sync-database'

const TABLE = 'item_lineage'
/** Far deeper than work is handed on. */
const MAX_DEPTH = 64

function hasLineageTable(db: SyncDatabase): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(TABLE)
  )
}

const textOf = (row: SqliteRow, column: string): string | undefined => {
  const value = row[column]
  return typeof value === 'string' && value ? value : undefined
}

function lineageOf(row: SqliteRow): BotItemLineage {
  const parentItemId = textOf(row, 'parent_item')
  const parentRunId = textOf(row, 'parent_run')
  const conversationId = textOf(row, 'origin_conversation')
  const runId = textOf(row, 'origin_run')
  const messageId = textOf(row, 'origin_message')
  return {
    ...(parentItemId ? { parentItemId } : {}),
    ...(parentRunId ? { parentRunId } : {}),
    ...(conversationId
      ? {
          origin: {
            conversationId,
            ...(runId ? { runId } : {}),
            ...(messageId ? { messageId } : {})
          }
        }
      : {})
  }
}

export function readBotItemLineage(
  db: SyncDatabase,
  uids: readonly string[]
): Record<string, BotItemLineage> {
  if (uids.length === 0 || !hasLineageTable(db)) {
    return {}
  }
  return Object.fromEntries(
    db
      .prepare(`SELECT * FROM ${TABLE} WHERE item_uid IN (SELECT value FROM json_each(?))`)
      .all(JSON.stringify(uids))
      .map((row) => [String(row.item_uid), lineageOf(row)])
  )
}

/** Whether `uid` is already above `parent`, so that making it its child would close a circle. */
function isAbove(db: SyncDatabase, uid: string, parent: string): boolean {
  let at: string | undefined = parent
  for (let depth = 0; at && depth < MAX_DEPTH; depth += 1) {
    if (at === uid) {
      return true
    }
    at = readBotItemLineage(db, [at])[at]?.parentItemId
  }
  return at !== undefined
}

/** Fills in what is not yet known of an item's origin; what is known never changes, so a replayed or
 *  late write moves nothing. Called inside the caller's transaction. True when it wrote something. */
export function adoptBotItemLineage(
  db: SyncDatabase,
  uid: string,
  lineage: BotItemLineage
): boolean {
  const known = readBotItemLineage(db, [uid])[uid] ?? {}
  const parentItemId =
    known.parentItemId ??
    (lineage.parentItemId && !isAbove(db, uid, lineage.parentItemId)
      ? lineage.parentItemId
      : undefined)
  // A run's own item is kept under the run's id, and is no child of itself.
  const parentRunId =
    known.parentRunId ?? (lineage.parentRunId === uid ? undefined : lineage.parentRunId)
  const origin = known.origin ?? lineage.origin
  if (
    parentItemId === known.parentItemId &&
    parentRunId === known.parentRunId &&
    origin === known.origin
  ) {
    return false
  }
  db.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    item_uid TEXT PRIMARY KEY, parent_item TEXT, parent_run TEXT,
    origin_conversation TEXT, origin_run TEXT, origin_message TEXT) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS idx_item_lineage_parent ON ${TABLE}(parent_item)
      WHERE parent_item IS NOT NULL`)
  db.prepare(
    `INSERT INTO ${TABLE}(item_uid, parent_item, parent_run, origin_conversation, origin_run, origin_message)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(item_uid) DO UPDATE SET parent_item = excluded.parent_item,
       parent_run = excluded.parent_run, origin_conversation = excluded.origin_conversation,
       origin_run = excluded.origin_run, origin_message = excluded.origin_message`
  ).run(
    uid,
    parentItemId ?? null,
    parentRunId ?? null,
    origin?.conversationId ?? null,
    origin?.runId ?? null,
    origin?.messageId ?? null
  )
  return true
}

/** Before a deleted bot's items go: theirs, and every child's link to one of them, so none is left
 *  pointing at work that no longer exists. Called inside the caller's transaction. */
export function forgetBotItemLineage(db: SyncDatabase, botId: string): void {
  if (!hasLineageTable(db)) {
    return
  }
  const owned = 'SELECT uid FROM items WHERE owner_bot_id = ?'
  db.prepare(`DELETE FROM ${TABLE} WHERE item_uid IN (${owned})`).run(botId)
  db.prepare(`UPDATE ${TABLE} SET parent_item = NULL WHERE parent_item IN (${owned})`).run(botId)
}
