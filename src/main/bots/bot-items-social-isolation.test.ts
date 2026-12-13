import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { migrateSqliteSchema } from '../sqlite/sqlite-schema-write-floor'
import { BOT_ITEMS_MIGRATIONS } from './bot-items-schema'
import { botItemsPeopleStoreFile } from './bot-items-people-scope'
import { BotItemsStore } from './bot-items-store'
import type { BotItemAddInput } from './bot-items-input'

it('keeps legacy People items outside shared reads and writes while preserving their rows', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-items-social-'))
  try {
    const path = join(dir, 'items.sqlite')
    const actor = { kind: 'bot', botId: 'bot-1', chatId: 'local-home-session' } as const
    const source = { kind: 'chat', title: 'Conversation' } as const
    const data = [
      { uid: 'local', chatId: actor.chatId, title: 'Local group work' },
      {
        uid: 'fixture-a',
        chatId: actor.chatId,
        title: 'A private item',
        startedIn: 'dm:fixture-a'
      },
      {
        uid: 'fixture-b',
        chatId: actor.chatId,
        title: 'B private item',
        startedIn: 'group:fixture-b'
      },
      { uid: 'ambiguous', chatId: 'bot-group-member-1', title: 'Unverified legacy group item' }
    ] as const
    const db = new SyncDatabase(path)
    try {
      migrateSqliteSchema(db, BOT_ITEMS_MIGRATIONS.slice(0, 10))
      for (const [index, row] of data.entries()) {
        db.prepare(`INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status,
          version, last_event_id, last_activity_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'working', 1, ?, 1, 1, 1)`).run(
          row.uid,
          index + 1,
          actor.botId,
          row.chatId,
          JSON.stringify(source),
          row.title,
          index + 1
        )
        db.prepare(`INSERT INTO item_events (item_uid, kind, actor, data, action, created_at)
          VALUES (?, 'made', ?, ?, ?, 1)`).run(
          row.uid,
          JSON.stringify(actor),
          JSON.stringify('startedIn' in row ? { startedIn: row.startedIn } : {}),
          index + 1
        )
      }
    } finally {
      db.close()
    }
    const [local, a, b, ambiguous] = data
    const input = {
      ownerBotId: actor.botId,
      chatId: actor.chatId,
      source,
      status: 'working',
      links: []
    } as const

    const current = BotItemsStore.open(path)
    try {
      expect(
        current
          .list({ botId: actor.botId, statuses: ['working'], limit: 10 })
          .items.map((item) => item.uid)
      ).toEqual([local.uid])
      for (const item of [a, b, ambiguous]) {
        expect(current.get(item.uid)).toBeNull()
        expect(current.events(item.uid, 0, 10)).toEqual([])
        expect(() => current.set(item.uid, { title: 'Changed' }, actor)).toThrow('No such item')
      }
      expect(current.get(local.uid)?.title).toBe('Local group work')
      const next = current.add({ ...input, links: [], title: 'Next local item' }, actor)
      expect(current.get(next.uid)?.number).toBe(5)
    } finally {
      current.dispose()
    }
    const archived = new SyncDatabase(path)
    try {
      expect(archived.prepare('SELECT uid FROM legacy_people_items ORDER BY number').all()).toEqual(
        [{ uid: a.uid }, { uid: b.uid }, { uid: ambiguous.uid }]
      )
      expect(
        archived.prepare('SELECT item_uid FROM legacy_people_item_events ORDER BY id').all()
      ).toEqual([{ item_uid: a.uid }, { item_uid: b.uid }, { item_uid: ambiguous.uid }])
    } finally {
      archived.close()
    }
  } finally {
    rmSync(dir, { force: true, recursive: true })
  }
})

it('keeps live People item IDs, detail, events and actions in their account and conversation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-items-social-'))
  const actor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' } as const
  const query = { botId: actor.botId, statuses: ['working'], limit: 10 } as const
  const input = {
    ownerBotId: actor.botId,
    chatId: actor.chatId,
    source: { kind: 'chat', title: 'Conversation' },
    status: 'working',
    links: []
  } satisfies Omit<BotItemAddInput, 'title'>
  const fileA = botItemsPeopleStoreFile(dir, { accountId: 'A', conversationId: 'same-room' })
  const fileB = botItemsPeopleStoreFile(dir, { accountId: 'B', conversationId: 'same-room' })
  const otherRoom = botItemsPeopleStoreFile(dir, { accountId: 'A', conversationId: 'other-room' })
  const a = BotItemsStore.open(fileA)
  const b = BotItemsStore.open(fileB)
  const other = BotItemsStore.open(otherRoom)
  const home = BotItemsStore.open(join(dir, 'bot-items.sqlite'))
  try {
    const itemA = a.add({ ...input, title: 'A only' }, actor)
    const itemB = b.add({ ...input, title: 'B only' }, actor)
    const local = home.add({ ...input, title: 'Shared work' }, actor)
    expect(a.list(query).items.map(({ uid }) => uid)).toEqual([itemA.uid])
    expect(b.list(query).items.map(({ uid }) => uid)).toEqual([itemB.uid])
    expect(home.list(query).items.map(({ uid }) => uid)).toEqual([local.uid])
    expect(other.list(query).items).toEqual([])
    for (const [store, uid] of [
      [b, itemA.uid],
      [a, itemB.uid],
      [other, itemA.uid],
      [home, itemB.uid]
    ] as const) {
      expect(store.get(uid)).toBeNull()
      expect(store.viewRows([uid]).items).toEqual([])
      expect(store.eventsBefore(uid, 0, 10)).toEqual([])
      expect(() => store.ownerComment(uid, 'Unexpected reply', { kind: 'owner' })).toThrow(
        'No such item'
      )
    }
    expect(a.events(itemA.uid, 0, 10).map(({ kind }) => kind)).toEqual(['made'])
    home.set(local.uid, { title: 'Shared edit' }, actor)
    expect(home.get(local.uid)?.title).toBe('Shared edit')
    const reopened = BotItemsStore.open(fileA)
    try {
      expect(reopened.get(itemA.uid)?.title).toBe('A only')
      expect(reopened.get(itemB.uid)).toBeNull()
    } finally {
      reopened.dispose()
    }
  } finally {
    for (const store of [a, b, other, home]) {
      store.dispose()
    }
    rmSync(dir, { force: true, recursive: true })
  }
})
