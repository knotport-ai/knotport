import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ClientMessageIdSchema } from '../../../shared/conversations/chat-view'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatOutbox } from './chat-outbox'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import {
  AVA,
  BEN,
  CONV_ID,
  makeConversation,
  makeServerMessage,
  makeSyncEvent
} from './chat-store-test-fixtures'
import { chatSyncClient } from './chat-sync-client'

const TARGET = makeServerMessage(1, BEN, 'Quoted')
const REPLY = { ...makeServerMessage(2, BEN, 'From mobile'), reply_to_message_id: TARGET.id }
const NEW_ID = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000aa')
const UNSYNCED_ID = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000bb')

describe('Reply targets in the chat store', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'knotport-reply-target-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const replyTargets = (store: ChatStore) =>
    store.readHistoryPage(CONV_ID)!.view.messages.map((m) => m.replyToMessageId)

  it('persists the reply target of a synced mobile message', async () => {
    const path = chatStoreDatabasePath(dir, AVA)
    const store = await ChatStore.open(AVA, path)
    store.upsertConversation(makeConversation())
    store.applySyncBatch(
      [TARGET, REPLY].map((message, index) =>
        makeSyncEvent(index + 1, 'message.created', {
          message,
          conversation: makeConversation({ latestSeq: index + 1 })
        })
      ),
      'v2.cursor.2',
      2
    )
    store.close()
    const reopened = await ChatStore.open(AVA, path)
    expect(replyTargets(reopened)).toEqual([null, TARGET.id])
    reopened.close()
  })

  it('upgrades a version 7 store and fills old rows in when the server sends them again', async () => {
    const path = chatStoreDatabasePath(dir, AVA)
    const created = await ChatStore.open(AVA, path)
    created.upsertConversation(makeConversation({ latestSeq: 2 }))
    created.applyHistoryPage(CONV_ID, [TARGET, REPLY], false, null)
    created.close()
    const old = new SyncDatabase(path)
    old.exec('ALTER TABLE message DROP COLUMN reply_to_message_id')
    old.pragma('user_version = 7')
    old.close()

    const store = await ChatStore.open(AVA, path)
    expect(store.readHistoryPage(CONV_ID)!.view.messages.map((m) => m.body)).toEqual([
      'Quoted',
      'From mobile'
    ])
    expect(replyTargets(store)).toEqual([null, null])
    store.applyHistoryPage(CONV_ID, [TARGET, REPLY], false, null)
    expect(replyTargets(store)).toEqual([null, TARGET.id])
    store.close()
  })

  it('sends quotes and discussion anchors by server ID, and by client ID until the target syncs', async () => {
    const store = inProcessChatStoreSession(AVA)
    await store.upsertConversation(makeConversation({ latestSeq: 1 }))
    await store.applyHistoryPage(CONV_ID, [TARGET], false, null)
    const sent: Record<string, unknown>[] = []
    const client = chatSyncClient(async (_url, init) => {
      const body = JSON.parse(String(init?.body))
      sent.push(body)
      return Response.json({
        message: {
          ...makeServerMessage(sent.length + 1, AVA, body.body),
          client_message_id: body.client_message_id,
          reply_to_message_id: body.reply_to_message_id,
          metadata: body.metadata
        }
      })
    })
    const outbox = new ChatOutbox({
      store,
      client,
      withAuth: async (call) => ({
        status: 'ok',
        value: await call({ baseUrl: 'https://example.invalid', accessToken: AVA })
      }),
      onTouched: () => {},
      onReachable: () => {}
    })
    const metadataFor = (id: string) => ({
      reply_to_message_id: id,
      quote: { version: 1, message_id: id, author_name: 'Ben', snippet: 'Quoted' },
      thread: { version: 1, id: 'thread-1', anchor_message_id: id }
    })
    await outbox.enqueue({
      conversationId: CONV_ID,
      clientId: NEW_ID,
      body: 'Synced target',
      metadata: metadataFor(TARGET.client_message_id)
    })
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({
      reply_to_message_id: TARGET.id,
      metadata: {
        quote: { message_id: TARGET.client_message_id },
        thread: { id: 'thread-1', anchor_message_id: TARGET.id }
      }
    })

    await outbox.enqueue({
      conversationId: CONV_ID,
      clientId: ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000cc'),
      body: 'Unsynced target',
      metadata: metadataFor(UNSYNCED_ID)
    })
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toMatchObject({
      reply_to_message_id: null,
      metadata: { thread: { anchor_message_id: UNSYNCED_ID } }
    })
    outbox.stop()
    await store.close()
  })
})
