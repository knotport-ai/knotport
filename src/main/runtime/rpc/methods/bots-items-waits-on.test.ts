// `bot item set --status waiting --waits-on`: the kind the bot names is stored with the wait and is its
// Waiting group, and the note's words decide nothing on the way.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../../../cli/arguments/args'
import { BOT_ITEM_HANDLERS } from '../../../../cli/bots/bot-items'
import type { HandlerContext } from '../../../../cli/dispatch/dispatch'
import { BOT_ITEM_COMMAND_SPECS as specs } from '../../../../cli/specs/bot-items'
import { botItemWaitOf } from '../../../../shared/bots/bot-item-wait-reason'
import { botItemViewsFromRows } from '../../../bots/bot-item-views'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { callBotItemsOp } from '../../../bots/bot-items-ops'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as WriteSupport from './bots-items-write-support'

const bot = { kind: 'bot', botId: 'author', chatId: 'synthetic' } as const

// Only the caller identity and the post-write notifications are replaced.
vi.mock('./bots-items-write-support', async (actual) => ({
  ...(await actual<typeof WriteSupport>()),
  writerOf: () => ({ actor: bot, source: { kind: 'home' }, bot: { name: 'Author' } }),
  writeResult: async (_context: unknown, outcome: { uid: string }) => ({
    ...outcome,
    item: (await viewOf(outcome.uid))!
  })
}))

let store: BotItemsStore
let uid: string

const viewOf = async (item: string) => {
  const rows = store.viewRows([item])
  const deps = {
    join: {
      readLinkedWorkers: async () => new Map(),
      linkView: () => {
        throw new Error('no links here')
      }
    },
    bots: () => [],
    owningChat: () => ({ id: bot.chatId, kind: 'home' as const, title: null })
  }
  return (await botItemViewsFromRows(deps, rows.items, rows, false))[0]
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  store = BotItemsStore.open(':memory:')
  uid = store.add(
    {
      ownerBotId: bot.botId,
      chatId: bot.chatId,
      title: 'Synthetic',
      source: { kind: 'home', title: null },
      status: 'working',
      links: []
    },
    bot
  ).uid
})

afterEach(() => {
  store.dispose()
  vi.restoreAllMocks()
})

async function set(...flags: string[]): Promise<void> {
  const method = BOT_ITEMS_WRITE_METHODS.find((m) => m.name === 'bots.items.set')!
  const remote = {
    byNumber: async (n: number) => store.byNumber(n),
    set: async (...args: Parameters<BotItemsStore['set']>) =>
      callBotItemsOp(store, 'set', structuredClone(args))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The handler only uses the test store.
  const context = { runtime: { botItems: { store: () => remote } } } as unknown as Parameters<
    typeof method.handler
  >[1]
  const rawArgs = ['bot', 'item', 'set', '1', ...flags]
  const paths = specs.map((spec) => spec.path)
  const args = normalizeCommandPositionals(specs, parseArgs(rawArgs, paths, specs))
  validateCommandAndFlags(specs, args)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: In-process transport with parsed arguments.
  const cli = {
    rawArgs,
    flags: args.flags,
    cwd: process.cwd(),
    json: true,
    client: {
      call: async (_name: string, input: unknown) => ({
        ok: true,
        result: await method.handler(method.params.parse(input), context)
      })
    }
  } as unknown as HandlerContext
  await BOT_ITEM_HANDLERS['bot item set']!(cli)
}

it.each([
  ['person', 'person', 'Alice is looking at it'],
  ['event', 'event', 'Waiting for CI; owner approval not needed'],
  ['event', 'event', 'your review of the report was very helpful; waiting on CI'],
  ['dependency', 'dependency', 'the importer rewrite lands first'],
  ['time', 'scheduled', 'after the 3pm sync']
] as const)('keeps --waits-on %s as the %s group: %s', async (kind, group, note) => {
  await set('--status', 'waiting', '--waits-on', kind, '--note', note)
  const item = (await viewOf(uid))!
  expect(item).toMatchObject({ status: 'waiting', wait: { text: note, waitsOn: kind } })
  expect(botItemWaitOf(item).group).toBe(group)
})

it.each([
  ['the owner', ['--waits-on', 'owner'], /^--waits-on takes person .*--status needs-you/],
  ['an unknown kind', ['--waits-on', 'ci'], /^--waits-on takes person .*--status needs-you/],
  ['no kind', [], /^--status waiting needs --waits-on\. .*--status needs-you/]
])('refuses %s, pointing to Needs you, and leaves the item as it was', async (_, kind, words) => {
  await expect(
    set('--status', 'waiting', ...kind, '--note', 'sign-off on the plan')
  ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringMatching(words) })
  expect(store.getStatus(uid)).toBe('working')
})

it('takes a kind for a wait that had none as a change, and the same wait again as none', async () => {
  store.set(uid, { status: 'waiting', note: 'CI on #9' }, bot)
  expect(botItemWaitOf((await viewOf(uid))!).group).toBe('other')
  await set('--status', 'waiting', '--waits-on', 'event', '--note', 'CI on #9')
  expect(botItemWaitOf((await viewOf(uid))!).group).toBe('event')
  const { version } = store.get(uid)!
  await set('--status', 'waiting', '--waits-on', 'event', '--note', 'CI on #9')
  expect(store.get(uid)!.version).toBe(version)
})
