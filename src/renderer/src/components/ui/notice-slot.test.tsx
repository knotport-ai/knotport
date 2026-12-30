// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NoticeSlot } from './notice-slot'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('slides, and still shows the last message until it has closed', () => {
  vi.useFakeTimers()
  // What makes the slot able to slide; without a grid to animate it closes at once.
  render(<style>{'.knotport-collapse-mounted { display: grid }'}</style>)
  const { container, rerender } = render(<NoticeSlot open={false}>{null}</NoticeSlot>)
  expect(container.querySelector('[inert]')).not.toBeNull()
  rerender(<NoticeSlot open>Paused</NoticeSlot>)
  expect(screen.getByText('Paused').closest('[inert]')).toBeNull()
  // The caller drops the message together with `open`.
  rerender(<NoticeSlot open={false}>{null}</NoticeSlot>)
  expect(screen.getByText('Paused').closest('[inert]')).not.toBeNull()
  act(() => vi.advanceTimersByTime(300))
  expect(screen.queryByText('Paused')).toBeNull()
})

it('mounts nothing before it first opens', () => {
  render(<NoticeSlot open={false}>Paused</NoticeSlot>)
  expect(screen.queryByText('Paused')).toBeNull()
})

it('can be named by the button that opens it, open or shut', () => {
  const { container, rerender } = render(
    <NoticeSlot id="details" open={false}>
      Paused
    </NoticeSlot>
  )
  const slot = container.querySelector('#details')
  expect(slot).not.toBeNull()
  rerender(
    <NoticeSlot id="details" open>
      Paused
    </NoticeSlot>
  )
  expect(container.querySelector('#details')).toBe(slot)
  expect(slot?.textContent).toBe('Paused')
})

it('keeps the space of a reserved notice, out of reach until it opens', () => {
  const view = (open: boolean) => (
    <NoticeSlot open={open} reserve className="px-2">
      <button type="button">Resume</button>
    </NoticeSlot>
  )
  const { container, rerender } = render(view(false))
  const slot = container.querySelector<HTMLElement>('[data-slot="notice-slot"]')
  expect(slot?.inert).toBe(true)
  expect(slot?.className).toBe('px-2 invisible')
  expect(screen.queryByRole('button')).toBeNull()
  rerender(view(true))
  expect(container.querySelector('[data-slot="notice-slot"]')).toBe(slot)
  expect(slot?.inert).toBe(false)
  expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
})
