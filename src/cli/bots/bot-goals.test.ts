import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../main/bots/bot.test-fixture'
import { GOAL_CADENCE_DEFAULTS } from '../../shared/bots/bot-goal-cadence'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { BOT_GOAL_SPECS } from '../specs/bot-goal-specs'
import { goalCadenceFlags, goalProbesFlag } from './bot-goal-flags'
import { BOT_GOAL_HANDLERS } from './bot-goals'

const flags = (...entries: [string, string | boolean][]) => new Map(entries)

describe('--source and --urgent-when', () => {
  it('read an adapter with its fields, lists included', () => {
    expect(
      goalProbesFlag(
        flags(
          [
            'source',
            [
              'connector_event:source=github,events=ci_failed,in=acme/api,in=acme/web',
              'items'
            ].join(REPEATED_FLAG_SEPARATOR)
          ],
          ['urgent-when', 'ci_failed:default_branch=true,attempts=3']
        )
      )
    ).toEqual([
      {
        adapter: 'connector_event',
        target: { source: 'github', events: ['ci_failed'], in: ['acme/api', 'acme/web'] },
        urgentWhen: [{ event: 'ci_failed', where: { default_branch: true, attempts: 3 } }]
      },
      {
        adapter: 'items',
        target: {},
        urgentWhen: [{ event: 'ci_failed', where: { default_branch: true, attempts: 3 } }]
      }
    ])
  })

  it('say what is wrong with a malformed one', () => {
    expect(() => goalProbesFlag(flags(['source', 'items:broken']))).toThrow('has no value')
    expect(() => goalProbesFlag(flags(['urgent-when', 'ci_failed']))).toThrow('needs a --source')
  })
})

describe('the cadence flags', () => {
  it('change only what they name', () => {
    expect(goalCadenceFlags(flags())).toBeUndefined()
    expect(goalCadenceFlags(flags(['quiet', '21:00-07:30'], ['every-day', true]))).toEqual({
      ...GOAL_CADENCE_DEFAULTS,
      quiet: { from: '21:00', to: '07:30' },
      weekdaysOnly: false
    })
    expect(goalCadenceFlags(flags(['digest', 'none'], ['quiet', 'none']))).toMatchObject({
      digest: [],
      quiet: null
    })
  })

  it('refuse what they cannot read', () => {
    expect(() => goalCadenceFlags(flags(['digest', 'noon']))).toThrow('--digest takes')
    expect(() => goalCadenceFlags(flags(['quiet', 'late']))).toThrow('--quiet takes')
    expect(() => goalCadenceFlags(flags(['every-day', true], ['weekdays-only', true]))).toThrow(
      'not both'
    )
  })
})

describe('the goal commands', () => {
  beforeEach(() => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.stubEnv('KNOTPORT_AGENT_SESSION_ID', 'chat-1')
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  async function run(command: string, entries: [string, string | boolean][], result: unknown) {
    const sent: { method: string; params: unknown }[] = []
    const printed: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      printed.push(String(line))
    })
    await BOT_GOAL_HANDLERS[command]!({
      flags: new Map(entries),
      client: {
        call: async (method: string, params: unknown) => {
          sent.push({ method, params })
          return {
            result:
              method === 'bots.list'
                ? { bots: [makeTestBot({ id: 'bot-1', name: 'Ada' })] }
                : result
          }
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the goal commands use only client.call.
      } as never,
      cwd: '/',
      json: false,
      rawArgs: []
    })
    return { sent, printed }
  }

  it('cover every command their help lists', () => {
    expect(Object.keys(BOT_GOAL_HANDLERS).toSorted()).toEqual(
      BOT_GOAL_SPECS.map(({ path }) => path.join(' ')).toSorted()
    )
  })

  it('list a bot’s goals', async () => {
    const { sent, printed } = await run('bot goal list', [['bot', 'ada']], {
      goals: [],
      suggestions: []
    })
    expect(sent.at(-1)).toMatchObject({ method: 'bots.goals.list', params: { botId: 'bot-1' } })
    expect(printed).toEqual(['No goals.'])
  })
})
