// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AttentionCardView } from '../../../../shared/attention/attention-view'
import { WaitedAlertsCard } from './WaitedAlertsCard'

const NIGHT = Date.UTC(2026, 1, 18, 0)
const CARD: AttentionCardView = {
  wakes: [3, 4],
  reason: 'asleep',
  alerts: [
    {
      id: 'turn',
      category: 'updates',
      title: 'Task complete in api',
      heldAt: NIGHT,
      releaseAt: NIGHT,
      opens: true
    },
    {
      id: 'ask',
      category: 'questions',
      title: 'Docs asked you',
      detail: '#4 Ship the guide',
      heldAt: NIGHT,
      releaseAt: NIGHT,
      opens: false
    }
  ]
}

let card: AttentionCardView | null
let changed: () => void
const stop = vi.fn()
const api = {
  card: vi.fn(async () => card),
  open: vi.fn(async () => undefined),
  closeCard: vi.fn(async () => undefined),
  onChanged: (listener: () => void) => {
    changed = listener
    return stop
  }
}
beforeEach(() => {
  card = CARD
  vi.stubGlobal('api', { attention: api })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('gathers what waited, what needs an answer first, and opens each', async () => {
  render(<WaitedAlertsCard />)
  await screen.findByRole('heading', { name: 'While you were away' })
  screen.getByText('2 alerts waited for you.')
  expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual([
    'Questions for you',
    'Other news'
  ])
  screen.getByText('#4 Ship the guide')
  fireEvent.click(screen.getByRole('button', { name: /Task complete in api/ }))
  expect(api.open).toHaveBeenCalledWith('turn')
  // One with nowhere to open is no button.
  expect(screen.queryByRole('button', { name: /Docs asked you/ })).toBeNull()
})

it('closes every card it gathers, and is gone at once', async () => {
  render(<WaitedAlertsCard />)
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(api.closeCard).toHaveBeenCalledWith([3, 4])
})

it('shows nothing until something waited, and follows what is answered elsewhere', async () => {
  card = null
  const { container, unmount } = render(<WaitedAlertsCard />)
  await waitFor(() => expect(api.card).toHaveBeenCalledOnce())
  expect(container.innerHTML).toBe('')
  card = { ...CARD, reason: 'do_not_disturb', alerts: CARD.alerts.slice(1) }
  act(() => changed())
  await screen.findByRole('heading', { name: 'While Do Not Disturb was on' })
  screen.getByText('1 alert waited for you.')
  card = null
  act(() => changed())
  await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
  unmount()
  expect(stop).toHaveBeenCalledOnce()
})

it('keeps what it shows when it can’t be read again', async () => {
  render(<WaitedAlertsCard />)
  await screen.findByRole('complementary')
  api.card.mockRejectedValueOnce(new Error('busy'))
  await act(async () => changed())
  screen.getByRole('complementary')
})
