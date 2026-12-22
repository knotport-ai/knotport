import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../shared/agent-usage/rate-limits/rate-limit-types'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { BotTurnFailureError } from '../../shared/bots/bot-turn-failure'
import { planBotTurnModels } from '../../shared/bots/bot-model-chain'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type * as LedgerModule from '../providers/failover/provider-limit-ledger'
import { providerLimitLedger } from '../providers/failover/provider-limit-ledger'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  applyBotProviderFailover,
  clearReadyBotAgentsCache,
  executeBotTurnWithFailover,
  resolveAndApplyBotProviderFailover,
  resolveBotFailoverProvider
} from './bot-provider-failover'
import { makeTestBot } from './bot.test-fixture'
import { resolveTurnToolPolicy } from './shared-groups/non-owner-tool-policy'
import { sharedTurnModelPlan } from './shared-groups/non-owner-confinement-enforcement'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { hardenForThisTest } from '../security/nightly-hardening.test-fixture'

// A ledger of this file's own, on a clock the tests move, so no other suite's failures leak in.
const ledgerClock = vi.hoisted(() => ({ now: 1_765_300_000_000 }))
vi.mock('../providers/failover/provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger(() => ledgerClock.now) }
})

const menuMock = vi.hoisted(() => {
  const rows: { kind: string; agent: string }[] = []
  return { rows }
})
vi.mock('../runtime/rpc/methods/bots-agent-choices', () => ({
  hostBotAgentMenu: vi.fn(async () => ({
    state: 'settled',
    rows: menuMock.rows,
    detection: { detectedIds: menuMock.rows.map((row) => row.agent) }
  }))
}))

const switchRequests = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock(
  '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request',
  () => ({
    requestStructuredAgentSessionSwitch: (...args: unknown[]) => switchRequests.fn(...args)
  })
)

// Only the hosts a test hands in are reached; no Home is open otherwise.
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => {
    throw new Error('no host in this test')
  }
}))

const NOW = 1_765_300_000_000
const FAR_FUTURE = 4_102_444_800_000

afterEach(() => {
  ledgerClock.now += 24 * 60 * 60_000
  switchRequests.fn.mockReset()
})

function reading(
  provider: ProviderRateLimits['provider'],
  usedPercent: number
): ProviderRateLimits {
  return {
    provider,
    status: 'ok',
    session: { usedPercent, windowMinutes: 300, resetsAt: FAR_FUTURE, resetDescription: null },
    weekly: null,
    updatedAt: NOW,
    error: null
  }
}

/** A bot on Claude Opus with Codex and Gemini after it, each on its own model and effort. */
function chainBot(overrides: Partial<Bot> = {}): Bot {
  return makeTestBot({
    agent: 'claude',
    launch: { model: 'claude-opus-fixture', options: { effort: 'high' } },
    fallbacks: [
      { agent: 'codex', launch: { model: 'gpt-fixture', options: { effort: 'high' } } },
      { agent: 'gemini', launch: { model: 'gemini-fixture', options: { effort: 'medium' } } }
    ],
    ...overrides
  })
}

function hostRuntime(input: {
  menu: BotAgent[]
  rateLimits: RateLimitState
  autoSwitch?: boolean
  bots?: { update: (id: string, patch: Partial<Bot>) => Promise<Bot> }
}): KnotportRuntimeService {
  menuMock.rows = input.menu.map((agent) => ({ kind: 'chat', agent }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: failover reads only the settings, usage and bot members supplied here.
  const runtime = {
    requireStore: () => ({
      getSettings: () => ({ autoSwitchProviderOnLimit: input.autoSwitch ?? true })
    }),
    getUsageRateLimits: () => ({ getState: async () => input.rateLimits }),
    bots: input.bots ?? { update: vi.fn() }
  } as unknown as KnotportRuntimeService
  clearReadyBotAgentsCache(runtime)
  return runtime
}

/** A member's mention: the turn it starts is confined. */
function peerPolicy() {
  return resolveTurnToolPolicy(
    {
      conversation_id: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
      trigger_message_id: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff'),
      trigger_message_sequence: 2,
      bot_id: BotIdSchema.parse('bot_fixture'),
      owner_account_id: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
      requester_account_id: AccountIdSchema.parse('acct_22222222222222222222222222222222'),
      requester_display_name: 'Peer',
      is_owner_request: false,
      is_requester_owner_contact: true,
      trigger_kind: 'mention',
      joined_in: false
    },
    { ownerCwd: '/bot-home' }
  )
}

const quietLedger = () => ({ record: vi.fn(), succeeded: vi.fn() })
const noWait = async (): Promise<void> => {}

describe('an ordered fallback chain', () => {
  it('walks primary, then each fallback in order, keeping every step on its own model and effort', async () => {
    const bot = chainBot()
    const runtime = hostRuntime({
      menu: ['claude', 'codex', 'gemini'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 10),
        codex: reading('codex', 10),
        gemini: reading('gemini', 90)
      })
    })
    const plan = sharedTurnModelPlan(bot, null)
    const seen: Pick<Bot, 'agent' | 'launch'>[] = []
    const switches: string[] = []
    const outcome = await executeBotTurnWithFailover({
      bot,
      plan,
      ledger: quietLedger(),
      wait: noWait,
      resolveFailoverProvider: ({
        currentAgent,
        triedProviders,
        reason,
        turnPolicy,
        cause,
        plan: chain
      }) =>
        resolveBotFailoverProvider(runtime, {
          currentAgent,
          excludeAgents: triedProviders,
          forceSwitch: reason === 'reactive',
          turnPolicy,
          cause,
          ...(chain ? { plan: chain } : {}),
          now: NOW
        }),
      onSwitched: ({ fromAgent, toAgent, cause }) =>
        switches.push(`${fromAgent}>${toAgent}:${cause}`),
      executeTurn: async (effective) => {
        seen.push({ agent: effective.agent, launch: effective.launch })
        if (effective.agent === 'claude') {
          throw new BotTurnFailureError({ kind: 'usageLimitReached' })
        }
        if (effective.agent === 'codex') {
          throw new BotTurnFailureError({ kind: 'notSignedIn' })
        }
        return { replyText: `answered on ${effective.agent}` }
      }
    })
    expect(seen).toEqual([
      { agent: 'claude', launch: { model: 'claude-opus-fixture', options: { effort: 'high' } } },
      { agent: 'codex', launch: { model: 'gpt-fixture', options: { effort: 'high' } } },
      { agent: 'gemini', launch: { model: 'gemini-fixture', options: { effort: 'medium' } } }
    ])
    // Gemini has the least room left; the owner's order, not headroom, decides.
    expect(switches).toEqual(['claude>codex:quota', 'codex>gemini:auth'])
    expect(outcome.result).toEqual({ replyText: 'answered on gemini' })
    expect(outcome.bot.fallbacks).toEqual(bot.fallbacks)
  })

  it('under Nightly hardening, passes over steps that are spent, signed out, missing, refused lately or not enforcing confinement', async () => {
    hardenForThisTest()
    const bot = chainBot({
      agent: 'claude',
      launch: undefined,
      fallbacks: [
        { agent: 'grok' },
        { agent: 'codex', launch: { model: 'gpt-fixture' } },
        { agent: 'antigravity' },
        { agent: 'gemini', launch: { model: 'gemini-fixture' } }
      ]
    })
    const signedOut: ProviderRateLimits = { ...reading('antigravity', 0), status: 'unavailable' }
    const runtime = hostRuntime({
      // Grok's CLI is missing: it is not on the menu at all.
      menu: ['claude', 'codex', 'antigravity', 'gemini'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 100),
        codex: reading('codex', 10),
        antigravity: signedOut,
        gemini: reading('gemini', 40)
      })
    })
    // Codex failed to start a moment ago here.
    providerLimitLedger.record('codex', 'start-failed')
    const plan = planBotTurnModels(bot, null)
    expect(plan.ok).toBe(true)
    const choice = await resolveBotFailoverProvider(runtime, {
      currentAgent: 'claude',
      now: NOW,
      ...(plan.ok ? { plan: plan.plan } : {})
    })
    expect(choice).toMatchObject({
      agent: 'gemini',
      launch: { model: 'gemini-fixture' },
      reason: 'pre-flight',
      notice: 'Switched to Gemini (Claude reached its usage limit)'
    })
    // A confined turn passes over Gemini too: nothing in the chain enforces its isolation now.
    const confined = sharedTurnModelPlan(bot, peerPolicy())
    expect(
      await resolveBotFailoverProvider(runtime, {
        currentAgent: 'claude',
        now: NOW,
        turnPolicy: peerPolicy(),
        plan: confined
      })
    ).toBeNull()
  })

  it('stops at the end of a configured chain instead of moving to an agent the owner never listed', async () => {
    const bot = chainBot({ fallbacks: [{ agent: 'codex' }] })
    const runtime = hostRuntime({
      menu: ['claude', 'codex', 'gemini'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 100),
        codex: reading('codex', 100),
        gemini: reading('gemini', 5)
      })
    })
    const plan = sharedTurnModelPlan(bot, null)
    expect(
      await resolveBotFailoverProvider(runtime, { currentAgent: 'claude', now: NOW, plan })
    ).toBeNull()
    // A bot without fallbacks still takes any ready agent with room, as it always has.
    const legacy = sharedTurnModelPlan(chainBot({ fallbacks: undefined }), null)
    expect(legacy).toMatchObject({ fallbacks: [], automatic: true, source: 'bot' })
    expect(
      await resolveBotFailoverProvider(runtime, { currentAgent: 'claude', now: NOW, plan: legacy })
    ).toMatchObject({ agent: 'gemini', remainingPercent: 95 })
    expect(
      await resolveBotFailoverProvider(runtime, { currentAgent: 'claude', now: NOW })
    ).toMatchObject({ agent: 'gemini' })
  })

  it('never loops: every agent of the chain is tried once, then the failure stands', async () => {
    const bot = chainBot()
    const runtime = hostRuntime({
      menu: ['claude', 'codex', 'gemini'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 10),
        codex: reading('codex', 10),
        gemini: reading('gemini', 10)
      })
    })
    const attempts: string[] = []
    await expect(
      executeBotTurnWithFailover({
        bot,
        plan: sharedTurnModelPlan(bot, null),
        ledger: quietLedger(),
        wait: noWait,
        resolveFailoverProvider: (args) =>
          resolveBotFailoverProvider(runtime, {
            currentAgent: args.currentAgent,
            excludeAgents: args.triedProviders,
            forceSwitch: args.reason === 'reactive',
            ...(args.plan ? { plan: args.plan } : {}),
            now: NOW
          }),
        executeTurn: async (effective) => {
          attempts.push(effective.agent)
          throw new BotTurnFailureError({ kind: 'cliMissing' })
        }
      })
    ).rejects.toThrow('Bot turn failed: cliMissing')
    expect(attempts).toEqual(['claude', 'codex', 'gemini'])
  })
})

describe('Home and direct chats with an ordered chain', () => {
  function homeHost(provider: BotAgent) {
    const record = { sessionId: 'home', provider, lease: { runtimeFence: 1 } }
    switchRequests.fn.mockImplementation(async (_runtime, _host, _caller, params) => {
      record.provider = params.agent
      return { ok: true, value: { agent: params.agent, applied: 'immediate', options: {} } }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the switch reads only the session record and writes a note through the journal.
    const host = {
      deps: { store: { getRecord: (id: string) => (id === 'home' ? record : null) } },
      mutations: {},
      cancel: vi.fn(),
      conversation: vi.fn(async () => ({ journal: { appendItem: vi.fn(async () => undefined) } }))
    } as unknown as StructuredAgentSessionHost
    return { host, record }
  }

  it('moves the chat onto the next step with its model and effort, and keeps the owner’s chain as set', async () => {
    const bot = chainBot({ chatSessionId: 'home' })
    const update = vi.fn()
    const runtime = hostRuntime({
      menu: ['claude', 'codex', 'gemini'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 100),
        codex: reading('codex', 30),
        gemini: reading('gemini', 1)
      }),
      bots: { update }
    })
    const { host, record } = homeHost('claude')
    const moved = await resolveAndApplyBotProviderFailover(runtime, {
      bot,
      currentAgent: 'claude',
      sessionId: 'home',
      host,
      whenBusy: 'after-turn'
    })
    expect(moved).toMatchObject({ agent: 'codex', bot: { agent: 'codex' } })
    expect(record.provider).toBe('codex')
    expect(switchRequests.fn).toHaveBeenCalledTimes(1)
    expect(switchRequests.fn.mock.calls[0]?.[3]).toMatchObject({
      agent: 'codex',
      options: { model: 'gpt-fixture', effort: 'high' }
    })
    // The owner's primary and order stay as they set them; the next new chat starts on Claude again.
    expect(update).not.toHaveBeenCalled()
  })

  it('still saves the new agent for a bot without fallbacks, and for a stranded cloud agent', async () => {
    const legacy = chainBot({ fallbacks: undefined, chatSessionId: 'home' })
    const update = vi.fn(async (_id: string, patch: Partial<Bot>): Promise<Bot> => ({
      ...legacy,
      ...patch
    }))
    const runtime = hostRuntime({
      menu: ['claude', 'codex'],
      rateLimits: createEmptyRateLimitState({
        claude: reading('claude', 100),
        codex: reading('codex', 10)
      }),
      bots: { update }
    })
    homeHost('claude')
    await applyBotProviderFailover(runtime, {
      bot: legacy,
      fromAgent: 'claude',
      targetAgent: 'codex',
      notice: 'Switched to Codex'
    })
    expect(update).toHaveBeenCalledWith(legacy.id, { agent: 'codex', launch: null })
    update.mockClear()
    await applyBotProviderFailover(runtime, {
      bot: chainBot(),
      fromAgent: 'claude',
      targetAgent: 'codex',
      notice: 'Switched to Codex',
      replacePrimary: true
    })
    expect(update).toHaveBeenCalledWith(chainBot().id, { agent: 'codex', launch: null })
  })
})
