// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Check } from 'lucide-react'
import { Badge } from './badge'
import { Button } from './button'
import { StatusBadge, statusInk } from './status-badge'

afterEach(cleanup)

describe('StatusBadge', () => {
  it.each(['wash', 'dot', 'tag'] as const)('keeps %s free of decorative outlines', (variant) => {
    const { getByText } = render(
      <StatusBadge variant={variant} tone="merged">
        Merged
      </StatusBadge>
    )
    const badge = getByText('Merged')
    expect(badge.dataset.variant).toBe(variant)
    expect(badge.classList.contains(statusInk.merged)).toBe(true)
    expect(badge.className).not.toMatch(/(?:^|\s)(?:border|outline|ring|shadow)\b/)
    expect(badge.classList.contains('bg-status-wash')).toBe(variant !== 'dot')
    expect(Boolean(badge.querySelector('[aria-hidden]'))).toBe(variant === 'dot')
  })

  it('sets counts in digits of one width, like buttons', () => {
    const { getByText, getByRole } = render(
      <>
        <StatusBadge>3 of 12</StatusBadge>
        <Button>Delete 3</Button>
      </>
    )
    expect(getByText('3 of 12').classList.contains('tabular-nums')).toBe(true)
    expect(getByRole('button').classList.contains('tabular-nums')).toBe(true)
  })

  it('replaces the busy dot with a single decorative icon', () => {
    const { getByText } = render(
      <StatusBadge busy tone="success" icon={<Check />}>
        Connected
      </StatusBadge>
    )
    const badge = getByText('Connected')
    expect(badge.querySelector('[aria-hidden=true] svg')).toBeTruthy()
    expect(badge.querySelector('.bg-current')).toBeNull()
    expect(badge.getAttribute('aria-busy')).toBe('true')
    expect(badge.firstElementChild?.className).not.toContain('animate-pulse')
  })

  it('keeps keyboard focus and selected fill on interactive prompt chips', () => {
    const { getByRole } = render(
      <Badge variant="promptPill" asChild>
        <button type="button">File</button>
      </Badge>
    )
    const button = getByRole('button')
    expect(button.className).toContain('focus-visible:ring-')
    expect(button.className).toContain('data-[selected=true]:bg-primary')
    expect(button.className).not.toMatch(/(?:^|\s)(?:border|ring)\b/)
  })
})
