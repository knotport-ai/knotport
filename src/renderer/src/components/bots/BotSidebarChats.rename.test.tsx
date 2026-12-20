// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { STRUCTURED_AGENT_SESSION_RENAME_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import type { Bot } from '../../../../shared/bot-types'
import { botChatOffersRename, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '../../../../shared/remote-runtime/protocol/protocol-version'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotSidebarChats } from './BotSidebarChats'
import type { BotChatTree } from './use-bot-chat-tree'

const BOT: Bot = {
  id: 'bot-1',
  name: 'Builder',
  hostId: 'local',
  folder: 'builder',
  folderWorkspaceId: 'fw-builder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-home',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const NOW = 1_800_000_000_000
const RECENT = NOW - 60_000

const HOME_CHAT: BotChatTreeChat = {
  chatId: 'chat-home',
  title: 'Home Chat',
  origin: 'home',
  live: 'idle',
  lastActiveAt: RECENT,
  unread: false,
  closed: false,
  tab: true,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}

const TOPIC_CHAT: BotChatTreeChat = {
  chatId: 'chat-topic-1',
  liveSessionId: 'chat-topic-1-cleared',
  title: 'test',
  origin: 'side',
  live: 'idle',
  lastActiveAt: RECENT + 1,
  unread: false,
  closed: false,
  tab: true,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0
}

function makeTree(chats: BotChatTreeChat[]): BotChatTree {
  return {
    chats,
    workspaceChats: {},
    groups: [],
    loadMore: () => {},
    state: 'ready',
    refreshFailed: false,
    landed: true,
    changeUnread: false,
    retry: () => {}
  }
}

let rpcCalls: { method: string; params: unknown }[] = []

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  rpcCalls = []
  const localStatus = {
    runtimeId: 'rt-local',
    graphStatus: 'ready',
    runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
    minCompatibleRuntimeClientVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
    capabilities: [STRUCTURED_AGENT_SESSION_RENAME_RUNTIME_CAPABILITY]
  }
  Reflect.set(window, 'api', {
    runtime: {
      getStatus: async () => localStatus,
      call: async ({ method, params }: { method: string; params?: unknown }) => {
        rpcCalls.push({ method, params })
        if (method === 'status.get') {
          return { ok: true, result: localStatus }
        }
        if (
          method === 'agentSession.rename' &&
          params &&
          typeof params === 'object' &&
          'name' in params &&
          typeof params.name === 'string'
        ) {
          return { ok: true, result: { name: params.name, applied: true } }
        }
        return { ok: true, result: { chats: [], workspaceChats: {} } }
      }
    }
  })
  useAppStore.setState({
    unifiedTabsByWorktree: {
      [folderWorkspaceKey(BOT.folderWorkspaceId)]: []
    }
  })
})

afterEach(async () => {
  cleanup()
  // Radix's focus scope restores focus on a zero-delay timer after an open menu unmounts; let it
  // fire here, or it blurs and dismisses the menu the next test opens.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  useAppStore.setState(useAppStore.getInitialState(), true)
  Reflect.deleteProperty(window, 'api')
  vi.restoreAllMocks()
})

function renderSidebarChats(chats: BotChatTreeChat[]) {
  return render(
    <ConfirmationDialogProvider>
      <TooltipProvider>
        <BotSidebarChats
          bot={BOT}
          tree={makeTree(chats)}
          workspaces={[]}
          allWorkspaces={[]}
          lineageChildrenByParentIdentity={new Map()}
          activeLine={undefined}
          steps={{}}
          onStep={() => {}}
          showOlder={false}
          onToggleOlder={() => {}}
          onOpen={() => {}}
        />
      </TooltipProvider>
    </ConfirmationDialogProvider>
  )
}

it('keeps 18 read chats with no tabs plus Home and a waiting chat without opening or sending', () => {
  const quiet = Array.from({ length: 18 }, (_, i) => ({
    ...TOPIC_CHAT,
    chatId: `quiet-${i}`,
    liveSessionId: undefined,
    tab: false
  }))
  const waiting: BotChatTreeChat = {
    ...TOPIC_CHAT,
    tab: false,
    tasks: [
      {
        uid: 'item',
        number: 1,
        title: 'Review',
        state: { kind: 'waiting', on: null },
        workerKeys: []
      }
    ]
  }
  const { container } = renderSidebarChats([HOME_CHAT, ...quiet, waiting])
  const rows = container.querySelectorAll('[data-bot-sidebar-chat]')
  expect(rows).toHaveLength(20)
  expect(rows[1].getAttribute('data-bot-sidebar-chat')).toBe(waiting.chatId)
  expect(container.querySelector('[data-bot-sidebar-older-toggle]')).toBeNull()
  fireEvent.pointerEnter(rows[4])
  const button = rows[4].querySelector('button[aria-label="Pin"]')
  if (!button) {
    throw new Error('No pin action')
  }
  fireEvent.focus(button)
  fireEvent.keyDown(button, { key: 'Enter' })
  fireEvent.click(button)
  expect(useAppStore.getState().pinnedBotChatIds).toContain('quiet-2')
  expect(button.getAttribute('aria-pressed')).toBe('true')
  expect(
    container.querySelectorAll('[data-bot-sidebar-chat]')[1].getAttribute('data-bot-sidebar-chat')
  ).toBe('quiet-2')
  fireEvent.click(button)
  expect(useAppStore.getState().pinnedBotChatIds).not.toContain('quiet-2')
  expect(
    useAppStore.getState().unifiedTabsByWorktree[folderWorkspaceKey(BOT.folderWorkspaceId)]
  ).toEqual([])
  expect(rpcCalls.filter(({ method }) => /send|open|start/.test(method))).toEqual([])
})

describe('BotSidebarChats Rename chat', () => {
  it('lists only former Homes under the History peer and keeps worker folds independent', async () => {
    const archived = {
      ...TOPIC_CHAT,
      chatId: 'former-home',
      formerHomeAt: 350,
      title: 'Preview sign-in',
      closed: true,
      tab: false,
      running: [
        {
          key: 'home-worker',
          dispatchId: 'dispatch:old',
          state: 'running' as const,
          title: 'Verify refresh',
          startedAt: 1
        }
      ],
      runningTotal: 1
    }
    const { container } = renderSidebarChats([
      HOME_CHAT,
      archived,
      { ...TOPIC_CHAT, title: 'Ordinary closed topic', closed: true },
      { ...TOPIC_CHAT, chatId: 'other-topic', title: 'Open side chat' }
    ])
    const home = container.querySelector('[data-bot-sidebar-chat="chat-home"]')
    const history = screen.getByRole('button', { name: 'History · 1 running' })
    expect(home?.parentElement?.nextElementSibling).toBe(history)
    expect(history.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Preview sign-in')).toBeNull()
    fireEvent.click(history)
    expect(screen.getByText('Preview sign-in')).toBeTruthy()
    expect(screen.queryByText('Ordinary closed topic')).toBeNull()
    expect(screen.getByText('Open side chat').closest('[role="group"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Unfold Preview sign-in' }))
    const worker = await screen.findByText('Verify refresh')
    expect(
      worker
        .closest('[data-bot-sidebar-ordinary-chat]')
        ?.contains(screen.getByText('Preview sign-in'))
    ).toBe(true)
    expect(container.querySelectorAll('[data-bot-sidebar-worker="home-worker"]')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: /^Open worker/ })).toBeNull()
    expect(history.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(history)
    expect(screen.queryByText('Verify refresh')).toBeNull()
  })

  it('offers Rename chat only for topic chats, not Home Chat or terminal runs', () => {
    expect(botChatOffersRename(TOPIC_CHAT)).toBe(true)
    expect(botChatOffersRename(HOME_CHAT)).toBe(false)
    expect(botChatOffersRename({ ...HOME_CHAT, homeOf: 'Alice' })).toBe(false)
    expect(
      botChatOffersRename({
        ...TOPIC_CHAT,
        run: { automationId: 'auto-1', runId: 'run-1' }
      })
    ).toBe(false)
  })

  it('does not offer Rename chat on Home Chat', async () => {
    const { container } = renderSidebarChats([HOME_CHAT, TOPIC_CHAT])
    const homeRow = container.querySelector('[data-bot-sidebar-chat="chat-home"]')
    expect(homeRow).toBeTruthy()

    fireEvent.contextMenu(homeRow!)
    expect(await screen.findByRole('menuitem', { name: 'Open' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Rename chat' })).toBeNull()
  })

  it('shows Rename chat between Open and Delete chat in right-click and ... menus and persists via agentSession.rename', async () => {
    const { container } = renderSidebarChats([HOME_CHAT, TOPIC_CHAT])

    const topicRow = container.querySelector('[data-bot-sidebar-chat="chat-topic-1"]')
    expect(topicRow).toBeTruthy()

    // Right-click menu on a topic chat lists Open, Rename chat, then Delete chat.
    fireEvent.contextMenu(topicRow!)
    const menuItems = await screen.findAllByRole('menuitem')
    expect(
      menuItems.map((item) => item.textContent?.trim()).filter((label) => label !== 'Pin')
    ).toEqual(['Open', 'Rename chat', 'Delete chat'])

    // Escape cancels inline editing without calling agentSession.rename.
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename chat' }))
    const inputAfterContext = await screen.findByDisplayValue('test')
    fireEvent.keyDown(inputAfterContext, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByDisplayValue('test')).toBeNull()
    })
    expect(rpcCalls.filter((call) => call.method === 'agentSession.rename')).toHaveLength(0)

    // ... menu also opens Rename chat and commits trimmed new title via agentSession.rename.
    const moreButton = topicRow!.querySelector('button[aria-label="Chat actions"]')
    expect(moreButton).toBeTruthy()
    fireEvent.pointerDown(moreButton!, { button: 0, ctrlKey: false })
    fireEvent.click(moreButton!)
    const dropdownRename = await screen.findByRole('menuitem', { name: 'Rename chat' })
    fireEvent.click(dropdownRename)

    const input = await screen.findByDisplayValue('test')
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: '  Deploy notes  ' } })
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' })
    })

    await waitFor(() => {
      expect(rpcCalls).toContainEqual({
        method: 'agentSession.rename',
        params: {
          sessionId: 'chat-topic-1-cleared',
          name: 'Deploy notes'
        }
      })
    })
    expect(await screen.findByText('Deploy notes')).toBeTruthy()
  })
})
