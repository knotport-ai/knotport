import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  type MessageView
} from '../../../shared/conversations/chat-view'
import SyncDatabase from '../../sqlite/sync-database'
import { ChatOutbox } from './chat-outbox'
import { ChatStore, chatStoreDatabasePath } from './chat-store'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { AVA, CONV_ID, makeConversation, makeServerMessage } from './chat-store-test-fixtures'
import { chatSyncClient } from './chat-sync-client'

const SCOUT = BotIdSchema.parse('bot_scout')
const RELAY = BotIdSchema.parse('bot_relay')
const CLIENT_ID = ClientMessageIdSchema.parse('550e8400-e29b-41d4-a716-0000000000cc')
const DRAFT = {
  conversationId: CONV_ID,
  clientId: CLIENT_ID,
  body: '@Scout @Relay check the build',
  mentions: [
    { kind: 'bot' as const, botId: SCOUT, label: 'Scout' },
    { kind: 'bot' as const, botId: RELAY, label: 'Relay' }
  ],
  metadata: { auto_invite_permissions: { [SCOUT]: 'owner', [RELAY]: 'members' } }
}

it('keeps which bots a send was refused over, then sends the message without them', async () => {
  const store = inProcessChatStoreSession(AVA)
  await store.upsertConversation(makeConversation())
  const posts: Record<string, unknown>[] = []
  const outbox = new ChatOutbox({
    store,
    client: chatSyncClient(async (_, init) => {
      posts.push(JSON.parse(String(init?.body)))
      return posts.length === 1
        ? Response.json(
            {
              error: {
                code: 'BOT_MENTION_OWNER_ONLY',
                message: 'Refused',
                details: {
                  failed_bots: [
                    { bot_id: RELAY, bot_name: 'Relay', reason: 'BOT_MENTION_OWNER_ONLY' }
                  ]
                }
              }
            },
            { status: 403 }
          )
        : Response.json(
            {
              message: {
                ...makeServerMessage(1, AVA, String(posts[1]?.body)),
                client_message_id: CLIENT_ID
              }
            },
            { status: 201 }
          )
    }),
    withAuth: async (call) => ({
      status: 'ok',
      value: await call({ baseUrl: 'https://example.test', accessToken: 'fixture' })
    }),
    onTouched: () => {},
    onReachable: () => {}
  })
  onTestFinished(async () => {
    outbox.stop()
    await store.close()
  })
  const stored = async (): Promise<MessageView | undefined> =>
    (await store.readHistoryPage(CONV_ID))?.view.messages[0]

  await outbox.enqueue(DRAFT)
  await vi.waitFor(async () => expect((await stored())?.state).toBe('failed'))
  expect(await stored()).toMatchObject({
    failureReason: 'bot-mention-owner-only',
    failedBots: [{ botId: RELAY, name: 'Relay', reason: 'bot-mention-owner-only' }]
  })

  const queued = await outbox.retry(CLIENT_ID, [RELAY])
  expect(queued?.failedBots ?? []).toEqual([])
  await vi.waitFor(async () => expect((await stored())?.state).toBe('sent'))
  expect(posts).toHaveLength(2)
  expect(posts[1]).toMatchObject({
    client_message_id: CLIENT_ID,
    body: '@Scout check the build',
    mentions: [{ kind: 'bot', bot_id: SCOUT, label: 'Scout' }]
  })
  expect(posts[1]?.metadata).toEqual({ auto_invite_permissions: { [SCOUT]: 'owner' } })
})

it('upgrades a version 8 store and keeps its unsent messages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-refused-bots-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = chatStoreDatabasePath(dir, AVA)
  const created = await ChatStore.open(AVA, path)
  created.upsertConversation(makeConversation())
  created.enqueueOutboxMessage({ ...DRAFT, createdAt: '2026-12-08T18:01:00.000Z' })
  created.markOutboxTerminalFailed(CLIENT_ID, 'bot-host-unavailable')
  created.close()
  const old = new SyncDatabase(path)
  old.exec('ALTER TABLE message DROP COLUMN failed_bots_json')
  old.pragma('user_version = 8')
  old.close()

  const store = await ChatStore.open(AVA, path)
  onTestFinished(() => store.close())
  const [message] = store.readHistoryPage(CONV_ID)!.view.messages
  expect(message).toMatchObject({ state: 'failed', failureReason: 'bot-host-unavailable' })
  expect(message?.failedBots ?? []).toEqual([])
  const failedBots = [{ botId: SCOUT, name: null, reason: 'bot-host-unavailable' as const }]
  expect(
    store.markOutboxTerminalFailed(CLIENT_ID, 'bot-host-unavailable', failedBots)?.failedBots
  ).toEqual(failedBots)
})
