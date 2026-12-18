import { afterEach, expect, it, vi } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../../../cli/arguments/args'
import { BOT_ITEM_HANDLERS } from '../../../../cli/bots/bot-items'
import type { HandlerContext } from '../../../../cli/dispatch/dispatch'
import { BOT_ITEM_COMMAND_SPECS as specs } from '../../../../cli/specs/bot-items'
import { BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import {
  BOT_ITEM_DELIVERY_ACCEPT,
  BOT_ITEM_DELIVERY_REQUEST_CHANGES
} from '../../../../shared/bots/bot-item-delivery'
import { callBotItemsOp } from '../../../bots/bot-items-ops'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as WriteSupport from './bots-items-write-support'
import type * as CloseActsFor from './bots-items-close-acts-for'

// `bot item deliver` from the CLI through the RPC method to the store, and the bot's own `done` and
// `set --status done` refused on the way: the owner's acceptance gate as a bot meets it.

const bot = { kind: 'bot', botId: 'builder', chatId: 'home' } as const
const OWNER = { kind: 'owner' } as const

vi.mock('./bots-items-write-support', async (actual) => ({
  ...(await actual<typeof WriteSupport>()),
  writerOf: () => ({
    bot: { id: bot.botId },
    actor: bot,
    sessionId: bot.chatId,
    source: { kind: 'home', title: 'Home Chat' }
  }),
  writeResult: async (_context: unknown, outcome: unknown) => outcome
}))

vi.mock('./bots-items-close-acts-for', async (actual) => ({
  ...(await actual<typeof CloseActsFor>()),
  closingChatActsFor: async () => [{ kind: 'owner' }]
}))

afterEach(() => vi.restoreAllMocks())

function harness() {
  const store = BotItemsStore.open(':memory:')
  const add = (title: string, links: { kind: 'dispatch'; ref: string }[], selfClosing = false) =>
    store.add(
      {
        ownerBotId: bot.botId,
        chatId: bot.chatId,
        source: { kind: 'home', title: 'Home Chat' },
        title,
        status: 'working',
        links,
        ...(selfClosing ? { selfClosing } : {})
      },
      bot
    ).uid
  // The worker boundary: arguments and results cross it as plain data.
  const remote = {
    byNumber: async (n: number) => store.byNumber(n),
    get: async (uid: string) => store.get(uid),
    links: async (uid: string) => store.links(uid),
    closeFacts: async (uid: string) => store.closeFacts(uid),
    set: async (...args: Parameters<BotItemsStore['set']>) =>
      callBotItemsOp(store, 'set', structuredClone(args)),
    close: async (...args: Parameters<BotItemsStore['close']>) =>
      callBotItemsOp(store, 'close', structuredClone(args))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these runtime fields.
  const context = {
    runtime: {
      botItems: {
        store: () => remote,
        join: { readCloseGuardLinkViews: async () => [] },
        refreshPrState: async () => null
      }
    }
  } as unknown as Parameters<(typeof BOT_ITEMS_WRITE_METHODS)[number]['handler']>[1]
  const methods = new Map<string, (typeof BOT_ITEMS_WRITE_METHODS)[number]>(
    BOT_ITEMS_WRITE_METHODS.map((method) => [method.name, method])
  )
  const host: { capabilities: string[] } = {
    capabilities: [BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY]
  }
  const calls: string[] = []
  // What the runtime client does: a write with host needs first asks the host what it takes.
  const call = async (
    name: string,
    input: unknown,
    options?: { requestSelection?: { paramsForStatus: (status: unknown) => unknown } }
  ) => {
    calls.push(name)
    const method = methods.get(name)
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
  const run = (...rawArgs: string[]) => {
    const args = normalizeCommandPositionals(
      specs,
      parseArgs(
        rawArgs,
        specs.map((s) => s.path),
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
    return BOT_ITEM_HANDLERS[`bot item ${rawArgs[2]}`]!(cli)
  }
  vi.spyOn(console, 'log').mockImplementation(() => undefined)
  return { store, add, run, calls, host }
}

it('delivers for acceptance from the CLI, and refuses the bot’s own Done until the owner accepts', async () => {
  const { store, add, run, calls, host } = harness()
  try {
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    const refused = { code: 'owner_acceptance_required' }
    await expect(run('bot', 'item', 'done', '1')).rejects.toMatchObject(refused)
    await expect(
      run('bot', 'item', 'done', '1', '--force', '--reason', 'The worker finished')
    ).rejects.toMatchObject({
      ...refused,
      message: expect.stringMatching(/--force does not apply/)
    })
    await expect(run('bot', 'item', 'set', '1', '--status', 'done')).rejects.toMatchObject(refused)
    expect(store.getStatus(uid)).toBe('working')

    await run(
      'bot',
      'item',
      'deliver',
      '1',
      '--summary',
      'Fixed the flaky test; see the diff.',
      '--ask',
      'Good to merge?'
    )
    expect(calls.at(-1)).toBe('bots.items.deliver')
    expect(store.getStatus(uid)).toBe('needs_you')
    const askId = store.get(uid)!.questionEvent!
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: {
        intent: 'verify',
        delivery: true,
        context: 'Fixed the flaky test; see the diff.',
        questions: [
          {
            prompt: 'Good to merge?',
            options: [
              { label: BOT_ITEM_DELIVERY_ACCEPT, effect: 'accept' },
              { label: BOT_ITEM_DELIVERY_REQUEST_CHANGES, effect: 'request_changes' }
            ]
          }
        ]
      }
    })
    // Over its waiting delivery, the bot's Done is refused too.
    await expect(run('bot', 'item', 'done', '1')).rejects.toMatchObject({
      ...refused,
      message: expect.stringMatching(/waits on your owner's answer/)
    })

    // A host from before deliveries refuses the verb before anything is written.
    host.capabilities = []
    await expect(run('bot', 'item', 'deliver', '1', '--summary', 'Again')).rejects.toMatchObject({
      code: 'incompatible_runtime',
      message: expect.stringMatching(/does not take item deliveries yet/)
    })
    host.capabilities = [BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY]
    expect(store.get(uid)!.questionEvent).toBe(askId)

    // The owner's Accept closes it as theirs.
    store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], Date.now(), undefined, askId)
    expect(store.getStatus(uid)).toBe('done')
    expect(store.events(uid, 0, 50).findLast((e) => e.kind === 'status')).toMatchObject({
      actor: OWNER,
      data: { from: 'needs_you', to: 'done', cause: 'accept', delivery: `e${askId}` }
    })
  } finally {
    store.dispose()
  }
})

it('lets the bot close a lookup it declared self-closing, from add or from set', async () => {
  const { store, add, run } = harness()
  try {
    const lookup = add('Which port does staging use?', [], true)
    await run('bot', 'item', 'done', '1', '--note', 'Answered: 8080')
    expect(store.getStatus(lookup)).toBe('done')

    const later = add('What does the flag do?', [])
    await expect(run('bot', 'item', 'done', '2')).rejects.toMatchObject({
      code: 'owner_acceptance_required',
      message: expect.stringMatching(/bot item set 2 --self-closing/)
    })
    await run('bot', 'item', 'set', '2', '--self-closing')
    expect(store.events(later, 0, 20).at(-1)).toMatchObject({
      kind: 'edited',
      data: { fields: { selfClosing: { from: false, to: true } } }
    })
    await run('bot', 'item', 'done', '2')
    expect(store.getStatus(later)).toBe('done')

    // Once a worker is on it, the declaration is refused.
    add('Real work', [{ kind: 'dispatch', ref: 'ctx_2' }])
    await expect(run('bot', 'item', 'set', '3', '--self-closing')).rejects.toMatchObject({
      code: 'invalid_argument'
    })
  } finally {
    store.dispose()
  }
})
