// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import { BotItemEventSchema } from '../../../../../shared/bots/bot-item-schema'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { BotItemDeliveryRevision } from '../../../../../shared/bots/bot-item-delivery-revision'
import type { Bot } from '../../../../../shared/bot-types'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'

const host = vi.hoisted(() => ({ takes: vi.fn(() => true), openSettings: vi.fn() }))
vi.mock('../bot-host-capability', () => ({ botHostTakes: host.takes }))
vi.mock('../bot-settings-open', () => ({ openBotSettings: host.openSettings }))

import { BotItemActivityList } from './BotItemActivityList'
import { BotItemQuietDeliveryHint } from './BotItemQuietDelivery'
import { BotItemsSettingsGroup } from '../settings-view/BotItemsSettingsGroup'

const at = Date.UTC(2026, 11, 18, 9)
const HINT = /Ask me to accept deliveries/

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
  host.takes.mockReturnValue(true)
})

function delivered(rev: number, outcome: BotItemDeliveryRevision['outcome']) {
  const event = BotItemEventSchema.parse({
    id: `e${rev}`,
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat' },
    at: at + rev,
    data: { text: `Result ${rev}.`, delivery: true, revision: { rev, maturity: 'merged' } }
  })
  return { event, revision: { rev, deliveryId: `e${rev}`, deliveredAt: at + rev, outcome } }
}

function show(status: BotItem['status'], deliveries: ReturnType<typeof delivered>[]) {
  const requestChanges = vi.fn()
  const { container } = render(
    <BotItemActivityList
      bot={fixtureCos}
      item={makeTestBotItem(42, {
        status,
        deliveries: deliveries.map(({ revision }) => revision)
      })}
      events={deliveries.map(({ event }) => event)}
      quickReplies={{
        send: vi.fn(),
        edit: vi.fn(),
        restore: () => true,
        type: vi.fn(),
        requestChanges
      }}
    />,
    { wrapper: TooltipProvider }
  )
  return { container, requestChanges }
}

it('offers a borderless Request changes on the delivery that closed the item, and there alone', () => {
  const { container, requestChanges } = show('done', [
    delivered(1, 'superseded'),
    delivered(2, 'delivered')
  ])
  // Both keep their revision mark; neither asks for anything.
  expect(container.querySelector('[data-bot-item-delivery-rev="1"]')).not.toBeNull()
  expect(container.querySelector('[data-bot-item-delivery-rev="2"]')?.textContent).toBe(
    'Merged · v2'
  )
  expect(container.querySelector('[data-owner-action-intent]')).toBeNull()
  const button = screen.getByRole('button', { name: 'Request changes' })
  expect(button.closest('[role="article"]')?.textContent).toContain('Result 2.')
  expect(button.className).not.toMatch(/\bborder\b/)
  fireEvent.click(button)
  expect(requestChanges).toHaveBeenCalledOnce()
})

it.each([
  ['working', 'delivered'],
  ['working', 'changes-requested'],
  ['done', 'accepted']
] as const)('offers none on a %s item whose newest delivery is %s', (status, outcome) => {
  show(status, [delivered(1, outcome)])
  expect(screen.queryByRole('button', { name: 'Request changes' })).toBeNull()
})

it('says once where acceptance is turned on, and opens those settings', () => {
  const first = render(<BotItemQuietDeliveryHint bot={fixtureCos} />)
  expect(first.container.textContent).toMatch(HINT)
  fireEvent.click(screen.getByRole('button', { name: 'Open settings' }))
  expect(host.openSettings).toHaveBeenCalledExactlyOnceWith(fixtureCos.id)
  expect(first.container.innerHTML).toBe('')
  cleanup()
  expect(render(<BotItemQuietDeliveryHint bot={fixtureCos} />).container.innerHTML).toBe('')
})

it('keeps the hint until it is dismissed or left', () => {
  const { container, rerender } = render(<BotItemQuietDeliveryHint bot={fixtureCos} />)
  rerender(<BotItemQuietDeliveryHint bot={fixtureCos} />)
  expect(container.textContent).toMatch(HINT)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss hint' }))
  expect(container.innerHTML).toBe('')
})

it('sets the bot’s acceptance in its settings, off unless the owner turned it on', () => {
  const update = vi.fn(async (): Promise<Bot | null> => null)
  const { rerender } = render(<BotItemsSettingsGroup bot={fixtureCos} update={update} />)
  const toggle = () => screen.getByRole('switch', { name: 'Ask me to accept deliveries' })
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle())
  expect(update).toHaveBeenLastCalledWith({ deliveries: 'ask' })
  rerender(<BotItemsSettingsGroup bot={{ ...fixtureCos, deliveries: 'ask' }} update={update} />)
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle())
  expect(update).toHaveBeenLastCalledWith({ deliveries: 'close' })
  // A host without the setting always asks, so it shows no switch.
  host.takes.mockReturnValue(false)
  rerender(<BotItemsSettingsGroup bot={{ ...fixtureCos }} update={update} />)
  expect(screen.queryByRole('switch')).toBeNull()
})
