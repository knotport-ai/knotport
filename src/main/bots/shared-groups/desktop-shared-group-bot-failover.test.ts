import { expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { ChatSyncClient } from '../../people/chat/chat-sync-client'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type * as BotAgentChoices from '../../runtime/rpc/methods/bots-agent-choices'
import { makeTestBot } from '../bot.test-fixture'
import { createDesktopSharedGroupBotRunner } from './desktop-shared-group-bot-runner'
import {
  BOT_ID,
  makeClaimedRun,
  makeFakeChat,
  withAuth
} from './desktop-shared-group-bot-runner.test-fixture'

vi.mock('../../runtime/rpc/methods/bots-agent-choices', async (original) => {
  const methods = await original<typeof BotAgentChoices>()
  return {
    ...methods,
    hostBotAgentMenu: async () => ({
      state: 'settled',
      rows: [{ kind: 'chat', agent: 'codex' }],
      detection: { detectedIds: ['codex'] }
    })
  }
})

it('a scoped social turn can fail over without modifying the Bot or stopping its Home Chat', async () => {
  const { chat } = makeFakeChat()
  const bot = makeTestBot({
    id: BOT_ID,
    agent: 'claude',
    launch: { model: 'fixture-home-model' },
    chatSessionId: 'fixture-running-home'
  })
  let savedBot = bot
  const runtime = {
    requireStore: () => ({ getSettings: () => ({ autoSwitchProviderOnLimit: true }) }),
    // The menu establishes installation. A successful usage reading establishes sign-in.
    getUsageRateLimits: () => ({
      getState: async () =>
        createEmptyRateLimitState({
          codex: {
            provider: 'codex',
            status: 'ok',
            session: null,
            weekly: null,
            updatedAt: Date.now(),
            error: null
          }
        })
    }),
    bots: {
      update: async () => {
        savedBot = { ...bot, agent: 'codex' }
        return savedBot
      }
    }
  }
  const replies: string[] = []
  const chatClient = {
    listPendingAgentRuns: async () => [{ ...makeClaimedRun(), state: 'queued' }],
    claimAgentRun: async () => makeClaimedRun(),
    heartbeatAgentRun: async () => null,
    completeAgentRun: async () => makeClaimedRun(),
    sendMessage: async (_auth: unknown, args: { body: string }) => {
      replies.push(args.body)
      return {}
    }
  }
  const handle = createDesktopSharedGroupBotRunner({
    chat,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake implements the client's routes exercised by this runner.
    chatClient: chatClient as unknown as ChatSyncClient,
    withAuth,
    listBots: () => [savedBot],
    canonicalBotHost: true,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the injected adapter owns execution, and the fake supplies the settings read by failover.
    getRuntime: () => runtime as unknown as KnotportRuntimeService,
    runtimeAdapter: {
      runTurn: async ({ bot: effectiveBot, sessionId }) => {
        expect(sessionId).not.toBe('fixture-running-home')
        if (effectiveBot.agent === 'claude') {
          throw new Error('usageLimitReached')
        }
        return { replyText: 'Recovered in this conversation' }
      },
      stopSession: async () => {},
      botItems: {
        async add() {
          return { uid: 'fixture-item', eventId: null }
        },
        async set(uid) {
          return { uid, eventId: null }
        },
        async close(uid) {
          return { uid, eventId: null }
        }
      }
    },
    onError: () => {}
  })
  try {
    await handle.onSignedIn()
    await vi.waitFor(() => expect(replies).toEqual(['Recovered in this conversation']))
    expect(savedBot).toMatchObject({
      agent: 'claude',
      launch: { model: 'fixture-home-model' },
      chatSessionId: 'fixture-running-home'
    })
  } finally {
    handle.dispose()
  }
})
