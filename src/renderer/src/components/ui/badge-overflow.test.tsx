// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { BadgeOverflow } from './badge'

afterEach(cleanup)

describe('BadgeOverflow', () => {
  it('renders nothing when no tag is folded away', () => {
    const { container } = render(<BadgeOverflow hidden={[]} />)
    expect(container.innerHTML).toBe('')
  })

  it('counts the folded tags and names them for screen readers', () => {
    const { container, getByRole } = render(<BadgeOverflow hidden={['docs', 'help wanted']} />)
    const overflow = getByRole('button')
    expect(overflow.dataset.slot).toBe('badge-overflow')
    expect(overflow.textContent).toBe('+2: docs, help wanted')
    expect(container.querySelector('.sr-only')?.textContent).toBe(': docs, help wanted')
    expect(overflow.className).not.toMatch(/(?:^|\s)(?:border|outline|ring-1)\b/)
  })

  it('stays out of the tab order inside a row that is itself the control', () => {
    const { container, queryByRole } = render(
      <BadgeOverflow hidden={['bug']} variant="tag" focusable={false} />
    )
    expect(queryByRole('button')).toBeNull()
    const overflow = container.querySelector<HTMLElement>('[data-slot="badge-overflow"]')
    expect(overflow?.tagName).toBe('SPAN')
    expect(overflow?.textContent).toBe('+1: bug')
  })
})
