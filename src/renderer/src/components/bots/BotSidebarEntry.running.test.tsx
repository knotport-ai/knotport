// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { startOnScreenAttentionScan } from '@/attention/on-screen-attention-scan'
import { registerAgentSubjectReadCapture } from '@/attention/agent-subject-read-actions'
import { useAppStore } from '@/store'
import type * as botCatalog from '@/lib/bot-catalog'
import type * as botSessionOpen from './bot-session-open'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { emptyChatTopics, type ChatTopics } from '../../../../shared/bots/bot-chat-topics'
import type { ChatGroupEdit } from '../../../../shared/rpc-contract/bot-chat-topic-params'
import { getLineageGroupKey } from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ChatTask } from '../../../../shared/bots/bot-chat-tasks'
import type { BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import { BotSidebarEntry } from './BotSidebarEntry'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { chat, worker } from './bot-sidebar-entry-fixture'

const opens = vi.hoisted(() => ({
  home: vi.fn(),
  homeTab: vi.fn(),
  session: vi.fn(),
  terminal: vi.fn()
}))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof botCatalog>()),
  openBotHome: opens.home,
  openBotHomeTab: opens.homeTab
}))
vi.mock('./bot-session-open', async (importOriginal) => ({
  ...(await importOriginal<typeof botSessionOpen>()),
  openBotSession: opens.session,
  openWorkspaceChatRow: opens.terminal
}))

const homeChat = chat('running-test-home', 'Home Chat', 'home', {})
const named = chat('named-chat', 'Named chat', 'side', {})
const loose = chat('loose-chat', 'Loose chat', 'side', {})
const status = createCompatibleRuntimeStatusResponse()
const scrollToChat = vi.fn()
const onOpen = vi.fn()
let instance = 0
let data: ChatTopics
const writes: ChatGroupEdit[] = []

function renderEntry(chats: ReturnType<typeof chat>[], folded = false) {
  const id = `routing-${++instance}`
  const bot = makeTestBot({
    id,
    name: 'Builder',
    folderWorkspaceId: id,
    chatSessionId: homeChat.chatId
  })
  const home = makeFolderWorkspace({ id, name: bot.name })
  const key = folderWorkspaceKey(id)
  const foldKey = getLineageGroupKey(key)
  const focus = (entityId: string): void => {
    const tab: Tab = {
      id: entityId,
      entityId,
      contentType: 'agent-session',
      agentSessionAgent: 'codex',
      executionHostId: 'local',
      groupId: 'chat-group',
      worktreeId: key,
      label: entityId,
      customLabel: null,
      color: null,
      sortOrder: 0,
      createdAt: 1
    }
    useAppStore.setState({
      activeView: 'terminal',
      activeWorktreeId: key,
      activeWorkspaceKey: key,
      activeGroupIdByWorktree: { [key]: tab.groupId },
      groupsByWorktree: {
        [key]: [{ id: tab.groupId, worktreeId: key, activeTabId: tab.id, tabOrder: [tab.id] }]
      },
      unifiedTabsByWorktree: { [key]: [tab] }
    })
  }
  opens.homeTab.mockImplementation(async () => {
    focus(homeChat.chatId)
    return true
  })
  opens.session.mockImplementation((_bot, sessionId: string) => focus(sessionId))
  Reflect.set(window, 'api', {
    ui: { set: async () => {} },
    runtime: {
      getStatus: async () => status.result,
      call: async ({ method, params }: { method: string; params?: { change?: ChatGroupEdit } }) => {
        if (method === 'status.get') {
          return status
        }
        if (method === 'bots.chatTree') {
          return { ok: true, result: { chats, workspaceChats: {} } }
        }
        if (method === 'bots.chats.own') {
          return {
            ok: true,
            result: {
              chats: {
                [id]: chats.map((entry) => ({
                  paneKey: chatPaneKey(entry.chatId),
                  title: entry.title
                }))
              }
            }
          }
        }
        if (method === 'bots.chats.group.list') {
          return { ok: true, result: data }
        }
        const change = params?.change
        if (method === 'bots.chats.group.write' && change?.action === 'collapse') {
          writes.push(change)
          data = {
            ...data,
            revision: data.revision + 1,
            groups: data.groups.map((group) =>
              group.id === change.id ? { ...group, collapsed: change.collapsed } : group
            )
          }
          return { ok: true, result: data }
        }
        return new Promise(() => {})
      }
    }
  })
  useAppStore.setState({
    folderWorkspaces: [home],
    collapsedGroups: new Set(folded ? [foldKey] : [])
  })
  const { container } = render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BotsRevealProvider value={{ request: null, settle: () => {}, scrollToChat }}>
          <BotSidebarEntry bot={bot} home={home} isActive onOpen={onOpen} />
        </BotsRevealProvider>
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
  return {
    container,
    bot,
    focus,
    foldKey,
    press: (detail = 1) => fireEvent.click(screen.getByText(bot.name), { detail }),
    start: (sessionId: string) =>
      act(() =>
        useAppStore
          .getState()
          .setAgentStatus(
            chatPaneKey(sessionId),
            { state: 'working', prompt: 'Working on the sidebar', agentType: 'claude' },
            'Chat',
            undefined,
            { worktreeId: key }
          )
      )
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  opens.home.mockReturnValue(true)
  writes.length = 0
  data = {
    ...emptyChatTopics(),
    viewMode: 'topic',
    groups: [{ id: 'knotport', name: 'Knotport', order: 0, collapsed: true, nameLocked: false }],
    assignments: {
      [named.chatId]: { groupId: 'knotport', order: 0, source: 'manual', locked: true }
    }
  }
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
})

it('shows a task handed to a side chat, its worker and the live state without unfolding anything', async () => {
  const run: BotChatTreeWorker = {
    key: 'main-checkout-run',
    title: 'Fix the import',
    state: 'running',
    startedAt: 1,
    agent: 'claude',
    dispatchId: 'ctx-fixture'
  }
  const task: ChatTask = {
    uid: 'handed-item',
    number: 8,
    title: 'Repair CSV import',
    state: {
      kind: 'working',
      with: [{ kind: 'worker', key: run.key, title: run.title, agent: 'claude' }]
    },
    workerKeys: [run.key]
  }
  const side = { ...loose, running: [run], runningTotal: 1 }
  const plain = renderEntry([homeChat, { ...side, tasks: [task] }])
  await waitFor(() => expect(plain.container.textContent).toContain('Loose chat'))
  expect(plain.container.querySelector('[data-bot-fold-key$=":handed-item"]')).toBeNull()
  cleanup()

  const from = { kind: 'bot' as const, botId: 'lead', name: 'Lead' }
  const handed = renderEntry([homeChat, { ...side, tasks: [{ ...task, from }] }])
  const row = await waitFor(() => {
    const found = handed.container.querySelector('[data-bot-fold-key$=":handed-item"]')
    expect(found).not.toBeNull()
    return found!
  })
  expect(row.textContent).toContain('#8')
  expect(row.querySelector('svg[data-bot-item-status="working"]')).not.toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Unfold Repair CSV import' }))
  const line = handed.container.querySelector('[data-bot-sidebar-worker="main-checkout-run"]')
  expect(line?.querySelector('[data-live-generating="true"]')).not.toBeNull()
  cleanup()

  // Folded, the bot's own row still says it is running.
  const folded = renderEntry([homeChat, { ...side, tasks: [{ ...task, from }] }], true)
  await waitFor(() =>
    expect(
      folded.container.querySelector(
        '[data-bot-chat-group-activity="running"] [data-agent-spinner]'
      )
    ).not.toBeNull()
  )
  expect(folded.container.textContent).not.toContain('Loose chat')
})

it('opens the existing workspace and keeps the bot folded with no running chats', () => {
  const { bot, foldKey, press } = renderEntry([homeChat, named], true)
  press()
  expect(opens.home).toHaveBeenCalledWith(bot)
  expect(opens.homeTab).not.toHaveBeenCalled()
  expect(useAppStore.getState().collapsedGroups.has(foldKey)).toBe(true)
})

it('opens a running Home directly from a cold folded bot', async () => {
  const { foldKey, start, press } = renderEntry([homeChat], true)
  start(homeChat.chatId)
  press()
  expect(opens.homeTab).toHaveBeenCalledOnce()
  expect(useAppStore.getState().collapsedGroups.has(foldKey)).toBe(false)
  await waitFor(() => expect(onOpen).toHaveBeenCalledOnce())
})

it('opens the bot workspace when only a stale private planner status is working', () => {
  const { bot, start, press } = renderEntry([homeChat], true)
  start('quadrant-scan-legacy')
  press()
  expect(opens.home).toHaveBeenCalledWith(bot)
  expect(opens.session).not.toHaveBeenCalled()
})

it('opens a running side chat on the click frame and persists its named group expansion after a cold read', async () => {
  const { bot, container, start, press } = renderEntry([homeChat, named], true)
  start(named.chatId)
  press()
  expect(opens.session).toHaveBeenCalledWith(bot, named.chatId)
  expect(scrollToChat).toHaveBeenCalledWith(expect.any(String), named.chatId)
  const heading = await screen.findByRole('button', { name: 'Knotport · 1' })
  await waitFor(() => expect(heading.getAttribute('aria-expanded')).toBe('true'))
  expect(writes).toEqual([{ action: 'collapse', id: 'knotport', collapsed: false }])
  expect(container.querySelector('[data-bot-sidebar-chat="named-chat"]')).toBeTruthy()
})

it('reopens Ungrouped after manually folding it and restores the parent active marker while its chat is hidden', async () => {
  const { bot, container, press } = renderEntry([homeChat, { ...loose, live: 'replying' }])
  const heading = await screen.findByRole('button', { name: 'Ungrouped · 1' })
  press()
  const row = container.querySelector('[data-bot-fold-key] [data-worktree-card-surface]')
  expect(row?.getAttribute('data-sidebar-active-row')).toBeNull()
  fireEvent.click(heading)
  expect(heading.getAttribute('aria-expanded')).toBe('false')
  expect(row?.getAttribute('data-sidebar-active-row')).toBe('true')
  press()
  expect(opens.session).toHaveBeenCalledWith(bot, loose.chatId)
  expect(heading.getAttribute('aria-expanded')).toBe('true')
  expect(writes).toEqual([])
})

it('cycles through idle Home, the direct /clear chat and the worker-only chat', async () => {
  const child = worker('test-worker', 'running')
  const cleared = { ...named, liveSessionId: 'named-cleared' }
  const workerOnly = { ...loose, running: [child], runningTotal: 1 }
  const { bot, focus, start, press } = renderEntry([homeChat, cleared, workerOnly])
  await screen.findByRole('button', { name: 'Knotport · 1' })
  start('named-cleared')
  press()
  expect(opens.homeTab).toHaveBeenCalledOnce()
  expect(screen.getByRole('button', { name: 'Knotport · 1' }).getAttribute('aria-expanded')).toBe(
    'false'
  )
  press()
  expect(opens.session).toHaveBeenLastCalledWith(bot, named.chatId)
  act(() => focus('named-cleared'))
  press()
  expect(opens.session).toHaveBeenLastCalledWith(bot, loose.chatId)
  press()
  expect(opens.homeTab).toHaveBeenCalledTimes(2)
})

it('isolates the fold chevron and the second click of a double-click from routing', async () => {
  const { press } = renderEntry([homeChat, { ...loose, live: 'replying' }])
  await screen.findByText(loose.title)
  fireEvent.click(screen.getByRole('button', { name: 'Fold Builder' }))
  expect(onOpen).not.toHaveBeenCalled()
  expect(opens.session).not.toHaveBeenCalled()
  press(1)
  press(2)
  expect(opens.session).toHaveBeenCalledOnce()
})

it.each([
  { live: 'needs-you', unread: true, indicator: 'needs-you' },
  { live: 'replying', unread: true, indicator: 'unread' },
  { live: 'replying', unread: false, indicator: 'running' }
] as const)(
  'keeps Home disclosure with a $indicator indicator',
  async ({ live, unread, indicator }) => {
    const child = worker('home-worker', 'running')
    renderEntry([{ ...homeChat, live, unread, running: [child], runningTotal: 1 }, named])
    const disclose = await screen.findByRole('button', { name: 'Unfold Home Chat' })
    const row = disclose.closest('[data-bot-sidebar-chat]')
    const status = row?.querySelector(`[data-bot-chat-group-activity="${indicator}"]`)
    expect(status).toBeTruthy()
    expect(status?.closest('[data-bot-tree-disclosure]')).toBeNull()
    expect(disclose).toBe(row?.querySelector('[data-bot-tree-disclosure]'))

    fireEvent.click(disclose)
    expect(await screen.findByRole('button', { name: 'Fold Home Chat' })).toBe(disclose)
    expect(await screen.findByText(child.title)).toBeTruthy()
    expect(disclose.getAttribute('aria-expanded')).toBe('true')
    expect(row?.querySelector(`[data-bot-chat-group-activity="${indicator}"]`)).toBe(status)
    expect(opens.homeTab).not.toHaveBeenCalled()
  }
)

it('opens a running terminal automation through its run row', async () => {
  const run = chat(
    'run',
    'Scheduled check',
    'automation',
    {},
    {
      live: 'replying',
      run: { automationId: 'automation', runId: 'run' }
    }
  )
  const { bot, press } = renderEntry([homeChat, run])
  await screen.findByText(run.title)
  press()
  expect(opens.terminal).toHaveBeenCalledWith(bot, expect.objectContaining({ run: run.run }))
})

it('keeps the explicit Home action on the workspace path while a side chat runs', async () => {
  const { bot, container } = renderEntry([homeChat, { ...loose, live: 'replying' }])
  await screen.findByText(loose.title)
  const trigger = container.querySelector('[data-bot-fold-key] [data-slot="hover-card-trigger"]')
  expect(trigger).toBeTruthy()
  fireEvent.pointerMove(trigger!, { pointerType: 'mouse', buttons: 0, clientX: 30, clientY: 20 })
  fireEvent.click(await screen.findByRole('button', { name: 'Open Builder’s Home' }))
  expect(opens.home).toHaveBeenCalledWith(bot)
  expect(opens.session).not.toHaveBeenCalled()
})

it('clears the visible reply when the bot row opens a running chat under Policy A', async () => {
  const pane = chatPaneKey(named.chatId)
  const { container, press, start } = renderEntry([
    homeChat,
    {
      ...named,
      live: 'replying',
      replyHistory: { paneKey: pane, baseline: 0, sequence: 1, turns: [{ id: 'earlier', at: 30 }] }
    }
  ])
  const row = () => container.querySelector(`[data-bot-sidebar-chat="${named.chatId}"]`)
  await screen.findByRole('button', { name: /Knotport.*1/ })
  fireEvent.click(screen.getByRole('button', { name: /Knotport.*1/ }))
  await waitFor(() => expect(row()?.getAttribute('aria-label')).toMatch(/unread/i))
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const stopCapture = registerAgentSubjectReadCapture(pane, () => ({
    target: { kind: 'local' },
    sessionId: named.chatId,
    observedCursor: { epoch: 'journal', sequence: 15 },
    observedTurnId: 'earlier',
    observedTurnAt: 30,
    observationKey: 'earlier'
  }))
  const stop = startOnScreenAttentionScan(useAppStore, {
    readDesktopAway: null,
    subscribeStructuredViews: () => () => {},
    subscribePresenceSignals: () => () => {}
  })
  try {
    start(named.chatId)
    press()
    expect(opens.session).toHaveBeenCalled()
    await waitFor(() => expect(row()?.getAttribute('aria-label')).not.toMatch(/unread/i))
  } finally {
    stop()
    stopCapture()
    focus.mockRestore()
  }
})
