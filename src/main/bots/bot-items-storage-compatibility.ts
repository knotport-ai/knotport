import { basename } from 'node:path'
import type SyncDatabase from '../sqlite/sync-database'
import {
  sqliteSchemaAccess,
  writeSqliteWriteFloor,
  type SqliteMigration,
  type SqliteSchemaAccess
} from '../sqlite/sqlite-schema-write-floor'
import {
  ensureItemsAccountsColumnInTransaction,
  hasItemsAccountsColumn
} from './bot-items-accounts-column'
import {
  BOT_ITEMS_LEGACY_PEOPLE_STEP,
  legacyPeopleItemsWhere
} from './bot-items-legacy-people-migration'

const LEGACY_COMPATIBLE_FLOOR = 5
const PROTECTED_VERSION = 11
const RECONCILED_LEGACY_VERSION = 7
const WRITER_KEY = 'bot_items_compatible_writer'
const GUARD_PREFIX = 'trg_bot_items_compat_'
const READ_ONLY =
  'This Knotport is older than the one that last changed your items. Update Knotport to edit them.'
const PRIVATE_REQUIRED = 'People items require a private account and conversation store.'

// A committed guard value is always zero. A current writer marks its own SQLite transaction only.
const currentWriter = `(SELECT value FROM schema_meta WHERE key = '${WRITER_KEY}') IS 1`
const floor = `(SELECT value FROM schema_meta WHERE key = 'write_floor')`
const protectedWrites = `SELECT CASE WHEN ${floor} >= ${PROTECTED_VERSION} AND NOT (${currentWriter})
  THEN RAISE(ABORT, '${READ_ONLY}') END;`
const privateItem = `SELECT CASE WHEN NEW.chat_id GLOB 'private-bot-*'
  THEN RAISE(ABORT, '${PRIVATE_REQUIRED}') END;`
const privateEvent = `SELECT CASE WHEN NEW.kind = 'made' AND json_extract(NEW.data, '$.startedIn') IS NOT NULL
  THEN RAISE(ABORT, '${PRIVATE_REQUIRED}') END;`
const protectScopedItem = `SELECT CASE WHEN (NEW.chat_id GLOB 'bot-group-member-*' OR NEW.acts_for_accounts IS NOT NULL)
  AND NOT (${currentWriter}) THEN RAISE(ABORT, '${READ_ONLY}') END;
  UPDATE schema_meta SET value = ${PROTECTED_VERSION} WHERE key = 'write_floor' AND value < ${PROTECTED_VERSION}
    AND (NEW.chat_id GLOB 'bot-group-member-*' OR NEW.acts_for_accounts IS NOT NULL);`

const guards = ['items', 'item_events', 'item_links', 'bot_pr_watches'].flatMap((table) =>
  ['INSERT', 'UPDATE', 'DELETE'].map((operation) => {
    const name = `${GUARD_PREFIX}${table}_${operation.toLowerCase()}`
    const check =
      operation === 'DELETE'
        ? ''
        : table === 'items'
          ? `${privateItem}\n${protectScopedItem}`
          : table === 'item_events'
            ? privateEvent
            : ''
    return {
      name,
      sql: `CREATE TRIGGER ${name} BEFORE ${operation} ON ${table}\nBEGIN\n${protectedWrites}\n${check}\nEND`
    }
  })
)

function userVersion(db: SyncDatabase): number {
  return Number(db.pragma('user_version', { simple: true }) ?? 0)
}

function schemaValue(db: SyncDatabase, key: string): unknown {
  if (
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_meta'").get()
  ) {
    return undefined
  }
  return db.prepare('SELECT value FROM schema_meta WHERE key = ?').get(key)?.value
}

export function isPrivateBotItemsFile(path: string): boolean {
  return path === ':memory:' || isPeopleBotItemsFile(path)
}

/** A shared conversation's items: its runs set their status, and no item mail wakes a bot for them. */
export function isPeopleBotItemsFile(path: string): boolean {
  return /^bot-items-people-[a-f0-9]{64}\.sqlite$/.test(basename(path))
}

export function hasCompatibleBotItemsGuard(db: SyncDatabase): boolean {
  return schemaValue(db, WRITER_KEY) !== undefined
}

export function markCompatibleBotItemsWriter(db: SyncDatabase, active: boolean): void {
  db.prepare('UPDATE schema_meta SET value = ? WHERE key = ?').run(active ? 1 : 0, WRITER_KEY)
}

function installGuard(db: SyncDatabase): void {
  db.prepare('INSERT INTO schema_meta(key, value) VALUES (?, 0)').run(WRITER_KEY)
  db.exec(guards.map(({ sql }) => `${sql};`).join('\n'))
}

function verifyCurrentBoundary(db: SyncDatabase, privateStore: boolean): void {
  const writeFloor = schemaValue(db, 'write_floor')
  const writer = schemaValue(db, WRITER_KEY)
  if (writer === undefined) {
    if (writeFloor === undefined) {
      verifyImplicitProtectedBoundary(db)
    } else if (writeFloor !== PROTECTED_VERSION) {
      throw new Error('Bot Items compatibility metadata is missing.')
    }
    return
  }
  if (
    privateStore ||
    writer !== 0 ||
    ![LEGACY_COMPATIBLE_FLOOR, PROTECTED_VERSION].some((version) => writeFloor === version) ||
    guards.some(
      ({ name, sql }) =>
        db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'trigger' AND name = ?").get(name)
          ?.sql !== sql
    )
  ) {
    throw new Error('Bot Items compatibility metadata is inconsistent.')
  }
}

function verifyImplicitProtectedBoundary(db: SyncDatabase): void {
  const archive = ['items', 'item_events', 'item_links', 'item_pr_watches']
  if (
    archive.some(
      (table) =>
        !db
          .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get(`legacy_people_${table}`)
    )
  ) {
    throw new Error('Bot Items compatibility metadata and the protected archive are missing.')
  }
  const activeTables = [
    ['items', 'uid'],
    ['item_events', 'item_uid'],
    ['item_links', 'item_uid'],
    ['bot_pr_watches', 'item_uid']
  ]
  if (
    db
      .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'active_item_links'")
      .get()
  ) {
    activeTables.push(['active_item_links', 'item_uid'])
  }
  for (const [table, column] of activeTables) {
    if (
      db
        .prepare(
          `SELECT 1 FROM ${table} t JOIN legacy_people_items a ON t.${column} = a.uid LIMIT 1`
        )
        .get()
    ) {
      throw new Error('Bot Items archive overlaps the active store.')
    }
  }
  if (
    db
      .prepare(
        `SELECT 1 FROM items WHERE ${legacyPeopleItemsWhere(hasItemsAccountsColumn(db))} LIMIT 1`
      )
      .get()
  ) {
    throw new Error(
      'Bot Items has private history in its active store without a verified boundary.'
    )
  }
}

function verifyLegacyHistory(db: SyncDatabase): void {
  if (
    db.prepare('SELECT 1 FROM items WHERE NOT json_valid(source) LIMIT 1').get() ||
    db
      .prepare(`SELECT 1 FROM items WHERE COALESCE(json_extract(source, '$.kind'), '')
      NOT IN ('home','chat','thread','automation') LIMIT 1`)
      .get() ||
    db
      .prepare(`SELECT 1 FROM item_events e WHERE NOT json_valid(e.data)
      OR NOT EXISTS (SELECT 1 FROM items i WHERE i.uid = e.item_uid) LIMIT 1`)
      .get() ||
    db
      .prepare(`SELECT 1 FROM item_events WHERE kind = 'made'
      AND json_extract(data, '$.startedIn') IS NOT NULL
      AND json_extract(data, '$.startedIn') NOT GLOB 'dm:*'
      AND json_extract(data, '$.startedIn') NOT GLOB 'group:*' LIMIT 1`)
      .get() ||
    db
      .prepare(`SELECT 1 FROM item_links l
      WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.uid = l.item_uid) LIMIT 1`)
      .get() ||
    db
      .prepare(`SELECT 1 FROM bot_pr_watches w
      WHERE NOT EXISTS (SELECT 1 FROM items i WHERE i.uid = w.item_uid) LIMIT 1`)
      .get()
  ) {
    throw new Error(
      'Bot Items history cannot be separated safely. The storage upgrade was refused.'
    )
  }
}

export function migrateBotItemsStorageBoundary(
  db: SyncDatabase,
  migrations: readonly SqliteMigration[],
  privateStore: boolean
): SqliteSchemaAccess {
  const version = userVersion(db)
  if (version > PROTECTED_VERSION) {
    return sqliteSchemaAccess(db, PROTECTED_VERSION)
  }
  if (version === PROTECTED_VERSION) {
    verifyCurrentBoundary(db, privateStore)
    return 'current'
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const originalVersion = userVersion(db)
    if (originalVersion < PROTECTED_VERSION) {
      if (
        hasCompatibleBotItemsGuard(db) ||
        db
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE name GLOB 'legacy_people_*' OR name GLOB 'trg_bot_items_compat_*' LIMIT 1"
          )
          .get()
      ) {
        throw new Error('Bot Items compatibility metadata is inconsistent.')
      }
      const originalFloor = schemaValue(db, 'write_floor')
      for (const step of migrations.slice(originalVersion, PROTECTED_VERSION - 1)) {
        if (step.apply) {
          step.apply(db)
        } else {
          db.exec(step.sql)
        }
      }
      verifyLegacyHistory(db)
      // Earlier sharing builds used conflicting v5/v6 layouts before step 7 reconciled them.
      const knownLegacyLayout =
        (originalVersion === 0 && originalFloor === undefined) ||
        (originalVersion >= RECONCILED_LEGACY_VERSION &&
          (originalFloor === LEGACY_COMPATIBLE_FLOOR ||
            (originalFloor === undefined && originalVersion < PROTECTED_VERSION - 1)))
      const compatible =
        !privateStore &&
        knownLegacyLayout &&
        !db
          .prepare(
            `SELECT 1 FROM items WHERE ${legacyPeopleItemsWhere(hasItemsAccountsColumn(db))} LIMIT 1`
          )
          .get()
      if (!compatible) {
        BOT_ITEMS_LEGACY_PEOPLE_STEP.apply?.(db)
      }
      writeSqliteWriteFloor(db, compatible ? LEGACY_COMPATIBLE_FLOOR : PROTECTED_VERSION)
      if (!privateStore) {
        ensureItemsAccountsColumnInTransaction(db)
        installGuard(db)
      }
      db.exec(`PRAGMA user_version = ${PROTECTED_VERSION}`)
    } else if (originalVersion === PROTECTED_VERSION) {
      verifyCurrentBoundary(db, privateStore)
    }
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
  return sqliteSchemaAccess(db, PROTECTED_VERSION)
}
