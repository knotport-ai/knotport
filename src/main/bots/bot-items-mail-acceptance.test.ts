import { expect, it } from 'vitest'
import { acceptanceNextLines } from './bot-items-mail-acceptance'
import type { BotItemEventRecord } from './bot-items-schema'

// The acceptance lines in a bot's mail name the revision its owner decided, and the one to deliver next.

const status = (id: number, data: Record<string, unknown>) => ({
  item: { number: 4 },
  event: {
    id,
    itemUid: 'i-1',
    kind: 'status',
    actor: { kind: 'owner' },
    data,
    createdAt: 1_000 + id
  } satisfies BotItemEventRecord
})

it('names the revision the owner accepted or sent back, and the next one to deliver', () => {
  expect(
    acceptanceNextLines(
      [status(9, { from: 'needs_you', to: 'done', cause: 'accept', delivery: 'e7', rev: 2 })],
      'Sam'
    ).next
  ).toContain('Sam accepted your delivery v2, which closed the item: nothing more is owed on it.')
  const sentBack = acceptanceNextLines(
    [
      status(8, {
        from: 'needs_you',
        to: 'working',
        effect: 'request_changes',
        delivery: 'e7',
        rev: 1
      })
    ],
    'Sam'
  )
  expect(sentBack.changesRequested).toBe(true)
  expect(sentBack.next).toContain(
    "Sam requested changes on v1: read their notes on the item, make them, and hand the result over again with `knotport bot item deliver 4 --summary '...'`, which becomes v2."
  )
})

it('keeps the lines from before revisions for moves that name none', () => {
  expect(
    acceptanceNextLines([status(9, { from: 'needs_you', to: 'done', cause: 'accept' })], 'Sam').next
  ).toContain('Sam accepted your delivery, which closed the item: nothing more is owed on it.')
  expect(
    acceptanceNextLines(
      [status(8, { from: 'needs_you', to: 'working', effect: 'request_changes' })],
      'Sam'
    ).next
  ).toContain(
    "Sam requested changes: read their notes on the item, make them, and hand the result over again with `knotport bot item deliver 4 --summary '...'`."
  )
})
