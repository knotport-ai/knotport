// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react'
import { useMemo, useState } from 'react'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import { BotChatContextMenu } from './BotChatRowMenu'
import { BotRow } from './BotRow'
import { BotChatsTab } from './BotChatsPanel'
import { BotTopicOverview } from './BotTopicOverview'
import { matchesFilter, topicRows } from './BotTopicRows'
import { TopicContext, useChatTopics, type ChatFilter } from './use-chat-topics'
import { botWorkerOwnTitle } from '../../../../shared/bots/bot-worker-title'
import { useHistoryTarget, historyKey } from './open-bot-chats'

const bot = makeTestBot()
const home = makeFolderWorkspace({ id: 'w1', folderPath: '/bots/writer' })
const draft: BotChatTreeChat = {
  chatId: 'draft',
  title: 'Open draft',
  origin: 'side',
  closed: false,
  unread: true,
  lastActiveAt: 100,
  live: 'needs-you',
  preview: 'Which title?',
  running: [],
  runningTotal: 0,
  finished: [
    { key: 'v1', title: 'task_abcdefgh', files: ['paper.pdf'], startedAt: 1, state: 'done' }
  ],
  finishedTotal: 1,
  failedTotal: 0
}
const chats: BotChatTreeChat[] = [
  { ...draft, origin: 'home', title: 'Home Chat', chatId: 'home' },
  draft,
  { ...draft, title: 'Another topic', chatId: 'other', live: 'idle', unread: false, finished: [] },
  {
    ...draft,
    chatId: 'archive',
    title: 'October archive',
    closed: true,
    formerHomeAt: 95,
    live: 'idle'
  },
  { ...draft, chatId: 'done', title: 'Ended draft', closed: true, live: 'idle' }
]
const topic = { id: 'papers', name: 'Papers', order: 0, collapsed: false, nameLocked: true }
const grouped: ChatTopics = {
  ...emptyChatTopics(),
  viewMode: 'topic',
  groups: [topic],
  assignments: { draft: { groupId: 'papers', order: 0, source: 'agent', locked: false } }
}
let data: ChatTopics
const calls = vi.fn()
const toggle = vi.fn()
beforeEach(() => {
  data = emptyChatTopics()
  calls.mockClear()
  toggle.mockClear()
  const status = createCompatibleRuntimeStatusResponse()
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => status.result,
      call: async ({
        method,
        params
      }: {
        method: string
        params: { change?: { mode?: 'topic' | 'time' } }
      }) => {
        calls(method, params)
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.group.write') {
          if (params.change?.mode) {
            data = { ...data, viewMode: params.change.mode }
          }
          return { ok: true, result: data }
        }
        if (method === 'bots.chats.search') {
          return {
            ok: true,
            result: { chats: [draft], matches: [{ chatId: 'draft', workerKeys: null }], more: 0 }
          }
        }
        if (method === 'bots.chatTree') {
          return { ok: true, result: { chats, workspaceChats: {} } }
        }
        if (method === 'bots.chats.group.organize') {
          return { ok: true, result: { ok: true } }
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
})
function Row() {
  const topics = useChatTopics(bot)
  const [filter, setFilter] = useState<ChatFilter>('all')
  return (
    <TopicContext.Provider
      value={useMemo(() => ({ data: topics, filter, setFilter }), [topics, filter])}
    >
      <BotRow
        bot={bot}
        home={home}
        isActive={false}
        onOpen={() => {}}
        fold={{
          folded: false,
          total: 0,
          counts: { permission: 0, working: 0, failed: 0 },
          onToggle: toggle
        }}
      />
      {topicRows(
        bot,
        chats.slice(0, 3).map((chat) => ({ chat })),
        (v) => (
          <span key={v.chat.chatId}>{v.chat.title}</span>
        ),
        topics,
        [],
        undefined,
        false,
        () => {}
      )}
    </TopicContext.Provider>
  )
}
function show(child: React.JSX.Element) {
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>{child}</TooltipProvider>
    </ConfirmationDialogProvider>
  )
}
it('keeps the chevron independent, switches view and filters, and dispatches organization to Home', async () => {
  const { container } = show(<Row />)
  const button = screen.getByRole('button', { name: 'Chat organization' })
  const fold = screen.getByRole('button', { name: 'Fold Reviewer' })
  expect(button.querySelector('svg.lucide-layers')?.getAttribute('stroke-width')).toBe('1.5')
  expect(button.dataset.variant).toBe('neutral-toggle')
  expect(fold.className).not.toContain('opacity-0')
  fireEvent.click(fold)
  expect(toggle).toHaveBeenCalledOnce()
  fireEvent.click(button)
  const topicButton = await screen.findByRole('button', { name: 'By topic' })
  expect(topicButton.dataset.variant).toBe('neutral-segment')
  fireEvent.click(topicButton)
  await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'))
  fireEvent.click(screen.getByText('By time'))
  const attention = screen.getByRole('button', { name: 'Needs attention' })
  // The Needs you hand, in the menu's own text color like its sibling filters.
  const hand = attention.querySelector<SVGElement>('svg[data-bot-item-status="needs_you"]')
  expect(hand?.getAttribute('class')).toContain('text-current')
  expect(hand?.getAttribute('class')).not.toContain('text-agent-question')
  expect(hand?.style.color).toBe('')
  expect(attention.querySelector('svg.lucide-hourglass')).toBeNull()
  for (const name of ['Needs attention', 'Unread', 'Pinned', 'All']) {
    const action = screen.getByRole('button', { name })
    expect(action.dataset.variant).toBe('neutral-option')
    fireEvent.click(action)
    expect(action.getAttribute('aria-pressed')).toBe('true')
  }
  const organize = screen.getByRole('button', { name: 'Organize chats' })
  expect(organize.querySelector('svg.lucide-brush-cleaning')).toBeTruthy()
  expect(organize.dataset.variant).toBe('ghost')
  expect(organize.dataset.size).toBe('toolbar')
  expect(organize.className).toBe(screen.getByRole('button', { name: 'Manage groups' }).className)
  fireEvent.click(organize)
  await waitFor(() =>
    expect(calls).toHaveBeenCalledWith('bots.chats.group.organize', { botId: bot.id })
  )
  expect(calls).toHaveBeenCalledWith(
    'bots.chats.group.write',
    expect.objectContaining({ change: { action: 'view', mode: 'time' } })
  )
  expect(calls).toHaveBeenCalledWith(
    'bots.chats.group.write',
    expect.objectContaining({ change: { action: 'view', mode: 'topic' } })
  )
  expect(container.querySelectorAll('[data-bot-organize]')).toHaveLength(1)
  expect(toggle).toHaveBeenCalledOnce()
})
it('rereads on a CLI notice and lists each chat once including ungrouped', async () => {
  show(<Row />)
  await screen.findByText('Ungrouped')
  data = grouped
  act(() => emitBotsChangedWindowEvent('local', { kinds: ['groups'], botIds: [bot.id] }))
  await screen.findByText('Papers')
  expect(screen.getAllByText('Open draft')).toHaveLength(1)
  expect(screen.getByText('Another topic')).toBeTruthy()
  expect(matchesFilter(draft, 'attention', [])).toBe(true)
  expect(matchesFilter(draft, 'unread', [])).toBe(true)
  expect(matchesFilter(draft, 'pinned', [])).toBe(false)
  expect(matchesFilter(draft, 'pinned', ['draft'])).toBe(true)
})
it('keeps active chats out of History until a cross-chat body match', async () => {
  useHistoryTarget.setState({ key: historyKey(bot) })
  show(<BotChatsTab bot={bot} />)
  await screen.findByText('Ended draft')
  expect(screen.getByText('October archive')).toBeTruthy()
  expect(screen.queryByText('Open draft')).toBeNull()
  const archived = screen.getByRole('button', { name: 'Archived' })
  expect(archived.dataset.variant).toBe('neutral-toggle')
  fireEvent.click(archived)
  expect(archived.getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByText('Ended draft')).toBeNull()
  const input = screen.getByPlaceholderText('Search all chats and messages')
  await waitFor(() => expect(document.activeElement).toBe(input))
  fireEvent.change(input, { target: { value: 'body match' } })
  await screen.findByText('Open draft')
  expect(calls).toHaveBeenCalledWith(
    'bots.chats.search',
    expect.objectContaining({ query: 'body match' })
  )
})
it('limits decisions, results and jump links to the selected topic and preserves branch titles', () => {
  show(<BotTopicOverview bot={bot} data={grouped} chats={chats} topic={topic} />)
  expect(screen.getByText('paper.pdf')).toBeTruthy()
  expect(screen.getAllByText('Which title?').length).toBeGreaterThan(0)
  expect(screen.queryByText('Another topic')).toBeNull()
  expect(botWorkerOwnTitle(draft.finished[0])).toBe('paper.pdf')
  expect(botWorkerOwnTitle({ ...draft.finished[0], branch: 'main' })).toBe('task_abcdefgh')
})

const menuContext = { data: grouped, filter: 'all' as const, setFilter: vi.fn() }

it('moves a chat through its keyboard menu as a manual edit', async () => {
  show(
    <TopicContext.Provider value={menuContext}>
      <BotChatContextMenu bot={bot} chat={chats[2]} onOpen={() => {}}>
        <button type="button">Another topic</button>
      </BotChatContextMenu>
    </TopicContext.Provider>
  )
  fireEvent.contextMenu(screen.getByText('Another topic'))
  const move = await screen.findByRole('menuitem', { name: 'Move to group' })
  fireEvent.keyDown(move, { key: 'ArrowRight' })
  const choice = await screen.findByRole('menuitem', { name: 'Papers' })
  fireEvent.keyDown(choice, { key: 'Enter' })
  await waitFor(() =>
    expect(calls).toHaveBeenCalledWith('bots.chats.group.write', {
      botId: bot.id,
      manual: true,
      change: { action: 'assign', chatId: 'other', groupId: 'papers' }
    })
  )
})
