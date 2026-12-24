import { describe, expect, it } from 'vitest'
import { makeTestBotItem } from './bot-item.test-fixture'
import { groupBotItems, groupBotsItems } from './bot-item-groups'
import { rolledUpBotItems } from './bot-item-lineage'

const parent = makeTestBotItem(1, { status: 'working' })
const child = makeTestBotItem(2, { status: 'working', parentItemId: parent.uid })
const grandchild = makeTestBotItem(3, { status: 'waiting', parentItemId: child.uid })

describe('rolledUpBotItems', () => {
  it('leaves every open descendant to the topmost open item', () => {
    expect([...rolledUpBotItems([grandchild, child, parent])]).toEqual([
      [grandchild.uid, parent.uid],
      [child.uid, parent.uid]
    ])
  })

  it('finds a parent by the run that made it', () => {
    const made = makeTestBotItem(4, { status: 'working', parentRunId: parent.uid })
    expect(rolledUpBotItems([parent, made]).get(made.uid)).toBe(parent.uid)
  })

  it.each([
    ['its parent is not listed', [child]],
    ['its parent is closed', [{ ...parent, status: 'done' as const }, child]],
    ['it asks its owner something', [parent, { ...child, status: 'needs_you' as const }]],
    ['it is closed itself', [parent, { ...child, status: 'done' as const }]],
    ['the records point in a circle', [{ ...parent, parentItemId: child.uid }, child]]
  ])('keeps an item’s own row when %s', (_why, items) => {
    expect(rolledUpBotItems(items).has(child.uid)).toBe(false)
  })
})

it('lists handed-on work once across the lists of two bots', () => {
  const now = parent.lastActivityAt + 1
  const list = (items: (typeof parent)[]) => ({ items, staleDays: null, seenEventId: '' })
  expect(groupBotsItems([list([parent]), list([child])], now).working).toEqual([parent])
  // Set aside, the parent's row is no place to look for work still going on.
  const snoozed = { ...parent, snoozedUntil: now + 1_000 }
  expect(groupBotItems([snoozed, child], null, now, '').working).toEqual([child])
})
