import {
  clearExplicitAgent,
  explicitSessionAgent,
  rememberExplicitAgent
} from './bot-explicit-agent'
import { describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { createEmptyRateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { formatProviderFailoverNotice } from '../../shared/bots/provider-failover'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  clearReadyBotAgentsCache,
  executeBotTurnWithFailover,
  resolveBotFailoverProvider
} from './bot-provider-failover'
import {
  handleBotSessionUsageLimitTurnEnd,
  preflightBotSessionSend
} from './bot-session-provider-failover'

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

describe('executeBotTurnWithFailover', () => {
  it('performs pre-flight failover before the first turn and clears incompatible model overrides', async () => {
    const bot = makeBot()
    const seenBots: Bot[] = []
    const onSwitched = vi.fn()

    const outcome = await executeBotTurnWithFailover({
      bot,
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

  it('does not retry on non-usage-limit errors', async () => {
    const resolveFailoverProvider = vi.fn(async () => ({
      agent: 'antigravity' as const,
      notice: 'Switched'
    }))

    await expect(
      executeBotTurnWithFailover({
        bot: makeBot(),
        resolveFailoverProvider: async (args) =>
          args.reason === 'reactive' ? resolveFailoverProvider() : null,
        executeTurn: async () => {
          throw new Error('Network connection reset')
        }
      })
    ).rejects.toThrow('Network connection reset')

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
