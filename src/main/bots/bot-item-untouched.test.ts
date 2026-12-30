import { afterEach, beforeEach, expect, it } from 'vitest'
import type { BotItemOwnerActor } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'

const agent = { kind: 'bot', botId: 'docs', chatId: 'home' } as const
const OWNER: BotItemOwnerActor = { kind: 'owner' }
const NOTE = 'Asked somewhere else now.'

let store: BotItemsStore
const uid = 'item-1'
beforeEach(() => {
  store = BotItemsStore.open(':memory:')
  store.add(
    {
      uid,
      ownerBotId: agent.botId,
      chatId: agent.chatId,
      source: { kind: 'home', title: null },
      title: 'Update the setup guide',
      status: 'planned',
      links: []
    },
    agent,
    10
  )
  store.set(
    uid,
    { status: 'needs_you', ask: { questions: [{ prompt: 'Go ahead?', options: [] }] } },
    agent,
    20
  )
})
afterEach(() => store.dispose())

const snoozes = (until: number | null, now: number) =>
  store.ownerSnooze(
    { items: [{ uid, othersLastEventId: store.get(uid)!.lastEventId }], until },
    OWNER,
    now
  )

it('closes one only its bot has touched, once, and says so in its history', () => {
  const version = store.untouchedVersion(uid, 30)
  expect(version).toBe(store.get(uid)!.version)
  expect(store.closeUntouched(uid, version, NOTE, 40)).toBe('closed')
  expect(store.get(uid)).toMatchObject({ status: 'canceled' })
  expect(store.events(uid, 0, 10).at(-1)).toMatchObject({
    kind: 'status',
    actor: agent,
    data: { from: 'needs_you', to: 'canceled', note: NOTE }
  })
  expect(store.owedMail(0).mails).toEqual([])
  expect(store.closeUntouched(uid, version, NOTE, 50)).toBe('gone')
  expect(store.closeUntouched('nothing', null, NOTE, 50)).toBe('gone')
})

it.each([
  ['a comment', () => store.ownerComment(uid, 'Why?', OWNER, [], 30, 'r1', undefined, true)],
  ['an answer', () => store.ownerComment(uid, 'Yes', OWNER, [], 30, 'r1')],
  ['a dismissal', () => store.ownerDismiss([uid], OWNER, 30)],
  ['a snooze', () => snoozes(1000, 30)]
])('keeps one its owner touched with %s', (_what, touch) => {
  const version = store.untouchedVersion(uid, 25)
  touch()
  const before = store.get(uid)!
  expect(store.untouchedVersion(uid, 40)).toBeNull()
  expect(store.closeUntouched(uid, version, NOTE, 40)).toBe('kept')
  // Without a version to hold it to, its history still does.
  expect(store.closeUntouched(uid, null, NOTE, 40)).toBe('kept')
  expect(store.get(uid)).toMatchObject({ status: before.status, version: before.version })
})

it('closes one that asks for something that ended, but not one its owner already moved on', () => {
  store.ownerComment(uid, 'Why?', OWNER, [], 30, 'r1', undefined, true)
  snoozes(1000, 35)
  expect(store.closeAsking(uid, NOTE, 40)).toBe('closed')
  expect(store.get(uid)).toMatchObject({ status: 'canceled' })
  expect(store.events(uid, 0, 10).at(-1)).toMatchObject({ actor: agent, data: { note: NOTE } })
  expect(store.closeAsking(uid, NOTE, 50)).toBe('gone')
  expect(store.closeAsking('nothing', NOTE, 50)).toBe('gone')
  store.set(uid, { status: 'working' }, agent, 60)
  expect(store.closeAsking(uid, NOTE, 70)).toBe('gone')
  expect(store.get(uid)).toMatchObject({ status: 'working' })
})

it('keeps one that changed since it was looked at, whoever changed it', () => {
  const version = store.untouchedVersion(uid, 25)
  store.comment(uid, 'I found one more page.', agent, [], 30)
  expect(store.closeUntouched(uid, version, NOTE, 40)).toBe('kept')
  expect(store.closeUntouched(uid, store.untouchedVersion(uid, 40), NOTE, 50)).toBe('closed')
})

it('reads a snooze that ran out as the question it hid, still untouched', () => {
  snoozes(100, 30)
  expect(store.untouchedVersion(uid, 99)).toBeNull()
  expect(store.untouchedVersion(uid, 100)).toBe(store.get(uid)!.version)
})
