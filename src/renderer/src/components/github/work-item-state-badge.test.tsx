// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { WorkItemStateBadge } from './work-item-state-badge'

afterEach(cleanup)

describe('WorkItemStateBadge', () => {
  it.each([
    ['open', 'Open', 'success'],
    ['draft', 'Draft', 'neutral'],
    ['closed', 'Closed', 'error'],
    ['merged', 'Merged', 'merged']
  ] as const)('renders %s pull requests with a borderless semantic wash', (state, label, tone) => {
    const { getByText } = render(
      <WorkItemStateBadge item={{ type: 'pr', state }} closedIssue="neutral" className="ml-auto" />
    )
    const badge = getByText(label)
    expect(badge.dataset.slot).toBe('status-badge')
    expect(badge.dataset.tone).toBe(tone)
    expect(badge.className).toContain('bg-status-wash')
    expect(badge.className).toContain('ml-auto')
    expect(badge.className).not.toMatch(/(?:^|\s)(?:border|outline|ring|shadow)\b/)
  })

  it('preserves the surface-specific closed issue policy', () => {
    const item = { type: 'issue', state: 'closed' } as const
    const { getByText, rerender } = render(<WorkItemStateBadge item={item} closedIssue="neutral" />)
    expect(getByText('Closed').dataset.tone).toBe('neutral')
    rerender(<WorkItemStateBadge item={item} closedIssue="destructive" />)
    expect(getByText('Closed').dataset.tone).toBe('error')
  })
})
