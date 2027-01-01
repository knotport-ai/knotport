import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../main/bots/bot.test-fixture'
import type { Bot } from '../../shared/bot-types'
import type { BotCodeWork } from '../../shared/bots/bot-code-work'
import { BOT_SET_HANDLERS } from './bot-set'

const BOT = makeTestBot({ id: 'bot_research', name: 'Research' })

/** Runs `bot set` against a host whose own default is `host`; what it sent and printed. */
async function run(flags: [string, string | boolean][], host: BotCodeWork = 'workers') {
  const sent: { method: string; params: unknown }[] = []
  let bot: Bot = BOT
  const call = async (method: string, params?: { updates?: { codeWork?: BotCodeWork | null } }) => {
    sent.push({ method, params })
    if (method === 'bots.roster') {
      return { result: { bots: [{ id: 'bot_other' }, { id: BOT.id, self: true }] } }
    }
    if (method === 'bots.update') {
      bot = { ...bot, codeWork: params?.updates?.codeWork ?? undefined }
      return { result: { bot } }
    }
    return { result: { bots: [{ ...bot, codeWorkDefault: host }] } }
  }
  const printed: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    printed.push(String(line))
  })
  const failure = await BOT_SET_HANDLERS['bot set']!({
    flags: new Map(flags),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command uses only client.call.
    client: { call } as never,
    cwd: '/',
    json: false,
    rawArgs: []
  }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  const writes = sent.filter(({ method }) => method.endsWith('.update'))
  return { writes, printed: printed.join('\n'), failure }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('knotport bot set --code-work', () => {
  it('changes the named bot', async () => {
    const { writes, printed } = await run([
      ['bot', 'research'],
      ['code-work', 'self']
    ])
    expect(writes).toEqual([
      { method: 'bots.update', params: { botId: BOT.id, updates: { codeWork: 'self' } } }
    ])
    expect(printed).toBe(
      'Research\'s longer work is done in the chat itself ("Use worker agents" is off).'
    )
  })

  it('without --bot, changes the bot whose chat runs it', async () => {
    const { writes } = await run([['code-work', 'workers']])
    expect(writes).toEqual([
      { method: 'bots.update', params: { botId: BOT.id, updates: { codeWork: 'workers' } } }
    ])
  })

  it("puts a bot back on its computer's default and says what that is", async () => {
    const { writes, printed } = await run([['code-work', 'default']], 'self')
    expect(writes).toEqual([
      { method: 'bots.update', params: { botId: BOT.id, updates: { codeWork: null } } }
    ])
    expect(printed).toContain('is off')
  })

  it("changes every bot's default with --all-bots, and no bot's own answer", async () => {
    const { writes, printed } = await run([
      ['all-bots', true],
      ['code-work', 'self']
    ])
    expect(writes).toEqual([{ method: 'settings.update', params: { botCodeWork: 'self' } }])
    expect(printed).toContain(
      'This changes the default for bots without an explicit override: their longer work is done in the chat itself'
    )
  })

  it('refuses an unknown answer, or a bot named together with every bot', async () => {
    const unknown = await run([['code-work', 'later']])
    expect(unknown.failure).toBe('Pass --code-work workers, self or default.')
    const both = await run([
      ['bot', 'research'],
      ['all-bots', true],
      ['code-work', 'self']
    ])
    expect(both.failure).toBe('Pass --bot <name> or --all-bots, not both.')
    expect([...unknown.writes, ...both.writes]).toEqual([])
  })
})
