import { afterEach, expect, it } from 'vitest'
import { botItemEventId } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_DELIVERY_ACCEPT,
  BOT_ITEM_DELIVERY_REQUEST_CHANGES,
  botItemDeliveryAsk
} from '../../shared/bots/bot-item-delivery'
import type { BotItemDeliveryRevisionMark } from '../../shared/bots/bot-item-delivery-revision'
import SyncDatabase from '../sqlite/sync-database'
import { isBotItemAcceptedCurrent, type BotItemCloseFacts } from './bot-item-acceptance'
import { settleBotItemDeliveryLedger } from './bot-item-delivery-ledger'
import { BotItemError } from './bot-item-error'
import { botItemGateView } from './bot-item-gate-view'
import { ensureKeptWaitingAsks } from './bot-item-waiting-ask-keep'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { migrateBotItems } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'

// The delivery and acceptance ledger as the store keeps it: every `deliver` is the item's next revision,
// the owner's answer binds to the revision it answered, and an acceptance stops closing the item once a
// newer revision or new work lands after it.

const NOW = 1_800_000_000_000
const BOT: BotItemBotActor = { kind: 'bot', botId: 'builder', chatId: 'chat' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }
const WORKER = { kind: 'dispatch', ref: 'ctx_1' } as const

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function open() {
  const db = new SyncDatabase(':memory:')
  migrateBotItems(db)
  ensureKeptWaitingAsks(db)
  const store = new BotItemsStore(db, false)
  stores.push(store)
  let at = NOW
  const add = () =>
    store.add(
      {
        ownerBotId: BOT.botId,
        chatId: BOT.chatId,
        source: { kind: 'home', title: null },
        title: 'Fix the flaky test',
        status: 'working',
        links: [WORKER]
      },
      BOT,
      at++
    ).uid
  const deliver = (
    uid: string,
    revision: Omit<BotItemDeliveryRevisionMark, 'rev'> = {},
    summary = 'Fixed; see the diff.'
  ) => {
    const outcome = store.set(
      uid,
      { status: 'needs_you', ask: botItemDeliveryAsk(summary), revision },
      BOT,
      at++
    )
    return { askId: store.get(uid)!.questionEvent!, outcome }
  }
  const reply = (uid: string, askId: number, words: string) =>
    store.ownerComment(uid, words, OWNER, [], at++, undefined, askId)
  const lastStatus = (uid: string) =>
    store.events(uid, 0, 200).findLast((event) => event.kind === 'status')!
  return { db, store, add, deliver, reply, lastStatus, now: () => at++ }
}

/** The owner's latest comment on the item. */
const commentId = (store: BotItemsStore, uid: string) =>
  store.events(uid, 0, 200).findLast((e) => e.kind === 'commented' && e.actor.kind === 'owner')!.id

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

it('numbers each delivery as the next revision and records how far its work got', () => {
  const { store, add, deliver, reply } = open()
  const uid = add()
  const first = deliver(uid, { maturity: 'local-only', branch: 'fix/flaky', commit: 'abc1234' })
  expect(first.outcome.delivery).toEqual({
    deliveryId: botItemEventId(first.askId),
    rev: 1,
    maturity: 'local-only',
    branch: 'fix/flaky',
    commit: 'abc1234'
  })
  expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
    ask: { delivery: true },
    revision: { rev: 1, maturity: 'local-only', branch: 'fix/flaky', commit: 'abc1234' }
  })
  reply(uid, first.askId, BOT_ITEM_DELIVERY_REQUEST_CHANGES)
  const second = deliver(uid, { maturity: 'pr-open' })
  expect(second.outcome.delivery).toMatchObject({ rev: 2, maturity: 'pr-open' })
  const third = deliver(uid)
  expect(third.outcome.delivery).toEqual({ deliveryId: botItemEventId(third.askId), rev: 3 })
  // A plain Needs you ask is no delivery, so it takes no revision.
  store.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Which branch?', options: [] }] } },
    BOT
  )
  expect(store.closeFacts(uid).revisions.map((revision) => revision.rev)).toEqual([1, 2, 3])
})

it('keeps the ledger: v1 sent back, v2 accepted, each answer bound to its revision', () => {
  const { store, add, deliver, reply, lastStatus } = open()
  const uid = add()
  const v1 = deliver(uid, { maturity: 'local-only' })
  expect(store.closeFacts(uid).revisions).toEqual([
    expect.objectContaining({ rev: 1, deliveryId: botItemEventId(v1.askId), outcome: 'pending' })
  ])
  reply(uid, v1.askId, BOT_ITEM_DELIVERY_REQUEST_CHANGES)
  // The hand-back names the delivery and revision it sent back.
  expect(lastStatus(uid).data).toMatchObject({
    to: 'working',
    effect: 'request_changes',
    delivery: botItemEventId(v1.askId),
    rev: 1
  })
  const v2 = deliver(uid, { maturity: 'merged' })
  reply(uid, v2.askId, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
  expect(lastStatus(uid).data).toMatchObject({
    to: 'done',
    cause: 'accept',
    delivery: botItemEventId(v2.askId),
    rev: 2
  })
  const facts = store.closeFacts(uid)
  expect(facts.acceptance).toMatchObject({ delivery: v2.askId })
  expect(facts.revisions).toEqual([
    expect.objectContaining({
      rev: 1,
      maturity: 'local-only',
      outcome: 'changes-requested',
      decision: 'request_changes',
      decidedBy: { kind: 'owner' }
    }),
    expect.objectContaining({
      rev: 2,
      maturity: 'merged',
      outcome: 'accepted',
      decision: 'accept',
      decidedBy: { kind: 'owner' }
    })
  ])
  expect(facts.revisions[1]).not.toHaveProperty('supersededAt')
})

it('reads the owner’s own words on a delivery as handing it back, not as an acceptance', () => {
  const { store, add, deliver, reply } = open()
  const uid = add()
  const v1 = deliver(uid)
  reply(uid, v1.askId, 'Close, but the retry count should be 3.')
  expect(store.getStatus(uid)).toBe('working')
  expect(store.closeFacts(uid).revisions).toEqual([
    expect.objectContaining({ rev: 1, outcome: 'changes-requested', decision: 'answer' })
  ])
  // That answer ends the round: what was linked before it is not the next delivery's.
  expect(store.closeFacts(uid).roundEnded).toBe(commentId(store, uid))
})

it('ends no round on the owner’s answer to a question that is no delivery', () => {
  const { store, add, reply, now } = open()
  const uid = add()
  const ask = { questions: [{ prompt: 'Which port?', options: [] }] }
  store.set(uid, { status: 'needs_you', ask }, BOT, now())
  reply(uid, store.get(uid)!.questionEvent!, '8080')
  expect(store.getStatus(uid)).toBe('working')
  expect(store.closeFacts(uid).roundEnded).toBeNull()
})

it('supersedes a waiting revision when the bot delivers a newer one', () => {
  const { store, add, deliver } = open()
  const uid = add()
  const v1 = deliver(uid)
  const v2 = deliver(uid, { maturity: 'pushed' })
  expect(store.closeFacts(uid).revisions).toEqual([
    expect.objectContaining({ rev: 1, outcome: 'superseded' }),
    expect.objectContaining({ rev: 2, outcome: 'pending', maturity: 'pushed' })
  ])
  expect(store.closeFacts(uid).revisions[0]?.supersededAt).toBeGreaterThan(0)
  expect(store.get(uid)!.questionEvent).toBe(v2.askId)
  expect(v1.askId).not.toBe(v2.askId)
})

it('stale-acceptance-after-new-revision: v1’s acceptance never closes the item once v2 work lands', () => {
  const { store, add, deliver, reply, lastStatus } = open()
  const uid = add()
  const v1 = deliver(uid, { maturity: 'pr-open' })
  reply(uid, v1.askId, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
  const accepted = lastStatus(uid)

  // Reopened for one more change, a new worker lands on it: v1's acceptance no longer covers the item.
  store.set(uid, { status: 'working' }, BOT)
  store.link(uid, [{ kind: 'dispatch', ref: 'ctx_2' }], BOT)
  const facts = store.closeFacts(uid)
  expect(facts.acceptance?.id).toBe(accepted.id)
  expect(facts.revisions).toEqual([
    expect.objectContaining({ rev: 1, outcome: 'superseded', decision: 'accept' })
  ])
  const stale = refusal(() => store.close(uid, 'done', undefined, BOT))
  expect(stale.code).toBe('owner_acceptance_required')
  expect(stale.message).toMatch(/They accepted delivery v1 \(e\d+\), but new work came after it/)
  expect(stale.message).toMatch(/deliver v2 for a fresh one/)
  expect(stale.data).toMatchObject({
    acceptance: {
      revision: { rev: 1, outcome: 'superseded' },
      acceptedDelivery: botItemEventId(v1.askId)
    }
  })
  // `set --status done` and `--force` are refused the same way.
  expect(refusal(() => store.set(uid, { status: 'done' }, BOT)).code).toBe(
    'owner_acceptance_required'
  )
  expect(
    refusal(() =>
      store.close(uid, 'done', undefined, BOT, undefined, undefined, {
        force: true,
        reason: 'The worker finished'
      })
    ).code
  ).toBe('owner_acceptance_required')

  // v2 goes to the owner as its own delivery; their Accept closes the item on v2.
  const v2 = deliver(uid, { maturity: 'merged' })
  expect(v2.outcome.delivery).toMatchObject({ rev: 2 })
  expect(refusal(() => store.close(uid, 'done', undefined, BOT)).message).toMatch(
    /waits on your owner's answer/
  )
  reply(uid, v2.askId, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
  expect(store.closeFacts(uid).revisions).toEqual([
    expect.objectContaining({ rev: 1, outcome: 'superseded', decision: 'accept' }),
    expect.objectContaining({ rev: 2, outcome: 'accepted', decision: 'accept' })
  ])
})

it('binds an acceptance to its revision: one naming an older delivery never closes on a newer one', () => {
  const revision = (rev: number, id: number) => ({
    rev,
    deliveryId: botItemEventId(id),
    deliveredAt: NOW + id,
    outcome: 'pending' as const
  })
  const facts: BotItemCloseFacts = {
    evidence: { workers: 1, prs: 0, attachments: 0 },
    declaredSelfClosing: false,
    latestDelivery: { id: 6, at: NOW + 6 },
    // Accepted after v2 was posted, but naming v1's delivery.
    acceptance: { id: 9, at: NOW + 9, delivery: 4 },
    autoClose: false,
    pendingAsk: false,
    roundEnded: null,
    revisions: [revision(1, 4), revision(2, 6)]
  }
  expect(isBotItemAcceptedCurrent(facts)).toBe(false)
  expect(
    isBotItemAcceptedCurrent({ ...facts, acceptance: { ...facts.acceptance!, delivery: 6 } })
  ).toBe(true)
  // The owner's own Done with no delivery waiting is an acceptance of the item as it stands.
  expect(
    isBotItemAcceptedCurrent({ ...facts, acceptance: { ...facts.acceptance!, delivery: null } })
  ).toBe(true)
})

it('supersedes an accepted revision once a linked worker settles after the acceptance', () => {
  const { store, add, deliver, reply } = open()
  const uid = add()
  const v1 = deliver(uid)
  reply(uid, v1.askId, BOT_ITEM_DELIVERY_ACCEPT)
  const [accepted] = store.closeFacts(uid).revisions
  expect(accepted).toMatchObject({ outcome: 'accepted' })
  const settled = settleBotItemDeliveryLedger([accepted!], accepted!.decidedAt! + 1)
  expect(settled).toEqual([
    expect.objectContaining({
      outcome: 'superseded',
      decision: 'accept',
      supersededAt: accepted!.decidedAt! + 1
    })
  ])
  // A worker that finished before the acceptance changes nothing.
  expect(settleBotItemDeliveryLedger([accepted!], accepted!.decidedAt! - 1)).toEqual([accepted])
  // The item's own view carries the settled ledger.
  const view = botItemGateView(
    store.closeFacts(uid),
    [
      {
        kind: 'dispatch',
        ref: 'ctx_1',
        latest: null,
        title: null,
        state: 'completed',
        host: null,
        startedAt: null,
        settledAt: accepted!.decidedAt! + 5,
        report: null,
        pr: null
      }
    ],
    false
  )
  expect(view.deliveries).toEqual([expect.objectContaining({ rev: 1, outcome: 'superseded' })])
})

it('reads deliveries from before revisions: numbered by their place, bound by the acceptance’s delivery', () => {
  const { db, store, add, deliver, reply } = open()
  const uid = add()
  const v1 = deliver(uid)
  reply(uid, v1.askId, BOT_ITEM_DELIVERY_REQUEST_CHANGES)
  const v2 = deliver(uid)
  reply(uid, v2.askId, BOT_ITEM_DELIVERY_ACCEPT)
  // What a host before revisions wrote: no revision on the delivery, none on the owner's moves.
  db.prepare(
    `UPDATE item_events SET data = json_remove(data, '$.revision', '$.rev', '$.delivery')
       WHERE item_uid = ? AND (kind = 'commented' OR json_extract(data, '$.effect') = 'request_changes')`
  ).run(uid)
  db.prepare(
    `UPDATE item_events SET data = json_remove(data, '$.rev')
       WHERE item_uid = ? AND kind = 'status'`
  ).run(uid)
  const facts = store.closeFacts(uid)
  expect(facts.revisions).toEqual([
    expect.objectContaining({
      rev: 1,
      deliveryId: botItemEventId(v1.askId),
      outcome: 'changes-requested',
      decision: 'request_changes'
    }),
    expect.objectContaining({ rev: 2, deliveryId: botItemEventId(v2.askId), outcome: 'accepted' })
  ])
  expect(facts.revisions[0]).not.toHaveProperty('maturity')
  // The next delivery continues the numbering.
  store.set(uid, { status: 'working' }, BOT)
  expect(deliver(uid).outcome.delivery).toMatchObject({ rev: 3 })
})
