// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { ChatGroupEdit } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { BOT_TREE_STEP_CLASS, BotChatRowEnd } from './BotChatRowControls'
import { BotSidebarHomeHistory } from './BotSidebarHomeHistory'
import { topicRows } from './BotTopicRows'
import { TopicContext, useChatTopics } from './use-chat-topics'

const bot = makeTestBot()
const chat = (chatId: string, title: string): BotChatTreeChat => ({
  chatId,
  title,
  origin: 'side',
  closed: false,
  unread: false,
  lastActiveAt: 100,
  live: 'idle',
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
})
const chats = [
  chat('kpdev', 'kpdev'),
  chat('listening', 'Listening'),
  chat('trip', 'Big Sur'),
  chat('loose', 'Loose chat')
]
const placed = (groupId: string, order: number) =>
  ({ groupId, order, source: 'agent', locked: false }) as const
const initialTopics = (): ChatTopics => ({
  ...emptyChatTopics(),
  viewMode: 'topic',
  groups: [
    { id: 'knotport', name: 'Knotport', order: 0, collapsed: false, nameLocked: true },
    { id: 'trips', name: 'Road Trips', order: 1, collapsed: true, nameLocked: true }
  ],
  assignments: {
    kpdev: placed('knotport', 0),
    listening: placed('knotport', 1),
    trip: placed('trips', 0)
  }
})

let data: ChatTopics
const writes: ChatGroupEdit[] = []
const ungroupedToggle = vi.fn()

beforeEach(() => {
  data = initialTopics()
  writes.length = 0
  ungroupedToggle.mockClear()
  const status = createCompatibleRuntimeStatusResponse()
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => status.result,
      call: async ({ method, params }: { method: string; params: { change?: ChatGroupEdit } }) => {
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.group.write' && params.change) {
          const change = params.change
          writes.push(change)
          if (change.action === 'collapse') {
            data = {
              ...data,
              groups: data.groups.map((group) =>
                group.id === change.id ? { ...group, collapsed: change.collapsed } : group
              )
            }
          }
          return { ok: true, result: data }
        }
        return new Promise(() => {})
      }
    }
  })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
  useAppStore.setState({ pinnedBotChatIds: [] })
})

function Tree(): React.JSX.Element {
  const topics = useChatTopics(bot)
  const value = useMemo(
    () => ({ data: topics, filter: 'all' as const, setFilter: () => {} }),
    [topics]
  )
  return (
    <TopicContext.Provider value={value}>
      {topicRows(
        bot,
        chats.map((c) => ({ chat: c })),
        (v) => (
          <span key={v.chat.chatId} data-chat-row={v.chat.chatId}>
            {v.chat.title}
          </span>
        ),
        topics,
        [],
        undefined,
        false,
        ungroupedToggle
      )}
    </TopicContext.Provider>
  )
}

async function showTree(): Promise<HTMLElement> {
  render(
    <TooltipProvider>
      <Tree />
    </TooltipProvider>
  )
  return screen.findByRole('button', { name: 'Knotport · 2' })
}

const collapses = () => writes.filter((change) => change.action === 'collapse')

it('folds and unfolds a folder on one press anywhere on its row', async () => {
  const row = await showTree()
  expect(row.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('kpdev')).toBeTruthy()

  // The title.
  fireEvent.click(within(row).getByText('Knotport'))
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('false'))
  expect(collapses()).toEqual([{ action: 'collapse', id: 'knotport', collapsed: true }])
  expect(screen.queryByText('kpdev')).toBeNull()
  expect(row.querySelector('svg.lucide-folder')).toBeTruthy()

  // The folder icon.
  fireEvent.click(row.querySelector('svg.lucide-folder')!)
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'))
  expect(screen.getByText('kpdev')).toBeTruthy()
  expect(row.querySelector('svg.lucide-folder-open')).toBeTruthy()

  // The empty space between the count and the chevron.
  fireEvent.click(row.querySelector('span.flex-1')!)
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('false'))

  // The count, then the chevron.
  fireEvent.click(within(row).getByText('2'))
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'))
  fireEvent.click(row.querySelector('svg.lucide-chevron-down')!)
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('false'))
  expect(collapses()).toHaveLength(5)

  // A double-click's second press does not fold it back.
  fireEvent.click(row, { detail: 2 })
  expect(collapses()).toHaveLength(5)

  // A folded folder unfolds the same way.
  const trips = screen.getByRole('button', { name: 'Road Trips · 1' })
  expect(trips.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('Big Sur')).toBeNull()
  fireEvent.click(within(trips).getByText('Road Trips'))
  await waitFor(() => expect(trips.getAttribute('aria-expanded')).toBe('true'))
  expect(screen.getByText('Big Sur')).toBeTruthy()

  // Ungrouped chats fold through the list's own toggle.
  fireEvent.click(
    within(screen.getByRole('button', { name: 'Ungrouped · 1' })).getByText('Ungrouped')
  )
  expect(ungroupedToggle).toHaveBeenCalledOnce()
})

it('leaves the fold alone when its ⋯ or the ⋯ menu is used', async () => {
  const row = await showTree()
  const more = within(row).getByRole('button', { name: 'Group actions for Knotport' })
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.click(more)
  const down = await screen.findByRole('menuitem', { name: 'Move down' })
  expect(screen.getByRole('menuitem', { name: 'Topic overview' })).toBeTruthy()
  fireEvent.click(down)
  await waitFor(() => expect(writes).toEqual([{ action: 'reorder', ids: ['trips', 'knotport'] }]))
  expect(row.getAttribute('aria-expanded')).toBe('true')
  expect(collapses()).toHaveLength(0)

  // Enter on the ⋯ opens its menu, not the fold.
  fireEvent.keyDown(more, { key: 'Enter' })
  expect(collapses()).toHaveLength(0)
})

it('folds from the keyboard with Enter and Space and says so in aria-expanded', async () => {
  const row = await showTree()
  expect(row.tabIndex).toBe(0)
  row.focus()
  fireEvent.keyDown(row, { key: 'Enter' })
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('false'))
  fireEvent.keyDown(row, { key: ' ' })
  await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'))
  // A held key does not flap the folder.
  fireEvent.keyDown(row, { key: 'Enter', repeat: true })
  fireEvent.keyDown(row, { key: 'ArrowDown' })
  expect(collapses().map((change) => change.action === 'collapse' && change.collapsed)).toEqual([
    true,
    false
  ])
})

it('draws one full-row hover pill on the chat rows’ grid, with children one tree step in', async () => {
  const row = await showTree()
  // One pill: the row itself takes the sidebar's row hover; nothing inside it draws its own,
  // save the ⋯ button's own press target.
  expect(row.hasAttribute('data-sidebar-interactive-row')).toBe(true)
  expect(row.querySelectorAll('[data-sidebar-interactive-row]')).toHaveLength(0)
  const innerHover = [...row.querySelectorAll('*')].filter(
    (el) => /(^|\s)hover:bg-/.test(el.getAttribute('class') ?? '') && !el.closest('button')
  )
  expect(innerHover).toEqual([])
  // Chevron, folder icon, title, count and ⋯ all sit inside that one pill.
  for (const part of [
    row.querySelector('svg.lucide-chevron-down'),
    row.querySelector('svg.lucide-folder-open'),
    within(row).getByText('Knotport'),
    within(row).getByText('2'),
    within(row).getByRole('button', { name: 'Group actions for Knotport' })
  ]) {
    expect(row.contains(part)).toBe(true)
  }
  // The folder icon leads, as Home Chat's does; the chevron closes the row, as History's does.
  expect(row.firstElementChild?.matches('svg.lucide-folder-open')).toBe(true)
  expect(
    row.lastElementChild?.lastElementChild?.querySelector('svg.lucide-chevron-down')
  ).toBeTruthy()

  // The same pill geometry as the History row beside it.
  const { container } = render(
    <BotSidebarHomeHistory open onToggle={() => {}}>
      <span>Archive</span>
    </BotSidebarHomeHistory>
  )
  const history = container.querySelector('[data-bot-home-history]')!
  for (const geometry of ['h-6', 'rounded-md', 'pl-1', 'pr-0.5', 'gap-1.5', 'items-center']) {
    expect(row.classList.contains(geometry)).toBe(true)
    expect(history.classList.contains(geometry)).toBe(true)
  }
  // Chats in a folder and archived Homes under History step in by the same amount.
  const child = document.querySelector('[data-chat-row="kpdev"]')!.parentElement!
  expect(child.classList.contains(BOT_TREE_STEP_CLASS)).toBe(true)
  expect(container.querySelector('[role="group"]')!.classList.contains(BOT_TREE_STEP_CLASS)).toBe(
    true
  )
})

it('offers right-click Archive group on named groups and Ungrouped, skipping pinned and running chats', async () => {
  useAppStore.setState({ pinnedBotChatIds: ['listening'] })
  const row = await showTree()
  fireEvent.contextMenu(row)
  const archiveGroup = await screen.findByRole('menuitem', { name: 'Archive group' })
  fireEvent.click(archiveGroup)
  await waitFor(() => expect(writes).toEqual([{ action: 'archiveMany', chatIds: ['kpdev'] }]))
  // Right-click on Ungrouped also offers Archive group and archives ungrouped members.
  writes.length = 0
  const ungrouped = screen.getByRole('button', { name: 'Ungrouped · 1' })
  fireEvent.contextMenu(ungrouped)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive group' }))
  await waitFor(() => expect(writes).toEqual([{ action: 'archiveMany', chatIds: ['loose'] }]))
  expect(collapses()).toHaveLength(0)
})

it('omits empty chevron gutter on plain rows and collapses hover actions while idle', () => {
  const end = (fold: Parameters<typeof BotChatRowEnd>[0]['fold']): HTMLElement => {
    const { container } = render(
      <BotChatRowEnd
        text="1d"
        fold={fold}
        pin={<button type="button">Pin</button>}
        menu={<button type="button">More</button>}
      />
    )
    const rowEnd = container.firstElementChild
    if (!(rowEnd instanceof HTMLElement)) {
      throw new Error('BotChatRowEnd rendered nothing')
    }
    return rowEnd
  }
  const plain = end(null)
  const folding = end({ open: true, name: 'kpdev', onToggle: () => {} })
  // Plain rows do not reserve an empty 16px chevron spacer, aligning time cleanly to the right edge.
  expect(plain.querySelector('button[aria-label^="Fold"]')).toBeNull()
  expect(plain.lastElementChild?.hasAttribute('data-chat-actions')).toBe(true)
  expect(plain.lastElementChild?.classList.contains('w-0')).toBe(true)
  expect(plain.lastElementChild?.classList.contains('overflow-hidden')).toBe(true)
  // Folding rows keep their fold chevron at the end.
  expect(folding.lastElementChild?.getAttribute('aria-label')).toBe('Fold kpdev')
  expect(folding.lastElementChild?.classList.contains('size-4')).toBe(true)
  expect(within(plain).getByText('Pin')).toBeTruthy()
  expect(within(plain).getByText('More')).toBeTruthy()
})
