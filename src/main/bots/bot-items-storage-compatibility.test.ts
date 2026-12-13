import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { migrateSqliteSchema } from '../sqlite/sqlite-schema-write-floor'
import { BOT_ITEMS_MIGRATIONS } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'
import { botItemsPeopleStoreFile } from './bot-items-people-scope'

const directories: string[] = []
afterEach(() =>
  directories.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
)

const actor = { kind: 'bot', botId: 'fixture-bot', chatId: 'home' } as const
const home = {
  ownerBotId: actor.botId,
  chatId: actor.chatId,
  source: { kind: 'home', title: null },
  status: 'working',
  links: []
} as const
const OWNER = { kind: 'owner' } as const

function createPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'kp116-item-downgrade-'))
  directories.push(root)
  return join(root, 'bot-items.sqlite')
}

function floor(db: SyncDatabase): unknown {
  return db.prepare("SELECT value FROM schema_meta WHERE key = 'write_floor'").get()?.value
}

function version(db: SyncDatabase): unknown {
  return db.pragma('user_version', { simple: true })
}

function appendAsLegacy(db: SyncDatabase, uid: string, chatId: string, data: string): void {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(`INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status,
      version, last_event_id, last_activity_at, created_at, updated_at)
      VALUES (?, (SELECT COALESCE(MAX(number), 0) FROM items) + 1, ?, ?, ?, ?, 'working', 0, 0, 1, 1, 1)`).run(
      uid,
      actor.botId,
      chatId,
      JSON.stringify(home.source),
      uid
    )
    const event = db
      .prepare(`INSERT INTO item_events (item_uid, kind, actor, data, action, created_at)
      VALUES (?, 'made', ?, ?, 1, 1)`)
      .run(uid, JSON.stringify(actor), data)
    db.prepare(
      "INSERT INTO item_links (item_uid, kind, ref, added_event) VALUES (?, 'pr', ?, ?)"
    ).run(uid, `fixture/repo#${uid}`, Number(event.lastInsertRowid))
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

it('lets a v5 writer append local history while the same handle refuses People writes atomically', () => {
  const path = createPath()
  const current = BotItemsStore.open(path)
  const original = current.add({ ...home, links: [], title: 'Original Home' }, actor)
  current.ownerComment(original.uid, 'Original comment', OWNER)
  current.dispose()
  const legacy = new SyncDatabase(path)
  try {
    expect(migrateSqliteSchema(legacy, BOT_ITEMS_MIGRATIONS.slice(0, 5))).toBe('newer')
    expect(version(legacy)).toBe(11)
    expect(floor(legacy)).toBe(5)
    expect(
      legacy.prepare("SELECT name FROM sqlite_schema WHERE name GLOB 'legacy_people_*'").all()
    ).toEqual([])
    appendAsLegacy(legacy, 'legacy-local', 'local-session', '{}')
    expect(() =>
      appendAsLegacy(legacy, 'legacy-group', 'bot-group-member-unverified', '{}')
    ).toThrow('older than')
    expect(() =>
      appendAsLegacy(legacy, 'legacy-people', 'local-looking', '{"startedIn":"dm:fixture"}')
    ).toThrow('private account')
    expect(legacy.prepare("SELECT uid FROM items WHERE uid GLOB 'legacy-*'").all()).toEqual([
      { uid: 'legacy-local' }
    ])
    expect(
      legacy.prepare("SELECT item_uid FROM item_events WHERE item_uid GLOB 'legacy-*'").all()
    ).toEqual([{ item_uid: 'legacy-local' }])
    expect(floor(legacy)).toBe(5)
  } finally {
    legacy.close()
  }
  const reopened = BotItemsStore.open(path)
  try {
    expect(reopened.get(original.uid)?.title).toBe('Original Home')
    expect(reopened.events(original.uid, 0, 20).map((event) => event.kind)).toEqual([
      'made',
      'commented'
    ])
    expect(reopened.get('legacy-local')?.title).toBe('legacy-local')
    expect(reopened.events('legacy-local', 0, 10).map((event) => event.kind)).toEqual(['made'])
    expect(reopened.links('legacy-local').map((link) => link.ref)).toEqual([
      'fixture/repo#legacy-local'
    ])
  } finally {
    reopened.dispose()
  }
})

it('retries a clean migration after interruption and fences an already-open old writer after promotion', () => {
  const path = createPath()
  const db = new SyncDatabase(path)
  try {
    migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 10))
    appendAsLegacy(db, 'original', 'home', '{}')
    db.exec(`CREATE TRIGGER fixture_stop BEFORE INSERT ON schema_meta
      WHEN NEW.key = 'bot_items_compatible_writer' BEGIN SELECT RAISE(ABORT, 'fixture interrupted'); END`)
    const before = readFileSync(path)
    expect(() => BotItemsStore.open(path)).toThrow('fixture interrupted')
    expect(readFileSync(path).equals(before)).toBe(true)
    expect(version(db)).toBe(10)
    expect(floor(db)).toBe(5)
    expect(migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 5))).toBe('newer')
    db.exec('DROP TRIGGER fixture_stop')
    appendAsLegacy(db, 'before-retry', 'home', '{}')
    const upgraded = BotItemsStore.open(path)
    try {
      expect(upgraded.links('before-retry').map((link) => link.ref)).toEqual([
        'fixture/repo#before-retry'
      ])
      expect(floor(db)).toBe(5)
      expect(migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 5))).toBe('newer')
      db.exec(`CREATE TRIGGER fixture_stop_event BEFORE INSERT ON item_events
        WHEN NEW.item_uid = 'failing-item' BEGIN SELECT RAISE(ABORT, 'fixture write failed'); END`)
      expect(() =>
        upgraded.add(
          {
            ...home,
            links: [],
            uid: 'failing-item',
            title: 'Failing scoped item',
            actsForAccounts: ['fixture-account']
          },
          actor
        )
      ).toThrow('fixture write failed')
      expect(floor(db)).toBe(5)
      expect(upgraded.get('failing-item')).toBeNull()
      expect(
        db.prepare("SELECT value FROM schema_meta WHERE key = 'bot_items_compatible_writer'").get()
          ?.value
      ).toBe(0)
      db.exec('DROP TRIGGER fixture_stop_event')
      const scoped = upgraded.add(
        { ...home, links: [], title: 'Scoped local item', actsForAccounts: ['fixture-account'] },
        actor
      )
      expect(upgraded.get(scoped.uid)?.actsForAccounts).toEqual(['fixture-account'])
      expect(floor(db)).toBe(11)
      expect(() =>
        db.prepare('UPDATE items SET title = ? WHERE uid = ?').run('Older edit', 'original')
      ).toThrow('older than')
      expect(() => appendAsLegacy(db, 'too-late', 'home', '{}')).toThrow('older than')
      const beforeRefusal = readFileSync(path)
      expect(migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 5))).toBe('read-only')
      expect(readFileSync(path).equals(beforeRefusal)).toBe(true)
      expect(upgraded.get('original')?.title).toBe('original')
    } finally {
      upgraded.dispose()
    }
  } finally {
    db.close()
  }
})

it('keeps a private account file protected and refuses damaged or unprovable history before changing it', () => {
  const file = createPath()
  const db = new SyncDatabase(file)
  try {
    migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 10))
    db.prepare(
      "INSERT INTO item_events (item_uid, kind, actor, data, action, created_at) VALUES ('orphan', 'made', '{}', '{\"startedIn\":\"dm:fixture\"}', 1, 1)"
    ).run()
  } finally {
    db.close()
  }
  const before = readFileSync(file)
  expect(() => BotItemsStore.open(file)).toThrow('history cannot be separated safely')
  expect(readFileSync(file).equals(before)).toBe(true)

  const root = directories.at(-1)!
  const peopleFile = botItemsPeopleStoreFile(root, {
    accountId: 'A',
    conversationId: 'fixture-room'
  })
  const people = BotItemsStore.open(peopleFile)
  try {
    const item = people.add(
      { ...home, links: [], title: 'Private A', startedIn: 'dm:fixture-room' },
      actor
    )
    expect(people.get(item.uid)?.title).toBe('Private A')
  } finally {
    people.dispose()
  }
  const privateWriter = new SyncDatabase(peopleFile)
  try {
    const before = readFileSync(peopleFile)
    expect(migrateSqliteSchema(privateWriter, BOT_ITEMS_MIGRATIONS.slice(0, 10))).toBe('read-only')
    expect(floor(privateWriter)).toBe(11)
    expect(readFileSync(peopleFile).equals(before)).toBe(true)
  } finally {
    privateWriter.close()
  }
  const damaged = createPath()
  BotItemsStore.open(damaged).dispose()
  const damagedDb = new SyncDatabase(damaged)
  damagedDb.exec('DROP TRIGGER trg_bot_items_compat_items_insert')
  damagedDb.close()
  const damagedBytes = readFileSync(damaged)
  expect(() => BotItemsStore.open(damaged)).toThrow('compatibility metadata is inconsistent')
  expect(readFileSync(damaged).equals(damagedBytes)).toBe(true)

  const mislabeled = createPath()
  const mislabeledDb = new SyncDatabase(mislabeled)
  migrateSqliteSchema(mislabeledDb, BOT_ITEMS_MIGRATIONS)
  mislabeledDb.exec(
    "PRAGMA user_version = 10; UPDATE schema_meta SET value = 5 WHERE key = 'write_floor'"
  )
  mislabeledDb.close()
  const mislabeledBytes = readFileSync(mislabeled)
  expect(() => BotItemsStore.open(mislabeled)).toThrow('compatibility metadata is inconsistent')
  expect(readFileSync(mislabeled).equals(mislabeledBytes)).toBe(true)
})

it('inherits the protected floor only for an archive separated from ordinary queries', () => {
  const path = createPath()
  const legacy = new SyncDatabase(path)
  migrateSqliteSchema(legacy, BOT_ITEMS_MIGRATIONS.slice(0, 10))
  appendAsLegacy(legacy, 'legacy-home', 'home', '{}')
  appendAsLegacy(legacy, 'old-dm', 'messaging', '{"startedIn":"dm:fixture"}')
  appendAsLegacy(legacy, 'old-group', 'bot-group-member-unverified', '{}')
  migrateSqliteSchema(legacy, BOT_ITEMS_MIGRATIONS)
  legacy.exec("DELETE FROM schema_meta WHERE key = 'write_floor'")
  expect(floor(legacy)).toBeUndefined()
  expect(migrateSqliteSchema(legacy, BOT_ITEMS_MIGRATIONS.slice(0, 10))).toBe('read-only')
  const current = BotItemsStore.open(path)
  expect(
    current
      .list({ botId: actor.botId, statuses: ['working'], limit: 10 })
      .items.map((item) => item.uid)
  ).toEqual(['legacy-home'])
  for (const [uid, number] of [
    ['old-dm', 2],
    ['old-group', 3]
  ] as const) {
    expect(current.get(uid)).toBeNull()
    expect(current.byNumber(number)).toBeNull()
    expect(current.events(uid, 0, 10)).toEqual([])
    expect(current.links(uid)).toEqual([])
  }
  expect(legacy.prepare('SELECT COUNT(*) AS count FROM legacy_people_item_links').get()).toEqual({
    count: 2
  })
  current.dispose()
  appendAsLegacy(legacy, 'unseparated', 'messaging', '{"startedIn":"dm:fixture"}')
  legacy.close()
  const unsafe = readFileSync(path)
  expect(() => BotItemsStore.open(path)).toThrow('private history in its active store')
  expect(readFileSync(path).equals(unsafe)).toBe(true)

  const guarded = createPath()
  BotItemsStore.open(guarded).dispose()
  const damaged = new SyncDatabase(guarded)
  damaged.exec(
    "DELETE FROM schema_meta WHERE key IN ('write_floor', 'bot_items_compatible_writer')"
  )
  damaged.close()
  const before = readFileSync(guarded)
  expect(() => BotItemsStore.open(guarded)).toThrow('protected archive are missing')
  expect(readFileSync(guarded).equals(before)).toBe(true)
})
