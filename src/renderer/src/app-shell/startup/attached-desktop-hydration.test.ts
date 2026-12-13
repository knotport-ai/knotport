import { expect, it, vi } from 'vitest'
import {
  getDefaultSettings,
  getDefaultUIState,
  getDefaultWorkspaceSession
} from '../../../../shared/knotport-profiles/constants'
import { getDefaultOnboardingState } from '../../../../shared/onboarding/onboarding-defaults'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { hydrateAttachedDesktopWindow } from './attached-desktop-hydration'
import { useAppStore } from '../../store'

it('restores the admitted Home tab without restoring terminals or saving UI state', async () => {
  const folder = 'synthetic-original-bot'
  const homeKey = folderWorkspaceKey(folder)
  const home = {
    id: 'original-home-tab',
    entityId: 'synthetic-original-home',
    groupId: 'original-home-group',
    worktreeId: homeKey,
    contentType: 'agent-session',
    executionHostId: 'local',
    label: 'Home',
    agentSessionAgent: 'codex',
    sortOrder: 0,
    createdAt: 101
  }
  const restoration = vi.fn()
  const writeUi = vi.fn()
  vi.stubGlobal('window', {
    api: {
      app: { attachedDesktop: true, prepareTerminalStartupRestoration: restoration },
      settings: { get: async () => getDefaultSettings('/synthetic') },
      ui: { get: async () => getDefaultUIState(), set: writeUi },
      onboarding: { get: async () => getDefaultOnboardingState() },
      repos: { list: async () => [] },
      projectGroups: { list: async () => [] },
      folderWorkspaces: {
        list: async () => [{ id: folder, folderPath: '/synthetic-bots/fixture' }]
      },
      session: {
        get: async () => ({
          ...getDefaultWorkspaceSession(),
          unifiedTabs: { [homeKey]: [home] },
          tabGroups: {
            [homeKey]: [{ id: home.groupId, activeTabId: home.id, tabOrder: [home.id] }]
          }
        })
      },
      runtime: {
        getStatus: async () => ({
          runtimeId: 'synthetic-original-runtime',
          rendererGraphEpoch: 0,
          graphStatus: 'unavailable',
          authoritativeWindowId: null,
          liveTabCount: 0,
          liveLeafCount: 0,
          capabilities: []
        })
      }
    }
  })
  try {
    await hydrateAttachedDesktopWindow(new AbortController().signal, () => {})
    const state = useAppStore.getState()
    expect(state.workspaceSessionReady).toBe(true)
    expect(state.terminalStartupRestorationReady).toBe(false)
    expect(state.unifiedTabsByWorktree[homeKey]).toMatchObject([
      { id: 'original-home-tab', entityId: 'synthetic-original-home' }
    ])
    expect(state.groupsByWorktree[homeKey]).toMatchObject([
      {
        id: 'original-home-group',
        activeTabId: 'original-home-tab',
        tabOrder: ['original-home-tab']
      }
    ])
    expect(state.tabsByWorktree).toEqual({})
    expect(restoration).not.toHaveBeenCalled()
    expect(writeUi).not.toHaveBeenCalled()
  } finally {
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.unstubAllGlobals()
  }
})
