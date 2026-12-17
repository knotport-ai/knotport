// @vitest-environment happy-dom
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { act, render, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { publishBots, readBots } from '@/lib/bot-catalog-snapshot'
import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { findPinnedHomeTabId } from '../tab-bar/model/pinned-home-tab'
import { canCloseChatPane } from '../native-chat/pane/actions/use-structured-chat-pane-actions'
import { BotHomeChat } from './BotHomeChat'
import { useViewedTeammateName } from './people/use-viewed-teammate-name'
import { displayedTabOrder, homeBotLookupFor } from './bot-home-tab-order'
import { openBotSession } from './bot-session-open'
import { isBotChatTab } from './bot-workspace'
import { structuredAgentSessionTargetForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useBotNewChatLaunch } from './use-bot-new-chat-launch'
import { openWorkspaceHomeChatRow } from './workspace-agent-target'
import { resolveWorkspaceAgent } from '../../../../shared/bots/workspace-agent-resolution'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  OWNER_VIEW_ACCOUNT,
  personWorkspaceKey
} from '../../../../shared/workspace/identity/person-workspace-key'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  FOLDER_ID,
  HOME,
  AGENT_ID,
  MATE_ACCOUNT_ID,
  VIEW,
  VIEW_ENV_ID,
  OWNER_HOME_SESSION,
  MATE_HOME_SESSION,
  MATE_SIDE_SESSION,
  OWNER_SIDE_SESSION,
  VIEW_ENV_STATUS,
  makeAgent,
  toTabBarItem,
  withProviders,
  seedOwnerHomeInStore,
  requestMethodOf,
  installWorkspaceAgentTest
} from './workspace-agent.test-fixture'
import { enterTeammateViewWithChats } from './workspace-agent-view.test-fixture'

describe('workspace-scoped agent resolution', () => {
  installWorkspaceAgentTest()
  it('opens the owner’s Home not made yet from its row in his workspace, never the row’s id', async () => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    const envCall = vi.fn(async (request: { method: string }) =>
      request.method === 'bots.chat.open'
        ? { ok: true, result: { sessionId: 'owner-home-new' } }
        : { ok: true, result: VIEW_ENV_STATUS }
    )
    vi.stubGlobal('api', {
      ...window.api,
      runtimeEnvironments: {
        ...window.api?.runtimeEnvironments,
        call: envCall,
        getStatus: vi.fn(async () => ({ ok: true, result: VIEW_ENV_STATUS }))
      }
    })
    const agent = makeAgent({ chatSessionId: null })
    publishBots([agent])
    const owners = personWorkspaceKey({
      folderWorkspaceId: FOLDER_ID,
      botId: AGENT_ID,
      accountId: OWNER_VIEW_ACCOUNT
    })
    await openWorkspaceHomeChatRow(agent, OWNER_UNMADE_HOME_ID, owners).catch(() => false)
    expect(envCall.mock.calls.map(([request]) => request.method)).toContain('bots.chat.open')
  })

  it('names a viewed teammate by email when unnamed, and falls back to Teammate when neither name nor email is set', () => {
    useAppStore.setState(useAppStore.getInitialState(), true)
    const unnamed = makeAgent().shares!.map((share) => ({ ...share, name: undefined }))
    // The owner's copy (their share row has no name, falls back to email), then a teammate's (host sent blank).
    publishBots([makeAgent({ shares: unnamed })])
    expect(renderHook(() => useViewedTeammateName(VIEW)).result.current).toBe('maya@example.com')
    publishBots([
      makeAgent({
        shares: undefined,
        shareViewer: {
          accountId: 'acct-me',
          ownerName: 'Jo',
          teammates: [{ accountId: MATE_ACCOUNT_ID, name: '', joined: true }]
        }
      })
    ])
    expect(renderHook(() => useViewedTeammateName(VIEW)).result.current).toBe('Teammate')
  })

  it('never auto-opens owner Home when mounting BotHomeChat in an empty teammate workspace', async () => {
    seedOwnerHomeInStore()
    const runtimeCall = vi.fn(async (request: { method: string; params?: unknown }) => {
      if (request.method === 'bots.list') {
        return { ok: true, result: { bots: [makeAgent()], botsEnabled: true } }
      }
      if (request.method === 'bots.groups.list') {
        return { ok: true, result: { groups: [] } }
      }
      return { ok: true, result: { sessionId: 'unexpected-open' } }
    })
    const { leave } = await enterTeammateViewWithChats(runtimeCall, undefined, { empty: true })
    try {
      expect(useAppStore.getState().unifiedTabsByWorktree[VIEW] ?? []).toEqual([])
      const mounted = render(<BotHomeChat workspaceId={VIEW} />)
      await act(async () => {
        await Promise.resolve()
      })
      mounted.unmount()

      const chatOpenCalls = runtimeCall.mock.calls
        .map(([request]) => requestMethodOf(request))
        .filter((method) => method === 'bots.chat.open')
      expect(chatOpenCalls).toEqual([])
    } finally {
      leave()
    }
  })

  it('pins and locks the teammate Home chat in K while leaving the owner Home chat unlocked there', async () => {
    seedOwnerHomeInStore()
    const runtimeCall = vi.fn(async () => ({ ok: true, result: {} }))
    const { leave } = await enterTeammateViewWithChats(runtimeCall)
    try {
      const tabsInView = useAppStore.getState().unifiedTabsByWorktree[VIEW] ?? []
      const ownerHomeInView = tabsInView.find((tab) => tab.entityId === OWNER_HOME_SESSION)!
      const mateSideInView = tabsInView.find((tab) => tab.entityId === MATE_SIDE_SESSION)!
      const mateHomeInView = tabsInView.find((tab) => tab.entityId === MATE_HOME_SESSION)!

      expect(isBotChatTab(mateHomeInView, useAppStore.getState())).toBe(true)
      expect(isBotChatTab(ownerHomeInView, useAppStore.getState())).toBe(false)
      expect(isBotChatTab(mateSideInView, useAppStore.getState())).toBe(false)

      // Pinned Home lookup and displayed tab order place teammate's Home first in K, never owner's Home.
      const lookup = homeBotLookupFor(readBots(), VIEW)
      expect(lookup).not.toBeNull()
      const rawOrder = [ownerHomeInView.id, mateSideInView.id, mateHomeInView.id]
      expect(displayedTabOrder(rawOrder, tabsInView, VIEW)).toEqual([
        mateHomeInView.id,
        ownerHomeInView.id,
        mateSideInView.id
      ])
      expect(
        findPinnedHomeTabId(
          [ownerHomeInView, mateSideInView, mateHomeInView].map(toTabBarItem),
          lookup
        )
      ).toBe(mateHomeInView.id)

      // Home close lock blocks Cmd+W / close command and chat pane close for teammate's Home, not owner's.
      expect(
        canCloseChatPane(1, mateHomeInView, isBotChatTab(mateHomeInView, useAppStore.getState()))
      ).toBe(false)
      expect(
        canCloseChatPane(1, ownerHomeInView, isBotChatTab(ownerHomeInView, useAppStore.getState()))
      ).toBe(true)
      dispatchWorkspaceTabCommand({
        type: 'close',
        target: { kind: 'tab', worktreeId: VIEW, tabId: mateHomeInView.id }
      })
      expect(
        useAppStore.getState().unifiedTabsByWorktree[VIEW]?.some((t) => t.id === mateHomeInView.id)
      ).toBe(true)

      // Side chat pin rule refuses pinning a side chat in K.
      useAppStore.getState().pinTab(mateSideInView.id)
      expect(
        useAppStore.getState().unifiedTabsByWorktree[VIEW]?.find((t) => t.id === mateSideInView.id)
          ?.isPinned
      ).not.toBe(true)

      // K's chats are the view's, as a teammate's device holds them: reached over the view, never locally.
      const viewHostId = toRuntimeExecutionHostId(VIEW_ENV_ID)
      for (const tab of [ownerHomeInView, mateSideInView, mateHomeInView]) {
        expect(tab.executionHostId).toBe(viewHostId)
        expect(structuredAgentSessionTargetForTab(useAppStore.getState(), tab)).toEqual({
          kind: 'environment',
          environmentId: VIEW_ENV_ID
        })
      }
    } finally {
      leave()
    }
  })

  it('keeps owner behavior outside K byte-identical across Home pin, New Home Chat, side chat, open, and legacy tabs', async () => {
    seedOwnerHomeInStore()
    const ownerAgent = makeAgent()
    publishBots([ownerAgent])

    const calls: { method: string; params: unknown }[] = []
    const runtimeCall = vi.fn(async (request: { method: string; params?: unknown }) => {
      calls.push({ method: request.method, params: request.params })
      if (request.method === 'bots.chat.reset') {
        return { ok: true, result: { sessionId: 'owner-home-reset' } }
      }
      if (request.method === 'bots.session.start') {
        return { ok: true, result: { sessionId: 'owner-side-new' } }
      }
      if (request.method === 'bots.chat.open') {
        return { ok: true, result: { sessionId: OWNER_HOME_SESSION } }
      }
      if (request.method === 'bots.list') {
        return { ok: true, result: { bots: [ownerAgent], botsEnabled: true } }
      }
      return { ok: true, result: {} }
    })
    vi.stubGlobal('api', {
      ...window.api,
      folderWorkspaces: { list: vi.fn(async () => []) },
      runtime: { ...window.api?.runtime, call: runtimeCall }
    })

    // Exact catalog object identity and Home pointer preserved outside K.
    const resolved = resolveWorkspaceAgent(readBots(), HOME)
    expect(resolved?.agent).toBe(ownerAgent)
    expect(resolved?.homeSessionId).toBe(OWNER_HOME_SESSION)
    expect(resolved?.isOwnWorkspace).toBe(true)

    const ownerTabs = useAppStore.getState().unifiedTabsByWorktree[HOME]!
    const ownerHomeTab = ownerTabs.find((tab) => tab.entityId === OWNER_HOME_SESSION)!
    const ownerSideTab = ownerTabs.find((tab) => tab.entityId === OWNER_SIDE_SESSION)!
    expect(isBotChatTab(ownerHomeTab, useAppStore.getState())).toBe(true)
    expect(isBotChatTab(ownerSideTab, useAppStore.getState())).toBe(false)
    expect(displayedTabOrder([ownerSideTab.id, ownerHomeTab.id], ownerTabs, HOME)).toEqual([
      ownerHomeTab.id,
      ownerSideTab.id
    ])

    // Old saved tab missing `executionHostId` still resolves as Home once this app's records own the workspace.
    const oldSavedHomeTab: Tab = { ...ownerHomeTab, executionHostId: undefined }
    useAppStore.setState({ folderWorkspaces: [makeFolderWorkspace({ id: FOLDER_ID })] })
    expect(isBotChatTab(oldSavedHomeTab, useAppStore.getState())).toBe(true)
    expect(
      displayedTabOrder(
        [ownerSideTab.id, oldSavedHomeTab.id],
        [ownerSideTab, oldSavedHomeTab],
        HOME
      )
    ).toEqual([oldSavedHomeTab.id, ownerSideTab.id])

    const { result } = renderHook(() => useBotNewChatLaunch(ownerAgent, HOME), {
      wrapper: withProviders
    })
    const beforeResetIndex = calls.length
    await act(async () => {
      await result.current.newHomeChat()
    })
    expect(calls.slice(beforeResetIndex)).toContainEqual({
      method: 'bots.chat.reset',
      params: { botId: AGENT_ID }
    })

    const beforeSideIndex = calls.length
    act(() => {
      result.current.startSideChat('codex')
    })
    await vi.waitFor(() =>
      expect(calls.slice(beforeSideIndex)).toContainEqual({
        method: 'bots.session.start',
        params: { agent: 'codex', botId: AGENT_ID }
      })
    )

    openBotSession(ownerAgent, OWNER_SIDE_SESSION, HOME)
    await vi.waitFor(() =>
      expect(useAppStore.getState().groupsByWorktree[HOME]?.[0]?.activeTabId).toBe(ownerSideTab.id)
    )
    expect(useAppStore.getState().activeWorktreeId).toBe(HOME)

    const beforeOpenIndex = calls.length
    await openWorkspaceHomeChatRow(ownerAgent, OWNER_HOME_SESSION, HOME)
    expect(calls.slice(beforeOpenIndex)).toContainEqual({
      method: 'bots.chat.open',
      params: { botId: AGENT_ID }
    })
  })
})
