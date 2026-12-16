// The bot items file: forward-only migrations by `user_version`, each one transaction, and its rows'
// shapes. A newer Knotport's file opens read-only unless every step this build lacks left its floor alone.
import type SyncDatabase from '../sqlite/sync-database'
import type { SqliteMigration, SqliteSchemaAccess } from '../sqlite/sqlite-schema-write-floor'
import { migrateBotItemsStorageBoundary } from './bot-items-storage-compatibility'
import { BOT_ITEMS_LEGACY_PEOPLE_STEP } from './bot-items-legacy-people-migration'
import { ensureActiveItemLinksTable } from './bot-items-cleanup-holds-read'
import {
  BOT_ITEMS_DELEGATION_LINK_STEP,
  BOT_ITEMS_UCP_LINK_STEP,
  BOT_ITEMS_NEEDS_YOU_ACCOUNTS_INDEX_STEP,
  BOT_ITEMS_PR_WATCH_STEP,
  BOT_ITEMS_REASSIGN_STEP,
  ensureItemsAccountsColumn,
  NEEDS_YOU_COVERING_INDEXES_SQL,
  SHARING_PREVIEW_CATCHUP_STEP
} from './bot-items-accounts-column'

/** Steps 1-4, which v1.4.287 and earlier know; nothing more goes here. */
const BOT_ITEMS_STEPS_THROUGH_4: readonly SqliteMigration[] = [
  {
    raisesWriteFloor: true,
    sql: `
  CREATE TABLE items (
    uid TEXT PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE,
    owner_bot_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    source TEXT NOT NULL,
    made_by TEXT,
    title TEXT NOT NULL,
    description TEXT,
    done_means TEXT,
    status TEXT NOT NULL CHECK(status IN ('planned','working','needs_you','done','canceled')),
    -- Needs you: the comment that asks the owner.
    question_event INTEGER,
    close_note TEXT,
    version INTEGER NOT NULL,
    last_event_id INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER
  );
  CREATE INDEX idx_items_owner_open ON items(owner_bot_id, status, last_activity_at DESC);

  CREATE TABLE item_links (
    item_uid TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('dispatch','pr','url','file')),
    ref TEXT NOT NULL,
    added_event INTEGER NOT NULL,
    PRIMARY KEY (item_uid, kind, ref)
  );
  CREATE INDEX idx_item_links_ref ON item_links(kind, ref);

  CREATE TABLE item_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_uid TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    data TEXT NOT NULL,
    -- A change the item's own chat didn't make mails that chat. owed: the mail is not in the
    -- orchestration DB yet; sent: it is.
    mail TEXT CHECK(mail IN ('owed','sent')),
    -- The first event of the write this one came in: one write mails each chat once.
    action INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_item_events_mail_owed ON item_events(action) WHERE mail = 'owed';
  CREATE INDEX idx_item_events_item ON item_events(item_uid, id);
  `
  },
  // The bot list's Needs you counts read only those items, and item views read who last wrote
  // besides the owner from the item row. Older builds would leave the backfilled column stale.
  {
    raisesWriteFloor: true,
    sql: `
  CREATE INDEX idx_items_needs_you ON items(owner_bot_id, last_activity_at) WHERE status = 'needs_you';
  ALTER TABLE items ADD COLUMN others_last_event_id INTEGER NOT NULL DEFAULT 0;
  UPDATE items SET others_last_event_id = COALESCE((SELECT MAX(id) FROM item_events
    WHERE item_uid = items.uid AND json_extract(actor, '$.kind') != 'owner'), 0);
  `
  },
  // The owner's snooze: hidden from its group until then, keeping its status. The Needs you counts read
  // it too, so their index covers it.
  // Writers must clear it on a new question, a comment, a status change or a close; an older build
  // wouldn't, and the item would stay hidden.
  {
    raisesWriteFloor: true,
    sql: `
  ALTER TABLE items ADD COLUMN snoozed_until INTEGER;
  DROP INDEX idx_items_needs_you;
  CREATE INDEX idx_items_needs_you ON items(owner_bot_id, last_activity_at, snoozed_until)
    WHERE status = 'needs_you';
  `
  },
  // Waiting, which keeps the status event saying what it waits on, and links to automations (waits).
  // SQLite changes a CHECK only by copying the table.
  {
    raisesWriteFloor: true,
    sql: `
  CREATE TABLE items_next (
    uid TEXT PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE,
    owner_bot_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    source TEXT NOT NULL,
    made_by TEXT,
    title TEXT NOT NULL,
    description TEXT,
    done_means TEXT,
    status TEXT NOT NULL
      CHECK(status IN ('planned','working','waiting','needs_you','done','canceled')),
    question_event INTEGER,
    close_note TEXT,
    version INTEGER NOT NULL,
    last_event_id INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    closed_at INTEGER,
    others_last_event_id INTEGER NOT NULL DEFAULT 0,
    snoozed_until INTEGER,
    -- Waiting: the status event whose note says what it waits on.
    wait_event INTEGER
  );
  INSERT INTO items_next (uid, number, owner_bot_id, chat_id, source, made_by, title, description,
    done_means, status, question_event, close_note, version, last_event_id, last_activity_at,
    created_at, updated_at, closed_at, others_last_event_id, snoozed_until)
  SELECT uid, number, owner_bot_id, chat_id, source, made_by, title, description, done_means, status,
    question_event, close_note, version, last_event_id, last_activity_at, created_at, updated_at,
    closed_at, others_last_event_id, snoozed_until FROM items;
  DROP TABLE items;
  ALTER TABLE items_next RENAME TO items;
  CREATE INDEX idx_items_owner_open ON items(owner_bot_id, status, last_activity_at DESC);
  CREATE INDEX idx_items_needs_you ON items(owner_bot_id, last_activity_at, snoozed_until)
    WHERE status = 'needs_you';

  CREATE TABLE item_links_next (
    item_uid TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('dispatch','pr','url','file','automation')),
    ref TEXT NOT NULL,
    added_event INTEGER NOT NULL,
    PRIMARY KEY (item_uid, kind, ref)
  );
  INSERT INTO item_links_next SELECT item_uid, kind, ref, added_event FROM item_links;
  DROP TABLE item_links;
  ALTER TABLE item_links_next RENAME TO item_links;
  CREATE INDEX idx_item_links_ref ON item_links(kind, ref);
  `
  }
]

/** Steps 5-6 match main (#56247, #56615); step 7 catches up older sharing-numbered v5/v6 files;
 *  step 8 rebuilds the Needs you covering indexes; step 9 adds `'delegation'` to `item_links.kind`;
 *  step 10 adds `'ucp_negotiation'` and `'ucp_order'` to `item_links.kind`. */
export const BOT_ITEMS_MIGRATIONS: readonly SqliteMigration[] = [
  ...BOT_ITEMS_STEPS_THROUGH_4,
  BOT_ITEMS_REASSIGN_STEP,
  BOT_ITEMS_PR_WATCH_STEP,
  SHARING_PREVIEW_CATCHUP_STEP,
  BOT_ITEMS_NEEDS_YOU_ACCOUNTS_INDEX_STEP,
  BOT_ITEMS_DELEGATION_LINK_STEP,
  BOT_ITEMS_UCP_LINK_STEP,
  BOT_ITEMS_LEGACY_PEOPLE_STEP
]

// Indexes only, applied on every open rather than as a step: a step would make this file read-only
// to the previous release. Cross-bot queries read live items of one status from the index alone.
const BOT_ITEMS_INDEX_SQL = `
  DROP INDEX IF EXISTS idx_items_needs_you;
  ${NEEDS_YOU_COVERING_INDEXES_SQL}
  CREATE INDEX IF NOT EXISTS idx_items_working ON items(uid) WHERE status = 'working';
  CREATE INDEX IF NOT EXISTS idx_items_waiting ON items(wait_event, uid) WHERE status = 'waiting';
  CREATE INDEX IF NOT EXISTS idx_item_events_item_mail_owed
    ON item_events(item_uid) WHERE mail = 'owed';
`

const ACTIVE_ITEM_LINKS_TRIGGERS_SQL = `
  CREATE INDEX IF NOT EXISTS idx_active_item_links_uid
    ON active_item_links(item_uid);
  CREATE INDEX IF NOT EXISTS idx_active_item_links_pr_nocase
    ON active_item_links(kind, ref COLLATE NOCASE) WHERE kind = 'pr';

  CREATE TRIGGER IF NOT EXISTS trg_active_item_links_link_insert
  AFTER INSERT ON item_links
  WHEN EXISTS (
    SELECT 1 FROM items WHERE uid = NEW.item_uid AND status NOT IN ('done', 'canceled')
  ) OR EXISTS (
    SELECT 1 FROM item_events WHERE item_uid = NEW.item_uid AND mail = 'owed'
  )
  BEGIN
    INSERT OR IGNORE INTO active_item_links(kind, ref, item_uid)
    VALUES (NEW.kind, NEW.ref, NEW.item_uid);
  END;

  CREATE TRIGGER IF NOT EXISTS trg_active_item_links_link_delete
  AFTER DELETE ON item_links
  BEGIN
    DELETE FROM active_item_links
     WHERE kind = OLD.kind AND ref = OLD.ref AND item_uid = OLD.item_uid;
  END;

  CREATE TRIGGER IF NOT EXISTS trg_active_item_links_item_reopen
  AFTER UPDATE OF status ON items
  WHEN OLD.status IN ('done', 'canceled') AND NEW.status NOT IN ('done', 'canceled')
  BEGIN
    INSERT OR IGNORE INTO active_item_links(kind, ref, item_uid)
    SELECT kind, ref, item_uid FROM item_links WHERE item_uid = NEW.uid;
  END;

  CREATE TRIGGER IF NOT EXISTS trg_active_item_links_item_close
  AFTER UPDATE OF status ON items
  WHEN OLD.status NOT IN ('done', 'canceled') AND NEW.status IN ('done', 'canceled')
  BEGIN
    DELETE FROM active_item_links
     WHERE item_uid = NEW.uid
       AND NOT EXISTS (SELECT 1 FROM item_events WHERE item_uid = NEW.uid AND mail = 'owed');
  END;

  CREATE TRIGGER IF NOT EXISTS trg_active_item_links_item_delete
  AFTER DELETE ON items
  BEGIN
    DELETE FROM active_item_links WHERE item_uid = OLD.uid;
  END;
`

// Older builds used different definitions. Only replace a trigger when its SQL has changed.
const EVENT_TRIGGERS = {
  trg_active_item_links_event_owed: `AFTER INSERT ON item_events
  WHEN NEW.mail = 'owed'
    AND EXISTS (SELECT 1 FROM items WHERE uid = NEW.item_uid AND status IN ('done', 'canceled'))
    AND NOT EXISTS (SELECT 1 FROM active_item_links WHERE item_uid = NEW.item_uid LIMIT 1)
  BEGIN
    INSERT OR IGNORE INTO active_item_links(kind, ref, item_uid)
    SELECT kind, ref, item_uid FROM item_links WHERE item_uid = NEW.item_uid;
  END`,
  trg_active_item_links_event_sent: `AFTER UPDATE OF mail ON item_events
  WHEN OLD.mail = 'owed'
    AND NEW.mail IS NOT 'owed'
    AND EXISTS (SELECT 1 FROM items WHERE uid = NEW.item_uid AND status IN ('done', 'canceled'))
    AND NOT EXISTS (SELECT 1 FROM item_events WHERE item_uid = NEW.item_uid AND mail = 'owed')
  BEGIN
    DELETE FROM active_item_links WHERE item_uid = NEW.item_uid;
  END`,
  trg_active_item_links_event_delete: `AFTER DELETE ON item_events
  WHEN OLD.mail = 'owed'
    AND EXISTS (SELECT 1 FROM items WHERE uid = OLD.item_uid AND status IN ('done', 'canceled'))
    AND NOT EXISTS (SELECT 1 FROM item_events WHERE item_uid = OLD.item_uid AND mail = 'owed')
  BEGIN
    DELETE FROM active_item_links WHERE item_uid = OLD.item_uid;
  END`
}

function activeItemLinksTriggers(db: SyncDatabase): string {
  const current = db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name=?")
  let sql = ACTIVE_ITEM_LINKS_TRIGGERS_SQL
  for (const [name, body] of Object.entries(EVENT_TRIGGERS)) {
    const definition = `CREATE TRIGGER ${name}\n  ${body}`
    if (current.get(name)?.sql !== definition) {
      sql += `DROP TRIGGER IF EXISTS ${name}; ${definition};\n`
    }
  }
  return sql
}

/** Runs the steps a file lacks. A newer build's file gets none of this build's open-time DDL: its
 *  schema is that build's, and an older trigger or index would undo it. */
export function migrateBotItems(db: SyncDatabase, privateStore = false): SqliteSchemaAccess {
  const access = migrateBotItemsStorageBoundary(db, BOT_ITEMS_MIGRATIONS, privateStore)
  if (access === 'current') {
    ensureItemsAccountsColumn(db)
    db.exec(BOT_ITEMS_INDEX_SQL)
    ensureActiveItemLinksTable(db, activeItemLinksTriggers(db))
  }
  return access
}

export type {
  BotItemEventRecord,
  BotItemLinkRecord,
  BotItemMadeBy,
  BotItemMail,
  BotItemReassignOptions,
  BotItemReassignTarget,
  BotItemRecord,
  BotItemSource
} from './bot-items-records'
