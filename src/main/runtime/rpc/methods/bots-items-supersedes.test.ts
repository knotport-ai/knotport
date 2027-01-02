import { afterEach, expect, it, vi } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../../../cli/arguments/args'
import { BOT_ITEM_HANDLERS } from '../../../../cli/bots/bot-items'
import type { HandlerContext } from '../../../../cli/dispatch/dispatch'
import { BOT_ITEM_COMMAND_SPECS as specs } from '../../../../cli/specs/bot-items'
import {
  BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY,
  BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY
} from '../../../../shared/bot-runtime-capabilities'
import type { BotItemLinkView } from '../../../../shared/bots/bot-items'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as Caller from './bots-items-caller'
import type * as WriteSupport from './bots-items-write-support'

// `--supersedes` from the CLI through the RPC methods to the store, with the host's real write result: the
// replaced items' changes are announced, nothing is mailed, and an add names the chat's open items.

const bot = { kind: 'bot', botId: 'builder', chatId: 'home' } as const
const other = { kind: 'bot', botId: 'reviewer', chatId: 'review' } as const

const writer = {
  bot: { id: bot.botId, name: 'Builder', notifications: { needsPermission: false } },
  actor: bot,
  sessionId: bot.chatId,
  source: { kind: 'home', title: 'Home Chat' },
  actsForAccounts: null
}

vi.mock('./bots-items-write-support', async (actual) => ({
  ...(await actual<typeof WriteSupport>()),
  writerOf: () => writer
}))

vi.mock('./bots-items-caller', async (actual) => ({
  ...(await actual<typeof Caller>()),
  writerOf: () => writer
}))

const stores: BotItemsStore[] = []
afterEach(() => {
  vi.restoreAllMocks()
  stores.splice(0).forEach((store) => store.dispose())
})

function harness() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const add = (title: string, actor: typeof bot | typeof other = bot) =>
    store.add(
      {
        ownerBotId: actor.botId,
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        title,
        status: 'working',
        links: []
      },
      actor
    ).uid
  const linked: { views: BotItemLinkView[] } = { views: [] }
  const announced: string[] = []
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these runtime fields.
  const context = {
    runtime: {
      bots: { list: () => [writer.bot, { id: other.botId, name: 'Reviewer' }] },
      botItems: {
        store: () => store,
        numbers: { saw: () => undefined },
        join: { readCloseGuardLinkViews: async () => linked.views },
        refreshPrState: async () => null,
        deliveriesClose: () => true,
        changed: (items: BotItemRecord[]) => announced.push(...items.map(({ uid }) => uid)),
        views: async (items: BotItemRecord[]) => items.map((item) => ({ ...item, links: [] })),
        sendOwedMail: async () => undefined
      }
    }
  } as unknown as Parameters<(typeof BOT_ITEMS_WRITE_METHODS)[number]['handler']>[1]
  const host = {
    capabilities: [
      BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
      BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY,
      BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY
    ]
  }
  const call = async (
    name: string,
    input: unknown,
    options?: { requestSelection?: { paramsForStatus: (status: unknown) => unknown } }
  ) => {
    const method = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === name)
    if (!method) {
      throw new Error(`unexpected method ${name}`)
    }
    const request = options?.requestSelection
      ? options.requestSelection.paramsForStatus({ capabilities: host.capabilities })
      : input
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each method parses its own params.
    const params = method.params.parse(request) as never
    return { ok: true, result: await method.handler(params, context) }
  }
  const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  const run = async (...rawArgs: string[]) => {
    const args = normalizeCommandPositionals(
      specs,
      parseArgs(
        rawArgs,
        specs.map((spec) => spec.path),
        specs
      )
    )
    validateCommandAndFlags(specs, args)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: in-process transport with parsed arguments.
    const cli = {
      rawArgs,
      flags: args.flags,
      cwd: process.cwd(),
      json: true,
      client: { call }
    } as unknown as HandlerContext
    await BOT_ITEM_HANDLERS[`bot item ${rawArgs[2]}`]!(cli)
    return JSON.parse(String(printed.mock.calls.at(-1)?.[0])).result
  }
  return { store, add, run, host, linked, announced }
}

it('adds an item that replaces two, and announces all three', async () => {
  const { store, add, run, announced } = harness()
  const first = add('Draft A')
  const second = add('Draft B')
  const written = await run(
    'bot',
    'item',
    'add',
    '--title',
    'One draft',
    '--supersedes',
    '1',
    '--supersedes',
    '#2'
  )
  expect(written).toMatchObject({ item: { number: 3 }, superseded: [1, 2] })
  expect(written).not.toHaveProperty('advice')
  expect([store.getStatus(first), store.getStatus(second)]).toEqual(['canceled', 'canceled'])
  expect(announced).toEqual([written.item.uid, first, second])
  expect(store.owedMail(0).mails).toEqual([])
})

it('delivers a result that replaces another item', async () => {
  const { store, add, run } = harness()
  const old = add('First try')
  const current = add('Second try')
  const written = await run(
    'bot',
    'item',
    'deliver',
    '2',
    '--summary',
    'Works now.',
    '--maturity',
    'none',
    '--supersedes',
    '1'
  )
  expect(written).toMatchObject({ superseded: [1], delivery: { rev: 1 } })
  expect(store.getStatus(current)).toBe('done')
  expect(store.getStatus(old)).toBe('canceled')
})

it('refuses another bot’s item, itself and --for before anything is written', async () => {
  const { store, add, run } = harness()
  const mine = add('Mine')
  add('Theirs', other)
  const addNew = ['bot', 'item', 'add', '--title', 'New', '--supersedes']
  await expect(run(...addNew, '2')).rejects.toMatchObject({ code: 'not_owner' })
  await expect(run(...addNew, '1', '--for', 'Reviewer')).rejects.toMatchObject({
    code: 'invalid_argument',
    message: expect.stringMatching(/doesn't go with --for/)
  })
  await expect(
    run('bot', 'item', 'deliver', '1', '--summary', 'Done.', '--supersedes', '1')
  ).rejects.toMatchObject({ code: 'invalid_argument' })
  expect(store.getStatus(mine)).toBe('working')
  expect(store.byNumber(3)).toBeNull()
})

it('says what the replaced item still has open, and closes it anyway', async () => {
  const { store, add, run, linked } = harness()
  const old = add('Old')
  store.link(old, [{ kind: 'pr', ref: 'fixture-labs/workbench#12' }], bot)
  linked.views = [
    {
      kind: 'pr',
      ref: 'fixture-labs/workbench#12',
      pr: {
        shown: true,
        ref: 'fixture-labs/workbench#12',
        number: 12,
        url: 'https://example.com/fixture-labs/workbench/pull/12',
        state: 'open',
        checks: null,
        review: null,
        checkedAt: null
      }
    }
  ]
  const written = await run('bot', 'item', 'add', '--title', 'New', '--supersedes', '1')
  expect(written.advice).toMatchObject({
    codes: ['superseded_open_work'],
    tip: expect.stringMatching(/Item 1 closed as superseded.*#12/s)
  })
  expect(store.getStatus(old)).toBe('canceled')
})

it('names the chat’s waiting items to an add, which still adds', async () => {
  const { store, add, run } = harness()
  const waiting = add('Choose a layout')
  store.set(
    waiting,
    {
      status: 'needs_you',
      intent: 'decision',
      ask: { questions: [{ prompt: 'Which one?', options: [] }] }
    },
    bot
  )
  const written = await run('bot', 'item', 'add', '--title', 'Choose a layout again')
  expect(written).toMatchObject({
    item: { number: 2 },
    advice: {
      codes: ['open_siblings'],
      siblings: [{ number: 1, title: 'Choose a layout' }],
      tip: expect.stringMatching(/#1 Choose a layout[\s\S]*--supersedes <n>/)
    }
  })
  expect(store.getStatus(waiting)).toBe('needs_you')
})

it('refuses --supersedes on an older host, and needs-you without --intent, before writing', async () => {
  const { store, add, run, host } = harness()
  const uid = add('Work')
  const needsYou = ['bot', 'item', 'set', '1', '--status', 'needs-you', '--ask', 'Ship it?']
  await expect(run(...needsYou)).rejects.toMatchObject({
    code: 'invalid_argument',
    message: expect.stringMatching(/needs --intent/)
  })
  host.capabilities = [BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY]
  await expect(
    run('bot', 'item', 'add', '--title', 'New', '--supersedes', '1')
  ).rejects.toMatchObject({ code: 'incompatible_runtime' })
  expect(store.getStatus(uid)).toBe('working')
  await run(...needsYou, '--intent', 'decision')
  expect(store.getStatus(uid)).toBe('needs_you')
})
