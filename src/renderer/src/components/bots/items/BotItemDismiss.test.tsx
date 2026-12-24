// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as BotHosts from '@/lib/bot-hosts'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resetCardRemovals } from '@/lib/card-exit-motion/card-exit-removals'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemAskText, botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import { BOT_ITEM_NO_FILTER } from '../../../../../shared/bots/bot-item-groups'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemOlderDelivery } from '../../../../../shared/bots/bot-item-schema'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'

const host = vi.hoisted(() => ({ call: vi.fn(), takes: vi.fn() }))
vi.mock('@/lib/bot-hosts', async (original) => ({
  ...(await original<typeof BotHosts>()),
  callBotRpc: host.call
}))
vi.mock('../bot-host-capability', () => ({ botHostTakes: host.takes }))
vi.mock('./use-bot-items', () => ({
  useBotChatItems: () => ({ read: null, failed: false, retry: vi.fn(), readMore: vi.fn() }),
  readMoreBotItems: vi.fn()
}))
// Only the dismissals call the host here; the list's read of other bots' work isn't one.
vi.mock('../use-bot-task-handoffs', () => {
  const none = new Map()
  return { useBotTaskHandoffs: () => none }
})

import { BotItemsSection } from './BotItemsSection'
import { useBotItemsShownList } from './use-bot-items-shown-list'

const NOW = Date.parse('2026-11-14T12:00:00Z')
const BOT: Bot = { ...fixtureCos, id: 'bot-1' }

beforeEach(() => {
  host.call.mockResolvedValue({ items: [] })
  host.takes.mockReturnValue(true)
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  // A row closed in one case stays dropped for a while; the next case shows the same items again.
  resetCardRemovals()
  vi.resetAllMocks()
})

function delivery(number: number): BotItem {
  const ask = botItemDeliveryAsk(`Delivery ${number} is ready.`)
  return makeTestBotItem(number, {
    title: `Delivery ${number}`,
    status: 'needs_you',
    question: botItemQuestionView(`e${number}`, { ask, text: botItemAskText(ask) }),
    lastActivityAt: NOW
  })
}

function Section({
  items,
  olderDeliveries
}: {
  items: BotItem[]
  olderDeliveries?: BotItemOlderDelivery[]
}): React.JSX.Element {
  const read = { items, counts: {}, seenEventId: 'e0', ...(olderDeliveries && { olderDeliveries }) }
  return (
    <BotItemsSection
      bot={BOT}
      list={useBotItemsShownList(BOT, read, BOT_ITEM_NO_FILTER, NOW, 'e0')}
      seenEventId="e0"
      filter={BOT_ITEM_NO_FILTER}
      onFilter={() => {}}
      now={NOW}
      focusUid={null}
      onOpen={() => {}}
      botRead={{ state: 'ready', retry: () => {} }}
      asks={{ needs: [], stoppedForSignIn: [], itemOf: () => null }}
      offline={false}
      focusFallback={{ current: null }}
    />
  )
}

const show = (items: BotItem[], olderDeliveries?: BotItemOlderDelivery[]) => {
  const { container } = render(<Section items={items} olderDeliveries={olderDeliveries} />, {
    wrapper: TooltipProvider
  })
  return (number: number) => container.querySelector(`[data-bot-item="${number}"]`)!
}

it('offers Dismiss in place of Cancel on Needs you rows alone', () => {
  const asking = delivery(21)
  const row = show([asking, makeTestBotItem(22, { status: 'working', lastActivityAt: NOW })])
  expect(row(21).querySelector('[aria-label="Cancel"]')).toBeNull()
  expect(row(22).querySelector('[aria-label="Dismiss"]')).toBeNull()
  expect(row(22).querySelector('[aria-label="Cancel"]')).toBeTruthy()
  fireEvent.click(row(21).querySelector('[aria-label="Dismiss"]')!)
  expect(host.call).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: BOT.id }),
    'bots.items.owner.dismiss',
    { botId: BOT.id, items: [asking.uid], questionIds: { [asking.uid]: 'e21' } }
  )
})

it('keeps Cancel, and clears nothing, for a host without Dismiss', () => {
  host.takes.mockReturnValue(false)
  const row = show([delivery(21)], [{ uid: delivery(21).uid, questionId: 'e21' }])
  expect(row(21).querySelector('[aria-label="Cancel"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Clear older deliveries/ })).toBeNull()
})

it('clears every older delivery in one write, counting only those still waiting on it', async () => {
  const [first, second, latest] = [delivery(21), delivery(22), delivery(23)]
  show(
    [first, second, latest],
    [
      { uid: first.uid, questionId: 'e21' },
      { uid: second.uid, questionId: 'e22' },
      // The bot has asked again since, and one left Needs you.
      { uid: latest.uid, questionId: 'e2' },
      { uid: 'gone', questionId: 'e9' }
    ]
  )
  const clear = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Clear older deliveries (2)'
  })
  fireEvent.click(clear)
  expect(clear.disabled).toBe(true)
  expect(host.call).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: BOT.id }),
    'bots.items.owner.dismiss',
    {
      botId: BOT.id,
      // In the order the list shows them.
      items: [second.uid, first.uid],
      questionIds: { [first.uid]: 'e21', [second.uid]: 'e22' }
    }
  )
  await waitFor(() => expect(clear.disabled).toBe(false))
})

it('shows no clear action when nothing is older', () => {
  show([delivery(21)])
  expect(screen.queryByRole('button', { name: /Clear older deliveries/ })).toBeNull()
})

it('dismisses the checked Needs you items from Move to, leaving the others', async () => {
  const user = userEvent.setup()
  const asking = delivery(21)
  const row = show([asking, makeTestBotItem(22, { status: 'working', lastActivityAt: NOW })])
  for (const number of [21, 22]) {
    fireEvent.click(row(number).querySelector('[role="checkbox"]')!)
  }
  await user.click(screen.getByRole('button', { name: 'Move to' }))
  expect(screen.getByText('Without notifying the bot')).toBeTruthy()
  await user.click(screen.getByRole('menuitem', { name: 'Dismiss 1 in Needs you' }))
  expect(host.call).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    'bots.items.owner.dismiss',
    expect.objectContaining({ items: [asking.uid] })
  )
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Move to' })).toBeNull())
})
