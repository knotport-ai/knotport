// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { cleanup, renderHook } from '@testing-library/react'
import {
  reconnectAttempt,
  waitingCard
} from '../../../../../shared/agent-session/view/live-read/queued-reconnect.test-fixture'
import { useBotQueueHandoffs } from './use-bot-queue-handoffs'

afterEach(cleanup)
const batch = reconnectAttempt('chat', 'epoch', 'turn', 10, 100, false).batch
const pending = { journalItems: batch.items, submissions: batch.submissions, queuedMessages: [] }
const waiting = { journalItems: [], submissions: [], queuedMessages: [waitingCard] }
function mount(source: Parameters<typeof useBotQueueHandoffs>[2]) {
  return renderHook(({ epoch, chat }) => useBotQueueHandoffs('chat', epoch, chat), {
    initialProps: { epoch: 'epoch', chat: source }
  })
}

it('keeps the same disabled card before handover, then draws the delivered row once', () => {
  const { result, rerender } = mount(waiting)
  rerender({ epoch: 'epoch', chat: pending })
  expect(result.current.items).toEqual([])
  expect(result.current.held).toMatchObject([{ messageId: 'next', hold: 'sending' }])
  rerender({
    epoch: 'epoch',
    chat: { ...pending, submissions: [{ ...batch.submissions[0]!, handedOverAt: 120 }] }
  })
  expect(result.current.items).toBe(batch.items)
  expect(result.current.held).toEqual([])
})
it('never substitutes a card for a visible steer or a send in another epoch', () => {
  for (const steers of [true, false] as const) {
    const { result, rerender } = mount({
      ...waiting,
      queuedMessages: [steers ? { ...waitingCard, steers: true } : waitingCard]
    })
    rerender({ epoch: steers ? 'epoch' : 'new', chat: pending })
    expect(result.current.held).toEqual([])
    expect(result.current.items).toBe(batch.items)
  }
})
