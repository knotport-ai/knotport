// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FixturePeople, fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { publishUnreadTargets, resetMessageCountsForTests } from '@/attention/unread/message-counts'
import { usePeople } from '@/components/people/use-people'
import { PersonRowMenu } from '@/components/people/PersonRowMenu'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { ConversationIdSchema } from '../../../../../shared/conversations/chat-view'
import { SIDEBAR_STARS_MAX } from '../../../../../shared/sidebar-list/sidebar-pages'
import { SidebarPages } from './SidebarPages'
import { openSidebarSearch } from './sidebar-search-control'
import { personStarKey } from './sidebar-star-keys'

const contacts = fixtureContacts(14)
const stars = contacts.map((contact) => personStarKey(contact.id))
const saved = (): unknown =>
  JSON.parse(window.localStorage.getItem('knotport:sidebar-stars:v1') ?? 'null')

function show(children?: React.ReactNode, listed = contacts) {
  return render(
    <FixturePeople snapshot={readySnapshot(listed)}>
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <SidebarPages
            bots={<button type="button">a bot</button>}
            people={<button type="button">a person</button>}
            groups={<button type="button">a group</button>}
          />
          {children}
        </TooltipProvider>
      </ConfirmationDialogProvider>
    </FixturePeople>
  )
}
function LastContactMenu(): React.JSX.Element {
  const people = usePeople()
  const contact = contacts.at(-1)!
  return (
    <ContextMenuContent>
      <PersonRowMenu people={people} contact={contact} accountId={contact.id} />
    </ContextMenuContent>
  )
}
const page = (id: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-sidebar-page="${id}"]`)!
const tiles = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('[data-sidebar-favorite]')
]

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('api', { ...window.api, ui: { set: vi.fn(async () => {}) } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetMessageCountsForTests()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('shows one page at a time and remembers it', () => {
  show()
  expect(page('bots').inert).toBe(false)
  expect(page('people').inert).toBe(true)
  fireEvent.click(screen.getByRole('tab', { name: 'People' }))
  expect(page('people').inert).toBe(false)
  expect(page('bots').inert).toBe(true)
  expect(window.localStorage.getItem('knotport:sidebar-page:v1')).toContain('people')
})

it('turns the page with the arrow keys and stops at the ends', () => {
  show()
  const press = (id: string, key: string): void => {
    fireEvent.keyDown(within(page(id)).getByRole('button'), { key })
  }
  press('bots', 'ArrowLeft')
  expect(useAppStore.getState().sidebarPage).toBe('bots')
  press('bots', 'ArrowRight')
  press('people', 'ArrowRight')
  press('groups', 'ArrowRight')
  expect(useAppStore.getState().sidebarPage).toBe('groups')
})

it('stars from the picker, opens a tile without turning the page, and unstars from its menu', async () => {
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Add a favorite' }))
  const filter = await screen.findByRole('textbox', { name: 'Filter bots, people, groups' })
  fireEvent.change(filter, { target: { value: contacts[2]!.name } })
  fireEvent.keyDown(filter, { key: 'Enter' })
  expect(saved()).toEqual([stars[2]])
  expect(tiles()).toHaveLength(1)
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())

  fireEvent.click(tiles()[0]!)
  expect(useAppStore.getState().activeView).toBe('contact-chat')
  expect(useAppStore.getState().sidebarPage).toBe('bots')
  expect(tiles()[0]!.getAttribute('aria-current')).toBe('page')

  fireEvent.contextMenu(tiles()[0]!)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Unstar' }))
  expect(saved()).toEqual([])
  expect(tiles()).toHaveLength(0)
})

it('hides the empty slot at twelve and refuses a thirteenth', async () => {
  act(() => useAppStore.setState({ sidebarStars: stars.slice(0, SIDEBAR_STARS_MAX - 1) }))
  show(
    <ContextMenu>
      <ContextMenuTrigger>row</ContextMenuTrigger>
      <LastContactMenu />
    </ContextMenu>
  )
  act(() => void useAppStore.getState().toggleSidebarStar(stars[11]!))
  expect(tiles()).toHaveLength(SIDEBAR_STARS_MAX)
  expect(screen.queryByRole('button', { name: 'Add a favorite' })).toBeNull()
  fireEvent.contextMenu(screen.getByText('row'))
  const star = await screen.findByRole('menuitem', { name: /^Star/ })
  expect(star.textContent).toContain('12 max')
  expect(star.getAttribute('aria-disabled')).toBe('true')
  // Pinning stays its own thing.
  expect(screen.getByRole('menuitem', { name: 'Pin' })).toBeTruthy()
  expect(useAppStore.getState().toggleSidebarStar(stars[13]!)).toBe(false)
})

it('searches every page, opens a result on its page, and closes', async () => {
  show()
  let opened = false
  act(() => void (opened = openSidebarSearch()))
  expect(opened).toBe(true)
  const field = screen.getByRole('combobox')
  fireEvent.focus(field)
  fireEvent.change(field, { target: { value: contacts[3]!.name } })
  const [first] = await screen.findAllByRole('option')
  expect(first!.textContent).toContain('Opens People')
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(useAppStore.getState().sidebarPage).toBe('people')
  expect(useAppStore.getState().activeContactChat?.personId).toBe(contacts[3]!.id)
  await waitFor(() => expect(screen.queryByRole('option')).toBeNull())
})

it('closes the search on Escape, and a second shortcut press hands over to the palette', () => {
  show()
  act(() => void openSidebarSearch())
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
  expect(screen.getByRole('button', { name: 'Search' }).getAttribute('aria-expanded')).toBe('false')
  let second = true
  act(() => void openSidebarSearch())
  act(() => void (second = openSidebarSearch()))
  expect(second).toBe(false)
})

it('gives a page a dot only while one of its rows has a number', () => {
  show()
  const dot = (id: string): string | null =>
    document.querySelector(`#sidebar-page-tab-${id} [data-part="dot"]`)!.getAttribute('data-tone')
  expect(['bots', 'people', 'groups'].map(dot)).toEqual([null, null, null])
  const { id } = contacts[0]!
  act(() =>
    publishUnreadTargets('conversations', [
      { kind: 'person', key: `person:${id}`, count: 2, accountId: id, personId: id }
    ])
  )
  expect(['bots', 'people', 'groups'].map(dot)).toEqual([null, 'unread', null])
  act(() => publishUnreadTargets('conversations', []))
  expect(['bots', 'people', 'groups'].map(dot)).toEqual([null, null, null])
})

it("gives a muted favorite its row's quiet dot instead of a number", () => {
  const conversation = {
    id: ConversationIdSchema.parse('0193a5e0-7c4b-7000-8a10-112233445566'),
    unreadCount: 3
  }
  const listed = [
    { ...contacts[0]!, unreadCount: 3, conversation },
    { ...contacts[1]!, unreadCount: 3, conversation: { ...conversation, mutedUntil: '2099-01-01' } }
  ]
  act(() => useAppStore.setState({ sidebarStars: stars.slice(0, 2) }))
  show(undefined, listed)
  const marks = tiles().map((tile) => [
    tile.querySelector('[data-avatar-unread-badge]')?.textContent ?? null,
    tile.querySelector('[data-quiet-activity-dot]') !== null
  ])
  expect(marks).toEqual([
    ['3', false],
    [null, true]
  ])
})
