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
  BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY,
  BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY
} from '../../../../shared/bot-runtime-capabilities'
import {
  BOT_ITEM_DELIVERY_ACCEPT,
  BOT_ITEM_DELIVERY_PUSH,
  BOT_ITEM_DELIVERY_REQUEST_CHANGES,
  BOT_ITEM_LOCAL_ONLY_QUESTION
} from '../../../../shared/bots/bot-item-delivery'
import type { BotDeliveries } from '../../../../shared/bots/bot-delivery-policy'
import { BOTS_ITEM_SET_VERSION_RUNTIME_CAPABILITY } from '../../../../shared/bots/bot-item-version-capability'
import type { BotItemLinkView } from '../../../../shared/bots/bot-items'
import lifecycleCases from '../../../../shared/i18n/locales/bot-item-lifecycle-cases-zh.json'
import { callBotItemsOp } from '../../../bots/bot-items-ops'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as WriteSupport from './bots-items-write-support'
import type * as CloseActsFor from './bots-items-close-acts-for'

// `bot item deliver` from the CLI through the RPC method to the store, and the bot's own `done` and
// `set --status done` refused on the way: the owner's acceptance gate as a bot meets it.

const zh = lifecycleCases.botItemLifecycleCases
const bot = { kind: 'bot', botId: 'builder', chatId: 'home' } as const
const OWNER = { kind: 'owner' } as const
/** The host's clock, pinned: every write in these tests happens at this moment. */
const NOW = 1_800_000_000_000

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

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function harness(policy: { deliveries: BotDeliveries } = { deliveries: 'ask' }) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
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
    prRepos: async (botId: string) => callBotItemsOp(store, 'prRepos', [botId]),
    closeFacts: async (uid: string) => store.closeFacts(uid),
    deliverQuietly: async (...args: Parameters<BotItemsStore['deliverQuietly']>) =>
      callBotItemsOp(store, 'deliverQuietly', structuredClone(args)),
    set: async (...args: Parameters<BotItemsStore['set']>) =>
      callBotItemsOp(store, 'set', structuredClone(args)),
    close: async (...args: Parameters<BotItemsStore['close']>) =>
      callBotItemsOp(store, 'close', structuredClone(args)),
    link: async (...args: Parameters<BotItemsStore['link']>) =>
      callBotItemsOp(store, 'link', structuredClone(args)),
    prWatchArm: async (...args: Parameters<BotItemsStore['prWatchArm']>) =>
      callBotItemsOp(store, 'prWatchArm', structuredClone(args))
  }
  // The item's links as the close guard's light read shows them, PR states included.
  const linked: { views: BotItemLinkView[] } = { views: [] }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handlers read only these runtime fields.
  const context = {
    runtime: {
      botItems: {
        store: () => remote,
        join: { readCloseGuardLinkViews: async () => linked.views },
        refreshPrState: async () => null,
        deliveriesClose: () => policy.deliveries === 'close'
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
  const printed = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  /** What the last --json command printed. */
  const output = (): Record<string, unknown> => JSON.parse(String(printed.mock.calls.at(-1)?.[0]))
  return { store, add, run, calls, host, linked, output, policy }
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
    store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], NOW, undefined, askId)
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

const LEDGER_HOST = [
  BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  BOTS_ITEM_ACCEPTANCE_LEDGER_RUNTIME_CAPABILITY
]

const PR_12 = 'fixture-labs/workbench#12'

function pullRequest(state: 'open' | 'merged'): BotItemLinkView {
  const ref = PR_12
  return {
    kind: 'pr',
    ref,
    pr: {
      shown: true,
      ref,
      number: 12,
      url: 'https://example.com/fixture-labs/workbench/pull/12',
      state,
      checks: null,
      review: null,
      checkedAt: null
    }
  }
}

it('numbers each delivery and records how far its work got: stated, else read from linked PRs', async () => {
  const { store, add, run, host, linked, output } = harness()
  try {
    host.capabilities = LEDGER_HOST
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    await run(
      'bot',
      'item',
      'deliver',
      '1',
      '--summary',
      'Fixed on a local branch.',
      '--maturity',
      'Local-Only',
      '--branch',
      'fix/flaky',
      '--commit',
      'abc1234'
    )
    const v1 = store.get(uid)!.questionEvent!
    expect(output()).toMatchObject({
      result: {
        delivery: {
          deliveryId: `e${v1}`,
          rev: 1,
          maturity: 'local-only',
          branch: 'fix/flaky',
          commit: 'abc1234'
        }
      }
    })
    expect(output().result).not.toHaveProperty('advice')
    store.ownerComment(uid, BOT_ITEM_DELIVERY_REQUEST_CHANGES, OWNER, [], NOW, undefined, v1)

    // Unstated, with a worker on the item and no PR to read: delivered, with advice to say how far it got.
    await run('bot', 'item', 'deliver', '1', '--summary', 'Retry count is 3 now.')
    expect(output()).toMatchObject({
      result: { delivery: { rev: 2 }, advice: { codes: ['no_maturity'] } }
    })
    expect(output()).not.toHaveProperty('result.delivery.maturity')

    // A linked open PR says it for the bot; a merged one says merged.
    store.link(uid, [{ kind: 'pr', ref: PR_12 }], bot)
    linked.views = [pullRequest('open')]
    await run('bot', 'item', 'deliver', '1', '--summary', 'Opened the PR.')
    expect(output()).toMatchObject({ result: { delivery: { rev: 3, maturity: 'pr-open' } } })
    expect(output().result).not.toHaveProperty('advice')
    linked.views = [pullRequest('merged')]
    await run('bot', 'item', 'deliver', '1', '--summary', 'Merged.')
    expect(output()).toMatchObject({ result: { delivery: { rev: 4, maturity: 'merged' } } })
    // What the bot states wins over what the PRs say.
    await run('bot', 'item', 'deliver', '1', '--summary', 'Docs only.', '--maturity', 'none')
    expect(output()).toMatchObject({ result: { delivery: { rev: 5, maturity: 'none' } } })
    expect(store.closeFacts(uid).revisions.map(({ rev, outcome }) => [rev, outcome])).toEqual([
      [1, 'changes-requested'],
      [2, 'superseded'],
      [3, 'superseded'],
      [4, 'superseded'],
      [5, 'pending']
    ])
  } finally {
    store.dispose()
  }
})

it('refuses revision flags a host before the ledger would drop, and bad ones, before anything is written', async () => {
  const { store, add, run, calls } = harness()
  try {
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    // The harness host advertises deliveries (v1) but not the ledger (v2).
    await expect(
      run('bot', 'item', 'deliver', '1', '--summary', 'Pushed.', '--maturity', 'pushed')
    ).rejects.toMatchObject({
      code: 'incompatible_runtime',
      message: expect.stringMatching(/does not record --maturity, --commit or --branch/)
    })
    expect(store.getStatus(uid)).toBe('working')
    expect(store.closeFacts(uid).revisions).toEqual([])

    const sent = calls.length
    for (const flags of [
      ['--maturity', 'shipped'],
      ['--commit', 'not-a-sha'],
      ['--branch', 'has space'],
      ['--branch', '../escape']
    ]) {
      await expect(
        run('bot', 'item', 'deliver', '1', '--summary', 'Done.', ...flags)
      ).rejects.toMatchObject({ code: 'invalid_argument' })
    }
    expect(calls).toHaveLength(sent)

    // Without them, the same host takes the delivery as before.
    await run('bot', 'item', 'deliver', '1', '--summary', 'Fixed.')
    expect(store.getStatus(uid)).toBe('needs_you')
    // The host checks the flags again for callers that skip the CLI.
    const deliver = BOT_ITEMS_WRITE_METHODS.find((method) => method.name === 'bots.items.deliver')!
    const base = { callerSessionId: 'home', item: '1', summary: 'Fixed.' }
    expect(deliver.params.safeParse(base).success).toBe(true)
    expect(deliver.params.safeParse({ ...base, maturity: 'shipped' }).success).toBe(false)
    expect(deliver.params.safeParse({ ...base, commit: 'xyz' }).success).toBe(false)
    expect(deliver.params.safeParse({ ...base, branch: 'a b' }).success).toBe(false)
  } finally {
    store.dispose()
  }
})

it('stale-acceptance-after-new-revision: the bot’s Done is refused on v1’s acceptance once new work lands', async () => {
  const { store, add, run, host, output, linked } = harness()
  try {
    host.capabilities = LEDGER_HOST
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    linked.views = [pullRequest('open')]
    await run('bot', 'item', 'deliver', '1', '--summary', 'Fixed.', '--maturity', 'pr-open')
    const v1 = store.get(uid)!.questionEvent!
    store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], NOW, undefined, v1)
    expect(store.getStatus(uid)).toBe('done')

    await run('bot', 'item', 'set', '1', '--status', 'in-progress')
    store.link(uid, [{ kind: 'dispatch', ref: 'ctx_2' }], bot)
    await expect(run('bot', 'item', 'done', '1')).rejects.toMatchObject({
      code: 'owner_acceptance_required',
      message: expect.stringMatching(
        /They accepted delivery v1 \(e\d+\), but new work came after it/
      ),
      data: {
        acceptance: { revision: { rev: 1, outcome: 'superseded' }, acceptedDelivery: `e${v1}` }
      }
    })
    expect(store.getStatus(uid)).toBe('working')

    await run('bot', 'item', 'deliver', '1', '--summary', 'One more fix.', '--maturity', 'merged')
    expect(output()).toMatchObject({ result: { delivery: { rev: 2, maturity: 'merged' } } })
    const v2 = store.get(uid)!.questionEvent!
    store.ownerComment(uid, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], NOW, undefined, v2)
    expect(store.getStatus(uid)).toBe('done')
    expect(store.events(uid, 0, 50).findLast((e) => e.kind === 'status')).toMatchObject({
      data: { to: 'done', cause: 'accept', delivery: `e${v2}`, rev: 2 }
    })
  } finally {
    store.dispose()
  }
})

const QUIET_HOST = [...LEDGER_HOST, BOTS_ITEM_QUIET_DELIVERY_RUNTIME_CAPABILITY]

it('closes on delivery by default: one revision, no question and nothing for the owner to answer', async () => {
  const { store, add, run, host, output, policy } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    await run('bot', 'item', 'deliver', '1', '--summary', 'Fixed.', '--maturity', 'merged')
    expect(store.get(uid)).toMatchObject({ status: 'done', questionEvent: null })
    expect(output()).toMatchObject({ result: { delivery: { rev: 1, maturity: 'merged' } } })
    expect(output().result).not.toHaveProperty('advice')
    expect(store.closeFacts(uid).revisions).toMatchObject([{ rev: 1, outcome: 'delivered' }])
    expect(store.events(uid, 0, 50).some((event) => event.data.to === 'needs_you')).toBe(false)

    // A delivery that asks is the owner's to answer: it waits in Needs you, not closed.
    await run('bot', 'item', 'set', '1', '--status', 'in-progress')
    await run(
      'bot',
      'item',
      'deliver',
      '1',
      '--summary',
      'More.',
      '--ask',
      'Good?',
      '--maturity',
      'none'
    )
    expect(store.getStatus(uid)).toBe('needs_you')

    // The owner asks to accept every delivery: the next one waits on it too.
    policy.deliveries = 'ask'
    await run('bot', 'item', 'set', '1', '--status', 'in-progress')
    await run('bot', 'item', 'deliver', '1', '--summary', 'Third.', '--maturity', 'none')
    expect(store.getStatus(uid)).toBe('needs_you')
  } finally {
    store.dispose()
  }
})

it('puts the owner’s word on one item over the bot’s setting, both ways', async () => {
  const { store, add, run, host, policy } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const held = add('Rotate the keys', [{ kind: 'dispatch', ref: 'ctx_1' }])
    store.ownerAutoClose(held, false, OWNER, NOW, true)
    await run('bot', 'item', 'deliver', '1', '--summary', 'Rotated.')
    expect(store.getStatus(held)).toBe('needs_you')
    policy.deliveries = 'ask'
    const free = add('Tidy the docs', [{ kind: 'dispatch', ref: 'ctx_2' }])
    store.ownerAutoClose(free, true, OWNER, NOW, false)
    await run('bot', 'item', 'deliver', '2', '--summary', 'Tidied.', '--maturity', 'none')
    expect(store.getStatus(free)).toBe('done')
  } finally {
    store.dispose()
  }
})

it('--needs-acceptance asks with its why, and is refused without one before anything is written', async () => {
  const { store, add, run, host, calls } = harness({ deliveries: 'close' })
  try {
    const uid = add('Publish the release', [{ kind: 'dispatch', ref: 'ctx_1' }])
    const deliver = ['bot', 'item', 'deliver', '1', '--summary', 'Draft is ready.']
    const why = ['--needs-acceptance', '--why', 'Publishing emails every customer.']
    for (const flags of [
      ['--needs-acceptance'],
      ['--needs-acceptance', '--why', '  '],
      ['--why', 'Because.']
    ]) {
      await expect(run(...deliver, ...flags)).rejects.toMatchObject({ code: 'invalid_argument' })
    }
    expect(calls).toEqual([])
    // The host checks again for callers that skip the CLI.
    const method = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === 'bots.items.deliver')!
    const base = { callerSessionId: 'home', item: '1', summary: 'Ready.' }
    expect(method.params.safeParse({ ...base, needsAcceptance: true, why: 'Why.' }).success).toBe(
      true
    )
    // An older host would close over the request, so it never gets one.
    host.capabilities = LEDGER_HOST
    await expect(run(...deliver, ...why)).rejects.toMatchObject({ code: 'incompatible_runtime' })
    expect(store.getStatus(uid)).toBe('working')

    host.capabilities = QUIET_HOST
    await run(...deliver, ...why)
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: {
        intent: 'verify',
        delivery: true,
        context: 'Draft is ready.\n\nPublishing emails every customer.'
      }
    })
    expect(store.closeFacts(uid).revisions).toMatchObject([{ rev: 1, outcome: 'pending' }])
  } finally {
    store.dispose()
  }
})

it('asks the owner to check a delivery over an open PR it links and watches, never back to In progress', async () => {
  const { store, add, run, linked } = harness({ deliveries: 'close' })
  try {
    const uid = add('Fix the flaky test', [])
    linked.views = [pullRequest('open')]
    await run(
      'bot',
      'item',
      'deliver',
      '1',
      '--summary',
      'PR is up: https://github.com/fixture-labs/workbench/pull/12'
    )
    // The PR the summary names is linked before the delivery is weighed, and watched for the item.
    expect(store.links(uid)).toContainEqual(
      expect.objectContaining({ kind: 'pr', ref: 'fixture-labs/workbench#12' })
    )
    expect(store.prWatchByPr('fixture-labs/workbench#12')).toMatchObject([
      { itemUid: uid, pausedReason: null }
    ])
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: { intent: 'verify', delivery: true }
    })
    expect(store.closeFacts(uid).revisions).toMatchObject([
      { rev: 1, maturity: 'pr-open', outcome: 'pending' }
    ])
  } finally {
    store.dispose()
  }
})

it('refuses --maturity pr-open with no pull request named or linked, before anything is written', async () => {
  const { store, add, run, host } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const uid = add('Open the PR', [])
    await expect(
      run('bot', 'item', 'deliver', '1', '--summary', 'Opened.', '--maturity', 'pr-open')
    ).rejects.toMatchObject({ code: 'invalid_argument', message: expect.stringMatching(/pr-open/) })
    expect(store.getStatus(uid)).toBe('working')
    expect(store.closeFacts(uid).revisions).toEqual([])
  } finally {
    store.dispose()
  }
})

it.each([
  ['a summary that asks', ['--summary', 'Plan A, B or C below. Which one should I take?']],
  ['a summary that asks in Chinese', ['--summary', zh.deliverAsk]],
  ['a review asked of local work', ['--summary', zh.reviewLocal]],
  [
    'a review asked of local work, maturity none',
    ['--summary', zh.reviewLocal, '--maturity', 'none']
  ],
  ['a preview to review, maturity none', ['--summary', zh.reviewPreview, '--maturity', 'none']],
  [
    'an English review ask',
    ['--summary', 'Local changes ready for your review.', '--maturity', 'none']
  ],
  ['a choice between two', ['--summary', zh.choiceAB, '--maturity', 'none']],
  [
    'an offer waiting for their word',
    ['--summary', 'Say the word and I will send it.', '--maturity', 'none']
  ],
  ['the same offer in Chinese', ['--summary', zh.askReplyFix, '--maturity', 'none']],
  ['work on a branch', ['--summary', 'Done.', '--branch', 'fix/flaky']],
  ['a summary that says nothing of a push', ['--summary', 'Fixed the flaky test.']],
  ['pushed work', ['--summary', 'Pushed the fix.', '--maturity', 'pushed']]
])('waits in Needs you (verify) for %s instead of closing', async (_label, flags) => {
  const { store, add, run, host } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const uid = add('Plan the migration', [])
    await run('bot', 'item', 'deliver', '1', ...flags)
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: { intent: 'verify', delivery: true }
    })
  } finally {
    store.dispose()
  }
})

it.each([
  'The branch is on the remote now.',
  'Uploaded the commits to GitHub.',
  'PR is up: #12',
  'Plan written; nothing to push.',
  ...zh.pushedUnstated
])(
  'never closes a delivery with no --maturity on its words, and says to pass it: %s',
  async (summary) => {
    const { store, add, run, host, output } = harness({ deliveries: 'close' })
    try {
      host.capabilities = QUIET_HOST
      const uid = add('Fix the flaky test', [])
      await run('bot', 'item', 'deliver', '1', '--summary', summary)
      expect(store.getStatus(uid)).toBe('needs_you')
      expect(output()).toMatchObject({
        result: { advice: { codes: expect.arrayContaining(['no_maturity']) } }
      })
      expect(output()).not.toHaveProperty('result.delivery.maturity')
      // Said outright, the same words close it or hold it as the maturity says.
      await run('bot', 'item', 'deliver', '1', '--summary', summary, '--maturity', 'pushed')
      expect(store.getStatus(uid)).toBe('needs_you')
      await run('bot', 'item', 'deliver', '1', '--summary', summary, '--maturity', 'merged')
      expect(store.getStatus(uid)).toBe('done')
    } finally {
      store.dispose()
    }
  }
)

it.each([
  ['a review asked in the summary', ['--summary', zh.reviewLocal]],
  ['a choice asked in the summary', ['--summary', zh.choiceAB, '--maturity', 'none']],
  ['an explicit ask', ['--summary', 'Report written.', '--maturity', 'none', '--ask', 'Keep it?']],
  [
    'an offer waiting for their word',
    ['--summary', 'Say the word and I will send it.', '--maturity', 'none']
  ],
  ['the same offer in Chinese', ['--summary', zh.askReplyFix, '--maturity', 'none']],
  ['pushed work', ['--summary', 'The branch is on the remote now.', '--maturity', 'pushed']],
  ['work of no stated maturity', ['--summary', 'The branch is on the remote now.']]
])('asks before closing an item the owner let the bot close, for %s', async (_label, flags) => {
  const { store, add, run, host } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const uid = add('Plan the migration', [])
    store.ownerAutoClose(uid, true, OWNER, NOW)
    await run('bot', 'item', 'deliver', '1', ...flags)
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: { intent: 'verify', delivery: true }
    })
  } finally {
    store.dispose()
  }
})

it('refuses a delivery whose --supersedes names no delivery before linking or watching anything', async () => {
  const { store, add, run, host } = harness({ deliveries: 'close' })
  try {
    host.capabilities = [...QUIET_HOST, BOTS_ITEM_SUPERSEDES_RUNTIME_CAPABILITY]
    const uid = add('Fix the flaky test', [])
    const before = store.get(uid)!.version
    await expect(
      run(
        'bot',
        'item',
        'deliver',
        '1',
        '--summary',
        'PR is up: https://github.com/fixture-labs/workbench/pull/12',
        '--supersedes',
        '9999'
      )
    ).rejects.toMatchObject({ code: 'not_found' })
    expect(store.links(uid).filter((link) => link.kind === 'pr')).toEqual([])
    expect(store.prWatchByPr('fixture-labs/workbench#12')).toEqual([])
    expect(store.get(uid)).toMatchObject({ status: 'working', version: before })
    expect(store.closeFacts(uid).revisions).toEqual([])
  } finally {
    store.dispose()
  }
})

it('links the pull request a delivery names in the same write, on the version the bot read', async () => {
  const { store, add, run, linked, host } = harness({ deliveries: 'close' })
  try {
    const uid = add('Fix the flaky test', [])
    host.capabilities = [...QUIET_HOST, BOTS_ITEM_SET_VERSION_RUNTIME_CAPABILITY]
    linked.views = [pullRequest('open')]
    const summary = ['--summary', 'PR is up: https://github.com/fixture-labs/workbench/pull/12']
    await expect(
      run('bot', 'item', 'deliver', '1', ...summary, '--expected-version', '7')
    ).rejects.toMatchObject({ code: 'item_changed' })
    expect(store.links(uid).filter((link) => link.kind === 'pr')).toEqual([])
    expect(store.prWatchByPr('fixture-labs/workbench#12')).toEqual([])
    await run('bot', 'item', 'deliver', '1', ...summary, '--expected-version', '1')
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(store.links(uid)).toContainEqual(
      expect.objectContaining({ kind: 'pr', ref: 'fixture-labs/workbench#12' })
    )
    expect(store.prWatchByPr('fixture-labs/workbench#12')).toMatchObject([{ itemUid: uid }])
  } finally {
    store.dispose()
  }
})

it('links and watches only the pull request beside an issue the delivery labels and links', async () => {
  const { store, add, run, linked } = harness({ deliveries: 'close' })
  try {
    const uid = add('Fix the flaky test', [])
    linked.views = [pullRequest('open')]
    await run('bot', 'item', 'deliver', '1', '--summary', zh.issueLinkedDelivery)
    expect(store.links(uid).filter((link) => link.kind === 'pr')).toEqual([
      expect.objectContaining({ ref: 'fixture-labs/workbench#56' })
    ])
    expect(store.prWatchByPr('fixture-labs/workbench#56')).toMatchObject([{ itemUid: uid }])
    expect(store.prWatchByPr('fixture-labs/workbench#55')).toEqual([])
  } finally {
    store.dispose()
  }
})

it('links a pull request named by its repository alone once the bot links that repository', async () => {
  const { store, add, run, linked } = harness({ deliveries: 'close' })
  try {
    const known = add('Earlier work', [])
    store.link(known, [{ kind: 'pr', ref: 'fixture-labs/workbench-mobile#90' }], bot)
    const uid = add('Phone task details', [])
    linked.views = [pullRequest('open')]
    await run('bot', 'item', 'deliver', '2', '--summary', 'Pushed and opened workbench-mobile #9.')
    expect(store.links(uid)).toContainEqual(
      expect.objectContaining({ kind: 'pr', ref: 'fixture-labs/workbench-mobile#9' })
    )
    expect(store.prWatchByPr('fixture-labs/workbench-mobile#9')).toMatchObject([{ itemUid: uid }])
  } finally {
    store.dispose()
  }
})

it('tells the bot to link a pull request named by a repository it cannot place', async () => {
  const { store, add, run, output } = harness()
  try {
    const uid = add('Phone task details', [])
    await run('bot', 'item', 'deliver', '1', '--summary', 'Pushed and opened workbench-mobile #9.')
    expect(store.links(uid).filter((link) => link.kind === 'pr')).toEqual([])
    expect(output()).toMatchObject({
      result: {
        advice: {
          codes: expect.arrayContaining(['unresolved_pr']),
          tip: expect.stringMatching(/workbench-mobile #9[\s\S]*pr:<owner\/repo#n>/)
        }
      }
    })
  } finally {
    store.dispose()
  }
})

it('still closes quietly what the owner let the bot close once its work clears', async () => {
  const { store, add, run, linked, output } = harness({ deliveries: 'close' })
  try {
    const uid = add('Fix the flaky test', [])
    store.ownerAutoClose(uid, true, OWNER, NOW)
    store.link(uid, [{ kind: 'pr', ref: 'fixture-labs/workbench#12' }], bot)
    linked.views = [pullRequest('open')]
    await run('bot', 'item', 'deliver', '1', '--summary', 'PR is up.')
    expect(store.get(uid)).toMatchObject({ status: 'working', questionEvent: null })
    expect(output()).toMatchObject({
      result: { advice: { codes: ['open_work'], tip: expect.stringMatching(/#12/) } }
    })
    // Merged since, the bot closes it itself: the delivery stands.
    linked.views = [pullRequest('merged')]
    await run('bot', 'item', 'done', '1')
    expect(store.getStatus(uid)).toBe('done')
    expect(store.closeFacts(uid).revisions).toMatchObject([{ rev: 1, outcome: 'delivered' }])
  } finally {
    store.dispose()
  }
})

it('holds a local-only delivery in Needs you whatever the bot’s policy, and Done until it is accepted', async () => {
  const { store, add, run, host, linked, output } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const uid = add('Fix the flaky test', [{ kind: 'dispatch', ref: 'ctx_1' }])
    const local = ['--summary', 'Fixed on a branch.', '--maturity', 'local-only']
    await run('bot', 'item', 'deliver', '1', ...local)
    expect(store.getStatus(uid)).toBe('needs_you')
    expect(output().result).not.toHaveProperty('advice')
    const v1 = store.get(uid)!.questionEvent!
    expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
      ask: {
        delivery: true,
        questions: [
          {
            prompt: BOT_ITEM_LOCAL_ONLY_QUESTION,
            options: [
              { label: BOT_ITEM_DELIVERY_PUSH },
              { label: BOT_ITEM_DELIVERY_ACCEPT, effect: 'accept' },
              { label: BOT_ITEM_DELIVERY_REQUEST_CHANGES, effect: 'request_changes' }
            ]
          }
        ]
      }
    })
    const refused = { code: 'owner_acceptance_required' }
    await expect(run('bot', 'item', 'done', '1')).rejects.toMatchObject(refused)

    // Asking for the push hands the item back; it never reads as acceptance.
    store.ownerComment(uid, BOT_ITEM_DELIVERY_PUSH, OWNER, [], NOW, undefined, v1)
    expect(store.getStatus(uid)).toBe('working')
    for (const flags of [[], ['--force', '--reason', 'Pushed']]) {
      await expect(run('bot', 'item', 'done', '1', ...flags)).rejects.toMatchObject({
        ...refused,
        message: expect.stringMatching(/latest delivery is local-only/)
      })
    }
    await expect(run('bot', 'item', 'set', '1', '--status', 'done')).rejects.toMatchObject(refused)

    // Pushed and merged, the next revision closes quietly as before.
    store.link(uid, [{ kind: 'pr', ref: PR_12 }], bot)
    linked.views = [pullRequest('merged')]
    await run('bot', 'item', 'deliver', '1', '--summary', 'Merged as #12.')
    expect(store.getStatus(uid)).toBe('done')
  } finally {
    store.dispose()
  }
})

it('closes local-only work the owner accepts, or quietly on an item they let the bot close', async () => {
  const { store, add, run, host } = harness({ deliveries: 'close' })
  try {
    host.capabilities = QUIET_HOST
    const local = ['--summary', 'Fixed on a branch.', '--maturity', 'local-only']
    const kept = add('Try the new parser', [])
    await run('bot', 'item', 'deliver', '1', ...local)
    const ask = store.get(kept)!.questionEvent!
    store.ownerComment(kept, BOT_ITEM_DELIVERY_ACCEPT, OWNER, [], NOW, undefined, ask)
    expect(store.getStatus(kept)).toBe('done')

    const free = add('Tidy local notes', [])
    store.ownerAutoClose(free, true, OWNER, NOW)
    await run('bot', 'item', 'deliver', '2', ...local)
    expect(store.getStatus(free)).toBe('done')

    // A lookup still closes with no question, delivered or not; declaring one does not free local code.
    const answered = add('Which port does staging use?', [], true)
    await run('bot', 'item', 'done', '3')
    const written = add('How does the cache expire?', [], true)
    await run('bot', 'item', 'deliver', '4', '--summary', 'After 5 minutes.', '--maturity', 'none')
    const code = add('Patch the cache', [], true)
    await run('bot', 'item', 'deliver', '5', ...local)
    expect([answered, written, code].map((uid) => store.getStatus(uid))).toEqual([
      'done',
      'done',
      'needs_you'
    ])
  } finally {
    store.dispose()
  }
})
