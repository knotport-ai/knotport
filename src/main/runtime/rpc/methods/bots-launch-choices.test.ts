import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import type { Bot } from '../../../../shared/bot-types'
import { CLAUDE_2_1_354_ROWS } from '../../../../shared/agent-session/options/model-catalog/claude-model-listings.test-fixture'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import { wireClaudeModels } from '../../../claude/structured/launch/claude-structured-catalog-listing'
import { listedModels } from '../../../claude/structured/launch/claude-structured-model-catalog'
import type { RpcCallerIdentity } from '../callers/rpc-caller-identity'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import { denyRpcMethodForCaller } from '../callers/rpc-caller-scope'
import { teammateMethodClass } from '../../../bots/team-share/teammate-rules'
import { MOBILE_RPC_METHOD_ROUTES } from '../server/runtime-rpc-mobile-method-routing'
import type { RpcContext } from '../core'
import { BOT_LAUNCH_CHOICES_METHOD as LAUNCH_CHOICES } from './bots-launch-choices'

const hostChoices = vi.hoisted(() => vi.fn())
vi.mock('./bots-agent-choices', () => ({ hostBotAgentChoices: hostChoices }))

const OWNER_ONLY = "Only the bot's owner reads its launch choices, in Knotport."
const TEAMMATE = {
  kind: 'bot-share',
  botId: 'bot_owned',
  accountId: 'acct-mate',
  workspaceTier: true
} as const
const CHATS_ONLY_TEAMMATE = {
  kind: 'bot-share',
  botId: 'bot_owned',
  accountId: 'acct-mate'
} as const

const PHONE: RpcCallerIdentity = { kind: 'paired-device', deviceId: 'phone-1' }
const PHONE_AGENT: RpcCallerIdentity = { kind: 'paired-device', deviceId: 'phone-1', agent: true }
const AGENT_SESSION: RpcCallerIdentity = {
  kind: 'agent-session',
  principalKind: 'bot',
  botId: 'bot_owned',
  sessionId: 'session-1',
  actsFor: 'owner',
  tainted: false
}

const levels = (...values: string[]) => values.map((value) => ({ value, label: value }))

const CLAUDE_LISTING: AgentSessionModelCatalogResult = {
  origin: 'probe',
  fetchedAt: 1,
  verified: true,
  models: [
    {
      id: 'claude-opus-5-5',
      label: 'Opus 5.5',
      isDefault: true,
      resolvedModel: 'claude-opus-5-5',
      efforts: levels('low', 'medium', 'high', 'max'),
      defaultEffort: 'high'
    },
    // The short name of a listed versioned model: hidden unless a setup names it.
    {
      id: 'opus',
      label: 'Opus',
      isDefault: false,
      resolvedModel: 'claude-opus-5-5',
      efforts: levels('low', 'medium', 'high', 'max')
    },
    {
      id: 'claude-sonnet-5-5',
      label: 'Sonnet 5.5',
      isDefault: false,
      resolvedModel: 'claude-sonnet-5-5',
      efforts: levels('low', 'medium', 'high')
    }
  ]
}

const CODEX_LISTING: AgentSessionModelCatalogResult = {
  origin: 'probe',
  fetchedAt: 1,
  verified: true,
  models: [
    {
      id: 'gpt-6-codex',
      label: 'GPT-6 Codex',
      isDefault: true,
      efforts: levels('low', 'medium', 'high', 'xhigh'),
      defaultEffort: 'medium'
    },
    { id: 'gpt-5-codex', label: 'GPT-5 Codex', isDefault: false, efforts: levels('low', 'high') }
  ]
}

/** A call from `caller`, scoped as `callerScope`, into a host holding `runtime`. */
function contextOf(
  runtime: RpcContext['runtime'],
  caller: 'desktop' | 'local-cli' | RpcCallerIdentity,
  callerScope?: RpcCallerScope
): RpcContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only the runtime, the caller's kind and its scope.
  return {
    caller: typeof caller === 'string' ? { kind: caller } : caller,
    ...(callerScope ? { callerScope } : {}),
    runtime
  } as RpcContext
}

/** A host holding `bots` whose saved model listings are `listings`; every catalog read is kept. */
function ownerHost(bots: Bot[], listings: Record<string, AgentSessionModelCatalogResult>) {
  const reads: Record<string, unknown>[] = []
  const catalog = {
    read: async (params: { agent: string } & Record<string, unknown>) => {
      reads.push(params)
      return listings[params.agent] ?? { origin: 'unknown' }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only the bot list and the saved catalog.
  const runtime = {
    bots: { assertEnabled: () => {}, list: () => bots },
    structuredAgentModelCatalog: async () => catalog
  } as unknown as RpcContext['runtime']
  return { runtime, reads }
}

const bot = makeTestBot({
  id: 'bot_owned',
  agent: 'claude',
  launch: { model: 'opus', options: { effort: 'max' } },
  fallbacks: [{ agent: 'codex', launch: { model: 'gpt-6-codex' } }, { agent: 'grok' }]
})

beforeEach(() => {
  hostChoices.mockReset()
  hostChoices.mockResolvedValue({
    agents: ['claude', 'codex', 'gemini'],
    defaultAgent: 'claude',
    newChatAgents: [],
    unavailable: { gemini: 'not-installed', grok: 'not-on-host' }
  })
})

describe('bots.launchChoices', () => {
  it('offers Gemini fallback models and respects the saved Antigravity account menu on mobile', async () => {
    hostChoices.mockResolvedValue({ agents: ['gemini', 'antigravity'], unavailable: {} })
    const { runtime } = ownerHost([], {
      antigravity: {
        origin: 'probe',
        fetchedAt: 1,
        models: [
          {
            id: 'gemini-helium',
            label: 'Gemini Helium',
            isDefault: false,
            efforts: levels('low', 'medium', 'high', 'xhigh'),
            defaultEffort: 'high'
          },
          {
            id: 'gemini-future',
            label: 'Gemini Future',
            isDefault: false,
            efforts: []
          }
        ]
      }
    })
    const { agents } = await LAUNCH_CHOICES.handler({}, contextOf(runtime, PHONE))
    expect(agents.find(({ id }) => id === 'gemini')).toMatchObject({
      id: 'gemini',
      modelsListed: false,
      models: expect.arrayContaining([
        { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', efforts: [] },
        { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', efforts: [] }
      ])
    })
    expect(agents.find(({ id }) => id === 'antigravity')).toMatchObject({
      id: 'antigravity',
      modelsListed: true,
      models: [
        {
          id: 'gemini-helium',
          label: 'Gemini Helium',
          efforts: ['low', 'medium', 'high', 'xhigh'],
          defaultEffort: 'high'
        },
        { id: 'gemini-future', label: 'Gemini Future', efforts: [] }
      ]
    })
    const fallback = await LAUNCH_CHOICES.handler({}, contextOf(ownerHost([], {}).runtime, PHONE))
    expect(fallback.agents.find(({ id }) => id === 'antigravity')).toMatchObject({
      id: 'antigravity',
      modelsListed: false,
      models: [
        { id: 'gemini-helium', efforts: ['low', 'medium', 'high', 'xhigh'], defaultEffort: 'high' },
        {
          id: 'gemini-4-hydrogen',
          efforts: ['low', 'medium', 'high', 'xhigh'],
          defaultEffort: 'medium'
        }
      ]
    })
  })

  it('answers the owner with each agent’s saved models and efforts, starting no listing', async () => {
    const { runtime, reads } = ownerHost([bot], {
      claude: CLAUDE_LISTING,
      codex: CODEX_LISTING
    })
    const result = await LAUNCH_CHOICES.handler(
      {},
      contextOf(runtime, 'desktop', { kind: 'owner' })
    )
    expect(result).toEqual({
      agents: [
        {
          id: 'claude',
          label: 'Claude',
          available: true,
          modelsListed: true,
          models: [
            {
              id: 'claude-opus-5-5',
              label: 'Opus 5.5',
              isDefault: true,
              efforts: ['low', 'medium', 'high', 'max'],
              defaultEffort: 'high'
            },
            { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: ['low', 'medium', 'high'] }
          ]
        },
        {
          id: 'codex',
          label: 'Codex',
          available: true,
          modelsListed: true,
          models: [
            {
              id: 'gpt-6-codex',
              label: 'GPT-6 Codex',
              isDefault: true,
              efforts: ['low', 'medium', 'high', 'xhigh'],
              defaultEffort: 'medium'
            },
            { id: 'gpt-5-codex', label: 'GPT-5 Codex', efforts: ['low', 'high'] }
          ]
        },
        // Nothing saved for it yet: Knotport's built-in list, said as such.
        expect.objectContaining({
          id: 'gemini',
          label: 'Gemini',
          available: false,
          unavailableReason: 'not-installed',
          modelsListed: false,
          models: expect.arrayContaining([expect.objectContaining({ id: 'gemini-2.5-pro' })])
        })
      ],
      defaultAgent: 'claude'
    })
    // Every read is saved-only: none waits on, starts or re-checks a listing.
    expect(reads.map((params) => params.agent).sort()).toEqual(['claude', 'codex', 'gemini'])
    for (const params of reads) {
      expect(params).toEqual({ agent: params.agent, savedOnly: true, progress: false })
    }
  })

  it('carries the bot’s saved setup and keeps its own agents and models listed', async () => {
    const { runtime } = ownerHost([bot], { claude: CLAUDE_LISTING, codex: CODEX_LISTING })
    const result = await LAUNCH_CHOICES.handler(
      { botId: bot.id },
      contextOf(runtime, 'desktop', { kind: 'owner' })
    )
    expect(result.bot).toEqual({
      id: bot.id,
      agent: 'claude',
      launch: { model: 'opus', options: { effort: 'max' } },
      fallbacks: [{ agent: 'codex', launch: { model: 'gpt-6-codex' } }, { agent: 'grok' }]
    })
    expect(result.agents.map((agent) => agent.id)).toEqual(['claude', 'codex', 'grok', 'gemini'])
    // A fallback this host can no longer run stays listed, saying why.
    expect(result.agents.find((agent) => agent.id === 'grok')).toMatchObject({
      available: false,
      unavailableReason: 'not-on-host'
    })
    // The launch names the hidden short name, so it stays pickable.
    expect(result.agents[0]?.models.map((model) => model.id)).toEqual([
      'claude-opus-5-5',
      'opus',
      'claude-sonnet-5-5'
    ])
  })

  it('leads a phone with Opus 5.6, Fable 5.2 and Sonnet 5.6 and keeps a bot saved on Opus 5.5', async () => {
    const saved = makeTestBot({
      id: 'bot_saved',
      agent: 'claude',
      launch: { model: 'claude-opus-5-5', options: { effort: 'high' } }
    })
    const { runtime } = ownerHost([saved], {
      claude: {
        origin: 'probe',
        fetchedAt: 1,
        verified: true,
        models: wireClaudeModels(listedModels({ models: CLAUDE_2_1_354_ROWS }))
      }
    })
    const result = await LAUNCH_CHOICES.handler({ botId: saved.id }, contextOf(runtime, PHONE))
    const models = result.agents.find(({ id }) => id === 'claude')?.models ?? []
    // One flat list, newest first, with no fold for a phone to draw.
    expect(models.map(({ label }) => label)).toEqual([
      'Opus 5.6',
      'Fable 5.2',
      'Sonnet 5.6',
      'Opus 5.5',
      'Sonnet 5.5',
      'Haiku 5.5',
      'Fable 5.1',
      'Sonnet 5',
      'Opus 5',
      'Fable 5',
      'Opus 4.8',
      'Opus 4.7',
      'Opus 4.6',
      'Haiku 4.5'
    ])
    expect(models.some((model) => 'isLegacy' in model)).toBe(false)
    expect(models.slice(0, 3).map(({ id }) => id)).toEqual([
      'claude-opus-5-6',
      'claude-fable-5-2',
      'claude-sonnet-5-6'
    ])
    expect(result.bot?.launch).toEqual(saved.launch)
    expect(models.find(({ id }) => id === 'claude-opus-5-5')).toEqual({
      id: 'claude-opus-5-5',
      label: 'Opus 5.5',
      efforts: expect.arrayContaining(['low', 'medium', 'high', 'xhigh', 'max'])
    })
  })

  it('answers with no catalog at all as built-in lists, and refuses an unknown bot', async () => {
    const { runtime } = ownerHost([bot], {})
    const owner = contextOf(runtime, 'desktop', { kind: 'owner' })
    const result = await LAUNCH_CHOICES.handler({}, owner)
    expect(result.agents.every((agent) => !agent.modelsListed)).toBe(true)
    await expect(async () =>
      LAUNCH_CHOICES.handler({ botId: 'bot_elsewhere' }, owner)
    ).rejects.toThrow('bot_not_found')
  })

  it('lets the owner’s paired phone read it, directly or through the paired desktop', async () => {
    const { runtime } = ownerHost([bot], { claude: CLAUDE_LISTING })
    // Routed to the bot's own host, as the rest of a bot's settings are.
    expect(MOBILE_RPC_METHOD_ROUTES.get(LAUNCH_CHOICES.name)).toBe('execution-host')
    for (const scope of [{ kind: 'mobile' }, { kind: 'mobile', delegated: true }] as const) {
      expect(denyRpcMethodForCaller(scope, LAUNCH_CHOICES.name, 'workspace', 'not-shared')).toBe(
        null
      )
      const result = await LAUNCH_CHOICES.handler(
        { botId: bot.id },
        contextOf(runtime, PHONE, scope)
      )
      expect(result).toMatchObject({ defaultAgent: 'claude', bot: { id: bot.id } })
    }
  })

  it('refuses a teammate’s share, every agent caller and any other scope, before reading', async () => {
    const { runtime, reads } = ownerHost([bot], { claude: CLAUDE_LISTING })
    expect(LAUNCH_CHOICES.permission).toBe('workspace')
    expect(LAUNCH_CHOICES.share).toBe('not-shared')
    expect(teammateMethodClass(LAUNCH_CHOICES.name)).toBe('refused')
    for (const scope of [TEAMMATE, CHATS_ONLY_TEAMMATE]) {
      expect(
        denyRpcMethodForCaller(scope, LAUNCH_CHOICES.name, 'workspace', 'not-shared')
      ).not.toBeNull()
    }
    const refused = [
      contextOf(runtime, 'local-cli'),
      contextOf(runtime, AGENT_SESSION),
      // The knotport CLI over a phone's pairing is an agent, not the owner using the phone.
      contextOf(runtime, PHONE_AGENT, { kind: 'mobile' }),
      contextOf(runtime, 'desktop', TEAMMATE),
      contextOf(runtime, PHONE, TEAMMATE),
      contextOf(runtime, PHONE, CHATS_ONLY_TEAMMATE),
      contextOf(runtime, 'desktop', { kind: 'runtime-paired', grants: ['desktop-control'] })
    ]
    for (const context of refused) {
      await expect(async () => LAUNCH_CHOICES.handler({}, context)).rejects.toThrow(OWNER_ONLY)
      await expect(async () => LAUNCH_CHOICES.handler({ botId: bot.id }, context)).rejects.toThrow(
        OWNER_ONLY
      )
    }
    expect(hostChoices).not.toHaveBeenCalled()
    expect(reads).toEqual([])
  })

  it('takes only an optional bot id', () => {
    const schema = LAUNCH_CHOICES.params
    expect(schema.safeParse({}).success).toBe(true)
    expect(schema.safeParse({ botId: 'bot_owned' }).success).toBe(true)
    expect(schema.safeParse({ botId: '' }).success).toBe(false)
    expect(schema.safeParse({ botId: 'bot_owned', agent: 'claude' }).success).toBe(false)
  })
})
