// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { NativeChatContextUsageSummary } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import { NativeChatContextUsageRing } from './NativeChatContextUsageRing'

afterEach(cleanup)

function renderRing(patch: Partial<NativeChatContextUsageSummary> = {}) {
  const usage = {
    usedTokens: 235_000,
    windowTokens: 258_400,
    percentage: 91,
    estimated: false,
    rows: [],
    ...patch
  }
  render(
    <TooltipProvider>
      <NativeChatContextUsageRing usage={usage} />
    </TooltipProvider>
  )
  return screen.getByRole('button')
}

function keyboardFocus(ring: HTMLElement) {
  fireEvent.keyDown(document, { key: 'Tab' })
  fireEvent.focus(ring)
}

it('shows a compact tooltip on hover and leaves the composer in place', async () => {
  const ring = renderRing()
  expect(ring.getAttribute('aria-label')).toBe('Context 235k of 258.4k tokens, 91% used')
  expect(ring.classList.contains('text-destructive')).toBe(true)
  fireEvent.pointerMove(ring, { pointerType: 'mouse' })
  expect((await screen.findByRole('tooltip')).textContent).toBe('Context 91% used · 23.4k left')
  expect(screen.queryByRole('progressbar')).toBeNull()
  fireEvent.pointerLeave(ring, { pointerType: 'mouse' })
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  expect(fireEvent.mouseDown(ring)).toBe(false)
  fireEvent.click(ring)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens on keyboard focus and dismisses with Escape or blur', async () => {
  const ring = renderRing({ usedTokens: null, windowTokens: null, percentage: 37 })
  keyboardFocus(ring)
  expect((await screen.findByRole('tooltip')).textContent).toBe('Context 37% used')
  fireEvent.keyDown(ring, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  fireEvent.blur(ring)
  keyboardFocus(ring)
  await screen.findByRole('tooltip')
  fireEvent.blur(ring)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
})

it('subtracts raw counts before rounding and marks estimated usage', async () => {
  const ring = renderRing({
    usedTokens: 9_951,
    windowTokens: 10_024,
    percentage: 99,
    estimated: true
  })
  keyboardFocus(ring)
  expect(ring.getAttribute('aria-description')).toBe('Estimated from the last response.')
  expect((await screen.findByRole('tooltip')).textContent).toBe('≈ Context 99% used · 73 left')
})

it('never reports negative remaining tokens when the provider exceeds its window', async () => {
  const ring = renderRing({ usedTokens: 10_050, windowTokens: 10_000, percentage: 101 })
  keyboardFocus(ring)
  expect((await screen.findByRole('tooltip')).textContent).toBe('Context 101% used · 0 left')
})
