// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ContactView } from './people-view-model'
import { PersonSidebarRow } from './PersonSidebarRow'

vi.mock('@/components/conversations/use-conversation-sidebar-tree', () => ({
  useConversationSidebarTree: () => ({
    originKey: 'origin',
    items: [],
    hasChildren: false,
    hasActiveVisibleChild: false,
    expanded: false,
    toggleExpanded: () => {},
    counts: { needsYou: 0, working: 0, waiting: 0, done: 0 }
  })
}))

const HOUR = 3_600_000
const NOW = 1_765_900_000_000
const base = fixtureContacts(1)[0]!

afterEach(cleanup)

function renderRow(contact: Partial<ContactView>, unreadCount = 0): HTMLElement {
  const { container } = render(
    <TooltipProvider>
      <PersonSidebarRow
        contact={{ ...base, ...contact }}
        now={NOW}
        onOpen={() => {}}
        unreadCount={unreadCount}
      />
    </TooltipProvider>
  )
  return container.querySelector<HTMLElement>('[data-person-row]')!
}

const pictureOf = (row: HTMLElement): HTMLElement => row.querySelector('img')!.parentElement!
const nameOf = (row: HTMLElement): HTMLElement => row.querySelector<HTMLElement>('.truncate')!

describe('PersonSidebarRow', () => {
  it('draws a 28px picture on the shared column in a 36px row', () => {
    const row = renderRow({ presence: { kind: 'online' } })
    expect(row.className).toContain('h-9')
    expect(row.className).toContain('min-h-[36px]')
    expect(row.className).toContain('pl-1.25')
    expect(pictureOf(row).className).toContain('size-7')
    expect(pictureOf(row).className).not.toContain('size-[22px]')
  })

  it('shows an online person in colour with a plain name, and no corner dot', () => {
    const row = renderRow({ presence: { kind: 'online' } })
    expect(row.getAttribute('data-person-presence')).toBe('online')
    expect(pictureOf(row).className).not.toContain('grayscale')
    expect(nameOf(row).className).toContain('text-foreground')
    expect(nameOf(row).className).not.toContain('font-bold')
    expect(nameOf(row).textContent).toBe(`${base.name}, Online`)
    expect(row.querySelector('[data-person-online]')).toBeNull()
    expect(row.querySelector('[data-avatar-unread-badge]')).toBeNull()
  })

  it('greys an offline person and quiets a read name, keeping the last-seen tooltip', () => {
    const row = renderRow({ presence: { kind: 'offline', lastSeenAt: NOW - 3 * HOUR } })
    expect(row.getAttribute('data-person-presence')).toBe('offline')
    expect(pictureOf(row).className).toContain('grayscale')
    expect(pictureOf(row).className).toContain('opacity-60')
    expect(nameOf(row).className).toContain('text-foreground/65')
    expect(nameOf(row).className).not.toContain('font-bold')
    expect(nameOf(row).textContent).toContain('Last seen')
    expect(row.getAttribute('title')).toContain('Last seen')
  })

  it('keeps an offline person grey but names them in bold beside the red count', () => {
    const row = renderRow({ presence: { kind: 'offline', lastSeenAt: NOW - 3 * HOUR } }, 3)
    expect(pictureOf(row).className).toContain('grayscale')
    expect(nameOf(row).className).toContain('font-bold')
    expect(nameOf(row).className).toContain('text-foreground')
    expect(nameOf(row).className).not.toContain('text-foreground/65')
    const badge = row.querySelector('[data-avatar-unread-badge]')!
    expect(badge.textContent).toBe('3')
    expect(badge.getAttribute('aria-label')).toBe('3 unread messages')
    expect(row.querySelector('[data-unread-message-pill]')).toBeNull()
    expect(row.querySelector('[data-person-online]')).toBeNull()
  })

  it('leaves an unread row on the plain sidebar: only the name and the corner count change', () => {
    const away: Partial<ContactView> = { presence: { kind: 'offline', lastSeenAt: NOW - 3 * HOUR } }
    const read = renderRow(away)
    const unread = renderRow(away, 3)
    expect(unread.className).toBe(read.className)
    expect(unread.className).not.toMatch(/(^|\s)bg-/)
    expect(unread.style.background).toBe('')
    expect(unread.hasAttribute('data-sidebar-interactive-row')).toBe(true)
  })

  it('caps the corner count at 99+ and cuts its ring from the picture', () => {
    const row = renderRow({ presence: { kind: 'online' } }, 128)
    const badge = row.querySelector('[data-avatar-unread-badge]')!
    expect(badge.textContent).toBe('99+')
    expect(badge.getAttribute('aria-label')).toBe('128 unread messages')
    const wrapper = pictureOf(row).parentElement!
    expect(wrapper.style.maskImage).toContain('svg+xml')
  })
})
