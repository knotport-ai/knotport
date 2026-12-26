import { expect, it } from 'vitest'
import type { BotUpNext } from '../../../src/shared/bots/bot-look-around'
import { upNextWithoutAsked } from './bot-up-next-without-asked'

const upNext: BotUpNext = {
  state: { running: false, seenAt: 0 },
  items: ['Fix the flaky test', 'Reply to Nora'].map((title, index) => ({
    id: `s${index}`,
    title,
    why: 'It waits.',
    ask: title,
    createdAt: 1
  }))
}

it('lists a proposal once: under Needs you while its item asks, else as a suggestion', () => {
  const asks = { status: 'needs_you', title: 'Fix the  Flaky test' } as const
  expect(upNextWithoutAsked(upNext, [asks])?.items.map(({ title }) => title)).toEqual([
    'Reply to Nora'
  ])
  expect(upNextWithoutAsked(upNext, [{ ...asks, status: 'working' }])).toBe(upNext)
  expect(upNextWithoutAsked(upNext, undefined)).toBe(upNext)
  expect(upNextWithoutAsked(undefined, [asks])).toBeUndefined()
})
