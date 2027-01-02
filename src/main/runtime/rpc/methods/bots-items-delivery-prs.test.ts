import { afterEach, expect, it, vi } from 'vitest'
import { BOT_ITEM_DELIVERY_REQUEST_CHANGES } from '../../../../shared/bots/bot-item-delivery'
import type { PRInfo } from '../../../../shared/github/pull-requests/pull-request-types'
import { BotItemLinkJoin } from '../../../bots/bot-items-link-join'
import { BotItemsStore } from '../../../bots/bot-items-store'
import { BOT_ITEMS_WRITE_METHODS } from './bots-items-write-methods'
import type * as WriteSupport from './bots-items-write-support'
import type * as CloseActsFor from './bots-items-close-acts-for'

// What a merged pull request says of a delivery that states no maturity: that it is merged only when the
// pull request is this delivery's own, never one of an earlier round of the item's work. And that a bot
// can't close a delivery still waiting on its owner by moving the item on. Through the RPC methods, the
// store and the host's own read of its GitHub cache.

const bot = { kind: 'bot', botId: 'builder', chatId: 'home' } as const
const OWNER = { kind: 'owner' } as const
const HEAD = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'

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

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

/** An item on a host whose bot closes its deliveries, and the pull requests its GitHub cache has read. */
function harness() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  // Replaced on each read, as the host does.
  let pr: Record<string, { data: PRInfo; fetchedAt: number }> = {}
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: pull request links read only the cache, never the runtime.
  const join = new BotItemLinkJoin({} as ConstructorParameters<typeof BotItemLinkJoin>[0], () => ({
    pr,
    issue: {}
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the handler reads only these runtime fields.
  const context = {
    runtime: {
      botItems: {
        store: () => store,
        join,
        refreshPrState: async () => null,
        deliveriesClose: () => true
      }
    }
  } as unknown as Parameters<(typeof BOT_ITEMS_WRITE_METHODS)[number]['handler']>[1]
  const { uid } = store.add(
    {
      ownerBotId: bot.botId,
      chatId: bot.chatId,
      source: { kind: 'home', title: 'Home Chat' },
      title: 'Fix the flaky test',
      status: 'working',
      links: []
    },
    bot
  )
  const item = String(store.get(uid)!.number)
  const linkMerged = (n: number, headSha: string, headRefName: string) => {
    const data: PRInfo = {
      number: n,
      title: 'Fix the flaky test',
      url: `https://github.com/fixture-labs/workbench/pull/${n}`,
      state: 'merged',
      checksStatus: 'success',
      updatedAt: '2026-12-01T00:00:00Z',
      mergeable: 'UNKNOWN',
      headSha,
      headRefName
    }
    pr = { ...pr, [`pr-${n}`]: { data, fetchedAt: 1_000 } }
    store.link(uid, [{ kind: 'pr', ref: `fixture-labs/workbench#${n}` }], bot)
  }
  const call = (name: string, params: Record<string, unknown>) => {
    const method = BOT_ITEMS_WRITE_METHODS.find((entry) => entry.name === name)!
    const parsed = method.params.parse({ callerSessionId: 'home', item, ...params })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method parses its own params.
    return Promise.resolve(method.handler(parsed as never, context))
  }
  /** Delivers, with no maturity unless given one: what the host recorded, and where the item went. */
  const deliver = async (
    named: { commit?: string; branch?: string; ask?: string; maturity?: string } = {}
  ) => {
    const result = await call('bots.items.deliver', { summary: 'Retries back off.', ...named })
    const { rev, maturity } = store.closeFacts(uid).revisions.at(-1)!
    return { rev, maturity, status: store.getStatus(uid), result }
  }
  return { store, uid, call, linkMerged, deliver }
}

/** v1 went out in #12 from `fix/flaky`, merged, and closed the item; then its owner reopened it. */
async function reopened() {
  const box = harness()
  box.linkMerged(12, HEAD, 'fix/flaky')
  expect(await box.deliver()).toMatchObject({ rev: 1, maturity: 'merged', status: 'done' })
  box.store.ownerStatus({ uids: [box.uid], to: 'working' }, OWNER)
  expect(box.store.getStatus(box.uid)).toBe('working')
  return box
}

it.each([
  ['another branch and commit', { branch: 'fix/flaky-2', commit: 'ffff111' }],
  ['another branch', { branch: 'fix/flaky-2' }],
  ['another commit', { commit: 'ffff111' }],
  ['new commits on the same branch', { branch: 'fix/flaky', commit: 'ffff111' }],
  ['the same branch name alone', { branch: 'fix/flaky' }],
  ['no branch or commit', {}]
])(
  'leaves a reopened item’s next delivery unknown and asks the owner: %s',
  async (_label, named) => {
    const { deliver } = await reopened()
    const delivered = await deliver(named)
    expect(delivered).toMatchObject({
      rev: 2,
      status: 'needs_you',
      result: { advice: { codes: ['no_maturity'] } }
    })
    expect(delivered.maturity).toBeUndefined()
  }
)

it('reads a reopened item’s delivery as merged when its commit is the merged head', async () => {
  const { deliver } = await reopened()
  const named = { branch: 'fix/flaky', commit: HEAD.slice(0, 9).toUpperCase() }
  expect(await deliver(named)).toMatchObject({ rev: 2, maturity: 'merged', status: 'done' })
})

it('reads a reopened item’s delivery as merged from a pull request linked since', async () => {
  const { linkMerged, deliver } = await reopened()
  linkMerged(13, 'ffff1112223334445556667778889990001112ab', 'fix/flaky-2')
  expect(await deliver({ branch: 'fix/flaky-2' })).toMatchObject({
    rev: 2,
    maturity: 'merged',
    status: 'done'
  })
})

it('checks a first delivery’s branch and commit against the merged head too', async () => {
  const cases = [
    [{ branch: 'fix/other' }, undefined],
    [{ commit: 'ffff111' }, undefined],
    [{ branch: 'fix/flaky' }, 'merged'],
    [{ commit: HEAD.slice(0, 8) }, 'merged']
  ] as const
  for (const [named, maturity] of cases) {
    const { linkMerged, deliver } = harness()
    linkMerged(12, HEAD, 'fix/flaky')
    expect((await deliver(named)).maturity).toBe(maturity)
  }
})

it('does not count an earlier merge once the owner sent the delivery back', async () => {
  const { store, uid, linkMerged, deliver } = harness()
  store.ownerAutoClose(uid, false, OWNER, undefined, true)
  linkMerged(12, HEAD, 'fix/flaky')
  expect(await deliver()).toMatchObject({ maturity: 'merged', status: 'needs_you' })
  const ask = store.get(uid)!.questionEvent!
  store.ownerComment(uid, BOT_ITEM_DELIVERY_REQUEST_CHANGES, OWNER, [], undefined, undefined, ask)
  expect((await deliver()).maturity).toBeUndefined()
})

it('does not count an earlier merge once the owner answered the delivery in their own words', async () => {
  const { store, uid, linkMerged, deliver } = harness()
  linkMerged(12, HEAD, 'fix/flaky')
  const asked = await deliver({ ask: 'Does this cover it?' })
  expect(asked).toMatchObject({ rev: 1, maturity: 'merged', status: 'needs_you' })
  const ask = store.get(uid)!.questionEvent!
  store.ownerComment(uid, 'Make the retry count 3.', OWNER, [], undefined, undefined, ask)
  expect(store.closeFacts(uid).revisions).toMatchObject([
    { outcome: 'changes-requested', decision: 'answer' }
  ])
  const next = await deliver()
  expect(next).toMatchObject({ rev: 2, status: 'needs_you' })
  expect(next.maturity).toBeUndefined()
})

it.each([
  ['no maturity', undefined, false],
  ['no maturity, on an item the owner lets the bot close', undefined, true],
  ['pushed', 'pushed', false],
  ['pushed, on an item the owner lets the bot close', 'pushed', true]
])(
  'keeps a delivery waiting on its owner open when the bot moves the item on: %s',
  async (_label, maturity, autoClose) => {
    const { store, uid, call, deliver } = harness()
    if (autoClose) {
      store.ownerAutoClose(uid, true, OWNER)
    }
    expect((await deliver({ maturity })).status).toBe('needs_you')
    await call('bots.items.set', { status: 'working' })
    const refused = { code: 'owner_acceptance_required' }
    for (const forced of [{}, { force: true, reason: 'Trust me' }]) {
      await expect(call('bots.items.done', forced)).rejects.toMatchObject(refused)
      await expect(call('bots.items.set', { status: 'done', ...forced })).rejects.toMatchObject(
        refused
      )
    }
    expect(store.getStatus(uid)).toBe('working')
    // Delivered again as merged, it closes.
    expect((await deliver({ maturity: 'merged' })).status).toBe('done')
  }
)
