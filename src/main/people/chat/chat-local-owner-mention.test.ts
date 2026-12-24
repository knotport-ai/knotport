import { FakeRealtimeSocket } from './chat-service-socket.test-fixture'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { BOT_REPLY_PUBLISH_FAILED } from '../../../shared/conversations/agent-run-wire'
import { ClientMessageIdSchema } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { makeTestBot } from '../../bots/bot.test-fixture'
import {
  createDesktopSharedGroupBotRunner,
  type DesktopBotRuntimeAdapter
} from '../../bots/shared-groups/desktop-shared-group-bot-runner'
import { createInMemoryNonOwnerTrustStore } from '../../bots/shared-groups/non-owner-trust-store'
import type { WithSyncAuth } from '../people-service'
import { botFor, FakeChatCloud } from './chat-service-cloud.test-fixture'
import { ChatService } from './chat-service'
import { AVA, BEN, CONV_ID } from './chat-store-test-fixtures'
import { inProcessChatStoreSession } from './chat-store.test-fixture'
import { chatSyncClient } from './chat-sync-client'

let home: string

// A run prepares its conversation's shared folder under the home folder.
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'knotport-owner-mention-'))
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

function openChat(
  cloud: FakeChatCloud,
  account: AccountId,
  kind: 'direct' | 'group',
  realtime: boolean
) {
  const client = chatSyncClient(cloud.fetch, { ownerCommandSigner: null })
  const withAuth: WithSyncAuth = async (run) => ({
    status: 'ok',
    value: await run({ baseUrl: 'https://cloud.example.test', accessToken: account })
  })
  const store = inProcessChatStoreSession(account)
  const onChanged = vi.fn()
  const chat = new ChatService({
    account: () => account,
    client,
    withAuth,
    openStore: () => store,
    socketFactory: () => {
      const socket = new FakeRealtimeSocket()
      if (realtime) {
        cloud.sockets.set(account, socket)
        queueMicrotask(() => socket.open())
      }
      return socket
    },
    pollMs: 60_000,
    onChanged
  })
  const botId = botFor(account)
  const replyText = `Shared answer from ${botId}`
  const runTurn = vi.fn<DesktopBotRuntimeAdapter['runTurn']>(async () => ({ replyText }))
  const runner = realtime
    ? createDesktopSharedGroupBotRunner({
        chat,
        chatClient: client,
        withAuth,
        trustStore: createInMemoryNonOwnerTrustStore({
          [botId]: [account === AVA ? BEN : AVA]
        }),
        listBots: () => [makeTestBot({ id: botId })],
        runtimeAdapter: { runTurn, stopSession: vi.fn() },
        onError: vi.fn()
      })
    : null
  chat.accountChanged()
  onTestFinished(async () => {
    runner?.dispose()
    chat.close()
    await store.close()
  })
  return {
    chat,
    onChanged,
    botId,
    replyText,
    runTurn,
    async mentionBot() {
      const clientId = ClientMessageIdSchema.parse(randomUUID())
      await expect(
        chat.send({
          conversationId: CONV_ID,
          clientId,
          text: `@${botId} say hello.`,
          mentions: [{ kind: 'bot', botId }]
        })
      ).resolves.toMatchObject({ ok: true })
      return clientId
    },
    async storedMessages() {
      const page =
        kind === 'group'
          ? await store.readGroupHistoryPage(CONV_ID, {})
          : await store.readHistoryPage(CONV_ID, {})
      return page?.view.messages ?? []
    },
    async history(limit?: number, beforeSequence?: number) {
      const options = { limit, beforeSequence }
      const result =
        kind === 'group'
          ? await chat.groups.groupHistory(CONV_ID, options)
          : await chat.history(CONV_ID, options)
      if (!result.ok) {
        throw new Error(`History unavailable: ${result.error.kind}`)
      }
      return result.value
    }
  }
}

async function startTwoAccounts(cloud: FakeChatCloud, kind: 'direct' | 'group') {
  const ava = openChat(cloud, AVA, kind, true)
  const ben = openChat(cloud, BEN, kind, true)
  for (const { chat } of [ava, ben]) {
    await vi.waitFor(() => expect(chat.snapshot()).toMatchObject({ realtimeConnected: true }))
  }
  if (kind === 'direct') {
    await ava.chat.open(BEN)
    await ben.chat.open(AVA)
  }
  return { ava, ben }
}

it.each(['direct', 'group'] as const)(
  'publishes both owners’ replies in a %s and loads them by realtime and cold history',
  async (kind) => {
    const cloud = new FakeChatCloud(kind)
    const { ava, ben } = await startTwoAccounts(cloud, kind)

    for (const [sender, peer] of [
      [ava, ben],
      [ben, ava]
    ] as const) {
      const triggerId = await sender.mentionBot()
      const reply = {
        kind: 'bot_reply',
        senderKind: 'bot',
        senderBotId: sender.botId,
        body: sender.replyText,
        state: expect.stringMatching(/^(sent|delivered|read)$/),
        serverId: expect.any(String),
        serverSeq: expect.any(Number),
        metadata: expect.objectContaining({
          run_id: expect.any(String),
          answers_message_id: expect.any(String)
        })
      }
      await vi.waitFor(async () => {
        const messages = await peer.storedMessages()
        const trigger = messages.find((message) => message.clientId === triggerId)
        expect(trigger?.mentions).toMatchObject([{ kind: 'bot', botId: sender.botId }])
        expect(messages).toContainEqual(expect.objectContaining(reply))
        expect(peer.onChanged).toHaveBeenCalledWith(
          expect.objectContaining({
            pushedMessages: expect.arrayContaining([expect.objectContaining(reply)])
          })
        )
        expect(await sender.storedMessages()).toContainEqual(expect.objectContaining(reply))
        if (kind === 'direct') {
          expect(messages).toContainEqual(
            expect.objectContaining({
              kind: 'event',
              metadata: expect.objectContaining({ event: 'bot_invited', bot_id: sender.botId })
            })
          )
        }
      })
      expect(sender.runTurn).toHaveBeenCalledTimes(1)
    }
    expect(cloud.agentRuns.completedRuns).toEqual([])
    expect(cloud.replyPosts).toHaveLength(2)
    for (const [index, sender] of [ava, ben].entries()) {
      expect(cloud.replyPosts[index]).toMatchObject({
        kind: 'bot_reply',
        sender_bot_id: sender.botId,
        run_id: expect.any(String),
        lease_token: expect.any(String)
      })
    }

    const cold = openChat(cloud, BEN, kind, false)
    await vi.waitFor(() => {
      const snapshot = cold.chat.snapshot()
      expect(
        snapshot.status === 'ready' &&
          (kind === 'group'
            ? snapshot.groups?.some((group) => group.id === CONV_ID)
            : snapshot.conversationsByPeer[AVA]?.id === CONV_ID)
      ).toBe(true)
    })
    const newest = await cold.history(2)
    expect(newest.messages.some((message) => message.body === ben.replyText)).toBe(true)
    expect(newest.nextBeforeSequence).not.toBeNull()
    const earlier = await cold.history(20, newest.nextBeforeSequence ?? undefined)
    expect(earlier.messages).toContainEqual(
      expect.objectContaining({
        kind: 'bot_reply',
        senderBotId: ava.botId,
        body: ava.replyText,
        state: expect.stringMatching(/^(sent|delivered|read)$/)
      })
    )
  }
)

it.each(['direct', 'group'] as const)(
  'keeps a refused %s mention retryable and preserves the Bot target',
  async (kind) => {
    const cloud = new FakeChatCloud(kind)
    cloud.refuseMention = true
    const { ava, ben } = await startTwoAccounts(cloud, kind)
    const clientId = await ava.mentionBot()
    await vi.waitFor(async () => {
      expect(await ava.storedMessages()).toMatchObject([
        {
          clientId,
          state: 'failed',
          failureReason: 'bot-host-unavailable',
          mentions: [{ kind: 'bot', botId: ava.botId }]
        }
      ])
    })
    expect(ava.runTurn).not.toHaveBeenCalled()
    expect(await ben.storedMessages()).toEqual([])
    cloud.refuseMention = false
    await ava.chat.retry({ clientId })
    await vi.waitFor(async () =>
      expect(await ben.storedMessages()).toContainEqual(
        expect.objectContaining({
          state: expect.stringMatching(/^(sent|delivered|read)$/),
          kind: 'bot_reply',
          body: ava.replyText
        })
      )
    )
  }
)

it.each([false, true])(
  'projects a publish failure without a local reply when completion failure is %s',
  async (refuseCompletion) => {
    const cloud = new FakeChatCloud()
    cloud.refuseReply = true
    cloud.agentRuns.refuseCompletion = refuseCompletion
    const { ava, ben } = await startTwoAccounts(cloud, 'direct')
    await ava.mentionBot()
    await vi.waitFor(() =>
      expect(ava.chat.snapshot()).toMatchObject({
        recentlyEndedAgentRunsByConversation: {
          [CONV_ID]: [
            expect.objectContaining({
              outcome: 'failed',
              replyPublishFailed: true,
              replyMessageId: null
            })
          ]
        }
      })
    )
    expect(ava.runTurn).toHaveBeenCalledTimes(1)
    expect(cloud.replyPosts).toHaveLength(1)
    expect(cloud.agentRuns.completedRuns).toMatchObject([
      { outcome: 'failed', failure_code: BOT_REPLY_PUBLISH_FAILED }
    ])
    for (const account of [ava, ben]) {
      expect((await account.storedMessages()).some((message) => message.kind === 'bot_reply')).toBe(
        false
      )
    }
  }
)

it('retries an ambiguous reply publication with the original payload and commits once', async () => {
  const cloud = new FakeChatCloud()
  cloud.loseReplyAcknowledgements = 1
  const { ava, ben } = await startTwoAccounts(cloud, 'direct')
  await ava.mentionBot()
  await vi.waitFor(() => expect(cloud.replyPosts).toHaveLength(2))
  expect(cloud.replyPosts[1]).toEqual(cloud.replyPosts[0])
  expect(
    (await ben.storedMessages()).filter((message) => message.kind === 'bot_reply')
  ).toHaveLength(1)
  expect(cloud.agentRuns.completedRuns).toEqual([])
  expect(ava.runTurn).toHaveBeenCalledTimes(1)
})

it('clears a provisional publish failure when bootstrap or sync later confirms the committed reply', async () => {
  const cloud = new FakeChatCloud('group')
  const { ava, ben } = await startTwoAccounts(cloud, 'group')
  ava.runTurn.mockImplementationOnce(async () => {
    cloud.suppressRealtimeFor.add(AVA)
    return { replyText: ava.replyText }
  })
  cloud.loseReplyAcknowledgements = 3
  cloud.agentRuns.refuseCompletion = true
  await ava.mentionBot()
  await vi.waitFor(
    () =>
      expect(ava.chat.snapshot()).toMatchObject({
        recentlyEndedAgentRunsByConversation: {
          [CONV_ID]: [expect.objectContaining({ outcome: 'failed', replyPublishFailed: true })]
        }
      }),
    { timeout: 3_000 }
  )
  // Peer already received the server-committed reply on the first POST.
  expect(await ben.storedMessages()).toContainEqual(
    expect.objectContaining({ kind: 'bot_reply', body: ava.replyText })
  )
  // Even if Ava's sync cursor expired and recovers via bootstrap, the delivered reply clears replyPublishFailed.
  cloud.suppressRealtimeFor.delete(AVA)
  cloud.expireNextSync = true
  await ava.chat.syncNow()
  await vi.waitFor(() => {
    const ended = ava.chat.snapshot()
    expect(ended).toMatchObject({
      recentlyEndedAgentRunsByConversation: {
        [CONV_ID]: [
          expect.objectContaining({
            outcome: 'completed',
            replyMessageId: expect.any(String)
          })
        ]
      }
    })
    if (ended.status === 'ready') {
      expect(
        ended.recentlyEndedAgentRunsByConversation?.[CONV_ID]?.[0]?.replyPublishFailed
      ).toBeUndefined()
    }
  })
})

it('executes a peer mention confined on the owner host and publishes the shared reply to both peers', async () => {
  const cloud = new FakeChatCloud('group')
  const { ava, ben } = await startTwoAccounts(cloud, 'group')
  let observedConfined: boolean | undefined
  ava.runTurn.mockImplementationOnce(async (input) => {
    observedConfined = input.policy.confined
    return { replyText: 'Confined peer answer from bot-ava' }
  })
  const clientId = ClientMessageIdSchema.parse(randomUUID())
  await expect(
    ben.chat.send({
      conversationId: CONV_ID,
      clientId,
      text: `@${ava.botId} help Ben.`,
      mentions: [{ kind: 'bot', botId: ava.botId }]
    })
  ).resolves.toMatchObject({ ok: true })
  await vi.waitFor(async () => {
    for (const participant of [ben, ava]) {
      expect(await participant.storedMessages()).toContainEqual(
        expect.objectContaining({
          kind: 'bot_reply',
          senderBotId: ava.botId,
          body: 'Confined peer answer from bot-ava',
          state: expect.stringMatching(/^(sent|delivered|read)$/)
        })
      )
    }
  })
  expect(observedConfined).toBe(true)
  expect(ben.runTurn).not.toHaveBeenCalled()
})
