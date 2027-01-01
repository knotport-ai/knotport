// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useMemo, useState } from 'react'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store'
import type * as BotCatalogModule from '@/lib/bot-catalog'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { botSidebarListedChats } from '../../../../shared/bots/bot-sidebar-chat-groups'
import { BotChatAutoArchive } from './BotChatAutoArchive'
import { BotChatAutoArchiveSelect } from './BotChatAutoArchiveSelect'
import { BotChatContextMenu } from './BotChatRowMenu'
import { BotChatsTab } from './BotChatsPanel'
import { topicRows } from './BotTopicRows'
import { useBotOwnChatTree } from './use-bot-chat-tree'
import { TopicContext, useChatTopics, type ChatFilter } from './use-chat-topics'
import { historyKey, useHistoryTarget } from './open-bot-chats'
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
// A pass is due at once in these tests; a later one (hours away) never comes.
vi.mock('@/lib/window-activity/input-quiet-scheduler', () => ({
  scheduleAfterInputQuiet: (callback: () => void, { delayMs }: { delayMs: number }) => {
    if (delayMs > 60_000) {
      return () => {}
    }
    const timer = setTimeout(callback, 10)
    return () => clearTimeout(timer)
  }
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

let chats: BotChatTreeChat[]
let data: ChatTopics
const calls = vi.fn()

function archivedData(...ids: string[]): ChatTopics {
  return {
    ...emptyChatTopics(),
    archived: Object.fromEntries(
      ids.map((id) => [id, { at: now - DAY, activeAt: STALE, by: 'auto' as const }])
    )
  }
}

type WriteParams = {
  change: {
    action: string
    chatId?: string
    chatIds?: string[]
    chats?: { chatId: string; activeAt: number }[]
  }
}

beforeEach(() => {
  chats = [
    chat('home', 'Home Chat', { origin: 'home', lastActiveAt: now }),
    chat('recent', 'Recent plan', { lastActiveAt: now - DAY }),
    chat('old-plan', 'Old plan'),
    chat('done', 'Ended draft', { closed: true })
  ]
  data = archivedData('old-plan')
  calls.mockClear()
  const status = createCompatibleRuntimeStatusResponse()
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => status.result,
      call: async ({ method, params }: { method: string; params: WriteParams }) => {
        calls(method, params)
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.group.write') {
          const { change } = params
          const archived = { ...data.archived }
          const restored = { ...data.restored }
          if (change.action === 'unarchive' && change.chatId) {
            delete archived[change.chatId]
            restored[change.chatId] = Date.now()
          }
          if (change.action === 'archive' && change.chatId) {
            archived[change.chatId] = { at: Date.now(), activeAt: STALE, by: 'manual' }
            delete restored[change.chatId]
          }
          if (change.action === 'archiveMany' && change.chatIds) {
            for (const id of change.chatIds) {
              archived[id] = { at: Date.now(), activeAt: STALE, by: 'manual' }
              delete restored[id]
            }
          }
          if (change.action === 'unarchiveMany' && change.chatIds) {
            for (const id of change.chatIds) {
              delete archived[id]
              restored[id] = Date.now()
            }
          }
          for (const pick of change.chats ?? []) {
            archived[pick.chatId] = { at: Date.now(), activeAt: pick.activeAt, by: 'auto' }
          }
          data = { ...data, archived, restored }
          return { ok: true, result: data }
        }
        if (method === 'bots.chatTree') {
          return { ok: true, result: { chats, workspaceChats: {} } }
        }
        if (method === 'bots.chats.search') {
          const hit = chats.find((entry) => entry.chatId === 'old-plan')
          return {
            ok: true,
            result: {
              chats: hit ? [hit] : [],
              matches: hit ? [{ chatId: hit.chatId, workerKeys: null }] : [],
              more: 0
            }
          }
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

/** The sidebar's topic list as `BotSidebarChats` builds it: listed chats only, by group. */
function Sidebar({ useInactive = false }: { useInactive?: boolean } = {}) {
  const tree = useBotOwnChatTree(bot)
  const topics = useChatTopics(bot)
  const pinnedBotChatIds = useAppStore((s) => s.pinnedBotChatIds)
  const pinnedSet = useMemo(
    () => (pinnedBotChatIds.length > 0 ? new Set(pinnedBotChatIds) : undefined),
    [pinnedBotChatIds]
  )
  const inactive = useBotChatInactiveOptions(useInactive ? bot : null)
  const [filter, setFilter] = useState<ChatFilter>('all')
  const value = useMemo(
    () => ({ data: { ...topics, viewMode: 'topic' as const }, filter, setFilter }),
    [topics, filter]
  )
  const listed = botSidebarListedChats(
    tree.chats,
    pinnedSet,
    false,
    'desktop',
    useInactive ? inactive : undefined
  )
  return (
    <TopicContext.Provider value={value}>
      {topicRows(
        bot,
        listed.map((entry) => ({ chat: entry })),
        (view) => (
          <span key={view.chat.chatId}>{view.chat.title}</span>
        ),
        value.data,
        [],
        undefined,
        false,
        () => {}
      )}
    </TopicContext.Provider>
  )
}

/** The Ungrouped heading's count, however the heading lays out its row. */
function ungroupedCount(): string | undefined {
  const heading = screen.getByText('Ungrouped').closest('button, [role="button"]')
  return heading?.textContent?.replace('Ungrouped', '').replace(/[^0-9]/g, '')
}

describe('History › Archived', () => {
  it('lists an archived chat under Archived and All history, never Ended, and restores it in one press', async () => {
    useHistoryTarget.setState({ key: historyKey(bot) })
    show(<BotChatsTab bot={bot} />)
    await screen.findByText('Old plan')
    expect(screen.getByText('Archived chats')).toBeTruthy()
    expect(screen.getByText('Ended draft')).toBeTruthy()
    expect(screen.queryByText('Recent plan')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Ended' }))
    expect(screen.queryByText('Old plan')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Archived' }))
    expect(screen.getByText('Old plan')).toBeTruthy()
    expect(screen.queryByText('Ended draft')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Restore to sidebar' }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('bots.chats.group.write', {
        botId: bot.id,
        manual: true,
        change: { action: 'unarchive', chatId: 'old-plan' }
      })
    )
    await waitFor(() => expect(screen.queryByText('Old plan')).toBeNull())
    expect(screen.getByText('No chats match these filters')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await screen.findByText('Ended draft')
  })

  it('keeps an archived chat restorable when a search finds it', async () => {
    useHistoryTarget.setState({ key: historyKey(bot) })
    show(<BotChatsTab bot={bot} />)
    await screen.findByText('Old plan')
    fireEvent.change(screen.getByPlaceholderText('Search all chats and messages'), {
      target: { value: 'old' }
    })
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith(
        'bots.chats.search',
        expect.objectContaining({ query: 'old' })
      )
    )
    expect(await screen.findByRole('button', { name: 'Restore to sidebar' })).toBeTruthy()
    expect(screen.getByText('Chats')).toBeTruthy()
  })
})

describe('sidebar', () => {
  it('drops archived chats from the group count and brings one back when a message lands', async () => {
    chats = [
      ...chats,
      chat('older-plan', 'Older plan'),
      chat('pinned', 'Pinned plan'),
      chat('busy', 'Busy plan', { live: 'replying' })
    ]
    data = archivedData('old-plan', 'older-plan', 'pinned', 'busy')
    useAppStore.setState({ pinnedBotChatIds: ['pinned'] })
    show(<Sidebar />)
    await screen.findByText('Recent plan')
    // A pin and a reply in progress keep their chats listed whatever the archive says.
    await waitFor(() => expect(ungroupedCount()).toBe('3'))
    expect(screen.queryByText('Old plan')).toBeNull()
    expect(screen.getByText('Pinned plan')).toBeTruthy()
    expect(screen.getByText('Busy plan')).toBeTruthy()
    chats = chats.map((entry) =>
      entry.chatId === 'old-plan' ? { ...entry, lastActiveAt: Date.now() } : entry
    )
    act(() => emitBotsChangedWindowEvent('local', { kinds: ['chats'], botIds: [bot.id] }))
    await screen.findByText('Old plan')
    expect(ungroupedCount()).toBe('4')
  })
})

describe('row menu', () => {
  it('offers Archive on a side chat and Restore, not Pin, on an archived one', async () => {
    show(
      <BotChatContextMenu bot={bot} chat={chats[1]} onOpen={() => {}}>
        <button type="button">Recent plan</button>
      </BotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Recent plan'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('bots.chats.group.write', {
        botId: bot.id,
        manual: true,
        change: { action: 'archive', chatId: 'recent' }
      })
    )
    cleanup()
    show(
      <BotChatContextMenu bot={bot} chat={{ ...chats[2], archivedAt: now - DAY }} onOpen={() => {}}>
        <button type="button">Old plan</button>
      </BotChatContextMenu>
    )
    fireEvent.contextMenu(screen.getByText('Old plan'))
    expect(await screen.findByRole('menuitem', { name: 'Restore to sidebar' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Pin' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).toBeNull()
  })
})

describe('automatic archive', () => {
  it('archives only the stale, unprotected chats once startup settles', async () => {
    chats = [
      ...chats,
      chat('stale-two', 'Stale two', { lastActiveAt: STALE - DAY }),
      chat('pinned', 'Pinned'),
      chat('tabbed', 'Tabbed', { tab: true }),
      chat('unseen', 'Unseen', { unseen: true }),
      chat('busy', 'Busy', { runningTotal: 1 }),
      chat('slack', 'Slack thread', { origin: 'slack' })
    ]
    data = emptyChatTopics()
    const settings = useAppStore.getState().settings
    useAppStore.setState({
      pinnedBotChatIds: ['pinned'],
      workspaceSessionReady: true,
      ...(settings ? { settings: { ...settings, botChatAutoArchiveDays: 3 } } : {})
    })
    show(
      <>
        <BotChatAutoArchive />
        <Sidebar />
      </>
    )
    await waitFor(() =>
      expect(calls).toHaveBeenCalledWith('bots.chats.group.write', {
        botId: bot.id,
        change: {
          action: 'autoArchive',
          idleMs: 3 * DAY,
          chats: [
            { chatId: 'stale-two', activeAt: STALE - DAY },
            { chatId: 'old-plan', activeAt: STALE }
          ]
        }
      })
    )
    await waitFor(() => expect(screen.queryByText('Old plan')).toBeNull())
    expect(screen.queryByText('Stale two')).toBeNull()
    expect(screen.getByText('Recent plan')).toBeTruthy()
    expect(screen.getByText('Pinned')).toBeTruthy()
  })

  it('runs no pass while Settings has it Off', async () => {
    const settings = useAppStore.getState().settings
    useAppStore.setState({
      workspaceSessionReady: true,
      ...(settings ? { settings: { ...settings, botChatAutoArchiveDays: 0 } } : {})
    })
    show(<BotChatAutoArchive />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls).not.toHaveBeenCalledWith('bots.chats.group.write', expect.anything())
  })
})

describe('72h inactive auto-history and opening from History', () => {
  it('auto-moves >= 3d unpinned idle chats out of active sidebar into History › All history and returns them on open or pin', async () => {
    chats = [
      chat('home', 'Home Chat', { origin: 'home', lastActiveAt: now - 5 * DAY }),
      chat('recent', 'Recent plan', { lastActiveAt: now - DAY }),
      chat('inactive-4d', 'Stale roadmap', { lastActiveAt: now - 4 * DAY, tab: true }),
      chat('pinned-4d', 'Pinned spec', { lastActiveAt: now - 4 * DAY }),
      chat('auto-run', 'Sync main run 84', { origin: 'automation', lastActiveAt: now - DAY })
    ]
    data = emptyChatTopics()
    useAppStore.setState({ pinnedBotChatIds: ['pinned-4d'] })
    useHistoryTarget.setState({ key: historyKey(bot) })
    show(
      <>
        <Sidebar useInactive />
        <BotChatsTab bot={bot} />
      </>
    )
    await screen.findByText('Inactive chats')
    expect(screen.getByText('Recent plan')).toBeTruthy()
    expect(screen.getByText('Pinned spec')).toBeTruthy()
    expect(screen.queryByText('Sync main run 84')).toBeNull()
    // Stale roadmap is shown in History › All history (and absent from Ungrouped's 2 active chats).
    expect(screen.getByText('Stale roadmap')).toBeTruthy()
    expect(ungroupedCount()).toBe('2')
    // Opening the inactive chat from History returns it immediately to the active sidebar.
    act(() => markBotChatOpened('inactive-4d', Date.now()))
    await waitFor(() => expect(ungroupedCount()).toBe('3'))
    expect(screen.queryByText('Inactive chats')).toBeNull()
  })
})

describe('Settings › Bots', () => {
  it('shows the idle period, 3 days by default', () => {
    show(<BotChatAutoArchiveSelect value={3} onChange={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'Archive inactive chats' }).textContent).toContain(
      'After 3 days'
    )
  })
})
