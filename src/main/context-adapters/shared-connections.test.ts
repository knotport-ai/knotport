import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../shared/bots/chief-of-staff-policy'
import type { Bot } from '../../shared/bot-types'
import { botTakesMcpServer } from '../../shared/bots/bot-mcp-servers'
import { accountUsage } from '../connections/account-usage'
import { appleGrantTable } from '../apple-events/apple-grant-table'
import type { RpcContext } from '../runtime/rpc/core'
import { CONTEXT_ADAPTER_METHODS } from '../runtime/rpc/methods/context-adapters'
import { recordBotGrantEdit, withGrantFields, type GrantBot } from './connector-grants'
import {
  ensureGrantDefaults,
  forgetBotGrants,
  grantsOfBot,
  installConnectorGrantBots,
  shareAppleWithEveryBot
} from './connector-policy-store'
import {
  _setContextAdapterRuntimeForTests,
  createContextAdapterRuntime,
  type ContextAdapterRuntime
} from './context-adapter-runtime'

const GOOGLE = ['gmail', 'google_calendar', 'google_drive'] as const

let context: ContextAdapterRuntime
let bots: GrantBot[]
const notifyBotsChanged = vi.fn()

/** The host as it was before `added`, which each arrive as bots made since. */
function host(before: GrantBot[], added: GrantBot[] = []): void {
  bots = before
  ensureGrantDefaults()
  before.forEach((bot) => grantsOfBot(bot))
  bots = [...before, ...added]
}

const grants = () => context.indexDb.grants
const modeOf = (botId: string, connectorId: string) =>
  grantsOfBot(botId).find(botId, connectorId)?.mode
const recordOf = (botId: string): GrantBot => {
  const bot = bots.find(({ id }) => id === botId)
  if (!bot) {
    throw new Error(`No bot ${botId}`)
  }
  return withGrantFields(grantsOfBot(botId), bot)
}

/** What Settings › Connections shows beside a bot, from the answer the page reads. */
const shownInSettings = (botId: string, connectorId: string) =>
  accountUsage({
    accounts: [{ connectorId, accountId: 'owner@example.com' }],
    bots: bots.map(({ id }) => ({ id, name: id })),
    grantsOfBot,
    clients: [],
    grants: grants()
  })[0]?.principals.find(({ id }) => id === botId)?.mode

async function setPermission(
  params: { botId: string; connectorId: string; mode: string },
  caller: RpcContext['caller'] = { kind: 'desktop' }
): Promise<unknown> {
  const method = CONTEXT_ADAPTER_METHODS.find(
    ({ name }) => name === 'contextAdapters.setBotPermission'
  )
  const runtime = { bots: { list: () => bots }, notifyBotsChanged }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only the bots and the notice.
  return method?.handler(params as never, { runtime, caller } as unknown as RpcContext)
}

beforeEach(() => {
  context = createContextAdapterRuntime({ dbPath: ':memory:' })
  _setContextAdapterRuntimeForTests(context)
  bots = []
  installConnectorGrantBots({
    find: (id) => bots.find((bot) => bot.id === id),
    list: () => bots,
    refresh: () => {}
  })
})
afterEach(() => {
  _setContextAdapterRuntimeForTests(null)
  notifyBotsChanged.mockClear()
})

describe('what the owner connects reaches every bot', () => {
  it('gives each new bot every shared service at its asking default', () => {
    host([], [{ id: 'a' }, { id: 'b' }])
    for (const botId of ['a', 'b']) {
      for (const connectorId of [...GOOGLE, 'github', 'linear', 'timneh']) {
        expect(modeOf(botId, connectorId)).toBe('ask_on_write')
        expect(shownInSettings(botId, connectorId)).toBe('ask_on_write')
      }
      expect(recordOf(botId)).toMatchObject({ google: true, hostMcpServers: true })
      expect(botTakesMcpServer(recordOf(botId), 'added-later')).toBe(true)
    }
  })

  it('leaves what an owner already chose as it was, Off included', () => {
    host([{ id: 'a', google: true, googleAccounts: ['owner@example.com'] }])
    host([
      { id: 'a', google: true, googleAccounts: ['owner@example.com'] },
      { id: 'b', google: false, hostMcpServers: false }
    ])
    expect(modeOf('a', 'gmail')).toBe('auto_write')
    expect(recordOf('a').googleAccounts).toEqual(['owner@example.com'])
    expect(GOOGLE.map((connectorId) => modeOf('b', connectorId))).toEqual(['off', 'off', 'off'])
    expect(botTakesMcpServer(recordOf('b'), 'docs')).toBe(false)
  })

  it('turns one off for one bot in both views, and never back on by itself', async () => {
    host([], [{ id: 'a' }, { id: 'b' }])
    await setPermission({ botId: 'b', connectorId: 'gmail', mode: 'off' })
    expect(notifyBotsChanged).toHaveBeenCalledExactlyOnceWith({
      botIds: ['b'],
      kinds: ['settings']
    })
    for (const read of [modeOf, shownInSettings]) {
      expect(read('b', 'gmail')).toBe('off')
      expect(read('b', 'google_calendar')).toBe('ask_on_write')
      expect(read('a', 'gmail')).toBe('ask_on_write')
    }
    // The next start reads the same table.
    _setContextAdapterRuntimeForTests(context)
    expect(modeOf('b', 'gmail')).toBe('off')
  })

  it('starts a deleted bot’s id over', async () => {
    host([], [{ id: 'a' }])
    await setPermission({ botId: 'a', connectorId: 'gmail', mode: 'off' })
    forgetBotGrants('a')
    expect(modeOf('a', 'gmail')).toBe('ask_on_write')
  })

  it.each([
    ['members', { members: [{ id: 'U1', name: 'Sam' }] }],
    ['a teammate it is shared with', { shares: [{ id: 's1' }] }]
  ])(
    'holds the owner’s own data back from a bot with %s until the owner turns it on',
    (_who, more) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the grants only ask whether there are any.
      const asked = { id: 'asked', ...more } as unknown as Bot
      host([], [asked, { id: 'mine' }])
      expect(GOOGLE.map((connectorId) => modeOf('asked', connectorId))).toEqual([
        'off',
        'off',
        'off'
      ])
      expect(botTakesMcpServer(recordOf('asked'), 'docs')).toBe(false)
      expect(modeOf('mine', 'gmail')).toBe('ask_on_write')

      recordBotGrantEdit(grants(), asked, { ...asked, google: true })
      expect(GOOGLE.map((connectorId) => modeOf('asked', connectorId))).toEqual([
        'ask_on_write',
        'ask_on_write',
        'ask_on_write'
      ])
    }
  )

  it('only lets a Superagent read, and gives it no MCP server by itself', () => {
    host([], [{ id: 'super', chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG }])
    expect(modeOf('super', 'timneh')).toBe('read')
    expect(modeOf('super', 'gmail')).toBe('read')
    expect(recordOf('super').google).not.toBe(true)
    expect(botTakesMcpServer(recordOf('super'), 'docs')).toBe(false)
  })
})

describe('this Mac’s data', () => {
  const connect = (botId: string) =>
    appleGrantTable(grants, shareAppleWithEveryBot).grant(botId, 'apple-calendar')

  it('reaches no bot until the Mac was asked, then every bot but those turned off', async () => {
    host([], [{ id: 'a' }, { id: 'b' }])
    expect(modeOf('b', 'apple-calendar')).toBeUndefined()
    const turnOn = { botId: 'b', connectorId: 'apple-calendar', mode: 'ask_on_write' }
    await expect(setPermission(turnOn)).rejects.toThrow('Connect Apple sources')

    connect('a')
    expect(modeOf('b', 'apple-calendar')).toBe('ask_on_write')
    bots = [...bots, { id: 'c' }]
    expect(modeOf('c', 'apple-calendar')).toBe('ask_on_write')

    await setPermission({ ...turnOn, mode: 'off' })
    connect('a')
    expect(modeOf('b', 'apple-calendar')).toBe('off')
    await setPermission(turnOn)
    expect(modeOf('b', 'apple-calendar')).toBe('ask_on_write')
  })

  it('is turned on from the window alone, and never to change things without asking', async () => {
    host([], [{ id: 'a' }, { id: 'b' }])
    connect('a')
    await setPermission({ botId: 'b', connectorId: 'apple-calendar', mode: 'off' })
    const turnOn = { botId: 'b', connectorId: 'apple-calendar', mode: 'ask_on_write' }
    await expect(setPermission(turnOn, { kind: 'local-cli' })).rejects.toThrow()
    await expect(setPermission({ ...turnOn, mode: 'auto_write' })).rejects.toThrow(
      'Connect Apple sources'
    )
    expect(modeOf('b', 'apple-calendar')).toBe('off')
  })
})
