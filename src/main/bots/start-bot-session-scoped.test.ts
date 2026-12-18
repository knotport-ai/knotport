import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { BotAgent } from '../../shared/bot-types'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { makeTestBot } from './bot.test-fixture'
import { clearReadyBotAgentsCache } from './bot-provider-failover'
import { startBotSession } from './start-bot-session'

const NOW = 1_765_300_000_000
const FAR_FUTURE = 4_102_444_800_000

const mocks = vi.hoisted(() => {
  const created: { agent: string; sessionId: string }[] = []
  return { created }
})

// The menu says Claude and Codex are installed; the usage reading says Claude is spent. A start
// that re-decides the provider would therefore move the bot to Codex.
vi.mock('../runtime/rpc/methods/bots-agent-choices', () => ({
  hostBotAgentMenu: async () => ({
    state: 'settled',
    rows: [
      { kind: 'chat', agent: 'claude' },
      { kind: 'chat', agent: 'codex' }
    ],
    detection: { detectedIds: ['claude', 'codex'] }
  })
}))
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => {
    throw new Error('no host in this test')
  },
  botStructuredHost: () => async () => {
    throw new Error('no host in this test')
  }
}))
vi.mock('./bot-session-confinement-prep', () => ({
  prepareBotSessionGuardrails: async () => false
}))
vi.mock('../runtime/rpc/methods/structured-agent-session-create-background', () => ({
  createBackgroundStructuredAgentSession: async (args: {
    agent: string
    envelope: { sessionId: string }
  }) => {
    mocks.created.push({ agent: args.agent, sessionId: args.envelope.sessionId })
    return { ok: true, value: { sessionId: args.envelope.sessionId } }
  }
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  mocks.created.length = 0
})

afterEach(() => {
  vi.useRealTimers()
})

function fixture() {
  const bot = makeTestBot({ id: 'bot_1', agent: 'claude', launch: { model: 'claude-opus-4-6' } })
  const update = vi.fn(async (_id: string, patch: { agent?: BotAgent; launch?: null }) => ({
    ...bot,
    ...(patch.agent ? { agent: patch.agent } : {}),
    ...(patch.launch === null ? { launch: undefined } : {})
  }))
  const rateLimits = createEmptyRateLimitState({
    claude: {
      provider: 'claude',
      status: 'ok',
      session: null,
      weekly: {
        usedPercent: 100,
        windowMinutes: 10080,
        resetsAt: FAR_FUTURE,
        resetDescription: null
      },
      updatedAt: NOW,
      error: null
    },
    codex: {
      provider: 'codex',
      status: 'ok',
      session: {
        usedPercent: 10,
        windowMinutes: 300,
        resetsAt: FAR_FUTURE,
        resetDescription: null
      },
      weekly: null,
      updatedAt: NOW,
      error: null
    }
  })
  const runtime = {
    requireStore: () => ({ getSettings: () => ({ autoSwitchProviderOnLimit: true }) }),
    getUsageRateLimits: () => ({ getState: async () => rateLimits }),
    bots: { update },
    getOrchestrationDb: () => ({ recordBotConversationActsFor: () => undefined })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the start reads only the settings, usage, and bot store members supplied here; the chat creation itself is mocked.
  const service = runtime as unknown as KnotportRuntimeService
  clearReadyBotAgentsCache(service)
  return { bot, update, service }
}

it('skips provider pre-flight for a scoped start, so a shared turn never rewrites the bot', async () => {
  const { bot, update, service } = fixture()
  await startBotSession(service, bot, {
    sessionId: 'shared-turn-1',
    background: true,
    scoped: true
  })
  expect(update).not.toHaveBeenCalled()
  expect(mocks.created).toEqual([{ agent: 'claude', sessionId: 'shared-turn-1' }])
})

it('still moves an unscoped Home start off a spent agent and records the move on the bot', async () => {
  const { bot, update, service } = fixture()
  await startBotSession(service, bot, { sessionId: 'home-1', background: true })
  expect(update).toHaveBeenCalledWith('bot_1', { agent: 'codex', launch: null })
  expect(mocks.created).toEqual([{ agent: 'codex', sessionId: 'home-1' }])
})
