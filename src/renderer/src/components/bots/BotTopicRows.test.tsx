// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo, useState } from 'react'
import { Toaster, toast } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type * as BotHostViews from '@/lib/bot-host-views'
import type * as BotSessionOpen from './bot-session-open'
import type * as SharedBotHostCatalog from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  emptyChatTopics,
  type ChatTopic,
  type ChatTopics
} from '../../../../shared/bots/bot-chat-topics'
import type { ChatGroupEdit } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { BOT_TREE_STEP_CLASS, BotChatRowEnd } from './BotChatRowControls'
import { BotSidebarChat } from './BotSidebarChatRow'
import { BotSidebarChatWorkers } from './BotSidebarChatWorkers'
import { BotSidebarHomeHistory } from './BotSidebarHomeHistory'
import { summarizeChatGroupActivity } from './BotChatGroupActivity'
import { topicRows } from './BotTopicRows'
import { TopicContext, useChatTopics } from './use-chat-topics'
import { buildBotSidebarTree } from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { worker } from './bot-sidebar-entry-fixture'
import { SIDEBAR_TREE_INDENT } from '@/components/sidebar/worktree-list/rows/indentation'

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
const activeGroup = (group: ChatTopic): ChatTopic => {
  const next = { ...group }
  delete next.archivedAt
  delete next.archiveKept
  return next
}
const writes: ChatGroupEdit[] = []
const ungroupedToggle = vi.fn()
const launch = vi.hoisted(() => ({
  start: vi.fn(),
  opened: vi.fn(),
  offline: false,
  shared: false
}))

vi.mock('@/lib/bot-host-views', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostViews>()),
  useBotHostOffline: () => launch.offline
}))

vi.mock('@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof SharedBotHostCatalog>()),
  useSharedBotHostOf: () => (launch.shared ? { botId: bot.id } : null)
}))

vi.mock('./bot-session-open', async (importOriginal) => ({
  ...(await importOriginal<typeof BotSessionOpen>()),
  startAndOpenBotChat: (
    _bot: typeof bot,
    start: () => Promise<string>,
    onError: (error: unknown) => void
  ) => void start().then(launch.opened, onError)
}))

beforeEach(() => {
  data = initialTopics()
  writes.length = 0
  ungroupedToggle.mockClear()
  launch.offline = false
  launch.shared = false
  launch.opened.mockClear()
  launch.start.mockReset()
  const status = createCompatibleRuntimeStatusResponse()
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => status.result,
      call: async ({
        method,
        params
      }: {
        method: string
        params: { change?: ChatGroupEdit; botId?: string; topicGroupId?: string | null }
      }) => {
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.group.start') {
          return launch.start(params)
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
          if (change.action === 'archiveGroup' || change.action === 'unarchiveGroup') {
            const archiving = change.action === 'archiveGroup'
            const archived = { ...data.archived }
            for (const id of change.chatIds ?? []) {
              if (archiving) {
                archived[id] = { at: 1000, activeAt: 100, by: 'manual' }
              } else {
                delete archived[id]
              }
            }
            data = {
              ...data,
              archived,
              groups: data.groups.map((group) =>
                group.id !== change.id
                  ? group
                  : archiving
                    ? { ...group, archivedAt: 1000, archiveKept: change.keep }
                    : activeGroup(group)
              )
            }
            return { ok: true, result: { ...data, chatIds: change.chatIds ?? [] } }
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

function Tree({ startClosed = false }: { startClosed?: boolean }): React.JSX.Element {
  const topics = useChatTopics(bot)
  const [ungroupedClosed, setUngroupedClosed] = useState(startClosed)
  const value = useMemo(
    () => ({ data: topics, filter: 'all' as const, setFilter: () => {} }),
    [topics]
  )
  return (
    <TopicContext.Provider value={value}>
      {topicRows(
        bot,
        // An archived chat leaves the sidebar's rows, as `botSidebarListedChats` drops it.
        chats.filter((c) => !topics.archived?.[c.chatId]).map((c) => ({ chat: c })),
        (v) => (
          <span key={v.chat.chatId} data-chat-row={v.chat.chatId}>
            {v.chat.title}
          </span>
        ),
        topics,
        [],
        undefined,
        ungroupedClosed,
        ungroupedToggle,
        undefined,
        { expandUngrouped: () => setUngroupedClosed(false) }
      )}
    </TopicContext.Provider>
  )
}

async function showTree(startClosed = false): Promise<HTMLElement> {
  render(
    <TooltipProvider>
      <Tree startClosed={startClosed} />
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

it.each(['context', 'dropdown'])(
  'puts New chat first and launches the exact same target in the %s menu',
  async (menu) => {
    data.groups[0]!.collapsed = true
    launch.start.mockImplementationOnce(() => {
      data = { ...data, groups: [{ ...data.groups[0]!, collapsed: false }, data.groups[1]!] }
      return { ok: true, result: { sessionId: 'new-knotport-chat' } }
    })
    const row = await showTree()
    if (menu === 'context') {
      fireEvent.contextMenu(row)
    } else {
      fireEvent.pointerDown(
        within(row).getByRole('button', { name: 'Group actions for Knotport' }),
        {
          button: 0,
          ctrlKey: false,
          pointerType: 'mouse'
        }
      )
    }
    await screen.findByRole('menuitem', { name: 'New chat' })
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'New chat',
      'Topic overview',
      'Archive group',
      'Rename group',
      'Move up',
      'Move down',
      'Delete group and keep chats'
    ])
    fireEvent.click(screen.getByRole('menuitem', { name: 'New chat' }))
    await waitFor(() => expect(launch.opened).toHaveBeenCalledExactlyOnceWith('new-knotport-chat'))
    expect(launch.start).toHaveBeenCalledExactlyOnceWith({
      botId: bot.id,
      topicGroupId: 'knotport'
    })
    await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'))
    expect(writes).toEqual([])
  }
)

it.each([
  ['Timneh · 0', 'timneh'],
  ['Ungrouped · 1', null]
])('starts directly from %s', async (name, topicGroupId) => {
  data.groups.push({ id: 'timneh', name: 'Timneh', order: 2, collapsed: true, nameLocked: true })
  launch.start.mockReturnValueOnce({ ok: true, result: { sessionId: 'new-chat' } })
  await showTree(true)
  const row = screen.getByRole('button', { name })
  expect(row.getAttribute('aria-expanded')).toBe('false')
  fireEvent.contextMenu(row)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }))
  await waitFor(() => expect(launch.opened).toHaveBeenCalledExactlyOnceWith('new-chat'))
  expect(launch.start).toHaveBeenCalledExactlyOnceWith({ botId: bot.id, topicGroupId })
  if (topicGroupId === null) {
    expect(row.getAttribute('aria-expanded')).toBe('true')
  }
})

it('shows the host refusal without opening a chat or unfolding the group', async () => {
  data.groups[0]!.collapsed = true
  const message = 'Restore this chat group before starting a new chat.'
  launch.start.mockReturnValueOnce({ ok: false, error: { code: 'invalid_argument', message } })
  render(<Toaster />)
  const row = await showTree()
  fireEvent.contextMenu(row)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'New chat' }))
  expect(await screen.findByText(message)).toBeTruthy()
  expect(launch.opened).not.toHaveBeenCalled()
  expect(row.getAttribute('aria-expanded')).toBe('false')
  toast.dismiss()
})

it.each(['offline', 'read-only', 'archived'])(
  'disables New chat for a visible %s folder',
  async (state) => {
    launch.offline = state === 'offline'
    launch.shared = state === 'read-only'
    if (state === 'archived') {
      data.groups[0]!.archivedAt = 10
    }
    const row = await showTree()
    fireEvent.contextMenu(row)
    const action = await screen.findByRole('menuitem', { name: 'New chat' })
    expect(action.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(action)
    expect(launch.start).not.toHaveBeenCalled()
  }
)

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

it('aligns every sidebar tree nesting level on the shared 18px icon+gap grid across active, replying, idle, History, and worker rows', async () => {
  // 4px (pl-1) + 12px (size-3 icon) + 6px (gap-1.5) = 22px label offset;
  // stepping in by 18px (pl-4.5 === SIDEBAR_TREE_INDENT) lands child icons at 18 + 4 = 22px.
  expect(BOT_TREE_STEP_CLASS).toBe('pl-4.5')
  expect(SIDEBAR_TREE_INDENT).toBe(18)

  const topicRow = await showTree()
  const replyingChat = {
    ...chat('active-chat', 'Research memory'),
    live: 'replying' as const,
    running: [worker('run-1', 'running')],
    runningTotal: 1
  }
  const idleChat = chat('idle-chat', 'Greeting')
  const tree = buildBotSidebarTree<Worktree>({
    chats: [replyingChat, idleChat],
    workspaces: [],
    workspaceChats: {},
    foldOf: () => 'open',
    stepsOf: () => 0,
    activeLineId: null
  })
  const { container } = render(
    <TooltipProvider>
      <BotSidebarHomeHistory open onToggle={() => {}}>
        <span>Archived Home</span>
      </BotSidebarHomeHistory>
      <BotSidebarChat
        bot={bot}
        view={tree.chats[0]!}
        folded={false}
        hiding={false}
        onOlderFocus={() => {}}
        notes={new Map()}
        lineageChildrenByParentIdentity={new Map()}
        onStep={() => {}}
        onOpen={() => {}}
      />
      <BotSidebarChat
        bot={bot}
        view={tree.chats[1]!}
        folded={false}
        hiding={false}
        onOlderFocus={() => {}}
        notes={new Map()}
        lineageChildrenByParentIdentity={new Map()}
        onStep={() => {}}
        onOpen={() => {}}
      />
      <BotSidebarChatWorkers
        bot={bot}
        view={tree.chats[0]!}
        lineageChildrenByParentIdentity={new Map()}
        notes={new Map()}
        onOpen={() => {}}
        onStep={() => {}}
      />
    </TooltipProvider>
  )

  const historyRow = container.querySelector<HTMLElement>('[data-bot-home-history]')!
  const replyingRow = container.querySelector<HTMLElement>('[data-bot-sidebar-chat="active-chat"]')!
  const idleRow = container.querySelector<HTMLElement>('[data-bot-sidebar-chat="idle-chat"]')!
  const workerRow = container.querySelector<HTMLElement>('[data-bot-sidebar-worker="run-1"]')!

  // Every tree row shares identical leading padding, gap, and 12px icon slot width.
  for (const row of [topicRow, historyRow, replyingRow, idleRow, workerRow]) {
    expect(row.classList.contains('pl-1')).toBe(true)
    expect(row.classList.contains('gap-1.5')).toBe(true)
    expect(row.firstElementChild?.classList.contains('size-3')).toBe(true)
  }

  expect(replyingRow.firstElementChild?.querySelector('[data-agent-spinner]')).toBeNull()
  expect(replyingRow.querySelector('[data-chat-trailing] [data-agent-spinner]')).toBeTruthy()
  // Worker rows under a chat step in by the same 18px (pl-4.5) as folder and History children.
  expect(workerRow.closest(`.${CSS.escape(BOT_TREE_STEP_CLASS)}`)).toBeTruthy()
})

it('falls back to archiving the chats alone on a host that keeps no group archive', async () => {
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

it('archives the group itself in one write, keeping pinned chats, and Ungrouped by its chats', async () => {
  data = { ...initialTopics(), groupArchive: true }
  useAppStore.setState({ pinnedBotChatIds: ['listening'] })
  const row = await showTree()
  fireEvent.contextMenu(row)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive group' }))
  await waitFor(() =>
    expect(writes).toEqual([
      { action: 'archiveGroup', id: 'knotport', chatIds: ['kpdev'], keep: ['listening'] }
    ])
  )
  // The group leaves the sidebar; the pinned chat it kept lists under Ungrouped meanwhile.
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Knotport · 2' })).toBeNull())
  expect(screen.getByRole('button', { name: 'Ungrouped · 2' })).toBeTruthy()
  expect(screen.getByText('Listening')).toBeTruthy()
  writes.length = 0
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Ungrouped · 2' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive group' }))
  await waitFor(() =>
    expect(writes).toEqual([{ action: 'archiveGroup', id: null, chatIds: ['loose'], keep: [] }])
  )
})

it('archives an empty named group, and its toast Undo brings exactly that archive back', async () => {
  data = {
    ...initialTopics(),
    groupArchive: true,
    groups: [
      ...initialTopics().groups,
      { id: 'leftover', name: 'Leftover', order: 2, collapsed: false, nameLocked: true }
    ]
  }
  render(<Toaster />)
  await showTree()
  const empty = screen.getByRole('button', { name: 'Leftover · 0' })
  fireEvent.contextMenu(empty)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive group' }))
  await waitFor(() =>
    expect(writes).toEqual([{ action: 'archiveGroup', id: 'leftover', chatIds: [], keep: [] }])
  )
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Leftover · 0' })).toBeNull())
  const notice = await screen.findByText('Moved Leftover to History › Archived.')
  // Earlier tests' toasts may still be listed: this archive's own Undo.
  const card = notice.closest('[data-sonner-toast]')
  if (!(card instanceof HTMLElement)) {
    throw new Error('The archive toast rendered no card')
  }
  fireEvent.click(within(card).getByRole('button', { name: 'Undo' }))
  await waitFor(() =>
    expect(writes.at(-1)).toEqual({ action: 'unarchiveGroup', id: 'leftover', chatIds: [] })
  )
  expect(await screen.findByRole('button', { name: 'Leftover · 0' })).toBeTruthy()
  toast.dismiss()
})

it('leaves an archived group out of the sidebar and moves groups past it', async () => {
  data = {
    ...initialTopics(),
    groupArchive: true,
    groups: [
      { id: 'knotport', name: 'Knotport', order: 0, collapsed: false, nameLocked: true },
      {
        id: 'old',
        name: 'Old group',
        order: 1,
        collapsed: false,
        nameLocked: true,
        archivedAt: 10
      },
      { id: 'trips', name: 'Road Trips', order: 2, collapsed: true, nameLocked: true }
    ]
  }
  const row = await showTree()
  expect(screen.queryByText('Old group')).toBeNull()
  const more = within(row).getByRole('button', { name: 'Group actions for Knotport' })
  fireEvent.pointerDown(more, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.click(more)
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Move down' }))
  await waitFor(() =>
    expect(writes).toEqual([{ action: 'reorder', ids: ['old', 'trips', 'knotport'] }])
  )
})

it('reserves disclosure space on leaf rows and collapses hover actions while idle', () => {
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
  expect(plain.lastElementChild?.matches('span[data-bot-tree-disclosure][aria-hidden]')).toBe(true)
  expect(plain.lastElementChild?.classList.contains('size-4')).toBe(true)
  const actions = plain.querySelector('[data-chat-actions]')
  expect(actions?.classList.contains('w-0')).toBe(true)
  expect(actions?.classList.contains('overflow-hidden')).toBe(true)
  expect(folding.lastElementChild?.getAttribute('aria-label')).toBe('Fold kpdev')
  expect(folding.lastElementChild?.classList.contains('size-4')).toBe(true)
  expect(within(plain).getByText('Pin')).toBeTruthy()
  expect(within(plain).getByText('More')).toBeTruthy()
})

it('rolls up running chats, workers, needs-you and unread only while collapsed', () => {
  const topics = initialTopics()
  topics.groups[0]!.collapsed = true
  const child = worker('checking', 'running')
  const views = [
    { chat: { ...chats[0]!, live: 'replying' } },
    { chat: { ...chats[1]!, live: 'needs-you', running: [child], runningTotal: 1 } },
    { chat: { ...chats[2]!, unread: true, live: 'replying' } },
    { chat: { ...chats[3]!, live: 'replying' } }
  ] satisfies { chat: BotChatTreeChat }[]
  const makeRows = (closed: boolean) => (
    <TooltipProvider>
      {topicRows(
        bot,
        views,
        ({ chat: item }) => (
          <div>{item.title}</div>
        ),
        topics,
        [],
        undefined,
        closed,
        () => {}
      )}
    </TooltipProvider>
  )
  const { rerender } = render(makeRows(true))
  const knotport = screen.getByRole('button', { name: 'Knotport · 2 · 1 needs you · 2 running' })
  const status = knotport.querySelector('[data-bot-chat-group-activity]')
  expect(status?.getAttribute('title')).toBe('1 needs you · 2 running')
  expect(
    status?.querySelector(
      'svg[data-bot-item-status="needs_you"][fill="none"][stroke="currentColor"]'
    )
  ).toBeTruthy()
  expect(status?.querySelector('[data-agent-spinner]')).toBeNull()
  expect(status?.textContent).toBe('')
  expect(knotport.firstElementChild?.matches('svg.lucide-folder')).toBe(true)
  expect(status?.parentElement?.className).toContain('group-hover/bot-topic:w-0')
  expect(knotport.querySelector('[data-topic-actions]')?.className).toContain(
    'group-hover/bot-topic:w-auto'
  )
  const disclosure = knotport.querySelector('[data-bot-tree-disclosure]')
  expect(disclosure?.classList.contains('size-4')).toBe(true)
  expect(disclosure?.classList.contains('shrink-0')).toBe(true)
  expect(disclosure?.previousElementSibling?.matches('[data-topic-actions]')).toBe(true)
  expect(disclosure?.previousElementSibling?.childElementCount).toBe(1)

  const looseRow = screen.getByRole('button', { name: 'Ungrouped · 1 · 1 running' })
  expect(looseRow.querySelector('[data-bot-chat-group-activity]')?.textContent).toBe('')
  expect(looseRow.querySelector('[data-agent-spinner]')).toBeTruthy()
  const unread = screen.getByRole('button', { name: 'Road Trips · 1 · 1 running · 1 unread' })
  expect(unread.querySelector('.bg-unread-badge')).toBeTruthy()
  expect(unread.querySelector('[data-agent-spinner]')).toBeNull()

  rerender(makeRows(false))
  expect(
    screen
      .getByRole('button', { name: 'Ungrouped · 1' })
      .querySelector('[data-bot-chat-group-activity]')
  ).toBeNull()
})

it('shows worker-only and attention activity on collapsed History', () => {
  const activity = summarizeChatGroupActivity([
    { chat: { ...chats[0]!, running: [worker('working', 'running')], runningTotal: 1 } },
    { chat: { ...chats[1]!, live: 'needs-you', unread: true } }
  ])
  const { rerender } = render(
    <BotSidebarHomeHistory open={false} activity={activity} onToggle={() => {}}>
      Older chat
    </BotSidebarHomeHistory>
  )
  const row = screen.getByRole('button', { name: 'History · 1 needs you · 1 running · 1 unread' })
  expect(row.querySelector('svg[data-bot-item-status="needs_you"][fill="none"]')).toBeTruthy()
  expect(row.querySelector('[data-agent-spinner]')).toBeNull()
  expect(row.querySelector('[data-bot-chat-group-activity]')?.textContent).toBe('')
  expect(row.querySelector('.bg-unread-badge')).toBeNull()
  rerender(
    <BotSidebarHomeHistory open activity={activity} onToggle={() => {}}>
      Older chat
    </BotSidebarHomeHistory>
  )
  expect(
    screen.getByRole('button', { name: 'History' }).querySelector('[data-bot-chat-group-activity]')
  ).toBeNull()
})

it('opens History’s hover menu without unfolding the row', async () => {
  const toggle = vi.fn()
  const showAll = vi.fn()
  render(
    <BotSidebarHomeHistory open={false} onToggle={toggle} onShowAll={showAll}>
      Older chat
    </BotSidebarHomeHistory>
  )
  const row = screen.getByRole('button', { name: 'History' })
  fireEvent.pointerDown(within(row).getByRole('button', { name: 'Group actions for History' }), {
    button: 0,
    ctrlKey: false,
    pointerType: 'mouse'
  })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'All chats' }))
  expect(showAll).toHaveBeenCalledOnce()
  expect(toggle).not.toHaveBeenCalled()
  expect(row.getAttribute('aria-expanded')).toBe('false')
})
