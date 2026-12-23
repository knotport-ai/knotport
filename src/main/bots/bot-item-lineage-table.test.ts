import { afterEach, beforeEach, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { readBotItemLineage } from './bot-item-lineage-table'
import type { BotItemAddInput } from './bot-items-input'
import { migrateBotItems } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'

const actor = { kind: 'bot', botId: 'bot-1', chatId: 'chat-1' } as const
let db: SyncDatabase
let store: BotItemsStore

beforeEach(() => {
  db = new SyncDatabase(':memory:')
  migrateBotItems(db)
  store = new BotItemsStore(db, false)
})
afterEach(() => db.close())

const add = (uid: string, over: Partial<BotItemAddInput> = {}) =>
  store.add(
    {
      uid,
      ownerBotId: 'bot-1',
      title: uid,
      status: 'working',
      chatId: 'chat-1',
      source: { kind: 'chat', title: 'Chat' },
      links: [],
      ...over
    },
    actor
  )
const read = (...uids: string[]) => readBotItemLineage(db, uids)

it('keeps where an item came from, and the first answer stands', () => {
  const origin = { conversationId: 'conv_1', runId: 'run_1', messageId: 'msg_1' }
  add('parent')
  add('child', { lineage: { parentRunId: 'run_1', origin } })
  expect(store.adoptLineage('child', { parentItemId: 'parent' })).toBe(true)
  // A replayed or later claim moves nothing.
  expect(store.adoptLineage('child', { parentItemId: 'elsewhere' })).toBe(false)
  expect(read('child', 'parent')).toEqual({
    child: { parentItemId: 'parent', parentRunId: 'run_1', origin }
  })
})

it('refuses a circle and an item that would be its own parent', () => {
  add('a')
  add('b', { lineage: { parentItemId: 'a' } })
  expect(store.adoptLineage('a', { parentItemId: 'b' })).toBe(false)
  expect(store.adoptLineage('a', { parentItemId: 'a', parentRunId: 'a' })).toBe(false)
  expect(read('a')).toEqual({})
})

it('leaves no child pointing at a deleted bot’s work', () => {
  add('parent')
  add('child', { ownerBotId: 'bot-2', lineage: { parentItemId: 'parent' } })
  store.deleteBot('bot-1')
  expect(read('child').child?.parentItemId).toBeUndefined()
})
