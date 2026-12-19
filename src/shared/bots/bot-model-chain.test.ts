import { describe, expect, it } from 'vitest'
import { createEmptyRateLimitState } from '../agent-usage/rate-limits/rate-limit-state-factory'
import type { ProviderRateLimits } from '../agent-usage/rate-limits/rate-limit-types'
import { BotSchema, type Bot, type BotAgent } from '../bot-types'
import { applyBotUpdates, BotUpdate } from '../rpc-contract/bots-params'
import {
  BotConversationModelPolicySchema,
  botFallbacks,
  nextBotChainSetup,
  normalizeBotFallbacks,
  planBotTurnModels
} from './bot-model-chain'

const NOW = 1_765_300_000_000
const FAR_FUTURE = 4_102_444_800_000
const CONFINABLE = new Set<string>(['claude', 'codex', 'antigravity', 'openai-dots'])
const enforcesConfinement = (agent: BotAgent): boolean => CONFINABLE.has(agent)

function bot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot_chain',
    name: 'Chain',
    hostId: 'local',
    folder: 'chain',
    folderWorkspaceId: 'fw_chain',
    chatSessionId: null,
    agent: 'claude',
    launch: { model: 'opus-fixture', options: { effort: 'high' } },
    avatar: null,
    paused: false,
    slack: null,
    linear: null,
    github: null,
    members: [],
    notifications: { needsPermission: true, taskComplete: false, couldNotFinish: true },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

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

describe('a bot record with fallbacks', () => {
  it('reads an ordered list with each step’s own model and effort, and older records without one', () => {
    const fallbacks = [
      { agent: 'codex', launch: { model: 'gpt-fixture', options: { effort: 'high' } } },
      { agent: 'gemini' }
    ]
    expect(BotSchema.parse({ ...bot(), fallbacks }).fallbacks).toEqual(fallbacks)
    expect(BotSchema.parse(bot()).fallbacks).toBeUndefined()
    // A list this build cannot read reads as unset, never as a lost bot.
    expect(BotSchema.parse({ ...bot(), fallbacks: [{ agent: 'not-an-agent' }] }).fallbacks).toBe(
      undefined
    )
    expect(
      BotSchema.parse({
        ...bot(),
        fallbacks: Array.from({ length: 5 }, () => ({ agent: 'codex' }))
      }).fallbacks
    ).toBeUndefined()
  })

  it('keeps each agent once and never the primary', () => {
    expect(
      normalizeBotFallbacks('claude', [
        { agent: 'claude' },
        { agent: 'codex', launch: { model: 'a' } },
        { agent: 'codex', launch: { model: 'b' } },
        { agent: 'gemini' }
      ])
    ).toEqual([{ agent: 'codex', launch: { model: 'a' } }, { agent: 'gemini' }])
    expect(botFallbacks(bot())).toEqual([])
  })
})

describe('bots.update with fallbacks', () => {
  it('sets, clears and keeps the chain apart from the primary', () => {
    const fallbacks = [
      { agent: 'codex' as const, launch: { model: 'gpt-fixture' } },
      { agent: 'gemini' as const }
    ]
    expect(BotUpdate.safeParse({ botId: 'bot_chain', updates: { fallbacks } }).success).toBe(true)
    const withChain = applyBotUpdates(bot(), { fallbacks })
    expect(withChain.fallbacks).toEqual(fallbacks)
    // An unrelated edit leaves the chain as it was.
    expect(applyBotUpdates(withChain, { name: 'Renamed' }).fallbacks).toEqual(fallbacks)
    // A new primary drops its own entry: Codex leads now, Gemini follows.
    expect(applyBotUpdates(withChain, { agent: 'codex' })).toMatchObject({
      agent: 'codex',
      fallbacks: [{ agent: 'gemini' }]
    })
    expect(applyBotUpdates(withChain, { fallbacks: null }).fallbacks).toBeUndefined()
    expect(applyBotUpdates(withChain, { fallbacks: [] }).fallbacks).toBeUndefined()
  })
})

describe('planBotTurnModels', () => {
  const chained = bot({
    fallbacks: [{ agent: 'codex', launch: { model: 'gpt-fixture' } }, { agent: 'gemini' }]
  })

  it('follows the bot by default: its primary, then its fallbacks; automatic only without any', () => {
    expect(planBotTurnModels(chained, null)).toEqual({
      ok: true,
      plan: {
        primary: {
          agent: 'claude',
          launch: { model: 'opus-fixture', options: { effort: 'high' } }
        },
        fallbacks: [{ agent: 'codex', launch: { model: 'gpt-fixture' } }, { agent: 'gemini' }],
        automatic: false,
        source: 'bot'
      }
    })
    expect(planBotTurnModels(bot(), { mode: 'inherit' })).toMatchObject({
      ok: true,
      plan: { fallbacks: [], automatic: true, source: 'bot' }
    })
  })

  it('runs a pinned conversation on its pick, moving on to the bot’s chain only when allowed', () => {
    const pin = {
      agent: 'codex' as const,
      launch: { model: 'gpt-pin', options: { effort: 'low' } }
    }
    expect(planBotTurnModels(chained, { mode: 'pin', setup: pin })).toEqual({
      ok: true,
      plan: { primary: pin, fallbacks: [], automatic: false, source: 'pin' }
    })
    expect(
      planBotTurnModels(chained, { mode: 'pin', setup: pin, allowFallback: true })
    ).toMatchObject({
      ok: true,
      plan: {
        primary: pin,
        fallbacks: [{ agent: 'claude' }, { agent: 'gemini' }],
        automatic: false
      }
    })
    // A bot without its own chain keeps its automatic pick after the pin when moving on is allowed.
    expect(
      planBotTurnModels(bot(), { mode: 'pin', setup: pin, allowFallback: true })
    ).toMatchObject({ ok: true, plan: { automatic: true } })
  })

  it('runs an allowed-only conversation on its list, in order, and nothing else', () => {
    expect(
      planBotTurnModels(chained, {
        mode: 'allow',
        setups: [{ agent: 'gemini', launch: { model: 'g' } }, { agent: 'claude' }]
      })
    ).toEqual({
      ok: true,
      plan: {
        primary: { agent: 'gemini', launch: { model: 'g' } },
        fallbacks: [{ agent: 'claude' }],
        automatic: false,
        source: 'allow'
      }
    })
  })

  it('never lets a pick widen a confined turn: it narrows to agents that enforce it, or refuses', () => {
    expect(
      planBotTurnModels(chained, { mode: 'pin', setup: { agent: 'gemini' } }, enforcesConfinement)
    ).toEqual({ ok: false, reason: 'confined' })
    expect(
      planBotTurnModels(
        chained,
        { mode: 'allow', setups: [{ agent: 'gemini' }, { agent: 'codex' }] },
        enforcesConfinement
      )
    ).toMatchObject({ ok: true, plan: { primary: { agent: 'codex' }, fallbacks: [] } })
    // The bot's own chain starts on its first step that enforces it.
    expect(
      planBotTurnModels(
        bot({
          agent: 'gemini',
          launch: undefined,
          fallbacks: [{ agent: 'grok' }, { agent: 'codex' }]
        }),
        null,
        enforcesConfinement
      )
    ).toMatchObject({ ok: true, plan: { primary: { agent: 'codex' }, fallbacks: [] } })
    // A bot without fallbacks refuses or fails over exactly as before.
    expect(planBotTurnModels(bot({ agent: 'gemini' }), null, enforcesConfinement)).toMatchObject({
      ok: true,
      plan: { primary: { agent: 'gemini' }, automatic: true }
    })
  })

  it('accepts only policies this build can run', () => {
    expect(
      BotConversationModelPolicySchema.safeParse({
        mode: 'allow',
        setups: [{ agent: 'codex' }, { agent: 'codex' }]
      }).success
    ).toBe(false)
    expect(BotConversationModelPolicySchema.safeParse({ mode: 'allow', setups: [] }).success).toBe(
      false
    )
    expect(
      BotConversationModelPolicySchema.safeParse({ mode: 'pin', setup: { agent: 'nope' } }).success
    ).toBe(false)
    expect(
      BotConversationModelPolicySchema.safeParse({
        mode: 'pin',
        setup: { agent: 'codex', launch: { model: 'gpt' } },
        allowFallback: true
      }).success
    ).toBe(true)
  })
})

describe('nextBotChainSetup', () => {
  it('names every step it passes over and why, then the first that can take the turn', () => {
    const plan = {
      primary: { agent: 'claude' as const },
      fallbacks: [
        { agent: 'grok' as const },
        { agent: 'codex' as const },
        { agent: 'antigravity' as const },
        { agent: 'cursor' as const },
        { agent: 'gemini' as const, launch: { model: 'g' } }
      ]
    }
    const step = nextBotChainSetup({
      plan,
      currentAgent: 'claude',
      tried: ['claude', 'cursor'],
      health: {
        readyAgents: ['claude', 'codex', 'antigravity', 'gemini', 'cursor'],
        rateLimits: createEmptyRateLimitState({
          codex: reading('codex', 100),
          antigravity: { ...reading('antigravity', 0), status: 'unavailable' },
          gemini: reading('gemini', 20)
        }),
        unavailable: new Set(),
        now: NOW
      }
    })
    expect(step).toEqual({
      setup: { agent: 'gemini', launch: { model: 'g' } },
      remainingPercent: 80,
      skipped: [
        { agent: 'grok', reason: 'not-ready' },
        { agent: 'codex', reason: 'rate-limited' },
        { agent: 'antigravity', reason: 'signed-out' },
        { agent: 'cursor', reason: 'tried' }
      ]
    })
    expect(
      nextBotChainSetup({
        plan,
        currentAgent: 'claude',
        tried: [],
        health: {
          readyAgents: ['gemini'],
          rateLimits: createEmptyRateLimitState({ gemini: reading('gemini', 20) }),
          unavailable: new Set(['gemini']),
          now: NOW
        },
        eligible: enforcesConfinement
      })
    ).toMatchObject({
      setup: null,
      skipped: expect.arrayContaining([
        { agent: 'grok', reason: 'not-eligible' },
        { agent: 'gemini', reason: 'not-eligible' }
      ])
    })
  })
})
