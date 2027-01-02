// A store as version 10 left it, with something in every part of it, opened by the current version.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  ClientMessageIdSchema,
  ConversationIdSchema
} from '../../../shared/conversations/chat-view'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { CHAT_STORE_SCHEMA_VERSION } from './chat-store-ddl'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotDelegation,
  makeConversation,
  makeDelegationEvent,
  makeServerMessage,
  makeSyncEvent
} from './chat-store-test-fixtures'

const WAITING = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000aa')
const NEWER = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-000000000099')
const TABLES = [
  'sync_head',
  'conversation',
  'conversation_member',
  'message',
  'outbox',
  'delegation'
]

function inspect<T>(path: string, read: (db: SyncDatabase) => T): T {
  const db = new SyncDatabase(path)
  try {
    return read(db)
  } finally {
    db.close()
  }
}

const contents = (path: string) =>
  inspect(path, (db) =>
    Object.fromEntries(
      TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()])
    )
  )
const version = (path: string) =>
  inspect(path, (db) => Number(db.prepare('PRAGMA user_version').get()?.user_version))

function fillStore(store: ChatStore): void {
  const first = makeServerMessage(1, BEN, 'first')
  const reply = { ...makeServerMessage(2, AVA, 'reply'), reply_to_message_id: first.id }
  const conversation = makeConversation({ latestSeq: 2 })
  const delegation = makeBotDelegation()
  store.upsertConversation(makeConversation())
  store.applySyncBatch(
    [
      makeSyncEvent(1, 'message.created', { conversation, message: first }),
      makeSyncEvent(2, 'message.created', { conversation, message: reply }),
      makeSyncEvent(3, 'delegation.created', { delegation, event: makeDelegationEvent(delegation) })
    ],
    'v2.cursor.3',
    3
  )
  store.enqueueOutboxMessage({
    conversationId: CONV_ID,
    clientId: WAITING,
    body: 'waiting',
    createdAt: '2026-12-30T00:00:00.000Z'
  })
}

it('opens a version 10 store twice with everything in it', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-store-upgrade-'))
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }))
  const path = chatStoreDatabasePath(folder, AVA)
  const created = await ChatStore.open(AVA, path)
  fillStore(created)
  created.close()
  // What version 11 added.
  inspect(path, (db) => {
    db.exec('DROP TABLE replaced_direct_chat')
    db.exec('ALTER TABLE conversation DROP COLUMN created_at')
    db.pragma('user_version = 10')
  })
  const before = contents(path)
  expect(TABLES.filter((table) => before[table]!.length === 0)).toEqual([])
  const upgraded = {
    ...before,
    conversation: before.conversation!.map((row) => ({ ...row, created_at: null }))
  }

  for (const _opening of ['upgrades', 'is current']) {
    const store = await ChatStore.open(AVA, path)
    expect(store.getSyncHead()).toEqual({ cursor: 'v2.cursor.3', streamSeq: 3 })
    expect(store.readHistoryPage(CONV_ID)?.view.messages.map(({ body }) => body)).toEqual([
      'first',
      'reply',
      'waiting'
    ])
    expect(store.listOutboxHeads()).toMatchObject([{ clientId: WAITING, convId: CONV_ID }])
    expect(store.listDelegations(CONV_ID)).toHaveLength(1)
    store.close()
    expect(version(path)).toBe(CHAT_STORE_SCHEMA_VERSION)
    expect(contents(path)).toEqual(upgraded)
  }

  // A chat stored before its creation time was kept can still be replaced.
  const store = await ChatStore.open(AVA, path)
  onTestFinished(() => store.close())
  const base = makeConversation()
  const newer = {
    ...base,
    id: NEWER,
    preferences: { ...base.preferences, conversation_id: NEWER }
  }
  store.upsertConversation(newer, { isCurrent: true })
  expect(store.readHistoryPage(NEWER)?.view.messages.map(({ body }) => body)).toEqual([
    'first',
    'reply',
    'waiting'
  ])
  expect(store.listOutboxHeads()).toMatchObject([{ clientId: WAITING, convId: NEWER }])
  expect(store.listDelegations(NEWER)).toHaveLength(1)
})
