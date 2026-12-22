import { afterEach, describe, expect, it } from 'vitest'
import { botItemEventId } from '../../shared/bots/bot-items'
import { botItemDeliveryAsk } from '../../shared/bots/bot-item-delivery'
import SyncDatabase from '../sqlite/sync-database'
import { BotItemError } from './bot-item-error'
import { ensureItemReviews } from './bot-item-review'
import { ensureKeptWaitingAsks } from './bot-item-waiting-ask-keep'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { migrateBotItems } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'

// Dismiss as the store keeps it: a delivery closes without acceptance, a question ends unanswered, and
// no event it writes owes the bot mail.

const BOT: BotItemBotActor = { kind: 'bot', botId: 'builder', chatId: 'chat' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }

const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function open() {
  const db = new SyncDatabase(':memory:')
  migrateBotItems(db)
  ensureKeptWaitingAsks(db)
  ensureItemReviews(db)
  const store = new BotItemsStore(db, false)
  stores.push(store)
  let at = 1_800_000_000_000
  const add = (chatId = BOT.chatId) =>
    store.add(
      {
        ownerBotId: BOT.botId,
        chatId,
        source: { kind: 'home', title: null },
        title: 'Fix the flaky test',
        status: 'working',
        links: []
      },
      { ...BOT, chatId },
      at++
    ).uid
  const askId = (uid: string) => store.get(uid)!.questionEvent!
  const deliver = (uid: string) => {
    store.set(
      uid,
      { status: 'needs_you', ask: botItemDeliveryAsk('Fixed; see the diff.'), revision: {} },
      BOT,
      at++
    )
    return askId(uid)
  }
  const ask = (uid: string, ...prompts: string[]) => {
    store.set(
      uid,
      {
        status: 'needs_you',
        ask: {
          questions: prompts.map((prompt) => ({
            prompt,
            options: [{ label: 'Yes' }, { label: 'No' }]
          }))
        }
      },
      BOT,
      at++
    )
    return askId(uid)
  }
  const accept = (uid: string) => store.ownerStatus({ uids: [uid], to: 'done' }, OWNER, at++)
  const lastEvent = (uid: string) => store.events(uid, 0, 200).at(-1)!
  const reviews = () => db.prepare('SELECT * FROM item_reviews').all()
  return { store, add, deliver, ask, accept, lastEvent, reviews, now: () => at++ }
}

describe('ownerDismiss', () => {
  it('closes a delivery as dismissed, not accepted, and owes the bot nothing', () => {
    const { store, add, deliver, lastEvent, reviews, now } = open()
    const uid = add()
    const delivery = deliver(uid)
    const { items } = store.ownerDismiss([uid], OWNER, now())
    expect(items).toEqual([{ uid, eventId: lastEvent(uid).id }])
    expect(store.get(uid)).toMatchObject({ status: 'done' })
    expect(store.get(uid)!.closedAt).not.toBeNull()
    expect(lastEvent(uid).data).toEqual({
      from: 'needs_you',
      to: 'done',
      cause: 'dismissed',
      delivery: botItemEventId(delivery),
      rev: 1
    })
    expect(store.closeFacts(uid).revisions).toMatchObject([
      { rev: 1, outcome: 'dismissed', decidedBy: { kind: 'owner' } }
    ])
    expect(store.owedMail(0).mails).toEqual([])
    expect(reviews()).toEqual([])
  })

  it('returns a question to In progress with its lines skipped and nothing left to answer', () => {
    const { store, add, ask, lastEvent, reviews, now } = open()
    const uid = add()
    const question = ask(uid, 'Ship today?', 'Tell the team?')
    store.ownerDismiss([uid], OWNER, now())
    expect(store.get(uid)).toMatchObject({ status: 'working', questionEvent: null })
    expect(lastEvent(uid).data).toEqual({
      from: 'needs_you',
      to: 'working',
      cause: 'dismissed',
      question: botItemEventId(question),
      skipped: ['Ship today?', 'Tell the team?']
    })
    const rows = store.viewRows([uid], true)
    expect(rows.waitingAsks).toEqual({})
    expect(rows.dismissed).toEqual([uid])
    // The answer path queues a decision for the bot; a dismissal owes it nothing.
    expect(rows.reviews).toBeUndefined()
    expect(reviews()).toEqual([])
    expect(store.owedMail(0).mails).toEqual([])
  })

  it('forgets the dismissal once the item moves on', () => {
    const { store, add, ask, now } = open()
    const uid = add()
    ask(uid, 'Ship today?')
    store.ownerDismiss([uid], OWNER, now())
    store.set(uid, { status: 'planned' }, BOT, now())
    store.set(uid, { status: 'working' }, BOT, now())
    expect(store.viewRows([uid]).dismissed).toBeUndefined()
  })

  it('changes nothing for a repeat, a closed item, or one that asks nothing', () => {
    const { store, add, deliver, ask, now } = open()
    const [delivered, asked, idle] = [add(), add(), add()]
    deliver(delivered)
    ask(asked, 'Ship today?')
    const uids = [delivered, asked, idle, asked]
    expect(store.ownerDismiss(uids, OWNER, now()).items.map((item) => item.eventId)).toEqual([
      expect.any(Number),
      expect.any(Number),
      null
    ])
    const versions = uids.map((uid) => store.get(uid)!.version)
    expect(store.ownerDismiss(uids, OWNER, now()).items).toEqual(
      [delivered, asked, idle].map((uid) => ({ uid, eventId: null, unchanged: true }))
    )
    expect(uids.map((uid) => store.get(uid)!.version)).toEqual(versions)
  })

  it('refuses the whole batch when a named question has since been replaced', () => {
    const { store, add, deliver, ask, now } = open()
    const [replaced, waiting] = [add(), add()]
    const seen = ask(replaced, 'Ship today?')
    ask(replaced, 'Ship tomorrow?')
    const delivery = deliver(waiting)
    const dismiss = () =>
      store.ownerDismiss([waiting, replaced], OWNER, now(), {
        [waiting]: botItemEventId(delivery),
        [replaced]: botItemEventId(seen)
      })
    expect(dismiss).toThrow(BotItemError)
    expect(dismiss).toThrow(/no longer waiting on that question/)
    expect(store.get(waiting)!.status).toBe('needs_you')
    expect(store.get(replaced)!.status).toBe('needs_you')
  })

  it('takes a repeat for a question it already dismissed, leaving a newer one waiting', () => {
    const { store, add, ask, now } = open()
    const uid = add()
    const seen = { [uid]: botItemEventId(ask(uid, 'Ship today?')) }
    store.ownerDismiss([uid], OWNER, now(), seen)
    ask(uid, 'Ship tomorrow?')
    expect(store.ownerDismiss([uid], OWNER, now(), seen).items).toEqual([
      { uid, eventId: null, unchanged: true }
    ])
    expect(store.get(uid)!.status).toBe('needs_you')
  })

  it('leaves a later delivery its own outcome', () => {
    const { store, add, deliver, now } = open()
    const uid = add()
    deliver(uid)
    store.ownerDismiss([uid], OWNER, now())
    store.ownerStatus({ uids: [uid], to: 'working' }, OWNER, now())
    deliver(uid)
    expect(store.closeFacts(uid).revisions).toMatchObject([
      { rev: 1, outcome: 'dismissed' },
      { rev: 2, outcome: 'pending' }
    ])
  })
})

describe('olderDeliveries', () => {
  it('lists only deliveries their own chat has since settled a later one after', () => {
    const { store, add, deliver, ask, accept, now } = open()
    const [older, question, settled, newest, elsewhere] = [
      add(),
      add(),
      add(),
      add(),
      add('side-chat')
    ]
    const olderId = deliver(older)
    deliver(elsewhere)
    ask(question, 'Ship today?')
    deliver(settled)
    deliver(newest)
    expect(store.olderDeliveries({ botId: BOT.botId }, now())).toEqual([])
    accept(settled)
    const expected = [{ uid: older, questionId: botItemEventId(olderId) }]
    expect(store.olderDeliveries({ botId: BOT.botId }, now())).toEqual(expected)
    expect(store.olderDeliveries({ botId: BOT.botId, chatIds: ['chat'] }, now())).toEqual(expected)
    expect(store.olderDeliveries({ botId: BOT.botId, chatIds: ['side-chat'] }, now())).toEqual([])
    expect(store.olderDeliveries({ botId: 'other' }, now())).toEqual([])
    store.ownerDismiss([older], OWNER, now())
    expect(store.olderDeliveries({ botId: BOT.botId }, now())).toEqual([])
  })

  it('never counts a dismissed delivery as the later one', () => {
    const { store, add, deliver, now } = open()
    const [older, later] = [add(), add()]
    deliver(older)
    deliver(later)
    store.ownerDismiss([later], OWNER, now())
    expect(store.olderDeliveries({ botId: BOT.botId }, now())).toEqual([])
  })
})
