import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../main/bots/bot.test-fixture'
import type { Bot } from '../../shared/bot-types'
import { REPEATED_FLAG_SEPARATOR } from '../arguments/args'
import { BOT_FALLBACK_HANDLERS, parseBotFallbackFlag } from './bot-fallbacks'

const BOT = makeTestBot({
  id: 'bot_research',
  name: 'Research',
  agent: 'claude',
  launch: { model: 'claude-opus', options: { effort: 'high' } }
})

/** Runs a `bot fallbacks` command against a host holding `bot`; what it sent and printed. */
async function run(
  command: 'bot fallbacks' | 'bot fallbacks set',
  flags: [string, string | boolean][],
  bot: Bot = BOT
) {
  const sent: { method: string; params: unknown }[] = []
  const call = async (
    method: string,
    params: { updates?: { fallbacks?: Bot['fallbacks'] | null } } | undefined
  ) => {
    sent.push({ method, params })
    if (method === 'bots.list') {
      return { result: { bots: [bot], webhooks: false, threadReplies: false } }
    }
    return { result: { bot: { ...bot, fallbacks: params?.updates?.fallbacks ?? undefined } } }
  }
  const printed: string[] = []
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    printed.push(String(line))
  })
  const failure = await BOT_FALLBACK_HANDLERS[command]({
    flags: new Map<string, string | boolean>([['bot', 'research'], ...flags]),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fallbacks commands use only client.call.
    client: { call } as never,
    cwd: '/',
    json: false,
    rawArgs: []
  }).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error.message : String(error))
  )
  return { sent: sent.filter((entry) => entry.method !== 'bots.list'), printed, failure }
}

beforeEach(() => {
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseBotFallbackFlag', () => {
  it('reads an agent with its own model and effort, as --agent, --model and --effort are read', () => {
    expect(parseBotFallbackFlag('codex,model=gpt-6.3,effort=high')).toEqual({
      agent: 'codex',
      launch: { model: 'gpt-6.3', options: { effort: 'high' } }
    })
    expect(parseBotFallbackFlag('gemini')).toEqual({ agent: 'gemini' })
  })

  it('refuses unknown keys, repeats, empty values and a missing agent', () => {
    expect(() => parseBotFallbackFlag('codex,sandbox=off')).toThrow(/<agent>\[,model=<id>\]/)
    expect(() => parseBotFallbackFlag('codex,model=a,model=b')).toThrow(/"model=b"/)
    expect(() => parseBotFallbackFlag('codex,effort=')).toThrow(/"effort="/)
    expect(() => parseBotFallbackFlag(',model=gpt')).toThrow()
  })
})

describe('knotport bot fallbacks', () => {
  it('shows the primary, then each fallback in order', async () => {
    const { printed, failure } = await run('bot fallbacks', [], {
      ...BOT,
      fallbacks: [
        { agent: 'codex', launch: { model: 'gpt-6.3', options: { effort: 'high' } } },
        { agent: 'gemini' }
      ]
    })
    expect(failure).toBeNull()
    expect(printed.join('\n')).toBe(
      [
        'Primary: claude · claude-opus · effort high',
        '#1 codex · gpt-6.3 · effort high',
        '#2 gemini'
      ].join('\n')
    )
  })

  it('replaces the list in the order given, or clears it, and never both at once', async () => {
    const set = await run('bot fallbacks set', [
      ['fallback', ['codex,model=gpt-6.3,effort=high', 'gemini'].join(REPEATED_FLAG_SEPARATOR)]
    ])
    expect(set.failure).toBeNull()
    expect(set.sent).toEqual([
      {
        method: 'bots.update',
        params: {
          botId: BOT.id,
          updates: {
            fallbacks: [
              { agent: 'codex', launch: { model: 'gpt-6.3', options: { effort: 'high' } } },
              { agent: 'gemini' }
            ]
          }
        }
      }
    ])

    const cleared = await run('bot fallbacks set', [['clear', true]])
    expect(cleared.sent).toEqual([
      { method: 'bots.update', params: { botId: BOT.id, updates: { fallbacks: null } } }
    ])

    const both = await run('bot fallbacks set', [
      ['clear', true],
      ['fallback', 'codex']
    ])
    expect(both.failure).toMatch(/not both/)
    expect(both.sent).toEqual([])
    const neither = await run('bot fallbacks set', [])
    expect(neither.failure).toMatch(/--fallback in order, or --clear/)
  })
})
