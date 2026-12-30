// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixtureContacts } from '@/component-fixtures/fixture-people'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import zh from '@/i18n/locales/zh.json'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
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

const fixtureConversationId = ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566')
const HOUR = 3_600_000
const NOW = 1_765_900_000_000
const base = fixtureContacts(1)[0]!

afterEach(cleanup)

function renderRow(contact: Partial<ContactView>, unreadCount = 0): HTMLElement {
  const { container } = render(
    <TooltipProvider>
      <PersonSidebarRow
        contact={{
          ...base,
          ...contact,
          conversation: { id: fixtureConversationId, unreadCount }
        }}
        now={NOW}
        onOpen={() => {}}
      />
    </TooltipProvider>
  )
  return container.querySelector<HTMLElement>('[data-person-row]')!
}

const pictureOf = (row: HTMLElement): HTMLElement => row.querySelector('img')!.parentElement!
const nameOf = (row: HTMLElement): HTMLElement =>
  row.querySelector<HTMLElement>('[data-slot="fade-text"]')!

describe('PersonSidebarRow', () => {
  it('draws a 28px picture on the shared column in a 36px row', () => {
    const row = renderRow({ presence: { kind: 'online' } })
    expect(row.className).toContain('h-9')
    expect(row.className).toContain('min-h-[36px]')
    expect(row.className).toContain('pl-1.25')
    expect(pictureOf(row).className).toContain('size-7')
    expect(pictureOf(row).className).not.toContain('size-[22px]')
  })

  it('shows an online person with a full-color avatar and an inline green dot beside the name', () => {
    const row = renderRow({ presence: { kind: 'online' } })
    const picture = pictureOf(row)
    const name = nameOf(row)
    const dot = row.querySelector<HTMLElement>('[data-person-online]')!

    expect(row.getAttribute('data-person-presence')).toBe('online')
    expect(picture.className).not.toContain('grayscale')
    expect(picture.className).not.toContain('opacity-')
    expect(picture.parentElement?.querySelector('[data-person-online]')).toBeNull()
    expect(picture.parentElement?.style.maskImage).toBe('')

    expect(dot).toBeTruthy()
    expect(dot.getAttribute('role')).toBe('img')
    expect(dot.getAttribute('aria-label')).toBe('Online')
    expect(dot.className).toContain('bg-presence-online')
    expect(dot.className).toContain('size-1.5')
    expect(dot.previousElementSibling?.contains(name)).toBe(true)

    expect(name.className).toContain('text-foreground')
    expect(name.className).not.toContain('font-bold')
    expect(name.textContent).toBe(base.name)
    expect(row.querySelector('[data-avatar-unread-badge]')).toBeNull()
  })

  it('keeps an offline person avatar full-color with zero dot, keeping the last-seen tooltip and sr text', () => {
    const row = renderRow({ presence: { kind: 'offline', lastSeenAt: NOW - 3 * HOUR } })
    const picture = pictureOf(row)
    const name = nameOf(row)

    expect(row.getAttribute('data-person-presence')).toBe('offline')
    expect(picture.className).not.toContain('grayscale')
    expect(picture.className).not.toContain('opacity-')
    expect(row.querySelector('[data-person-online]')).toBeNull()
    expect(name.className).toContain('text-foreground')
    expect(name.className).not.toContain('font-bold')
    expect(name.textContent).toContain('Last seen')
    expect(row.getAttribute('title')).toContain('Last seen')
  })

  it('keeps an unread offline person avatar full-color and names them in bold beside the red count', () => {
    const row = renderRow({ presence: { kind: 'offline', lastSeenAt: NOW - 3 * HOUR } }, 3)
    expect(pictureOf(row).className).not.toContain('grayscale')
    expect(pictureOf(row).className).not.toContain('opacity-')
    expect(nameOf(row).className).toContain('font-bold')
    expect(nameOf(row).className).toContain('text-foreground')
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

  it('previews a captionless attachment in the title instead of the handle, in the current language', async () => {
    const lastMessage = {
      sender: 'peer' as const,
      text: 'Photo',
      attachments: [{ kind: 'image' as const }],
      createdAt: NOW,
      state: 'delivered' as const
    }
    const presence = { kind: 'online' as const }
    const title = (contact: Partial<ContactView>) =>
      renderRow({ handle: '@peer_handle', presence, ...contact }).getAttribute('title')

    expect(title({ lastMessage: null })).toContain('@peer_handle')
    expect(title({ lastMessage })).toBe(`${base.name} · Online · Photo`)
    expect(title({ lastMessage: { ...lastMessage, sender: 'me' } })).toContain('You: Photo')
    // A file name is shown as it is, not read as Markdown.
    const name = '1. _draft_.pdf'
    expect(
      title({ lastMessage: { ...lastMessage, text: name, attachments: [{ kind: 'file', name }] } })
    ).toContain(name)

    await setRendererUiLanguage('zh')
    try {
      expect(title({ lastMessage })).toContain(zh.conversations.attachmentPreview.photo)
    } finally {
      await setRendererUiLanguage('en')
    }
  })
})
