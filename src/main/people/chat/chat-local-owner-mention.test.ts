import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { z } from 'zod'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import type { ConversationSnapshot } from '../../../shared/conversations/chat-wire'
import { MentionWire } from '../../../shared/conversations/group-wire'
import { makeTestBot } from '../../bots/bot.test-fixture'
import { createDesktopSharedGroupBotRunner } from '../../bots/shared-groups/desktop-shared-group-bot-runner'
import type { WithSyncAuth } from '../people-service'
import { ChatService } from './chat-service'
import {
  AVA,
  BEN,
  CONV_ID,
  makeBotMember,
  makeConversation,
  makeServerMessage
} from './chat-store-test-fixtures'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { chatSyncClient } from './chat-sync-client'

const OWNER_BOT = BotIdSchema.parse('bot_local')
const OTHER_BOT = BotIdSchema.parse('bot_peer')
const OUTGOING = makeServerMessage(1, AVA, '@Local Bot help with this')
const AUTH = { baseUrl: 'https://cloud.example.test', accessToken: 'fixture-session' }
const withAuth: WithSyncAuth = async (run) => ({ status: 'ok', value: await run(AUTH) })

async function setup(
  kind: 'direct' | 'group',
  refusal: string,
  options: { paused?: boolean; loseFirstAcknowledgement?: boolean } = {}
) {
  const dir = await mkdtemp(join(tmpdir(), 'knotport-local-mention-'))
  const dbPath = join(dir, 'chat.sqlite')
  const store = inProcessChatStoreSession(AVA, dbPath)
  const snapshot: ConversationSnapshot = {
    ...makeConversation(),
    kind,
    group_title: kind === 'group' ? 'Test group' : null,
    bot_members: [makeBotMember(OTHER_BOT, BEN, 'Peer Bot', 'active')]
  }
  await (kind === 'group'
    ? store.upsertGroupConversation(snapshot)
    : store.upsertConversation(snapshot))

  const posts: Record<string, unknown>[] = []
  let lostAcknowledgement = false
  const client = chatSyncClient(
    async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path.endsWith('/messages') && init?.method === 'POST') {
        const body = z.record(z.string(), z.unknown()).parse(JSON.parse(String(init.body)))
        posts.push(body)
        const mentions = MentionWire.array().optional().parse(body.mentions)
        if (body.kind === 'bot_reply' || mentions?.some((mention) => mention.kind === 'bot')) {
          const code = body.kind === 'bot_reply' ? 'BOT_HOST_MISMATCH' : refusal
          return Response.json(
            { error: { code } },
            { status: code === 'BOT_NOT_FOUND' ? 404 : 403 }
          )
        }
        if (options.loseFirstAcknowledgement && !lostAcknowledgement) {
          lostAcknowledgement = true
          throw new TypeError('Disconnected after accepting the text')
        }
        return Response.json({ message: { ...OUTGOING, mentions } })
      }
      if (path === '/v2/chat/conversations') {
        return Response.json({
          protocol_version: 2,
          conversations: [snapshot],
          latest_messages: [],
          next_cursor: '0',
          last_stream_seq: 0,
          server_time: OUTGOING.created_at
        })
      }
      return Response.json({}, { status: 404 })
    },
    { ownerCommandSigner: null }
  )
  const listBots = () => [
    makeTestBot({ id: OWNER_BOT, name: 'Local Bot', paused: options.paused ?? false }),
    makeTestBot({ id: OTHER_BOT, name: 'Peer Bot' })
  ]
  const onError = vi.fn()
  const onChanged = vi.fn()
  const chat = new ChatService({
    account: () => AVA,
    client,
    withAuth,
    openStore: () => store,
    listLocalOwnerMentionBots: listBots,
    onChanged
  })
  const answer = Promise.withResolvers<{ replyText: string }>()
  const runTurn = vi.fn(() => answer.promise)
  const runner = createDesktopSharedGroupBotRunner({
    chat,
    chatClient: client,
    withAuth,
    listBots,
    runtimeAdapter: { runTurn, stopSession: vi.fn() },
    onError
  })
  onTestFinished(async () => {
    answer.resolve({ replyText: '' })
    runner.dispose()
    chat.close()
    await store.close()
    await rm(dir, { recursive: true, force: true })
  })
  chat.accountChanged()
  const readMessages = async () => {
    const page =
      kind === 'group'
        ? await store.readGroupHistoryPage(CONV_ID, {})
        : await store.readHistoryPage(CONV_ID, {})
    return page?.view.messages ?? []
  }
  return { chat, store, dbPath, posts, runTurn, answer, readMessages, onChanged, onError }
}

it.each([
  ['direct', 'bot_unavailable'],
  ['direct', 'BOT_HOST_UNAVAILABLE'],
  ['group', 'BOT_NOT_FOUND'],
  ['group', 'BOT_NOT_IN_GROUP']
] as const)(
  'posts an owner mention in a %s after %s and saves the reply on this device',
  async (kind, refusal) => {
    const { chat, store, dbPath, posts, runTurn, answer, readMessages, onChanged, onError } =
      await setup(kind, refusal)
    const clientId = OUTGOING.client_message_id
    const result = await chat.send({
      conversationId: CONV_ID,
      clientId,
      text: OUTGOING.body,
      mentions: [{ kind: 'bot', botId: OWNER_BOT, label: 'Local Bot' }]
    })
    expect(result.ok).toBe(true)
    await vi.waitFor(async () => {
      expect(runTurn).toHaveBeenCalledTimes(1)
      expect(await readMessages()).toMatchObject([{ clientId, state: 'sent', failureReason: null }])
    })
    expect(posts).toHaveLength(2)
    expect(posts[0]).toMatchObject({
      client_message_id: clientId,
      mentions: [{ kind: 'bot', bot_id: OWNER_BOT }]
    })
    expect(posts[1]).toMatchObject({ client_message_id: clientId, body: OUTGOING.body })
    expect(posts[1]).not.toHaveProperty('mentions')
    for (const [event] of onChanged.mock.calls) {
      const last =
        event.snapshot.groups?.[0]?.lastMessage ??
        event.snapshot.conversationsByPeer?.[BEN]?.lastMessage
      expect(last?.state).not.toBe('failed')
    }

    answer.resolve({ replyText: 'Local answer' })
    await vi.waitFor(async () => {
      expect(await readMessages()).toContainEqual(
        expect.objectContaining({
          state: 'local',
          senderKind: 'bot',
          senderBotId: OWNER_BOT,
          body: 'Local answer',
          failureReason: null,
          metadata: expect.objectContaining({ answers_client_message_id: clientId })
        })
      )
    })
    expect(posts).toHaveLength(3)
    expect(runTurn).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(await store.listOutboxHeads()).toEqual([])
    const reopened = inProcessChatStoreSession(AVA, dbPath)
    try {
      const page =
        kind === 'group'
          ? await reopened.readGroupHistoryPage(CONV_ID, {})
          : await reopened.readHistoryPage(CONV_ID, {})
      expect(page?.view.messages).toHaveLength(2)
      expect(page?.view.messages).toContainEqual(
        expect.objectContaining({ state: 'local', body: 'Local answer' })
      )
    } finally {
      await reopened.close()
    }
  }
)

it.each([
  ['peer', OTHER_BOT],
  ['paused', OWNER_BOT],
  ['missing', BotIdSchema.parse('bot_missing')]
] as const)('preserves the cloud refusal for a %s bot', async (scenario, botId) => {
  const { chat, posts, runTurn, readMessages } = await setup('direct', 'BOT_UNAVAILABLE', {
    paused: scenario === 'paused'
  })
  await chat.send({
    conversationId: CONV_ID,
    clientId: OUTGOING.client_message_id,
    text: scenario,
    mentions: [{ kind: 'bot', botId }]
  })
  await vi.waitFor(async () =>
    expect(await readMessages()).toMatchObject([
      { state: 'failed', failureReason: 'bot-unavailable' }
    ])
  )
  expect(posts).toHaveLength(1)
  expect(runTurn).not.toHaveBeenCalled()
})

it('reuses the persisted fallback payload after a lost acknowledgement', async () => {
  const { chat, store, posts, runTurn, answer, readMessages } = await setup(
    'direct',
    'BOT_HOST_UNAVAILABLE',
    { loseFirstAcknowledgement: true }
  )
  await chat.send({
    conversationId: CONV_ID,
    clientId: OUTGOING.client_message_id,
    text: OUTGOING.body,
    mentions: [
      { kind: 'bot', botId: OWNER_BOT },
      { kind: 'person', accountId: BEN, label: 'Ben' }
    ]
  })
  await vi.waitFor(async () => {
    const pending = await store.listOutboxHeads()
    expect(pending[0]).toMatchObject({
      attempts: 1,
      mentions: [{ kind: 'person', accountId: BEN, label: 'Ben' }]
    })
  })
  await vi.waitFor(async () => expect(await readMessages()).toMatchObject([{ state: 'sent' }]))
  expect(posts).toHaveLength(3)
  expect(posts[1]).toEqual(posts[2])
  expect(posts[2]?.mentions).toEqual([{ kind: 'person', account_id: BEN, label: 'Ben' }])
  expect(runTurn).toHaveBeenCalledTimes(1)
  answer.resolve({ replyText: '' })
})

it('keeps a peer bot mention in a fallback send and reports its refusal', async () => {
  const { chat, posts, runTurn, answer, readMessages } = await setup('group', 'BOT_UNAVAILABLE')
  await chat.send({
    conversationId: CONV_ID,
    clientId: OUTGOING.client_message_id,
    text: '@Local Bot @Peer Bot',
    mentions: [
      { kind: 'bot', botId: OWNER_BOT },
      { kind: 'bot', botId: OTHER_BOT }
    ]
  })
  await vi.waitFor(async () => {
    expect(runTurn).toHaveBeenCalledTimes(1)
    expect(await readMessages()).toMatchObject([
      { state: 'failed', failureReason: 'bot-unavailable' }
    ])
  })
  expect(posts).toHaveLength(2)
  expect(posts[1]?.mentions).toEqual([{ kind: 'bot', bot_id: OTHER_BOT }])
  answer.resolve({ replyText: '' })
})
