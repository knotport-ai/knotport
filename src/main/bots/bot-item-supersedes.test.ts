import { afterEach, expect, it } from 'vitest'
import { BOT_ITEM_LIMITS } from '../../shared/bots/bot-items'
import { botItemDeliveryAsk } from '../../shared/bots/bot-item-delivery'
import { BotItemsAdd } from '../../shared/rpc-contract/bots-items-params'
import { BotItemError } from './bot-item-error'
import type { BotItemAddInput, BotItemBotActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'

// `--supersedes` in the store: the items a write replaces close with it, or nothing is written at all.

const NOW = 1_800_000_000_000
const BOT: BotItemBotActor = { kind: 'bot', botId: 'builder', chatId: 'chat' }
const OTHER: BotItemBotActor = { kind: 'bot', botId: 'reviewer', chatId: 'review-chat' }

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function open() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  let at = NOW
  const add = (title: string, input: Partial<BotItemAddInput> = {}, actor = BOT) =>
    store.add(
      {
        ownerBotId: actor.botId,
        chatId: actor.chatId,
        source: { kind: 'home', title: null },
        title,
        status: 'working',
        links: [],
        ...input
      },
      actor,
      at++
    )
  /** Delivered, and waiting on the owner's acceptance. */
  const deliver = (uid: string, supersedes?: string[]) =>
    store.set(
      uid,
      {
        status: 'needs_you',
        ask: botItemDeliveryAsk('Ready.'),
        ...(supersedes ? { supersedes } : {})
      },
      BOT,
      at++
    )
  const lastStatus = (uid: string) =>
    store.events(uid, 0, 50).findLast((event) => event.kind === 'status')
  return { store, add, deliver, lastStatus, now: () => at++ }
}

function refusal(run: () => unknown): BotItemError {
  try {
    run()
  } catch (error) {
    if (error instanceof BotItemError) {
      return error
    }
    throw error
  }
  throw new Error('expected a refusal')
}

it('closes the item an add replaces, each side naming the other, with no mail to itself', () => {
  const { store, add, deliver, lastStatus } = open()
  const old = add('Draft v1').uid
  deliver(old)
  const mailed = store.owedMail(0).mails
  const written = add('Draft v2', { supersedes: [old, old] })
  expect(written.superseded).toMatchObject([{ uid: old, number: 1 }])
  expect(store.get(old)).toMatchObject({ status: 'canceled', questionEvent: null, closeNote: null })
  expect(lastStatus(old)).toMatchObject({
    actor: BOT,
    data: {
      from: 'needs_you',
      to: 'canceled',
      cause: 'superseded',
      by: { uid: written.uid, number: 2 }
    }
  })
  expect(store.events(written.uid, 0, 50)[0]).toMatchObject({
    kind: 'made',
    data: { supersedes: [{ uid: old, number: 1 }] }
  })
  expect(store.owedMail(0).mails).toEqual(mailed)
  // What waited for acceptance no longer does.
  expect(store.closeFacts(old).revisions).toMatchObject([{ rev: 1, outcome: 'superseded' }])
})

it.each(['quiet', 'accepted'] as const)('closes the items a %s delivery replaces', (kind) => {
  const { store, add, deliver, lastStatus, now } = open()
  const first = add('Report A').uid
  const second = add('Report B').uid
  const merged = add('One report').uid
  const supersedes = [first, second]
  const written =
    kind === 'quiet'
      ? store.deliverQuietly(
          merged,
          {
            summary: 'Both in one.',
            revision: { maturity: 'none' },
            deliveriesClose: true,
            checkedLinks: [],
            supersedes
          },
          BOT,
          now()
        )
      : deliver(merged, supersedes)
  expect(written.superseded?.map(({ number }) => number)).toEqual([1, 2])
  expect(store.getStatus(merged)).toBe(kind === 'quiet' ? 'done' : 'needs_you')
  for (const uid of supersedes) {
    expect(store.getStatus(uid)).toBe('canceled')
    expect(lastStatus(uid)?.data).toMatchObject({ by: { uid: merged, number: 3 } })
  }
  expect(
    store.events(merged, 0, 50).findLast((event) => event.kind === 'commented')?.data
  ).toMatchObject({
    supersedes: [
      { uid: first, number: 1 },
      { uid: second, number: 2 }
    ]
  })
})

it('refuses another bot’s item, a closed one and the item itself, and writes nothing', () => {
  const { store, add, deliver, now } = open()
  const mine = add('Mine').uid
  const theirs = add('Theirs', {}, OTHER).uid
  const closed = add('Closed', { selfClosing: true }).uid
  store.close(closed, 'canceled', 'Not needed', BOT, undefined, now())
  const before = store.events(mine, 0, 50).length
  expect(refusal(() => add('New', { supersedes: [mine, theirs] })).code).toBe('not_owner')
  expect(refusal(() => add('New', { supersedes: [mine, closed] })).code).toBe('item_closed')
  expect(refusal(() => add('New', { supersedes: ['u_missing'] })).code).toBe('not_found')
  expect(refusal(() => deliver(mine, [mine])).code).toBe('invalid_argument')
  // All or nothing: the item that could have been replaced is untouched, and no new one took a number.
  expect(store.events(mine, 0, 50)).toHaveLength(before)
  expect(store.getStatus(mine)).toBe('working')
  expect(store.getStatus(theirs)).toBe('working')
  expect(store.byNumber(4)).toBeNull()
})

it('names this chat’s delivered or waiting items to an add, and no others', () => {
  const { store, add, deliver, now } = open()
  const waiting = add('Waits on you').uid
  deliver(waiting)
  const delivered = add('Delivered, PR still open').uid
  store.deliverQuietly(
    delivered,
    { summary: 'PR is up.', revision: { maturity: 'pr-open' }, deliveriesClose: true },
    BOT,
    now()
  )
  add('Just in progress')
  const elsewhere = add('Another chat', { chatId: 'thread' }).uid
  deliver(elsewhere)
  const added = add('New work')
  expect(added.siblings).toEqual([
    { number: 2, title: 'Delivered, PR still open' },
    { number: 1, title: 'Waits on you' }
  ])
  expect(store.getStatus(added.uid)).toBe('working')
  // Replacing them leaves nothing to point out; an item made for another bot never shows them.
  const handed = add('For the reviewer', { ownerBotId: OTHER.botId, chatId: OTHER.chatId })
  expect(handed).not.toHaveProperty('siblings')
  expect(add('Replacement', { supersedes: [waiting, delivered] })).not.toHaveProperty('siblings')
})

it('caps how many items one write replaces', () => {
  const refs = Array.from({ length: BOT_ITEM_LIMITS.supersedes + 1 }, (_, index) => String(index))
  const params = { callerSessionId: 'chat', title: 'New', status: 'planned' }
  expect(BotItemsAdd.safeParse({ ...params, supersedes: refs }).success).toBe(false)
  expect(BotItemsAdd.safeParse({ ...params, supersedes: refs.slice(1) }).success).toBe(true)
})
