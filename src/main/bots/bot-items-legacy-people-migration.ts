import type SyncDatabase from '../sqlite/sync-database'
import type { SqliteMigration } from '../sqlite/sqlite-schema-write-floor'

export function legacyPeopleItemsWhere(hasAccountColumn: boolean): string {
  return `chat_id GLOB 'private-bot-*' OR chat_id GLOB 'bot-group-member-*'
        ${hasAccountColumn ? 'OR acts_for_accounts IS NOT NULL' : ''} OR uid IN (
          SELECT item_uid FROM item_events WHERE kind = 'made' AND (
            json_extract(data, '$.startedIn') GLOB 'dm:*' OR
            json_extract(data, '$.startedIn') GLOB 'group:*'
          )
        )`
}

function archiveSql(hasAccountColumn: boolean): string {
  return `
      CREATE TABLE IF NOT EXISTS legacy_people_items AS SELECT * FROM items
        WHERE ${legacyPeopleItemsWhere(hasAccountColumn)};
      CREATE UNIQUE INDEX IF NOT EXISTS idx_legacy_people_items_uid ON legacy_people_items(uid);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_legacy_people_items_number ON legacy_people_items(number);
      CREATE TABLE IF NOT EXISTS legacy_people_item_events AS SELECT * FROM item_events
        WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      CREATE TABLE IF NOT EXISTS legacy_people_item_links AS SELECT * FROM item_links
        WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      CREATE TABLE IF NOT EXISTS legacy_people_item_pr_watches AS SELECT * FROM bot_pr_watches
        WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      DELETE FROM bot_pr_watches WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      DELETE FROM item_links WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      DELETE FROM item_events WHERE item_uid IN (SELECT uid FROM legacy_people_items);
      DELETE FROM items WHERE uid IN (SELECT uid FROM legacy_people_items);
    `
}

export const BOT_ITEMS_LEGACY_PEOPLE_STEP: SqliteMigration = {
  raisesWriteFloor: true,
  // The older rows record where work started, but have no verified representing account.
  sql: archiveSql(false),
  apply: (db) => {
    const hasAccountColumn = Boolean(
      db.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name = 'acts_for_accounts'").get()
    )
    db.exec(archiveSql(hasAccountColumn))
    removeArchivedActiveLinks(db)
  }
}

function removeArchivedActiveLinks(db: SyncDatabase): void {
  if (
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE name = 'active_item_links' AND type = 'table'")
      .get()
  ) {
    db.exec('DELETE FROM active_item_links WHERE item_uid IN (SELECT uid FROM legacy_people_items)')
  }
}
