// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FixturePeople, fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { ConversationIdSchema } from '../../../../../shared/conversations/chat-view'
import { SidebarFavorites } from './SidebarFavorites'
import { personStarKey } from './sidebar-star-keys'

const contacts = fixtureContacts(6)
const stars = contacts.map((contact) => personStarKey(contact.id))
const TILE = { width: 60, height: 58 }
const saved = (): unknown =>
  JSON.parse(window.localStorage.getItem('knotport:sidebar-stars:v1') ?? 'null')
const tiles = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[data-sidebar-favorite]')
]
const status = (): string | null =>
  document.querySelector('[data-sidebar-favorites-status]')!.textContent
const order = (): string[] => tiles().map((tile) => tile.dataset.sidebarFavorite!)
const center = (index: number): { clientX: number; clientY: number } => ({
  clientX: (index % 4) * TILE.width + TILE.width / 2,
  clientY: Math.floor(index / 4) * TILE.height + TILE.height / 2
})

/** Lays tiles out four to a row, as the sidebar draws them; happy-dom has no layout of its own. */
function layOutGrid(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const index = tiles().indexOf(this)
    const grid = this.matches('[data-sidebar-favorites]')
    const tile = index !== -1
    const left = tile ? (index % 4) * TILE.width : 0
    const top = tile ? Math.floor(index / 4) * TILE.height : 0
    const width = grid ? TILE.width * 4 : tile ? TILE.width : 0
    const height = grid ? TILE.height * 2 : tile ? TILE.height : 0
    return DOMRect.fromRect({ x: left, y: top, width, height })
  })
}

function show(listed = contacts): void {
  render(
    <FixturePeople snapshot={readySnapshot(listed)}>
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <SidebarFavorites />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    </FixturePeople>
  )
}

const press = (index: number, init: PointerEventInit = {}): void => {
  fireEvent.pointerDown(tiles()[index]!, { isPrimary: true, button: 0, ...center(index), ...init })
}
const moveTo = async (point: { clientX: number; clientY: number }): Promise<void> => {
  await act(async () => {
    fireEvent.pointerMove(document, { isPrimary: true, ...point })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
const release = (point: { clientX: number; clientY: number }): void => {
  act(() => void fireEvent.pointerUp(document, { isPrimary: true, ...point }))
}

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('api', { ...window.api, ui: { set: vi.fn(async () => {}) } })
  act(() => useAppStore.setState({ sidebarStars: stars }))
  layOutGrid()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('opens a tile on a plain click and after a wobble shorter than a drag', async () => {
  show()
  fireEvent.click(tiles()[1]!)
  expect(useAppStore.getState().activeContactChat?.personId).toBe(contacts[1]!.id)
  press(2)
  await moveTo({ clientX: center(2).clientX + 3, clientY: center(2).clientY + 2 })
  release(center(2))
  fireEvent.click(tiles()[2]!)
  expect(useAppStore.getState().activeContactChat?.personId).toBe(contacts[2]!.id)
  expect(order()).toEqual(stars)
  expect(saved()).toBeNull()
})

it('drags a tile across rows, slides the others aside, saves the order and does not open it', async () => {
  show()
  press(0)
  await moveTo({ clientX: center(0).clientX + 8, clientY: center(0).clientY })
  await moveTo(center(5))
  expect(tiles()[0]!.hasAttribute('data-dragging')).toBe(true)
  // The tiles between its old and new place have moved aside to make room.
  await waitFor(() => expect(tiles()[1]!.style.transform).toMatch(/translate3d\(-60px, 0px/))
  expect(tiles()[4]!.style.transform).toMatch(/translate3d\(180px, -58px/)
  release(center(5))
  fireEvent.click(tiles()[0]!)
  const moved = [stars[1], stars[2], stars[3], stars[4], stars[5], stars[0]]
  expect(order()).toEqual(moved)
  expect(saved()).toEqual(moved)
  expect(useAppStore.getState().activeView).not.toBe('contact-chat')
  // The next click, with the drag over, opens again.
  await new Promise((resolve) => setTimeout(resolve, 60))
  fireEvent.click(tiles()[5]!)
  expect(useAppStore.getState().activeContactChat?.personId).toBe(contacts[0]!.id)
})

it('drags within a row', async () => {
  show()
  press(3)
  await moveTo({ clientX: center(3).clientX - 8, clientY: center(3).clientY })
  await moveTo(center(1))
  release(center(1))
  expect(order()).toEqual([stars[0], stars[3], stars[1], stars[2], stars[4], stars[5]])
})

it('puts everything back when Escape cancels a drag', async () => {
  show()
  press(1)
  await moveTo({ clientX: center(1).clientX + 8, clientY: center(1).clientY })
  await moveTo(center(4))
  expect(tiles()[1]!.hasAttribute('data-dragging')).toBe(true)
  await waitFor(() => expect(tiles()[2]!.style.transform).toMatch(/translate3d\(-60px/))
  act(() => void fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' }))
  release(center(4))
  expect(order()).toEqual(stars)
  expect(saved()).toBeNull()
  expect(tiles().some((tile) => tile.hasAttribute('data-dragging'))).toBe(false)
})

it('never drags on a secondary or Control press, and keeps the menu on right-click', async () => {
  show()
  press(0, { button: 2 })
  await moveTo(center(3))
  release(center(3))
  press(0, { ctrlKey: true })
  await moveTo(center(3))
  release(center(3))
  expect(order()).toEqual(stars)
  fireEvent.contextMenu(tiles()[0]!)
  expect(await screen.findByRole('menuitem', { name: 'Unstar' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'Move left' }).getAttribute('aria-disabled')).toBe(
    'true'
  )
})

it('keeps the Add tile last and out of the drag', async () => {
  show()
  const add = screen.getByRole('button', { name: 'Add a favorite' })
  expect(add.hasAttribute('data-sidebar-favorite')).toBe(false)
  fireEvent.pointerDown(add, { isPrimary: true, button: 0, ...center(6) })
  await moveTo(center(0))
  release(center(0))
  expect(order()).toEqual(stars)
  expect(add.parentElement?.lastElementChild?.previousElementSibling).toBe(add)
})

it('moves a tile from its menu with the keyboard, announces it, and keeps Enter opening it', async () => {
  show()
  tiles()[3]!.focus()
  fireEvent.keyDown(tiles()[3]!, { key: 'F10', shiftKey: true })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Move right' }))
  const moved = [stars[0], stars[1], stars[2], stars[4], stars[3], stars[5]]
  expect(order()).toEqual(moved)
  expect(saved()).toEqual(moved)
  expect(status()).toBe(`Moved ${contacts[3]!.name} to position 5 of 6`)
  await waitFor(() => expect(document.activeElement).toBe(tiles()[4]))
  fireEvent.contextMenu(tiles()[4]!)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Move left' }))
  expect(order()).toEqual(stars)
  expect(status()).toBe(`Moved ${contacts[3]!.name} to position 4 of 6`)
  // The tile keeps no sortable keyboard handling of its own.
  expect(tiles()[3]!.getAttribute('aria-roledescription')).toBeNull()
  fireEvent.keyDown(tiles()[5]!, { key: 'ContextMenu' })
  expect(
    (await screen.findByRole('menuitem', { name: 'Move right' })).getAttribute('aria-disabled')
  ).toBe('true')
})

it('offers no moves with a single favorite', async () => {
  act(() => useAppStore.setState({ sidebarStars: stars.slice(0, 1) }))
  show()
  fireEvent.contextMenu(tiles()[0]!)
  expect(await screen.findByRole('menuitem', { name: 'Unstar' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Move left' })).toBeNull()
})

it('moves the others without a slide under reduced motion', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
  show()
  press(0)
  await moveTo({ clientX: center(0).clientX + 8, clientY: center(0).clientY })
  await moveTo(center(2))
  await waitFor(() => expect(tiles()[1]!.style.transform).toMatch(/translate3d\(-60px/))
  expect(tiles()[1]!.style.transition).toBe('')
  release(center(2))
  expect(order()).toEqual([stars[1], stars[2], stars[0], stars[3], stars[4], stars[5]])
})

it('keeps each unread number and quiet dot on its own tile through a drag', async () => {
  const conversation = {
    id: ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566'),
    unreadCount: 3
  }
  show([
    { ...contacts[0]!, conversation },
    { ...contacts[1]!, conversation: { ...conversation, mutedUntil: '2099-01-01' } },
    ...contacts.slice(2)
  ])
  const marks = (): Record<string, [string | null, boolean]> =>
    Object.fromEntries(
      tiles().map((tile) => [
        tile.dataset.sidebarFavorite!,
        [
          tile.querySelector('[data-avatar-unread-badge]')?.textContent ?? null,
          tile.querySelector('[data-quiet-activity-dot]') !== null
        ]
      ])
    )
  const before = marks()
  expect(before[stars[0]!]).toEqual(['3', false])
  expect(before[stars[1]!]).toEqual([null, true])
  press(0)
  await moveTo({ clientX: center(0).clientX + 8, clientY: center(0).clientY })
  await moveTo(center(4))
  release(center(4))
  expect(order()).toEqual([stars[1], stars[2], stars[3], stars[4], stars[0], stars[5]])
  expect(marks()).toEqual(before)
  expect(tiles()[4]!.querySelector('[data-avatar-unread-badge]')?.textContent).toBe('3')
})
