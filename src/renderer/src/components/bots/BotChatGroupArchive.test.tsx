// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo } from 'react'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  emptyChatTopics,
  type ChatTopic,
  type ChatTopics
} from '../../../../shared/bots/bot-chat-topics'
import type { ChatGroupEdit } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import {
  botSidebarListedChats,
  isOrdinaryBotChat
} from '../../../../shared/bots/bot-sidebar-chat-groups'
import { BotChatContextMenu } from './BotChatRowMenu'
import { BotChatsTab } from './BotChatsPanel'
import { topicRows } from './BotTopicRows'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { TopicContext, useChatTopics } from './use-chat-topics'
import { historyKey, useHistoryTarget } from './open-bot-chats'
import { usePersistRevivedBotChatGroups } from './use-revived-bot-chat-groups'
import {
  markBotChatOpened,
  resetBotChatsOpenedForTests,
  useBotChatInactiveOptions
} from './use-bot-inactive-history'

const bot = makeTestBot()
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalogModule>()),
  useBots: () => [bot]
}))

const DAY = 24 * 60 * 60 * 1000
const now = Date.now()
const STALE = now - 10 * DAY

function chat(
  chatId: string,
  title: string,
  extra: Partial<BotChatTreeChat> = {}
): BotChatTreeChat {
  return {
    chatId,
    title,
    origin: 'side',
    closed: false,
    unread: false,
    lastActiveAt: STALE,
    live: 'idle',
    tab: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...extra
  }
}

const placed = (groupId: string) => ({ groupId, order: 0, source: 'manual', locked: true }) as const

let chats: BotChatTreeChat[]
let data: ChatTopics
const writes: ChatGroupEdit[] = []

function activeGroup(group: ChatTopic): ChatTopic {
  const next = { ...group }
  delete next.archivedAt
  delete next.archiveKept
  return next
}

/** The host's answer to a write, as far as these tests need it: a restored chat brings its group back. */
function hostWrite(change: ChatGroupEdit): ChatTopics & { chatIds?: string[] } {
  const archived = { ...data.archived }
  const restored = { ...data.restored }
  const restore = (ids: readonly string[]): string[] => {
    const changed = ids.filter((id) => archived[id] !== undefined)
    for (const id of changed) {
      delete archived[id]
      restored[id] = Date.now()
    }
    return changed
  }
  let groups = data.groups
  let chatIds: string[] | undefined
  if (change.action === 'unarchive') {
    restore([change.chatId])
    const groupId = data.assignments[change.chatId]?.groupId
    groups = groups.map((group) => (group.id === groupId ? activeGroup(group) : group))
  }
  if (change.action === 'unarchiveGroup') {
    const members = Object.entries(data.assignments).flatMap(([id, placement]) =>
      placement.groupId === change.id ? [id] : []
    )
    chatIds = restore(change.chatIds ?? members)
    groups = groups.map((group) => (group.id === change.id ? activeGroup(group) : group))
  }
  data = { ...data, groups, archived, restored }
  return chatIds ? { ...data, chatIds } : data
}

beforeEach(() => {
  chats = [
    chat('home', 'Home Chat', { origin: 'home', lastActiveAt: now }),
    chat('recent', 'Recent plan', { lastActiveAt: now - DAY }),
    chat('paper', 'Survey paper'),
    chat('notes', 'Reading notes')
  ]
  data = {
    ...emptyChatTopics(),
    groupArchive: true,
    viewMode: 'topic',
    groups: [
      {
        id: 'research',
        name: 'Research',
        order: 0,
        collapsed: false,
        nameLocked: true,
        archivedAt: now - DAY
      },
      { id: 'trips', name: 'Road Trips', order: 1, collapsed: false, nameLocked: true }
    ],
    assignments: { paper: placed('research'), notes: placed('research') },
    archived: {
      paper: { at: now - DAY, activeAt: STALE, by: 'manual' },
      notes: { at: now - 2 * DAY, activeAt: STALE, by: 'manual' }
    }
  }
  writes.length = 0
  const status = createCompatibleRuntimeStatusResponse()
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => status.result,
      call: async ({ method, params }: { method: string; params: { change: ChatGroupEdit } }) => {
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.group.write') {
          writes.push(params.change)
          return { ok: true, result: hostWrite(params.change) }
        }
        if (method === 'bots.chatTree') {
          return { ok: true, result: { chats, workspaceChats: {} } }
        }
        return new Promise(() => {})
      }
    }
  })
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
  useHistoryTarget.setState({ key: '', topic: undefined })
  useAppStore.setState({ pinnedBotChatIds: [] })
  resetBotChatsOpenedForTests()
})

function show(child: React.JSX.Element) {
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>{child}</TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

/** The sidebar's topic list as `BotSidebarChats` builds it, revived groups written down included. */
function Sidebar() {
  const tree = useBotOwnChatTree(bot)
  const topics = useChatTopics(bot)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const inactive = useBotChatInactiveOptions(bot)
  const listed = useMemo(
    () => botSidebarListedChats(tree.chats, new Set(pinnedBotChatIds), false, 'desktop', inactive),
    [tree.chats, pinnedBotChatIds, inactive]
  )
  const scope = useMemo(
    () => ({
      chats: tree.chats,
      listed: new Set(listed.flatMap((entry) => (isOrdinaryBotChat(entry) ? [entry.chatId] : [])))
    }),
    [tree.chats, listed]
  )
  usePersistRevivedBotChatGroups(bot, topics, scope.listed, tree.state === 'ready')
  const value = useMemo(
    () => ({ data: topics, filter: 'all' as const, setFilter: () => {} }),
    [topics]
  )
  return (
    <TopicContext.Provider value={value}>
      <div data-testid="sidebar">
        {topicRows(
          bot,
          listed.map((entry) => ({ chat: entry })),
          (view) => (
            <span key={view.chat.chatId}>{view.chat.title}</span>
          ),
          topics,
          [],
          undefined,
          false,
          () => {},
          scope
        )}
      </div>
    </TopicContext.Provider>
  )
}

const sidebarGroup = (id: string): Element | null =>
  screen.getByTestId('sidebar').querySelector(`[data-bot-topic-row="${id}"]`)

describe('History › archived groups', () => {
  it('lists an archived group with its chats, and Restore group brings both back to the sidebar', async () => {
    useHistoryTarget.setState({ key: historyKey(bot) })
    show(
      <>
        <Sidebar />
        <BotChatsTab bot={bot} />
      </>
    )
    await screen.findByText('Archived groups')
    await screen.findByText('Recent plan')
    expect(sidebarGroup('research')).toBeNull()
    const row = document.querySelector('[data-bot-history-archived-group="research"]')
    if (!(row instanceof HTMLElement)) {
      throw new Error('History lists no archived Research group')
    }
    // Its chats list under the group, folded, not on their own as well.
    expect(screen.queryByText('Archived chats')).toBeNull()
    expect(screen.queryByText('Survey paper')).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Research · 2' }))
    expect(await screen.findByText('Survey paper')).toBeTruthy()
    expect(screen.getByText('Reading notes')).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: 'Restore group' }))
    await waitFor(() => expect(writes).toEqual([{ action: 'unarchiveGroup', id: 'research' }]))
    await waitFor(() => expect(sidebarGroup('research')).toBeTruthy())
    expect(sidebarGroup('research')?.getAttribute('aria-label')).toBe('Research · 2')
    expect(screen.queryByText('Archived groups')).toBeNull()
  })

  it('restoring one chat of an archived group brings the group back with it', async () => {
    useHistoryTarget.setState({ key: historyKey(bot) })
    show(
      <>
        <Sidebar />
        <BotChatsTab bot={bot} />
      </>
    )
    const row = (await screen.findByText('Archived groups')).parentElement!
    fireEvent.click(within(row).getByRole('button', { name: 'Research · 2' }))
    await screen.findByText('Survey paper')
    fireEvent.click(within(row).getAllByRole('button', { name: 'Restore to sidebar' })[0]!)
    await waitFor(() => expect(writes[0]?.action).toBe('unarchive'))
    await waitFor(() =>
      expect(sidebarGroup('research')?.getAttribute('aria-label')).toBe('Research · 1')
    )
  })
})

describe('an active chat never hides inside an archived group', () => {
  it('a new message in one of its chats brings the group back, and writes that down', async () => {
    show(<Sidebar />)
    await screen.findByText('Recent plan')
    expect(sidebarGroup('research')).toBeNull()
    chats = chats.map((entry) =>
      entry.chatId === 'paper' ? { ...entry, lastActiveAt: Date.now() } : entry
    )
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['chats'], botIds: [bot.id] }))
    await waitFor(() =>
      expect(sidebarGroup('research')?.getAttribute('aria-label')).toBe('Research · 1')
    )
    expect(screen.getByText('Survey paper')).toBeTruthy()
    await waitFor(() =>
      expect(writes).toEqual([{ action: 'unarchiveGroup', id: 'research', chatIds: [] }])
    )
  })

  it('opening an inactive chat of the group from History brings the group back', async () => {
    chats = [...chats, chat('draft', 'Old draft', { lastActiveAt: now - 4 * DAY })]
    data = { ...data, assignments: { ...data.assignments, draft: placed('research') } }
    show(<Sidebar />)
    await screen.findByText('Recent plan')
    expect(sidebarGroup('research')).toBeNull()
    act(() => markBotChatOpened('draft', Date.now()))
    await waitFor(() => expect(sidebarGroup('research')).toBeTruthy())
    expect(screen.getByText('Old draft')).toBeTruthy()
  })

  it('pinning one of its archived chats brings the group back', async () => {
    show(<Sidebar />)
    await screen.findByText('Recent plan')
    expect(sidebarGroup('research')).toBeNull()
    act(() => useAppStore.setState({ pinnedBotChatIds: ['notes'] }))
    await waitFor(() =>
      expect(sidebarGroup('research')?.getAttribute('aria-label')).toBe('Research · 1')
    )
  })

  it('a pinned chat the archive kept lists under Ungrouped without bringing the group back', async () => {
    data = {
      ...data,
      groups: data.groups.map((group) =>
        group.id === 'research' ? { ...group, archiveKept: ['notes'] } : group
      )
    }
    useAppStore.setState({ pinnedBotChatIds: ['notes'] })
    show(<Sidebar />)
    await screen.findByText('Reading notes')
    expect(sidebarGroup('research')).toBeNull()
    expect(sidebarGroup('')?.getAttribute('aria-label')).toBe('Ungrouped · 2')
    expect(writes).toEqual([])
  })
})

describe('group pickers', () => {
  function Picker() {
    const value = useMemo(() => ({ data, filter: 'all' as const, setFilter: () => {} }), [])
    return (
      <TopicContext.Provider value={value}>
        <BotChatContextMenu bot={bot} chat={chats[1]!} onOpen={() => {}}>
          <button type="button">Recent plan</button>
        </BotChatContextMenu>
      </TopicContext.Provider>
    )
  }

  it('never offer an archived group to move a chat into', async () => {
    show(<Picker />)
    fireEvent.contextMenu(screen.getByText('Recent plan'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to group' }))
    expect(await screen.findByRole('menuitem', { name: 'Road Trips' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Research' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Ungrouped' })).toBeTruthy()
  })
})
