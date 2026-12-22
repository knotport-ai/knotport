import {
  clearExplicitAgent,
  explicitSessionAgent,
  rememberExplicitAgent
} from './bot-explicit-agent'
import { describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { BotTurnFailureError } from '../../shared/bots/bot-turn-failure'
import { formatProviderFailoverNotice } from '../../shared/bots/provider-failover'
import type { AgentRunFrozenIdentity } from '../../shared/conversations/agent-run-wire'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type * as LedgerModule from '../providers/failover/provider-limit-ledger'
import {
  clearReadyBotAgentsCache,
  executeBotTurnWithFailover,
  resolveBotFailoverProvider,
  type ResolveBotTurnFailoverFn
} from './bot-provider-failover'
import { TRANSIENT_RETRY_DELAY_MS } from '../providers/failover/bot-turn-failure-classification'
import { THROTTLE_RETRIES_BEFORE_SWITCH } from '../providers/failover/provider-limit-classification'
import {
  resolveTurnToolPolicy,
  UnsupportedConfinedBotAgentError
} from './shared-groups/non-owner-tool-policy'
import {
  handleBotSessionUsageLimitTurnEnd,
  preflightBotSessionSend
} from './bot-session-provider-failover'
import { hardenForThisTest } from '../security/nightly-hardening.test-fixture'

// The process ledger is read here as a clean slate; the shared test worker keeps one module cache
// across files, so a ledger of this file's own keeps other suites' recorded failures out.
vi.mock('../providers/failover/provider-limit-ledger', async (original) => {
  const ledger = await original<typeof LedgerModule>()
  return { ...ledger, providerLimitLedger: new ledger.ProviderLimitLedger() }
})

const menuMock = vi.hoisted(() => ({
  rows: [
    { kind: 'chat', agent: 'claude' },
    { kind: 'chat', agent: 'antigravity' },
    { kind: 'chat', agent: 'codex' }
  ]
}))

const switchRequestMock = vi.hoisted(() => ({
  fn: vi.fn()
}))

const sendTurnMock = vi.hoisted(() => ({
  fn: vi.fn()
}))

const structuredHostMock = vi.hoisted(() => ({
  current: null as StructuredAgentSessionHost | null
}))

vi.mock('../runtime/rpc/methods/bots-agent-choices', () => ({
  hostBotAgentMenu: vi.fn(async () => ({
    state: 'settled',
    rows: menuMock.rows,
    detection: { detectedIds: menuMock.rows.map((r) => r.agent) }
  }))
}))

vi.mock(
  '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-switch-request',
  () => ({
    requestStructuredAgentSessionSwitch: (...args: unknown[]) => switchRequestMock.fn(...args)
  })
)

vi.mock('../runtime/orchestration/turn-delivery/send-agent-turn', () => ({
  sendAgentTurn: (...args: unknown[]) => sendTurnMock.fn(...args)
}))

vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: vi.fn(async () => {
    if (!structuredHostMock.current) {
      throw new Error('no host')
    }
    return structuredHostMock.current
  })
}))

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_1',
    name: 'Ask me anything',
    hostId: 'local',
    folder: 'ask-me-anything',
    folderWorkspaceId: 'fw_bot_1',
    chatSessionId: null,
    agent: 'claude',
    launch: { model: 'claude-opus-4-6', options: { effort: 'high' } },
    avatar: null,
    paused: false,
    slack: null,
    linear: null,
    github: null,
    members: [],
    notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    ...overrides
  }
}

const FIXED_NOW = 1_765_300_000_000
const noWait = async (): Promise<void> => {}

/** A ledger of its own, so what one test's turns record never reaches another test. */
function fakeLedger() {
  return { record: vi.fn(), succeeded: vi.fn() }
}

/** A member's mention, as the server froze it: the turn it starts is confined. */
function peerFrozenIdentity(): AgentRunFrozenIdentity {
  return {
    conversation_id: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
    trigger_message_id: ServerMessageIdSchema.parse('0193a601-2200-7000-9001-aabbccddeeff'),
    trigger_message_sequence: 2,
    bot_id: BotIdSchema.parse('bot_research'),
    owner_account_id: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
    requester_account_id: AccountIdSchema.parse('acct_22222222222222222222222222222222'),
    requester_display_name: 'Peer',
    is_owner_request: false,
    is_requester_owner_contact: true,
    trigger_kind: 'mention',
    joined_in: false
  }
}

describe('executeBotTurnWithFailover', () => {
  it('performs pre-flight failover before the first turn and clears incompatible model overrides', async () => {
    const bot = makeBot()
    const seenBots: Bot[] = []
    const onSwitched = vi.fn()

    const outcome = await executeBotTurnWithFailover({
      bot,
      ledger: fakeLedger(),
      resolveFailoverProvider: async ({ currentAgent, reason }) => {
        if (reason === 'pre-flight' && currentAgent === 'claude') {
          return {
            agent: 'antigravity',
            notice: formatProviderFailoverNotice('claude', 'antigravity')
          }
        }
        return null
      },
      onSwitched,
      executeTurn: async (effectiveBot) => {
        seenBots.push(effectiveBot)
        return { replyText: 'Hello from Antigravity' }
      }
    })

    expect(outcome.result).toEqual({ replyText: 'Hello from Antigravity' })
    expect(outcome.bot.agent).toBe('antigravity')
    expect(outcome.bot.launch).toBeUndefined()
    expect(outcome.switchNotice).toBe('Switched to Antigravity (Claude reached its usage limit)')
    expect(seenBots).toHaveLength(1)
    expect(seenBots[0]?.agent).toBe('antigravity')
    expect(seenBots[0]?.launch).toBeUndefined()
    expect(onSwitched).toHaveBeenCalledTimes(1)
  })

  it('reactively fails over once when a live turn throws usageLimitReached', async () => {
    const bot = makeBot()
    const triedOrder: BotAgent[] = []

    const outcome = await executeBotTurnWithFailover({
      bot,
      ledger: fakeLedger(),
      resolveFailoverProvider: async ({ currentAgent, triedProviders, reason }) => {
        if (reason === 'reactive' && currentAgent === 'claude' && !triedProviders.has('codex')) {
          return {
            agent: 'codex',
            notice: formatProviderFailoverNotice('claude', 'codex')
          }
        }
        return null
      },
      executeTurn: async (effectiveBot) => {
        triedOrder.push(effectiveBot.agent)
        if (effectiveBot.agent === 'claude') {
          throw new Error('Bot turn failed: usageLimitReached')
        }
        return { replyText: 'Recovered on Codex' }
      }
    })

    expect(triedOrder).toEqual(['claude', 'codex'])
    expect(outcome.result).toEqual({ replyText: 'Recovered on Codex' })
    expect(outcome.bot.agent).toBe('codex')
    expect(outcome.bot.launch).toBeUndefined()
    expect(outcome.switchNotice).toBe('Switched to Codex (Claude reached its usage limit)')
  })

  it('prevents infinite retry loops when all available providers hit usageLimitReached', async () => {
    const bot = makeBot()
    const attempts: BotAgent[] = []
    const fallbackChain: BotAgent[] = ['antigravity', 'codex']

    await expect(
      executeBotTurnWithFailover({
        bot,
        ledger: fakeLedger(),
        resolveFailoverProvider: async ({ triedProviders, reason }) => {
          if (reason !== 'reactive') {
            return null
          }
          // Even a misbehaving resolver that returns an already-tried agent is blocked by loop guard.
          const next = fallbackChain.find((candidate) => !triedProviders.has(candidate)) ?? 'claude'
          return { agent: next, notice: `Switched to ${next}` }
        },
        executeTurn: async (effectiveBot) => {
          attempts.push(effectiveBot.agent)
          throw new Error('Bot turn failed: usageLimitReached')
        }
      })
    ).rejects.toThrow('usageLimitReached')

    expect(attempts).toEqual(['claude', 'antigravity', 'codex'])
  })

  it('does not retry on errors that name no provider failure', async () => {
    const resolveFailoverProvider = vi.fn(async () => ({
      agent: 'antigravity' as const,
      notice: 'Switched'
    }))

    await expect(
      executeBotTurnWithFailover({
        bot: makeBot(),
        ledger: fakeLedger(),
        resolveFailoverProvider: async (args) =>
          args.reason === 'reactive' ? resolveFailoverProvider() : null,
        executeTurn: async () => {
          throw new Error('Cannot read properties of undefined')
        }
      })
    ).rejects.toThrow('Cannot read properties of undefined')

    expect(resolveFailoverProvider).not.toHaveBeenCalled()
  })
})

describe('resolveBotFailoverProvider', () => {
  it('respects autoSwitchProviderOnLimit=false and returns null even when claude is exhausted', async () => {
    const now = 1_765_300_000_000
    const future = now + 3_600_000
    const rateLimits = {
      ...createEmptyRateLimitState(),
      claude: {
        provider: 'claude' as const,
        session: null,
        weekly: {
          usedPercent: 100,
          windowMinutes: 10080,
          resetsAt: future,
          resetDescription: null
        },
        updatedAt: now,
        error: null,
        status: 'ok' as const
      },
      antigravity: {
        provider: 'antigravity' as const,
        session: null,
        weekly: null,
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini',
            usedPercent: 10,
            windowMinutes: 10080,
            resetsAt: future,
            resetDescription: null
          }
        ],
        updatedAt: now,
        error: null,
        status: 'ok' as const
      }
    }
    const makeRuntime = (autoSwitchProviderOnLimit: boolean | undefined) =>
      ({
        requireStore: () => ({
          getSettings: () => ({ autoSwitchProviderOnLimit })
        }),
        getUsageRateLimits: () => ({
          getState: async () => rateLimits
        })
      }) as unknown as KnotportRuntimeService

    const offRuntime = makeRuntime(false)
    expect(await resolveBotFailoverProvider(offRuntime, { currentAgent: 'claude', now })).toBeNull()

    const onRuntime = makeRuntime(undefined) // default ON
    clearReadyBotAgentsCache(onRuntime)
    expect(
      await resolveBotFailoverProvider(onRuntime, { currentAgent: 'claude', now })
    ).toMatchObject({
      agent: 'antigravity',
      remainingPercent: 90,
      reason: 'pre-flight',
      notice: 'Switched to Antigravity (Claude reached its usage limit)'
    })
  })
})

describe('direct Bot chat pre-flight and reactive failover', () => {
  function createDirectBotFixture(options: { autoSwitch?: boolean; claudeUsed?: number } = {}) {
    const now = Date.now()
    const future = now + 3_600_000
    let savedBot = makeBot({ chatSessionId: 'session_home_1' })
    const workspaceId = folderWorkspaceKey(savedBot.folderWorkspaceId)
    const sessionRecord = {
      sessionId: 'session_home_1',
      provider: 'claude' as BotAgent,
      location: { workspaceId },
      lease: { runtimeFence: 4 }
    }
    const appendedNotes: unknown[] = []
    const host = {
      deps: {
        store: {
          getRecord: (id: string) => (id === 'session_home_1' ? sessionRecord : null),
          getConversation: (id: string) =>
            id === 'session_home_1' ? { currentFence: sessionRecord.lease.runtimeFence } : null
        }
      },
      mutations: {},
      cancel: vi.fn(),
      conversation: vi.fn(async () => ({
        journal: {
          appendItem: vi.fn(async (_id: unknown, body: unknown) => {
            appendedNotes.push(body)
          })
        }
      })),
      journalReads: vi.fn(async () => ({
        usageLimitCut: vi.fn(async () => ({ turnItemId: 'turn_1', resetsAt: future, fence: 4 }))
      }))
    } as unknown as StructuredAgentSessionHost

    structuredHostMock.current = host
    switchRequestMock.fn.mockReset().mockImplementation(async (_rt, _h, _caller, params) => {
      sessionRecord.provider = params.agent
      sessionRecord.lease.runtimeFence += 1
      return { ok: true, value: { agent: params.agent, applied: 'immediate', options: {} } }
    })
    sendTurnMock.fn.mockReset().mockResolvedValue({ kind: 'delivered' })

    const rateLimits = {
      ...createEmptyRateLimitState(),
      claude: {
        provider: 'claude' as const,
        session: null,
        weekly: {
          usedPercent: options.claudeUsed ?? 100,
          windowMinutes: 10080,
          resetsAt: future,
          resetDescription: null
        },
        updatedAt: now,
        error: null,
        status: 'ok' as const
      },
      antigravity: {
        provider: 'antigravity' as const,
        session: null,
        weekly: null,
        buckets: [
          {
            id: 'gemini-weekly',
            name: 'Gemini',
            group: 'Gemini',
            usedPercent: 15,
            windowMinutes: 10080,
            resetsAt: future,
            resetDescription: null
          }
        ],
        updatedAt: now,
        error: null,
        status: 'ok' as const
      }
    }
    const updateBot = vi.fn(async (_id: string, patch: { agent?: BotAgent; launch?: null }) => {
      savedBot = {
        ...savedBot,
        ...(patch.agent ? { agent: patch.agent } : {}),
        ...(patch.launch === null ? { launch: undefined } : {})
      }
      return savedBot
    })
    const runtime = {
      requireStore: () => ({
        getSettings: () => ({ autoSwitchProviderOnLimit: options.autoSwitch })
      }),
      getUsageRateLimits: () => ({
        getState: async () => rateLimits
      }),
      bots: {
        list: () => [savedBot],
        update: updateBot
      }
    } as unknown as KnotportRuntimeService

    clearReadyBotAgentsCache(runtime)
    return { runtime, host, sessionRecord, appendedNotes, updateBot, getBot: () => savedBot }
  }

  it('respects a chat menu pick and an explicit send target despite exhausted usage', async () => {
    const { runtime, host, sessionRecord, updateBot } = createDirectBotFixture({ claudeUsed: 100 })
    expect(await preflightBotSessionSend(runtime, host, 'session_home_1', true)).toEqual({
      switched: false
    })
    rememberExplicitAgent(runtime, 'session_home_1', 'claude')
    expect(await preflightBotSessionSend(runtime, host, 'session_home_1', false)).toEqual({
      switched: false
    })
    expect(sessionRecord.provider).toBe('claude')
    expect(updateBot).not.toHaveBeenCalled()
  })

  it('keeps an explicit staged provider switch when the previous provider turn ends', async () => {
    const { runtime, host, sessionRecord, updateBot } = createDirectBotFixture({ claudeUsed: 100 })
    // User explicitly staged a switch to Claude while Codex was finishing its turn.
    rememberExplicitAgent(runtime, 'session_home_1', 'claude')
    await handleBotSessionUsageLimitTurnEnd(runtime, 'session_home_1', 'success', {
      provider: 'codex',
      hasPendingProviderSwitch: true
    })
    expect(explicitSessionAgent(runtime, 'session_home_1')).toBe('claude')
    // Even if the pending flag already cleared on commit, a finished Codex turn must not clear Claude.
    clearExplicitAgent(runtime, 'session_home_1', 'codex')
    expect(explicitSessionAgent(runtime, 'session_home_1')).toBe('claude')

    // After the switch commits to Claude, the user's next send stays on Claude instead of failing back.
    expect(await preflightBotSessionSend(runtime, host, 'session_home_1', false)).toEqual({
      switched: false
    })
    expect(sessionRecord.provider).toBe('claude')
    expect(updateBot).not.toHaveBeenCalled()

    // Once Claude itself finishes its turn, the explicit-agent override clears cleanly.
    await handleBotSessionUsageLimitTurnEnd(runtime, 'session_home_1', 'success', {
      provider: 'claude',
      hasPendingProviderSwitch: false
    })
    expect(explicitSessionAgent(runtime, 'session_home_1')).toBeUndefined()
  })

  it('switches Bot and session pre-flight before sending and appends a subtle status notice', async () => {
    const { runtime, host, sessionRecord, appendedNotes, updateBot, getBot } =
      createDirectBotFixture({ claudeUsed: 100 })

    const result = await preflightBotSessionSend(runtime, host, 'session_home_1', false)

    expect(result).toEqual({ switched: true, runtimeFence: 5 })
    expect(sessionRecord.provider).toBe('antigravity')
    expect(updateBot).toHaveBeenCalledWith('bot_1', { agent: 'antigravity', launch: null })
    expect(getBot().launch).toBeUndefined()
    expect(appendedNotes).toEqual([
      expect.objectContaining({
        kind: 'status',
        tone: 'notice',
        text: 'Switched to Antigravity (Claude reached its usage limit)'
      })
    ])
  })
})

describe('executeBotTurnWithFailover across failure causes', () => {
  it('moves straight off an agent whose account must sign in again, and tells the ledger', async () => {
    const ledger = fakeLedger()
    const wait = vi.fn(noWait)
    const onSwitched = vi.fn()
    const attempts: BotAgent[] = []
    const resolver = vi.fn<ResolveBotTurnFailoverFn>(async ({ reason, cause }) =>
      reason === 'reactive' && cause === 'auth'
        ? {
            agent: 'codex',
            notice: formatProviderFailoverNotice('claude', 'codex', 'auth'),
            cause: 'auth'
          }
        : null
    )

    const outcome = await executeBotTurnWithFailover({
      bot: makeBot(),
      resolveFailoverProvider: resolver,
      onSwitched,
      wait,
      ledger,
      now: () => FIXED_NOW,
      executeTurn: async (effectiveBot) => {
        attempts.push(effectiveBot.agent)
        if (effectiveBot.agent === 'claude') {
          throw new BotTurnFailureError({ kind: 'notSignedIn', detail: 'Claude is not signed in.' })
        }
        return { replyText: 'ok' }
      }
    })

    expect(attempts).toEqual(['claude', 'codex'])
    expect(wait).not.toHaveBeenCalled()
    expect(ledger.record).toHaveBeenCalledWith('claude', 'start-failed')
    expect(ledger.succeeded).toHaveBeenCalledWith('codex')
    expect(onSwitched).toHaveBeenCalledWith({
      fromAgent: 'claude',
      toAgent: 'codex',
      cause: 'auth',
      notice: 'Switched to Codex (Claude needs to be signed in again)'
    })
    expect(outcome.switchNotice).toBe('Switched to Codex (Claude needs to be signed in again)')
    expect(outcome.bot.launch).toBeUndefined()
  })

  it('moves off any agent that could not start, whether its CLI is missing or its start failed', async () => {
    for (const kind of ['cliMissing', 'providerStartFailed']) {
      const ledger = fakeLedger()
      const attempts: BotAgent[] = []
      const outcome = await executeBotTurnWithFailover({
        bot: makeBot({ agent: 'antigravity', launch: undefined }),
        resolveFailoverProvider: async ({ reason, cause, currentAgent }) =>
          reason === 'reactive' && cause === 'start-failed' && currentAgent === 'antigravity'
            ? {
                agent: 'codex',
                notice: formatProviderFailoverNotice('antigravity', 'codex', 'start-failed'),
                cause: 'start-failed'
              }
            : null,
        wait: noWait,
        ledger,
        now: () => FIXED_NOW,
        executeTurn: async (effectiveBot) => {
          attempts.push(effectiveBot.agent)
          if (effectiveBot.agent === 'antigravity') {
            throw new BotTurnFailureError({ kind })
          }
          return { replyText: 'ok' }
        }
      })
      expect(attempts).toEqual(['antigravity', 'codex'])
      expect(ledger.record).toHaveBeenCalledWith('antigravity', 'start-failed')
      expect(outcome.bot.agent).toBe('codex')
      expect(outcome.switchNotice).toBe('Switched to Codex (Antigravity could not start)')
    }
  })

  it('gives a provider that was unavailable one more try before moving on, and a throttled one two', async () => {
    const outage = fakeLedger()
    const outageWait = vi.fn(noWait)
    const outageAttempts: BotAgent[] = []
    const recovered = await executeBotTurnWithFailover({
      bot: makeBot(),
      resolveFailoverProvider: async ({ reason, cause }) =>
        reason === 'reactive' && cause === 'transient'
          ? {
              agent: 'codex',
              notice: formatProviderFailoverNotice('claude', 'codex', 'transient'),
              cause: 'transient'
            }
          : null,
      wait: outageWait,
      ledger: outage,
      now: () => FIXED_NOW,
      executeTurn: async (effectiveBot) => {
        outageAttempts.push(effectiveBot.agent)
        if (effectiveBot.agent === 'claude') {
          throw new BotTurnFailureError({ kind: 'providerResponseFailed', status: 503 })
        }
        return { replyText: 'ok' }
      }
    })
    expect(outageAttempts).toEqual(['claude', 'claude', 'codex'])
    expect(outageWait).toHaveBeenCalledTimes(1)
    expect(outageWait).toHaveBeenCalledWith(TRANSIENT_RETRY_DELAY_MS, undefined)
    expect(outage.record).toHaveBeenCalledWith('claude', 'transient')
    expect(recovered.switchNotice).toBe('Switched to Codex (Claude was unavailable)')

    // A blip that passes on the retry never moves the turn, and leaves nothing in the ledger.
    const blip = fakeLedger()
    const blipAttempts: BotAgent[] = []
    let blips = 0
    const stayed = await executeBotTurnWithFailover({
      bot: makeBot(),
      resolveFailoverProvider: async ({ reason }) =>
        reason === 'reactive' ? { agent: 'codex', notice: 'Switched to Codex' } : null,
      wait: noWait,
      ledger: blip,
      now: () => FIXED_NOW,
      executeTurn: async (effectiveBot) => {
        blipAttempts.push(effectiveBot.agent)
        if (blips++ === 0) {
          throw new Error('fetch failed')
        }
        return { replyText: 'ok' }
      }
    })
    expect(blipAttempts).toEqual(['claude', 'claude'])
    expect(stayed.bot.agent).toBe('claude')
    expect(stayed.switchNotice).toBeNull()
    expect(blip.record).not.toHaveBeenCalled()

    const throttle = fakeLedger()
    const throttleWait = vi.fn(noWait)
    const throttleAttempts: BotAgent[] = []
    const moved = await executeBotTurnWithFailover({
      bot: makeBot(),
      resolveFailoverProvider: async ({ reason, cause }) =>
        reason === 'reactive' && cause === 'throttle'
          ? {
              agent: 'codex',
              notice: formatProviderFailoverNotice('claude', 'codex', 'throttle'),
              cause: 'throttle'
            }
          : null,
      wait: throttleWait,
      ledger: throttle,
      now: () => FIXED_NOW,
      executeTurn: async (effectiveBot) => {
        throttleAttempts.push(effectiveBot.agent)
        if (effectiveBot.agent === 'claude') {
          throw new BotTurnFailureError({
            kind: 'providerRejected',
            status: 429,
            detail: 'Too many requests'
          })
        }
        return { replyText: 'ok' }
      }
    })
    expect(throttleAttempts).toEqual(['claude', 'claude', 'claude', 'codex'])
    expect(throttleWait).toHaveBeenCalledTimes(THROTTLE_RETRIES_BEFORE_SWITCH)
    expect(
      throttle.record.mock.calls.filter(
        ([agent, reason]) => agent === 'claude' && reason === 'throttle'
      )
    ).toHaveLength(THROTTLE_RETRIES_BEFORE_SWITCH + 1)
    expect(moved.switchNotice).toBe('Switched to Codex (Claude kept rate limiting requests)')
  })

  it('never fails over on a Stop, a policy refusal, a turn whose tools may already have acted, or a plain crash', async () => {
    const resolver = vi.fn(async () => ({ agent: 'codex' as const, notice: 'Switched to Codex' }))
    const failures: unknown[] = [
      Object.assign(new Error('Bot turn failed: usageLimitReached'), { name: 'AbortError' }),
      new UnsupportedConfinedBotAgentError('gemini'),
      new BotTurnFailureError({ kind: 'usageLimitReached', toolsRan: true }),
      new Error('Cannot read properties of undefined')
    ]
    for (const failure of failures) {
      const ledger = fakeLedger()
      await expect(
        executeBotTurnWithFailover({
          bot: makeBot(),
          resolveFailoverProvider: async (args) => (args.reason === 'reactive' ? resolver() : null),
          wait: noWait,
          ledger,
          now: () => FIXED_NOW,
          executeTurn: async () => {
            throw failure
          }
        })
      ).rejects.toBe(failure)
      expect(ledger.record).not.toHaveBeenCalled()
    }
    // A turn stopped while it ran stays where it was, whatever its failure's words name.
    const controller = new AbortController()
    const ledger = fakeLedger()
    await expect(
      executeBotTurnWithFailover({
        bot: makeBot(),
        signal: controller.signal,
        resolveFailoverProvider: async (args) => (args.reason === 'reactive' ? resolver() : null),
        wait: noWait,
        ledger,
        now: () => FIXED_NOW,
        executeTurn: async () => {
          controller.abort()
          throw new Error('Bot turn failed: usageLimitReached')
        }
      })
    ).rejects.toThrow('usageLimitReached')
    expect(ledger.record).not.toHaveBeenCalled()
    expect(resolver).not.toHaveBeenCalled()
  })

  it('under Nightly hardening, keeps a confined turn on agents that enforce its confinement, whatever the resolver offers', async () => {
    hardenForThisTest()
    const policy = resolveTurnToolPolicy(peerFrozenIdentity(), { ownerCwd: '/bot-home' })
    expect(policy.confined).toBe(true)
    const offeredTo: unknown[] = []
    const refusedAttempts: BotAgent[] = []
    await expect(
      executeBotTurnWithFailover({
        bot: makeBot(),
        turnPolicy: policy,
        resolveFailoverProvider: async (args) => {
          offeredTo.push(args.turnPolicy)
          return args.reason === 'reactive'
            ? { agent: 'gemini', notice: formatProviderFailoverNotice('claude', 'gemini') }
            : null
        },
        wait: noWait,
        ledger: fakeLedger(),
        now: () => FIXED_NOW,
        executeTurn: async (effectiveBot) => {
          refusedAttempts.push(effectiveBot.agent)
          throw new Error('Bot turn failed: usageLimitReached')
        }
      })
    ).rejects.toThrow('usageLimitReached')
    expect(refusedAttempts).toEqual(['claude'])
    expect(offeredTo).toEqual([policy, policy])

    const takenAttempts: BotAgent[] = []
    const outcome = await executeBotTurnWithFailover({
      bot: makeBot(),
      turnPolicy: policy,
      resolveFailoverProvider: async ({ reason }) =>
        reason === 'reactive'
          ? { agent: 'codex', notice: formatProviderFailoverNotice('claude', 'codex') }
          : null,
      wait: noWait,
      ledger: fakeLedger(),
      now: () => FIXED_NOW,
      executeTurn: async (effectiveBot) => {
        takenAttempts.push(effectiveBot.agent)
        if (effectiveBot.agent === 'claude') {
          throw new Error('Bot turn failed: usageLimitReached')
        }
        return { replyText: 'ok' }
      }
    })
    expect(takenAttempts).toEqual(['claude', 'codex'])
    expect(outcome.bot.agent).toBe('codex')
  })
})

describe('resolveBotFailoverProvider for a confined turn', () => {
  it('under Nightly hardening, offers a confined turn only agents that enforce its confinement, and an owner turn the healthiest', async () => {
    hardenForThisTest()
    const future = FIXED_NOW + 3_600_000
    const rateLimits = {
      ...createEmptyRateLimitState(),
      claude: {
        provider: 'claude' as const,
        session: null,
        weekly: {
          usedPercent: 100,
          windowMinutes: 10080,
          resetsAt: future,
          resetDescription: null
        },
        updatedAt: FIXED_NOW,
        error: null,
        status: 'ok' as const
      },
      gemini: {
        provider: 'gemini' as const,
        session: { usedPercent: 10, windowMinutes: 300, resetsAt: future, resetDescription: null },
        weekly: null,
        updatedAt: FIXED_NOW,
        error: null,
        status: 'ok' as const
      },
      codex: {
        provider: 'codex' as const,
        session: { usedPercent: 50, windowMinutes: 300, resetsAt: future, resetDescription: null },
        weekly: null,
        updatedAt: FIXED_NOW,
        error: null,
        status: 'ok' as const
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the resolver reads only the settings and usage members supplied here.
    const runtime = {
      requireStore: () => ({ getSettings: () => ({ autoSwitchProviderOnLimit: true }) }),
      getUsageRateLimits: () => ({ getState: async () => rateLimits })
    } as unknown as KnotportRuntimeService
    const rows = menuMock.rows
    menuMock.rows = [
      { kind: 'chat', agent: 'claude' },
      { kind: 'chat', agent: 'gemini' },
      { kind: 'chat', agent: 'codex' }
    ]
    try {
      clearReadyBotAgentsCache(runtime)
      const confined = resolveTurnToolPolicy(peerFrozenIdentity(), { ownerCwd: '/bot-home' })
      expect(
        await resolveBotFailoverProvider(runtime, {
          currentAgent: 'claude',
          now: FIXED_NOW,
          forceSwitch: true,
          turnPolicy: confined,
          cause: 'auth'
        })
      ).toMatchObject({
        agent: 'codex',
        cause: 'auth',
        notice: 'Switched to Codex (Claude needs to be signed in again)'
      })
      expect(
        await resolveBotFailoverProvider(runtime, {
          currentAgent: 'claude',
          now: FIXED_NOW,
          turnPolicy: null
        })
      ).toMatchObject({ agent: 'gemini', cause: 'quota' })
    } finally {
      menuMock.rows = rows
    }
  })
})
