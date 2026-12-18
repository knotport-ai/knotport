// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { PersonRow, type PersonAction } from './BotPersonRow'

afterEach(cleanup)

const NOW = Date.now()
const MINUTE = 60_000
const VIEW: PersonAction = { key: 'view', label: 'View tabs', icon: null, onSelect: () => {} }

function personRow(props: {
  fresh?: boolean
  changedAt?: number
  actions?: readonly PersonAction[]
}) {
  const { container } = render(
    <TooltipProvider>
      <PersonRow
        rowKey="person"
        name="Lin Qiao"
        onOpen={() => {}}
        actions={props.actions ?? [VIEW]}
        fresh={props.fresh}
        changedAt={props.changedAt}
      />
    </TooltipProvider>
  )
  return container
}

describe('PersonRow age column', () => {
  it.each([
    ['9m', 9 * MINUTE + 5_000, true],
    ['37m', 37 * MINUTE + 5_000, false],
    ['1h', 61 * MINUTE, true],
    ['12d', 12 * 24 * 60 * MINUTE, false]
  ] as const)('puts %s and its dot slot in the shared age column', (age, ago, fresh) => {
    const container = personRow({ fresh, changedAt: NOW - ago })
    const column = container.querySelector<HTMLElement>('[data-row-age-column]')!
    const dot = column.querySelector<HTMLElement>('[data-row-age-dot]')!
    const label = column.querySelector<HTMLElement>('[data-row-age]')!
    expect(label.textContent).toBe(age)
    expect(label.classList.contains('tabular-nums')).toBe(true)
    expect(column.firstElementChild).toBe(dot)
    expect(dot.nextElementSibling).toBe(label)
    expect(dot.dataset.rowAgeDot).toBe(fresh ? 'unread' : 'read')
    // A fresh dot is still announced, as before.
    expect(dot.getAttribute('aria-label')).toBe(fresh ? 'New since you looked' : null)
    expect(dot.getAttribute('role')).toBe(fresh ? 'img' : null)
  })

  it('keeps the menu’s room on a row without a menu, so its age ends on the other rows’ edge', () => {
    const withMenu = personRow({ changedAt: NOW - 5 * MINUTE })
    expect(withMenu.querySelector('[data-person-row-menu-room]')).toBeNull()
    cleanup()

    const without = personRow({ changedAt: NOW - 5 * MINUTE, actions: [] })
    const room = without.querySelector<HTMLElement>('[data-person-row-menu-room]')
    expect(room?.classList.contains('size-6')).toBe(true)
    expect(without.querySelector('[data-row-age-column]')?.nextElementSibling).toBe(room)
  })

  it('draws no age column on a row with neither an age nor a fresh change', () => {
    const container = personRow({ actions: [] })
    expect(container.querySelector('[data-row-age-column]')).toBeNull()
    expect(container.querySelector('[data-person-row-menu-room]')).toBeNull()
  })
})
