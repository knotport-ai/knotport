import { afterEach, expect, it } from 'vitest'
import { botItemEventId } from '../../shared/bots/bot-items'
import {
  BOT_ITEM_DELIVERY_ACCEPT,
  BOT_ITEM_DELIVERY_REQUEST_CHANGES,
  botItemDeliveryAsk
} from '../../shared/bots/bot-item-delivery'
import type { BotItemDeliveryMaturity } from '../../shared/bots/bot-item-delivery-revision'
import SyncDatabase from '../sqlite/sync-database'
import type { BotItemActor } from '../../shared/bots/bot-items'
import { BotItemError } from './bot-item-error'
import { ensureKeptWaitingAsks } from './bot-item-waiting-ask-keep'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { migrateBotItems } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'

// The store's side of the owner's acceptance gate: a bot may not mark a deliverable item done itself,
// by `close` or by `set --status done`. A delivery accepted closes the item as the owner's; Request
// changes hands it back; a self-closing lookup, or an item the owner let the bot close, closes itself.

const NOW = 1_800_000_000_000
const BOT: BotItemBotActor = { kind: 'bot', botId: 'builder', chatId: 'chat' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }
const WORKER = { kind: 'dispatch', ref: 'ctx_1' } as const

/** A store that can write any event as anyone: what a forged claim on the item looks like. */
class ForgingStore extends BotItemsStore {
  forge(uid: string, actor: BotItemActor, data: Record<string, unknown>, now: number): number {
    return this.transaction(() => this.appendEvent(uid, 'edited', actor, data, false, now))
  }
}

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function open() {
  const db = new SyncDatabase(':memory:')
  migrateBotItems(db)
  ensureKeptWaitingAsks(db)
  const store = new ForgingStore(db, false)
  stores.push(store)
  let at = NOW
  const add = (
    links: (typeof WORKER)[] = [],
    fields: { selfClosing?: boolean; title?: string } = {}
  ) =>
    store.add(
      {
        ownerBotId: BOT.botId,
        chatId: BOT.chatId,
        source: { kind: 'home', title: null },
        title: fields.title ?? 'Fix the flaky test',
        status: 'working',
        links,
        ...(fields.selfClosing === undefined ? {} : { selfClosing: fields.selfClosing })
      },
      BOT,
      at++
    ).uid
  const deliver = (uid: string, summary = 'Fixed; see the diff.') => {
    store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk(summary) }, BOT, at++)
    return store.get(uid)!.questionEvent!
  }
  // A one-question ask's quick reply is its label alone (botItemQuickReplyText).
  const reply = (uid: string, askId: number, label: string) =>
    store.ownerComment(uid, label, OWNER, [], at++, undefined, askId)
  const last = (uid: string) => store.events(uid, 0, 200).findLast((e) => e.kind === 'status')!
  return { store, add, deliver, reply, last, now: () => at++ }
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
  throw new Error('expected the write to be refused')
}

it('refuses a bot marking a deliverable item done, by close and by set, whatever it declares', () => {
  const { store, add } = open()
  const uid = add([WORKER])
  const closed = refusal(() => store.close(uid, 'done', 'Shipped', BOT))
  expect(closed.code).toBe('owner_acceptance_required')
  expect(closed.message).toMatch(/it has 1 worker\./)
  expect(closed.message).toMatch(/bot item deliver 1 --summary/)
  expect(closed.message).toMatch(/--force does not apply/)
  expect(closed.message).not.toMatch(/--self-closing/)
  expect(closed.data).toMatchObject({
    acceptance: { deliverable: true, evidence: { workers: 1, prs: 0, attachments: 0 } }
  })
  expect(refusal(() => store.set(uid, { status: 'done' }, BOT)).code).toBe(
    'owner_acceptance_required'
  )
  // Force is for open work; it never stands in for the owner.
  expect(
    refusal(() =>
      store.close(uid, 'done', undefined, BOT, undefined, NOW, { force: true, reason: 'Trust me' })
    ).code
  ).toBe('owner_acceptance_required')
  // Nor can the bot declare it self-closing once a worker is on it.
  const declared = refusal(() => store.set(uid, { selfClosing: true }, BOT))
  expect(declared.code).toBe('invalid_argument')
  expect(store.getStatus(uid)).toBe('working')

  // Undeclared and bare, an item is still handed over: the refusal says how to declare a lookup.
  const bare = add([])
  const refused = refusal(() => store.close(bare, 'done', undefined, BOT))
  expect(refused.message).toMatch(/handed over for acceptance unless declared self-closing/)
  expect(refused.message).toMatch(/bot item set 2 --self-closing/)
  // Canceling is not closing as done: no acceptance needed.
  store.close(bare, 'canceled', 'Dropped', BOT)
  expect(store.getStatus(bare)).toBe('canceled')
})

it('closes a delivered item as the owner’s acceptance, naming the delivery it accepted', () => {
  const { store, add, deliver, reply, last } = open()
  const uid = add([WORKER])
  const askId = deliver(uid)
  expect(store.get(uid)).toMatchObject({ status: 'needs_you', questionEvent: askId })
  expect(store.viewRows([uid]).questions[uid]?.data).toMatchObject({
    ask: { intent: 'verify', delivery: true, context: 'Fixed; see the diff.' }
  })
  const facts = store.closeFacts(uid)
  expect(facts).toMatchObject({ latestDelivery: { id: askId }, acceptance: null, pendingAsk: true })
  // Waiting on the owner, the bot cannot close over its own delivery.
  expect(refusal(() => store.close(uid, 'done', undefined, BOT)).message).toMatch(
    /waits on your owner's answer/
  )

  reply(uid, askId, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
  expect(last(uid)).toMatchObject({
    kind: 'status',
    actor: OWNER,
    data: { from: 'needs_you', to: 'done', cause: 'accept', delivery: botItemEventId(askId) }
  })
  expect(store.closeFacts(uid).acceptance).toEqual({
    id: last(uid).id,
    at: last(uid).createdAt,
    delivery: askId
  })
  // Their quick reply is a comment of theirs, so the bot hears it.
  expect(
    store.events(uid, 0, 200).filter((e) => e.kind === 'commented' && e.actor.kind === 'owner')
  ).toMatchObject([{ data: { text: BOT_ITEM_DELIVERY_ACCEPT, answers: botItemEventId(askId) } }])

  // Marking a delivered item done from the item is the same acceptance.
  const other = add([WORKER], { title: 'Second' })
  const otherAsk = deliver(other)
  store.ownerStatus({ uids: [other], to: 'done' }, OWNER)
  expect(last(other).data).toMatchObject({
    to: 'done',
    cause: 'accept',
    delivery: botItemEventId(otherAsk)
  })
  // And the owner's Done on an item with no delivery waiting is still their acceptance.
  const plain = add([WORKER], { title: 'Third' })
  store.ownerStatus({ uids: [plain], to: 'done' }, OWNER)
  expect(last(plain).data).toEqual({ from: 'working', to: 'done', cause: 'accept' })
})

it('hands the item back on Request changes, and a later delivery needs its own acceptance', () => {
  const { store, add, deliver, reply, last } = open()
  const uid = add([WORKER])
  const first = deliver(uid)
  reply(uid, first, BOT_ITEM_DELIVERY_REQUEST_CHANGES)
  expect(store.getStatus(uid)).toBe('working')
  expect(last(uid)).toMatchObject({
    kind: 'status',
    actor: OWNER,
    data: { from: 'needs_you', to: 'working', cause: 'answer', effect: 'request_changes' }
  })
  expect(store.closeFacts(uid).acceptance).toBeNull()
  expect(refusal(() => store.close(uid, 'done', undefined, BOT)).code).toBe(
    'owner_acceptance_required'
  )

  // Delivered again and accepted, it closes; reopened with a new hand-over, the old acceptance is spent.
  const second = deliver(uid, 'Reworked as asked.')
  reply(uid, second, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
  const accepted = last(uid)
  store.ownerStatus({ uids: [uid], to: 'working' }, OWNER)
  expect(store.closeFacts(uid).acceptance?.id).toBe(accepted.id)
  store.link(uid, [{ kind: 'pr', ref: 'acme/app#7' }], BOT)
  const stale = refusal(() => store.close(uid, 'done', undefined, BOT))
  expect(stale.code).toBe('owner_acceptance_required')
  expect(stale.message).toMatch(/the work moved on since they last accepted/)
  expect(store.closeFacts(uid)).toMatchObject({
    acceptance: { id: accepted.id },
    evidence: { workers: 1, prs: 1 }
  })
  // A bot comment with a file is a hand-over too; the owner's files are not.
  const third = deliver(uid, 'Rebased onto the PR.')
  reply(uid, third, BOT_ITEM_DELIVERY_ACCEPT)
  expect(store.getStatus(uid)).toBe('done')
})

it('lets a self-closing lookup close itself until evidence lands on it', () => {
  const { store, add, now } = open()
  const lookup = add([], { selfClosing: true })
  expect(store.events(lookup, 0, 10)[0]).toMatchObject({
    kind: 'made',
    data: { selfClosing: true }
  })
  expect(store.closeFacts(lookup)).toMatchObject({ declaredSelfClosing: true, autoClose: null })
  store.close(lookup, 'done', 'Answered in chat', BOT)
  expect(store.getStatus(lookup)).toBe('done')

  // Declared, then a worker linked: deliverable after all.
  const worked = add([], { selfClosing: true })
  store.link(worked, [WORKER], BOT)
  expect(refusal(() => store.close(worked, 'done', undefined, BOT)).message).toMatch(
    /it has 1 worker\./
  )
  // Declared on creation with a worker: refused outright.
  expect(
    refusal(() =>
      store.add(
        {
          ownerBotId: BOT.botId,
          chatId: BOT.chatId,
          source: { kind: 'home', title: null },
          title: 'Not a lookup',
          status: 'working',
          links: [WORKER],
          selfClosing: true
        },
        BOT,
        now()
      )
    ).code
  ).toBe('invalid_argument')

  // Declared later by `set --self-closing`, and withdrawn again.
  const later = add([])
  store.set(later, { selfClosing: true }, BOT, now())
  expect(store.events(later, 0, 10).at(-1)).toMatchObject({
    kind: 'edited',
    data: { fields: { selfClosing: { from: false, to: true } } }
  })
  expect(store.closeFacts(later).declaredSelfClosing).toBe(true)
  store.set(later, { selfClosing: false }, BOT, now())
  expect(store.closeFacts(later).declaredSelfClosing).toBe(false)
  expect(refusal(() => store.close(later, 'done', undefined, BOT)).code).toBe(
    'owner_acceptance_required'
  )
  store.set(later, { selfClosing: true, status: 'done' }, BOT, now())
  expect(store.getStatus(later)).toBe('done')
})

it('closes on the owner’s leave alone: a bot cannot grant itself autoClose', () => {
  const { store, add, now } = open()
  const uid = add([WORKER])
  const granted = store.ownerAutoClose(uid, true, OWNER, now())
  expect(granted.eventId).not.toBeNull()
  expect(store.events(uid, 0, 10).at(-1)).toMatchObject({
    kind: 'edited',
    actor: OWNER,
    data: { fields: { autoClose: { from: false, to: true } } }
  })
  expect(store.ownerAutoClose(uid, true, OWNER, now())).toMatchObject({ unchanged: true })
  expect(store.closeFacts(uid).autoClose).toBe(true)
  expect(store.showRows(uid, 0, 50).facts?.autoClose).toBe(true)
  // Taken back, the gate is up again.
  store.ownerAutoClose(uid, false, OWNER, now())
  expect(store.closeFacts(uid).autoClose).toBe(false)
  expect(refusal(() => store.close(uid, 'done', undefined, BOT)).code).toBe(
    'owner_acceptance_required'
  )
  store.ownerAutoClose(uid, true, OWNER, now())
  store.close(uid, 'done', 'Checks passed', BOT)
  expect(store.getStatus(uid)).toBe('done')
  expect(refusal(() => store.ownerAutoClose(uid, true, OWNER, now())).code).toBe('item_closed')

  // A bot's own `edited` event claiming autoClose counts for nothing.
  const forged = add([WORKER])
  store.forge(forged, BOT, { fields: { autoClose: { from: false, to: true } } }, now())
  expect(store.closeFacts(forged).autoClose).toBeNull()
  expect(refusal(() => store.close(forged, 'done', undefined, BOT)).code).toBe(
    'owner_acceptance_required'
  )
})

it('keeps a Needs you item open while the bot’s own ask waits on the owner', () => {
  const { store, add, now } = open()
  const uid = add([], { selfClosing: true })
  store.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Which port?', options: [] }] } },
    BOT,
    now()
  )
  const waiting = refusal(() => store.close(uid, 'done', undefined, BOT))
  expect(waiting.code).toBe('owner_acceptance_required')
  expect(waiting.message).toMatch(/waits on your owner's answer/)
  expect(waiting.message).toMatch(/--force --reason/)
  // Self-closing, `--force --reason` closes it over the open ask; a deliverable item never does.
  store.close(uid, 'done', undefined, BOT, undefined, now(), { force: true, reason: 'Moot now' })
  expect(store.getStatus(uid)).toBe('done')

  const deliverable = add([WORKER])
  store.set(
    deliverable,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Which port?', options: [] }] } },
    BOT,
    now()
  )
  const held = refusal(() =>
    store.close(deliverable, 'done', undefined, BOT, undefined, now(), {
      force: true,
      reason: 'Moot now'
    })
  )
  expect(held.code).toBe('owner_acceptance_required')
  expect(held.message).toMatch(/--force does not close it/)
  // Answered, it is back with the bot, still deliverable: still the owner's to accept.
  store.ownerComment(
    deliverable,
    '8080',
    OWNER,
    [],
    now(),
    undefined,
    store.get(deliverable)!.questionEvent!
  )
  expect(store.getStatus(deliverable)).toBe('working')
  expect(refusal(() => store.close(deliverable, 'done', undefined, BOT)).code).toBe(
    'owner_acceptance_required'
  )
})

it('lets the bot’s setting decide, and the owner’s word on one item over it, both ways', () => {
  const { store, add, now } = open()
  const closes = add([WORKER])
  store.close(closes, 'done', 'Merged', BOT, undefined, now(), { deliveriesClose: true })
  expect(store.getStatus(closes)).toBe('done')

  const held = add([WORKER])
  store.ownerAutoClose(held, false, OWNER, now(), true)
  expect(
    refusal(() =>
      store.close(held, 'done', undefined, BOT, undefined, now(), { deliveriesClose: true })
    ).code
  ).toBe('owner_acceptance_required')

  const asks = add([WORKER])
  expect(
    refusal(() =>
      store.close(asks, 'done', undefined, BOT, undefined, now(), { deliveriesClose: false })
    ).code
  ).toBe('owner_acceptance_required')
  store.ownerAutoClose(asks, true, OWNER, now(), false)
  store.close(asks, 'done', 'Merged', BOT, undefined, now(), { deliveriesClose: false })
  expect(store.getStatus(asks)).toBe('done')
})

it('takes Needs you only with a question for the owner', () => {
  const { store, add, now } = open()
  const uid = add([])
  for (const words of [{}, { comment: 'Have a look at the draft?' }]) {
    const refused = refusal(() => store.set(uid, { status: 'needs_you', ...words }, BOT, now()))
    expect(refused.code).toBe('invalid_argument')
    expect(refused.message).toMatch(/--ask/)
  }
  expect(store.getStatus(uid)).toBe('working')
})

type Maturity = BotItemDeliveryMaturity | null

/** A delivery the bot then moves back to In progress without an answer, and each way to close it. */
function movedOn(maturity: Maturity, fields: { selfClosing?: boolean; autoClose?: boolean } = {}) {
  const box = open()
  const { store, add, now } = box
  const uid = add([], { selfClosing: fields.selfClosing })
  if (fields.autoClose) {
    store.ownerAutoClose(uid, true, OWNER, now())
  }
  const deliver = (next: Maturity) => {
    const revision = next ? { maturity: next } : {}
    store.set(uid, { status: 'needs_you', ask: botItemDeliveryAsk('Fixed.'), revision }, BOT, now())
    return store.get(uid)!.questionEvent!
  }
  const askId = deliver(maturity)
  const moveOn = () => store.set(uid, { status: 'working' }, BOT, now())
  const force = { force: true, reason: 'Trust me' }
  const close = (forced = false) =>
    store.close(uid, 'done', undefined, BOT, undefined, now(), {
      deliveriesClose: true,
      ...(forced ? force : {})
    })
  const set = (forced = false) =>
    store.set(uid, { status: 'done', deliveriesClose: true, ...(forced ? force : {}) }, BOT, now())
  return { ...box, uid, askId, deliver, moveOn, close, set }
}

it.each([
  [null, {}],
  ['pushed', {}],
  [null, { autoClose: true }],
  ['pushed', { autoClose: true }],
  [null, { selfClosing: true }],
  ['pushed', { selfClosing: true }],
  ['local-only', { selfClosing: true }]
] as const)(
  'never lets a bot close a %s delivery its owner has not answered by moving the item on: %j',
  (maturity, fields) => {
    const { store, uid, moveOn, close, set } = movedOn(maturity, fields)
    // Still in Needs you, where force closes a self-closing item over an ordinary question.
    for (const write of [() => close(true), () => set(true)]) {
      expect(refusal(write).message).toMatch(/--force does not close it: its latest delivery waits/)
    }
    moveOn()
    expect(store.closeFacts(uid)).toMatchObject({
      pendingAsk: false,
      revisions: [{ rev: 1, outcome: 'pending' }]
    })
    for (const write of [close, set, () => close(true), () => set(true)]) {
      const refused = refusal(write)
      expect(refused.code).toBe('owner_acceptance_required')
      expect(refused.message).toContain(
        maturity ? `is ${maturity}` : 'does not say how far its work got'
      )
      expect(refused.message).toMatch(/Delivery v1 \(e\d+\) waits on their acceptance/)
      expect(refused.data).toMatchObject({ acceptance: { autoClose: false } })
    }
    expect(store.getStatus(uid)).toBe('working')
  }
)

it.each(['close', 'set'] as const)(
  'lets a bot close by %s what was never delivered, was answered, or was delivered again',
  (entry) => {
    for (const maturity of [null, 'pushed'] as const) {
      const again = movedOn(maturity)
      again.deliver('merged')
      again.moveOn()
      again[entry]()
      expect(again.store.getStatus(again.uid)).toBe('done')

      const answered = movedOn(maturity)
      answered.reply(answered.uid, answered.askId, 'I merged it, thanks.')
      answered[entry]()
      expect(answered.store.getStatus(answered.uid)).toBe('done')

      const accepted = movedOn(maturity)
      accepted.reply(accepted.uid, accepted.askId, BOT_ITEM_DELIVERY_ACCEPT)
      accepted.moveOn()
      accepted[entry]()
      expect(accepted.store.getStatus(accepted.uid)).toBe('done')
    }
    // Its pull request merged since: the RPC guard reads that before this gate lets it through.
    const open = movedOn('pr-open', { autoClose: true })
    open.moveOn()
    open[entry]()
    expect(open.store.getStatus(open.uid)).toBe('done')

    const { store, add, now } = open
    const lookup = add([], { selfClosing: true })
    if (entry === 'close') {
      store.close(lookup, 'done', undefined, BOT, undefined, now())
    } else {
      store.set(lookup, { status: 'done' }, BOT, now())
    }
    expect(store.getStatus(lookup)).toBe('done')
  }
)
