// @vitest-environment happy-dom
import { act } from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { BotItemsNeedingYou } from './ActivityInboxBotRows'

const items = vi.hoisted(
  (): {
    state: { refreshFailed: boolean; landed: boolean; pending: boolean }
    read: { items: BotItem[]; counts: object; seenEventId: string } | null
  } => ({ state: { refreshFailed: false, landed: true, pending: false }, read: null })
)

const retry = (): void => {}
vi.mock('@/components/bots/items/use-bot-items', () => ({
  useBotItems: () => ({
    read: items.read,
    state: items.read === null && items.state.refreshFailed ? 'failed' : 'ready',
    retry,
    ...items.state
  })
}))
vi.mock('@/store', () => ({
  useAppStore: Object.assign(() => false, {
    getState: () => ({}),
    subscribe: () => () => {}
  })
}))
vi.mock('@/lib/bot-catalog-snapshot', () => ({
  readBots: () => [],
  readBotNeedsYouOthersLast: () => 7,
  subscribeToBotChanges: () => () => {}
}))

const { ActivityInboxBotItemsReader } = await import('./ActivityInboxBotRows')

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader reads only these fields.
const bot = { id: 'b1', hostId: 'local', itemsStale: null } as unknown as Bot

function item(uid: string, at: number): BotItem {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader groups on these fields.
  return {
    uid,
    status: 'needs_you',
    snoozedUntil: null,
    lastActivityAt: 1_700_000_000_000,
    othersLastEventId: `e${at}`,
    lastEventId: `e${at}`
  } as BotItem
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  items.state = { refreshFailed: false, landed: true, pending: false }
  items.read = { items: [item('i1', 7)], counts: {}, seenEventId: 'e3' }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function lastReport(onItems: ReturnType<typeof vi.fn>): BotItemsNeedingYou | undefined {
  return onItems.mock.calls.at(-1)?.[1]
}

it("reports a list whose latest re-read failed as not current, so it can't drop marks", () => {
  const onItems = vi.fn()
  const view = render(<ActivityInboxBotItemsReader bot={bot} onItems={onItems} visit={null} />)
  expect(lastReport(onItems)).toMatchObject({ current: true, source: items.read })
  items.state = { refreshFailed: true, landed: true, pending: false }
  // A fresh bot past the memo, as the store's own notice re-renders it in the app.
  act(() =>
    view.rerender(<ActivityInboxBotItemsReader bot={{ ...bot }} onItems={onItems} visit={null} />)
  )
  expect(lastReport(onItems)).toMatchObject({ current: false, landed: true })
  // A re-read that lands clears the failure, and the list decides again.
  items.state = { refreshFailed: false, landed: true, pending: false }
  act(() =>
    view.rerender(<ActivityInboxBotItemsReader bot={{ ...bot }} onItems={onItems} visit={null} />)
  )
  expect(lastReport(onItems)).toMatchObject({ current: true })
})

it('reports a list with a re-read due as not current', () => {
  const onItems = vi.fn()
  items.state = { refreshFailed: false, landed: true, pending: true }
  render(<ActivityInboxBotItemsReader bot={bot} onItems={onItems} visit={null} />)
  expect(lastReport(onItems)).toMatchObject({ current: false })
})

it('keeps the aged item in Activity and adds the snoozed item when its snooze ends', () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 })
  const old = item('i1', 7)
  const snoozed = { ...item('i2', 8), snoozedUntil: Date.now() + 1000 }
  items.read = { items: [old, snoozed], counts: {}, seenEventId: 'e3' }
  const onItems = vi.fn()
  render(
    <ActivityInboxBotItemsReader bot={{ ...bot, itemsStale: 5 }} onItems={onItems} visit={null} />
  )
  expect(lastReport(onItems)?.items).toEqual([old])

  act(() => vi.advanceTimersByTime(1000))
  expect(lastReport(onItems)?.items).toEqual([old, snoozed])
})

it("tells rows against the newest cursor between visits, and holds the visit's cursor while the inbox is open", () => {
  const onItems = vi.fn()
  const view = render(<ActivityInboxBotItemsReader bot={bot} onItems={onItems} visit={null} />)
  expect(lastReport(onItems)?.seen).toBe(3)
  // A visit opens: its rows are told against the cursor as it stands, held for the visit.
  act(() => view.rerender(<ActivityInboxBotItemsReader bot={bot} onItems={onItems} visit={1} />))
  expect(lastReport(onItems)?.seen).toBe(3)
  items.read = { items: [item('i1', 7)], counts: {}, seenEventId: 'e5' }
  act(() =>
    view.rerender(<ActivityInboxBotItemsReader bot={{ ...bot }} onItems={onItems} visit={1} />)
  )
  expect(lastReport(onItems)?.seen).toBe(3)
  // Closed again, the count follows the host's cursor; the next visit holds the newer one.
  act(() =>
    view.rerender(<ActivityInboxBotItemsReader bot={{ ...bot }} onItems={onItems} visit={null} />)
  )
  expect(lastReport(onItems)?.seen).toBe(5)
  act(() =>
    view.rerender(<ActivityInboxBotItemsReader bot={{ ...bot }} onItems={onItems} visit={2} />)
  )
  expect(lastReport(onItems)?.seen).toBe(5)
})

it('reports a list that could not be read at all as failed, with its retry', () => {
  const onItems = vi.fn()
  items.read = null
  items.state = { refreshFailed: true, landed: false, pending: false }
  render(<ActivityInboxBotItemsReader bot={bot} onItems={onItems} visit={null} />)
  expect(lastReport(onItems)).toMatchObject({ items: null, failed: true, retry })
})
