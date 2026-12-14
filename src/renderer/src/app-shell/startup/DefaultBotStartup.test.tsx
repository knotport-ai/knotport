// @vitest-environment happy-dom
import type * as RuntimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getHostKeyedBotSidebarEntries } from '@/components/bots/bot-sidebar-entry-keys'
import {
  defaultLandingBot,
  defaultStartRecipient
} from '@/components/start-page/start-page-conversations'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { signalWorkspaceActivation } from '@/lib/workspace/activation/workspace-activation-signal'
import { pickDefaultBot } from '@/components/bots/use-worktree-bot'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { makeStructuredChatTab, makeTabGroup } from '@/store/slices/tabs/tab-group.test-fixture'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  BOTS_GROUP_KEY,
  getLineageGroupKey
} from '../../../../shared/sidebar-list/sections/group-keys'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { DefaultBotStartup } from './DefaultBotStartup'

const rpc = vi.hoisted(() =>
  vi.fn<(target: unknown, method: string, params?: unknown) => Promise<unknown>>()
)
const link = vi.hoisted(() => ({ opened: false }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpc>()),
  callRuntimeRpc: rpc
}))
vi.mock('@/hooks/ipc-events/bot-deep-link-ipc-bridge', () => ({
  hasReceivedExplicitBotLink: () => link.opened
}))
vi.mock('@/lib/bot-host-refresh', () => ({
  followBotHostNotices: vi.fn(),
  refreshBotHost: vi.fn(async () => {}),
  refreshBots: vi.fn(async () => {})
}))

const initialState = useAppStore.getState()
const superagent = makeTestBot({
  id: 'synthetic-superagent',
  folderWorkspaceId: 'synthetic-superagent-folder',
  name: 'Superagent',
  defaultPresetId: 'tomorrow'
})
const otherBot = makeTestBot({
  id: 'synthetic-other-bot',
  folderWorkspaceId: 'synthetic-other-folder',
  name: 'Ask me anything',
  chatSessionId: 'recent-chat'
})
const superagentKey = folderWorkspaceKey(superagent.folderWorkspaceId)
const otherKey = folderWorkspaceKey(otherBot.folderWorkspaceId)
const groupKey = getLineageGroupKey(superagentKey)
const homeId = 'actual-home'
const homeTabId = 'agent-session:actual-home'
const sideTabId = 'agent-session:side-chat'
const homes = [
  makeFolderWorkspace({ id: superagent.folderWorkspaceId, name: 'Superagent' }),
  makeFolderWorkspace({ id: otherBot.folderWorkspaceId, lastActivityAt: 99 })
]

function listBots(bots = [otherBot, superagent], pending = false): void {
  publishBots(bots, { threadReplies: false, webhooks: false, defaultBotsPending: pending })
}

function ready(): void {
  act(() =>
    useAppStore.setState({
      workspaceSessionReady: true,
      terminalStartupRestorationReady: true
    })
  )
}

beforeEach(() => {
  rpc
    .mockReset()
    .mockImplementation(async (_target, method) =>
      method === 'bots.chat.open' ? { sessionId: homeId } : {}
    )
  link.opened = false
  window.api = { ...window.api, ui: { ...window.api?.ui, set: vi.fn(async () => {}) } }
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
  useAppStore.setState({
    activeWorktreeId: null,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: null,
    activeView: 'terminal',
    folderWorkspaces: homes,
    fetchFolderWorkspaces: vi.fn(async () => {}),
    collapsedGroups: new Set([BOTS_GROUP_KEY, groupKey, 'other-fold']),
    unifiedTabsByWorktree: {
      [superagentKey]: [
        makeStructuredChatTab({ id: homeTabId, worktreeId: superagentKey, entityId: homeId }),
        makeStructuredChatTab({ id: sideTabId, worktreeId: superagentKey, entityId: 'side-chat' })
      ]
    },
    groupsByWorktree: {
      [superagentKey]: [
        makeTabGroup({
          id: 'g',
          worktreeId: superagentKey,
          activeTabId: sideTabId,
          tabOrder: [sideTabId, homeTabId]
        })
      ]
    },
    activeGroupIdByWorktree: { [superagentKey]: 'g' }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialState, true)
  setBotHostListing({ hosts: [], updateNeeded: [] })
})

it('defaults the composer and landing to the seeded identity ahead of pinned and recent bots', () => {
  const renamed = { ...superagent, name: 'My Coordinator' }
  const entries = getHostKeyedBotSidebarEntries([otherBot, renamed], [], homes)
  const pinned = [otherBot.id]
  expect(defaultLandingBot(entries, pinned)?.id).toBe(renamed.id)
  expect(defaultStartRecipient(entries, pinned)?.id).toBe('local/synthetic-superagent')
})

it('uses the seeded Superagent as the worktree fallback ahead of a user-created namesake', () => {
  const namesake = { ...otherBot, name: 'Superagent' }
  expect(pickDefaultBot([otherBot, namesake, superagent])).toEqual(superagent)
  expect(pickDefaultBot([otherBot, namesake])).toEqual(otherBot)
})

it.each(['fresh', 'reopen', 'reopen from settings'] as const)(
  'opens the actual Home and expands Superagent on %s',
  async (mode) => {
    if (mode !== 'fresh') {
      useAppStore.setState({
        activeWorktreeId: superagentKey,
        activeWorkspaceKey: superagentKey,
        activeWorkspaceExecutionHostId: 'local'
      })
      expect(selectFrontTab(useAppStore.getState())?.entityId).toBe('side-chat')
      if (mode === 'reopen from settings') {
        useAppStore.setState({ activeView: 'settings' })
      }
    }
    listBots(
      mode === 'fresh' ? [superagent] : [otherBot, { ...superagent, chatSessionId: 'old-home' }]
    )
    render(<DefaultBotStartup />)
    ready()
    await waitFor(() => {
      const state = useAppStore.getState()
      expect(state.activeWorktreeId).toBe(superagentKey)
      expect(selectFrontTab(state)?.entityId).toBe(homeId)
      expect(state.collapsedGroups).toEqual(new Set(['other-fold']))
    })
    expect(rpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'bots.chat.open',
      { botId: superagent.id },
      undefined
    )
    expect(rpc).toHaveBeenCalledWith(
      { kind: 'local' },
      'session.tabs.activate',
      expect.objectContaining({ tabId: homeTabId })
    )
    act(() => listBots([otherBot, { ...superagent, chatSessionId: homeId }]))
    expect(rpc.mock.calls.filter(([, method]) => method === 'bots.chat.open')).toHaveLength(1)
  }
)

it('preserves an explicit selection while the seed is pending', () => {
  listBots([otherBot], true)
  render(<DefaultBotStartup />)
  ready()
  act(() => {
    signalWorkspaceActivation()
    useAppStore.getState().setActiveFolderWorkspace(otherBot.folderWorkspaceId, 'local')
    listBots()
  })
  expect(useAppStore.getState().activeWorktreeId).toBe(otherKey)
  expect(rpc.mock.calls.filter(([, method]) => method === 'bots.chat.open')).toHaveLength(0)
})

it('yields to a deep link that arrives while Home is opening', async () => {
  let finishHome: ((value: { sessionId: string }) => void) | undefined
  rpc.mockImplementation((_target, method) =>
    method === 'bots.chat.open'
      ? new Promise((resolve) => {
          finishHome = resolve
        })
      : Promise.resolve({})
  )
  listBots()
  render(<DefaultBotStartup />)
  ready()
  await waitFor(() => expect(finishHome).toBeDefined())
  await act(async () => {
    link.opened = true
    useAppStore.getState().setActiveFolderWorkspace(otherBot.folderWorkspaceId, 'local')
    finishHome?.({ sessionId: homeId })
  })
  expect(useAppStore.getState().activeWorktreeId).toBe(otherKey)
  expect(useAppStore.getState().collapsedGroups.has(groupKey)).toBe(true)
})
