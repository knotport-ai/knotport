// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { NoticeSlot } from './notice-slot'

afterEach(cleanup)

it('slides, and still shows the last message while it closes', () => {
  const { container, rerender } = render(<NoticeSlot open={false}>{null}</NoticeSlot>)
  expect(container.querySelector('[inert]')).not.toBeNull()
  rerender(<NoticeSlot open>Paused</NoticeSlot>)
  expect(screen.getByText('Paused').closest('[inert]')).toBeNull()
  // The caller drops the message together with `open`.
  rerender(<NoticeSlot open={false}>{null}</NoticeSlot>)
  expect(screen.getByText('Paused').closest('[inert]')).not.toBeNull()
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
