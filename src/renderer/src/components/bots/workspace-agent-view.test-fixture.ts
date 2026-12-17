import { act, renderHook } from '@testing-library/react'
import { expect, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { useWebSessionTabsSync } from '@/runtime/web-session-tabs-sync/use-web-session-tabs-sync'
import { resetWebSessionTabsSyncTestState } from '@/runtime/web-session-tabs-sync/testing/web-session-tabs-sync.test-fixture'
import { useTeammateViewLifetime } from '@/runtime/teammate-view/teammate-view-lifetime'
import { endTeammateView, viewTeammateWorkspace } from '@/runtime/teammate-view/teammate-view-owner'
import { SESSION_TABS_PERSON_LIST_RUNTIME_CAPABILITY } from '../../../../shared/remote-runtime/protocol/session-tabs-runtime-capabilities'
import {
  HOME,
  MATE_ACCOUNT_ID,
  VIEW,
  VIEW_ENV_ID,
  OWNER_HOME_SESSION,
  MATE_HOME_SESSION,
  MATE_SIDE_SESSION,
  VIEW_ENV_STATUS,
  makeAgent
} from './workspace-agent.test-fixture'
/** Enters K with the window's real paired tab sync mounted; its list arrives on the view's stream. */
export async function enterTeammateViewWithChats(
  runtimeCall: ReturnType<typeof vi.fn>,
  envCall: ReturnType<typeof vi.fn> = vi.fn(async (request: { method: string }) =>
    request.method === 'status.get'
      ? { ok: true, result: VIEW_ENV_STATUS }
      : { ok: true, result: {} }
  ),
  options: { empty?: boolean } = {}
): Promise<{ leave: () => void }> {
  let push: ((response: unknown) => void) | null = null
  resetWebSessionTabsSyncTestState()
  setLocalRuntimeCapabilitiesForTests([SESSION_TABS_PERSON_LIST_RUNTIME_CAPABILITY])
  vi.stubGlobal('api', {
    ...window.api,
    ui: {
      ...window.api?.ui,
      setShortcutRecorderFocused: vi.fn()
    },
    folderWorkspaces: {
      list: vi.fn(async () => [])
    },
    runtime: {
      ...window.api?.runtime,
      call: runtimeCall,
      subscribe: vi.fn(async () => ({ unsubscribe: vi.fn() }))
    },
    runtimeEnvironments: {
      ...window.api?.runtimeEnvironments,
      call: envCall,
      getStatus: vi.fn(async () => ({ ok: true, result: VIEW_ENV_STATUS })),
      subscribe: vi.fn(
        async (
          args: { selector: string; method: string },
          callbacks: { onResponse: (response: unknown) => void }
        ) => {
          if (args.selector === VIEW_ENV_ID && args.method === 'session.tabs.subscribe') {
            push = callbacks.onResponse
          }
          return { unsubscribe: vi.fn(), sendBinary: vi.fn() }
        }
      )
    }
  })
  const agent = makeAgent()
  publishBots([agent])
  const { unmount } = renderHook(() => {
    useWebSessionTabsSync()
    useTeammateViewLifetime()
  })
  act(() => viewTeammateWorkspace(agent, MATE_ACCOUNT_ID, 'people-row'))
  await vi.waitFor(() => expect(push).not.toBeNull())
  const snapshotTab = (
    sessionId: string,
    title: string,
    isActive: boolean,
    isPinned?: boolean
  ) => ({
    type: 'agent-session',
    id: `agent-session:${sessionId}`,
    sessionId,
    title,
    agent: 'claude',
    isActive,
    ...(isPinned ? { isPinned: true } : {})
  })
  // As main's view channel sends it: keyed by K, where the teammate's own devices read the Home.
  const snapshot = options.empty
    ? {
        type: 'snapshot',
        worktree: VIEW,
        publicationEpoch: 'renderer:epoch-1',
        snapshotVersion: 1,
        activeGroupId: null,
        activeTabId: null,
        activeTabType: null,
        tabGroups: [],
        tabs: []
      }
    : {
        // The owner's Home and a side chat come BEFORE the teammate's Home, to prove pinning and order.
        type: 'snapshot',
        worktree: VIEW,
        publicationEpoch: 'renderer:epoch-1',
        snapshotVersion: 1,
        activeGroupId: 'g-mate',
        activeTabId: `agent-session:${OWNER_HOME_SESSION}`,
        activeTabType: 'agent-session',
        tabGroups: [
          {
            id: 'g-mate',
            activeTabId: `agent-session:${OWNER_HOME_SESSION}`,
            tabOrder: [
              `agent-session:${OWNER_HOME_SESSION}`,
              `agent-session:${MATE_SIDE_SESSION}`,
              `agent-session:${MATE_HOME_SESSION}`
            ]
          }
        ],
        tabs: [
          snapshotTab(OWNER_HOME_SESSION, "Owner's Home", true),
          snapshotTab(MATE_SIDE_SESSION, 'Side chat', false),
          snapshotTab(MATE_HOME_SESSION, 'Home', false, true)
        ]
      }
  act(() => push?.({ ok: true, result: snapshot }))
  expect(useAppStore.getState().activeWorktreeId).toBe(VIEW)
  if (!options.empty) {
    await vi.waitFor(() =>
      expect(useAppStore.getState().unifiedTabsByWorktree[VIEW] ?? []).toHaveLength(3)
    )
  }
  return {
    leave: () => {
      act(() => endTeammateView(HOME, 'back'))
      unmount()
    }
  }
}
