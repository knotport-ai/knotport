import { expect, it } from 'vitest'
import { makeTestBotItem } from './bot-item.test-fixture'
import type { BotItemsListRead } from './bot-item-schema'
import { loadBotItemsList } from './bot-items-list-load'

// The older deliveries a list names are the newest read's, however little of the list that read took.

const item = makeTestBotItem(1)
const OLDER = [{ uid: item.uid, questionId: 'e4' }]
const read = (parts: Partial<BotItemsListRead> = {}): BotItemsListRead => ({
  items: [item],
  counts: { working: 1 },
  seenEventId: 'e0',
  ...parts
})
const load = (previous: BotItemsListRead, answer: BotItemsListRead, uids: string[] | null) =>
  loadBotItemsList(async () => answer, previous, {
    whole: uids === null,
    parts: uids ?? [],
    more: false
  })

it('takes them from a read of the changed items alone, and drops them once it names none', async () => {
  const shown = await load(read(), read({ olderDeliveries: OLDER }), [item.uid])
  expect(shown.olderDeliveries).toEqual(OLDER)
  expect(await load(shown, read({ olderDeliveries: [...OLDER] }), [item.uid])).toBe(shown)
  expect(await load(shown, read(), [item.uid])).not.toHaveProperty('olderDeliveries')
})

it('takes them from a whole read whose first page is otherwise as loaded', async () => {
  const shown = await load(read(), read({ olderDeliveries: OLDER }), null)
  expect(shown.olderDeliveries).toEqual(OLDER)
  expect(await load(shown, read({ olderDeliveries: [...OLDER] }), null)).toBe(shown)
  expect(await load(shown, read(), null)).not.toHaveProperty('olderDeliveries')
})
