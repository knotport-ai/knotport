import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  BOT_HARNESS_PROFILE_ENV,
  botHarnessProfileContext,
  botSessionHarnessProfile,
  resolveBotSessionHarnessProfile
} from './bot-harness-profile'
import { botRulesSections } from './bot-preamble'
import { botSessionInstructions } from './bot-session-instructions'
import type { BotTurnContext } from './bot-turn-context'

const bot = { id: 'b1', name: 'Scout', agent: 'claude' as const, folderWorkspaceId: 'home' }

async function launch(provider: string, harnessProfile?: 'frontier-native' | 'guided') {
  const launched: Parameters<BotTurnContext['launched']>[] = []
  const preamble = await botSessionInstructions(
    { launched: (...args) => launched.push(args), linkedSkillsLaunched: () => {} },
    [bot],
    {
      sessionId: 's1',
      provider,
      instructionsKey: undefined,
      forkedFrom: undefined,
      location: { workspaceId: folderWorkspaceKey('home') },
      providerHandleChain: [],
      instructionsEachStart: false
    },
    '/bots/scout',
    null,
    { readText: async () => null },
    harnessProfile
  )
  const [, , , , , rules] = launched[0]
  return { preamble: preamble ?? '', block: rules.block }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('bot session harness profile', () => {
  it('stays guided unless the owner opts the host in with a known profile', () => {
    expect(botSessionHarnessProfile({})).toBe('guided')
    expect(botSessionHarnessProfile({ [BOT_HARNESS_PROFILE_ENV]: 'frontier-native' })).toBe(
      'frontier-native'
    )
    expect(botSessionHarnessProfile({ [BOT_HARNESS_PROFILE_ENV]: ' guided ' })).toBe('guided')
    expect(botSessionHarnessProfile({ [BOT_HARNESS_PROFILE_ENV]: 'Frontier-Native' })).toBe(
      'guided'
    )
    expect(botSessionHarnessProfile({ [BOT_HARNESS_PROFILE_ENV]: 'unhobbled' })).toBe('guided')
  })

  it('renders and records the guided Tools and Rules by default', async () => {
    vi.stubEnv(BOT_HARNESS_PROFILE_ENV, '')
    const { preamble, block } = await launch('claude')
    const guided = botRulesSections('claude', 'guided')
    expect(block).toBe(guided.block)
    expect(preamble).toContain(guided.tools)
    expect(preamble).toContain(guided.rules)
  })

  it('renders and records the opted-in profile for the preamble and the rules block alike', async () => {
    vi.stubEnv(BOT_HARNESS_PROFILE_ENV, 'frontier-native')
    const { preamble, block } = await launch('claude')
    const frontier = botRulesSections('claude', 'frontier-native')
    expect(block).toBe(frontier.block)
    expect(preamble).toContain(frontier.tools)
    expect(preamble).toContain(frontier.rules)
    expect(preamble).not.toContain(botRulesSections('claude', 'guided').rules)
    expect(preamble).not.toContain(botRulesSections('claude', 'guided').block)
  })

  it('resolves again when a failover relaunches the chat on another provider', async () => {
    vi.stubEnv(BOT_HARNESS_PROFILE_ENV, 'frontier-native')
    expect((await launch('claude')).block).toBe(botRulesSections('claude', 'frontier-native').block)
    const relaunched = await launch('codex')
    expect(relaunched.block).toBe(botRulesSections('codex', 'frontier-native').block)
    expect(relaunched.preamble).toContain(botRulesSections('codex', 'frontier-native').rules)
    vi.stubEnv(BOT_HARNESS_PROFILE_ENV, '')
    expect((await launch('codex')).block).toBe(botRulesSections('codex', 'guided').block)
  })

  it('resolves per model via resolveHarnessProfile while keeping explicit env override intact', () => {
    const liveCatalog = {
      agent: 'claude',
      origin: 'probe' as const,
      fetchedAt: Date.UTC(2026, 11, 18, 9, 0, 0),
      models: [
        { id: 'frontier-model', efforts: [{ value: 'medium' }, { value: 'high' }] },
        { id: 'small-model', efforts: [] }
      ]
    }
    const resolved = resolveBotSessionHarnessProfile(
      {},
      { agent: 'claude', model: 'frontier-model', liveCatalog }
    )
    expect(resolved).toMatchObject({
      profile: 'frontier-native',
      reason: 'live-catalog-capability',
      model: 'frontier-model'
    })
    expect(
      botSessionHarnessProfile({}, { agent: 'claude', model: 'small-model', liveCatalog })
    ).toBe('guided')
    // Explicit env override still wins over live model classification.
    expect(
      botSessionHarnessProfile(
        { [BOT_HARNESS_PROFILE_ENV]: 'guided' },
        { agent: 'claude', model: 'frontier-model', liveCatalog }
      )
    ).toBe('guided')
  })

  it("classifies the chat's own model, then the bot's, then the listing's default", () => {
    const levels = [{ value: 'low' }, { value: 'high' }]
    const listing = (agent: string) =>
      ({
        claude: {
          agent: 'claude',
          origin: 'probe' as const,
          fetchedAt: Date.UTC(2026, 11, 18),
          models: [
            { id: 'opus', resolvedModel: 'claude-opus-5-5', efforts: levels, isDefault: true },
            { id: 'haiku', resolvedModel: 'claude-haiku-5-5', efforts: [] }
          ]
        },
        codex: {
          agent: 'codex',
          origin: 'probe' as const,
          fetchedAt: Date.UTC(2026, 11, 18),
          models: [{ id: 'gpt-6.2-sol', efforts: levels, isDefault: true }]
        }
      })[agent] ?? null
    const profileOf = (
      owned: Parameters<typeof botHarnessProfileContext>[0],
      session: Parameters<typeof botHarnessProfileContext>[1]
    ) => botSessionHarnessProfile({}, botHarnessProfileContext(owned, session, listing))
    const pinned = { agent: 'claude' as const, launch: { model: 'haiku' } }

    expect(profileOf(pinned, {})).toBe('guided')
    expect(profileOf(pinned, { options: { model: 'claude-opus-5-5' } })).toBe('frontier-native')
    expect(profileOf({ agent: 'claude' }, {})).toBe('frontier-native')
    // A failover to another agent does not carry the bot's own model over.
    expect(profileOf(pinned, { provider: 'codex' })).toBe('frontier-native')
    expect(profileOf(pinned, { provider: 'antigravity' })).toBe('guided')
    expect(botSessionHarnessProfile({}, botHarnessProfileContext(pinned, {}, undefined))).toBe(
      'guided'
    )
  })

  it('lets a caller pin the profile explicitly', async () => {
    vi.stubEnv(BOT_HARNESS_PROFILE_ENV, 'frontier-native')
    expect((await launch('claude', 'guided')).block).toBe(
      botRulesSections('claude', 'guided').block
    )
  })
})
