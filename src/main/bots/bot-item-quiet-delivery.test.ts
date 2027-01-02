import { afterEach, expect, it } from 'vitest'
import { botItemEventId } from '../../shared/bots/bot-items'
import { BOT_ITEM_DELIVERY_ACCEPT, botItemDeliveryAsk } from '../../shared/bots/bot-item-delivery'
import { BotItemError } from './bot-item-error'
import type { BotItemQuietDeliveryInput } from './bot-item-quiet-delivery'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'

// A delivery that asks nothing, as the store writes it: the next revision, then the close, in one write.

const NOW = 1_800_000_000_000
const BOT: BotItemBotActor = { kind: 'bot', botId: 'builder', chatId: 'chat' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function open() {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  let at = NOW
  const uid = store.add(
    {
      ownerBotId: BOT.botId,
      chatId: BOT.chatId,
      source: { kind: 'home', title: null },
      title: 'Fix the flaky test',
      status: 'working',
      links: [{ kind: 'dispatch', ref: 'ctx_1' }]
    },
    BOT,
    at++
  ).uid
  const deliver = (summary: string, input: Partial<BotItemQuietDeliveryInput> = {}) =>
    store.deliverQuietly(
      uid,
      {
        summary,
        revision: { maturity: 'none' },
        deliveriesClose: true,
        checkedLinks: ['dispatch:ctx_1'],
        ...input
      },
      BOT,
      at++
    )
  const outcomes = () => store.closeFacts(uid).revisions.map(({ rev, outcome }) => [rev, outcome])
  return { store, uid, deliver, outcomes, now: () => at++ }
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

it('records the revision and closes the item, with no question and no acceptance', () => {
  const { store, uid, deliver, outcomes } = open()
  const written = deliver('Fixed; merged as #12.', { revision: { maturity: 'merged' } })
  expect(written).toMatchObject({
    status: 'done',
    openQuestion: null,
    delivery: { rev: 1, maturity: 'merged' }
  })
  expect(store.get(uid)).toMatchObject({ status: 'done', questionEvent: null })
  const [comment, moved] = store.events(uid, 0, 50).slice(-2)
  expect(comment).toMatchObject({
    kind: 'commented',
    data: { text: 'Fixed; merged as #12.', delivery: true, revision: { rev: 1 } }
  })
  expect(comment!.data).not.toHaveProperty('ask')
  expect(moved).toMatchObject({
    kind: 'status',
    actor: BOT,
    data: {
      from: 'working',
      to: 'done',
      cause: 'delivered',
      delivery: botItemEventId(comment!.id),
      rev: 1
    }
  })
  expect(outcomes()).toEqual([[1, 'delivered']])
  expect(store.closeFacts(uid).acceptance).toBeNull()
})

it('delivers the next revision on the closed item, which the earlier one gives way to', () => {
  const { store, uid, deliver, outcomes } = open()
  deliver('First.')
  expect(deliver('Second.').delivery).toMatchObject({ rev: 2 })
  expect(store.getStatus(uid)).toBe('done')
  expect(outcomes()).toEqual([
    [1, 'superseded'],
    [2, 'delivered']
  ])
})

it('leaves a canceled item dropped', () => {
  const { store, uid, deliver, outcomes, now } = open()
  store.ownerStatus({ uids: [uid], to: 'canceled', reason: 'Not needed' }, OWNER, now())
  expect(refusal(() => deliver('Fixed anyway.')).code).toBe('item_closed')
  expect(outcomes()).toEqual([])
})

it('goes back for changes when the owner reopens it, and is delivered again as the next revision', () => {
  const { store, uid, deliver, outcomes, now } = open()
  const first = deliver('First.')
  store.ownerStatus({ uids: [uid], to: 'working' }, OWNER, now())
  expect(store.getStatus(uid)).toBe('working')
  expect(store.events(uid, 0, 50).at(-1)).toMatchObject({
    kind: 'status',
    actor: OWNER,
    data: { effect: 'request_changes', delivery: first.delivery!.deliveryId, rev: 1 }
  })
  expect(outcomes()).toEqual([[1, 'changes-requested']])
  deliver('Second.')
  expect(outcomes()).toEqual([
    [1, 'changes-requested'],
    [2, 'delivered']
  ])
})

it('keeps the item open while its work is, and never moves it to Needs you', () => {
  const { store, uid, deliver, outcomes, now } = open()
  expect(deliver('PR is up.', { checkedLinks: undefined })).toMatchObject({ status: 'working' })
  expect(outcomes()).toEqual([[1, 'delivered']])
  store.set(uid, { status: 'waiting', note: 'Review on the PR' }, BOT, now())
  expect(deliver('PR is up again.', { checkedLinks: undefined }).status).toBe('waiting')
  expect(store.get(uid)).toMatchObject({ status: 'waiting', questionEvent: null })
})

it('leaves a question of the bot’s own waiting, but overtakes its earlier delivery', () => {
  const { store, uid, deliver, now } = open()
  store.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Which host?', options: [] }] } },
    BOT,
    now()
  )
  const asked = store.get(uid)!.questionEvent!
  expect(deliver('Half of it.')).toMatchObject({
    status: 'needs_you',
    openQuestion: botItemEventId(asked)
  })
  expect(store.get(uid)).toMatchObject({ status: 'needs_you', questionEvent: asked })

  store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('All of it.') }, BOT, now())
  expect(deliver('All of it, tidied.')).toMatchObject({ status: 'done', openQuestion: null })
})

it('refuses once the owner’s word on the item asks for acceptance, whatever the bot’s setting', () => {
  const { store, uid, deliver, outcomes, now } = open()
  store.ownerAutoClose(uid, false, OWNER, now(), true)
  expect(refusal(() => deliver('Fixed.')).code).toBe('item_changed')
  expect(outcomes()).toEqual([])
  // The other way round: the bot asks by default, and this item may close itself.
  store.ownerAutoClose(uid, true, OWNER, now(), false)
  expect(deliver('Fixed.', { deliveriesClose: false }).status).toBe('done')
})

it('keeps Accepted for the owner’s own Accept', () => {
  const { store, uid, deliver, outcomes, now } = open()
  store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('Fixed.') }, BOT, now())
  store.ownerComment(
    uid,
    BOT_ITEM_DELIVERY_ACCEPT,
    OWNER,
    [],
    now(),
    undefined,
    store.get(uid)!.questionEvent!
  )
  deliver('One more thing.')
  expect(outcomes()).toEqual([
    [1, 'superseded'],
    [2, 'delivered']
  ])
})

it('refuses to close local-only work quietly, unless the owner lets the bot close the item', () => {
  const { store, uid, deliver, outcomes, now } = open()
  const local = { revision: { maturity: 'local-only' } } as const
  expect(refusal(() => deliver('On a branch.', local)).code).toBe('owner_acceptance_required')
  expect(store.getStatus(uid)).toBe('working')
  expect(outcomes()).toEqual([])
  store.ownerAutoClose(uid, true, OWNER, now())
  expect(deliver('On a branch.', local).status).toBe('done')
})

it.each([undefined, {}, { maturity: 'pushed' }] as const)(
  'refuses to close pushed work, or work of no stated maturity, even where the owner lets the bot close: %j',
  (revision) => {
    const { store, uid, deliver, outcomes, now } = open()
    store.ownerAutoClose(uid, true, OWNER, now())
    expect(refusal(() => deliver('On the remote.', { revision })).code).toBe(
      'owner_acceptance_required'
    )
    expect(store.getStatus(uid)).toBe('working')
    expect(outcomes()).toEqual([])
  }
)
