// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../shared/automations/history/automation-run'
import { hostStableKey } from '../../../../shared/automations/ownership/automation-owner-key'
import type {
  AutomationAuthorityRef,
  StableAutomationCatalogRef
} from '../../../../shared/automations/ownership/automation-owner-ref'
import { useAppStore } from '@/store/index'
import { makeAutomation } from './automations-page-fixtures'
import { isAutomationsFirstLoadPending } from './automations-first-load'
import { AUTOMATIONS_CHANGED_EVENT } from './events/automations-changed-window-event'
import { createAutomationHostCache } from './hosts/automation-host-cache'
import {
  createAutomationHostScheduler,
  type AutomationHostFetchTarget
} from './hosts/automation-host-scheduler'
import type * as HostClientModule from './hosts/automation-host-client'
import { listAutomationsForTarget } from './hosts/automation-host-client'
import type * as ScopedClientModule from './hosts/automation-scoped-list-client'
import { resetSharedAutomationHostCache } from './hosts/shared-automation-host-cache'
import type { AutomationsPageDestinationState } from './authoring/use-automations-page-destination-state'
import type { AutomationListRow } from './listing/automation-list-row-identity'
import type { AutomationsPageListState } from './listing/use-automations-page-list-state'
import {
  resetAutomationRunsDashboardCache,
  useAutomationRunsDashboard
} from './runs/use-automation-runs-dashboard'
import type { SelectedAutomationRunHistoryInput } from './runs/use-selected-automation-run-history'
import { useAutomationsPageLocalState } from './use-automations-page-local-state'
import { useAutomationsPageRefresh } from './use-automations-page-refresh'
import type { AutomationsPageStoreState } from './use-automations-page-store-state'

const observedRunHistorySelected: (AutomationListRow | null)[] = []
const listOwnedRunsPageMock = vi.fn()

vi.mock('./hosts/automation-host-client', async (importOriginal) => ({
  ...(await importOriginal<typeof HostClientModule>()),
  listAutomationsForTarget: vi.fn()
}))
vi.mock('./runs/use-selected-automation-run-history', () => ({
  useSelectedAutomationRunHistory: (input: SelectedAutomationRunHistoryInput) => {
    observedRunHistorySelected.push(input.selected)
  }
}))
vi.mock('./hosts/automation-row-action-dispatch', () => ({
  dispatchAutomationRunHistoryPage: (...args: unknown[]) => listOwnedRunsPageMock(...args)
}))

const listMock = vi.mocked(listAutomationsForTarget)

function makeRun(id: string, automationId: string): AutomationRun {
  return {
    id,
    automationId,
    runNumber: 1,
    runContext: null,
    sourceContext: null,
    title: `Run ${id}`,
    scheduledFor: 1_700_000_000_000,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: null,
    workspaceDisplayName: null,
    sessionKind: 'terminal',
    chatSessionId: null,
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: 1_700_000_000_000,
    dispatchedAt: 1_700_000_000_000,
    createdAt: 1_700_000_000_000
  }
}

// Perf contract for Automations slow load: verifies authority-wide scoped coalescing (1 RPC
// instead of 19 for desktop + 18 SSH hosts), SWR host-cache invalidation without wiping rows,
// zero mount-time fetchAllWorktrees / closed-detail run-history calls, zero skeleton/spinner
// flash on revisit, and SWR caching across Runs tab switches.
describe('Automations page fast-load performance contracts', () => {
  beforeEach(() => {
    observedRunHistorySelected.length = 0
    listOwnedRunsPageMock.mockReset()
    listMock.mockReset()
    resetSharedAutomationHostCache()
    resetAutomationRunsDashboardCache()
    useAppStore.setState({
      automationsPageCachedAutomations: [],
      automationsPageHasCompletedInitialLoad: false
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('coalesces Desktop Self + 18 SSH targets into 1 authority RPC while preserving per-host generation fencing', async () => {
    const cache = createAutomationHostCache()
    const desktopAuthority: AutomationAuthorityRef = { kind: 'desktop' }
    const selfRef: StableAutomationCatalogRef = {
      authority: { kind: 'desktop' },
      selector: { kind: 'self' }
    }
    const targets: AutomationHostFetchTarget[] = [
      {
        ref: selfRef,
        authority: desktopAuthority,
        owner: { authority: desktopAuthority, selector: { kind: 'self' } },
        querySupport: 'scoped',
        priority: true
      },
      ...Array.from({ length: 18 }, (_, index): AutomationHostFetchTarget => {
        const targetId = `ssh-${index + 1}`
        const targetGeneration = index + 1
        return {
          ref: { authority: { kind: 'desktop' }, selector: { kind: 'ssh', targetId } },
          authority: desktopAuthority,
          owner: {
            authority: desktopAuthority,
            selector: { kind: 'ssh', targetId, targetGeneration }
          },
          querySupport: 'scoped'
        }
      })
    ]

    const selfAutomation = makeAutomation({ id: 'self-1', name: 'Local daily' })
    const ssh3Automation = makeAutomation({
      id: 'ssh-3-auto',
      name: 'Host 3 audit',
      executionTargetType: 'ssh',
      executionTargetId: 'ssh-3',
      executionTargetGeneration: 3
    })
    const staleSsh4Automation = makeAutomation({
      id: 'ssh-4-stale',
      name: 'Stale gen',
      executionTargetType: 'ssh',
      executionTargetId: 'ssh-4',
      executionTargetGeneration: 999
    })

    const listScoped = vi.fn(async () => ({
      automations: [],
      items: [],
      orphanCount: 0,
      invalidRows: 0
    }))
    const listAuthorityScoped = vi.fn(
      async (): Promise<ScopedClientModule.ScopedAutomationList> => ({
        automations: [selfAutomation, ssh3Automation, staleSsh4Automation],
        items: [
          { automationId: 'self-1', selector: { kind: 'self' }, usageSummary: null },
          {
            automationId: 'ssh-3-auto',
            selector: { kind: 'ssh', targetId: 'ssh-3', targetGeneration: 3 },
            usageSummary: null
          },
          {
            automationId: 'ssh-4-stale',
            selector: { kind: 'ssh', targetId: 'ssh-4', targetGeneration: 999 },
            usageSummary: null
          }
        ],
        orphanCount: 1,
        invalidRows: 0
      })
    )

    const scheduler = createAutomationHostScheduler({
      cache,
      legacyPartitionContext: () => ({ repoConnectionId: () => null, projectsAuthoritative: true }),
      transport: {
        listScoped,
        listAuthorityScoped,
        listLegacy: vi.fn(async () => [])
      }
    })

    await scheduler.refresh(targets)

    expect(listAuthorityScoped).toHaveBeenCalledTimes(1)
    expect(listScoped).toHaveBeenCalledTimes(0)
    expect(cache.get(selfRef)?.data.map((row) => row.automation.id)).toEqual(['self-1'])
    expect(
      cache
        .get({ authority: { kind: 'desktop' }, selector: { kind: 'ssh', targetId: 'ssh-3' } })
        ?.data.map((row) => row.automation.id)
    ).toEqual(['ssh-3-auto'])
    // Generation mismatch (999 !== 4) is fenced out and must not commit under ssh-4.
    expect(
      cache.get({ authority: { kind: 'desktop' }, selector: { kind: 'ssh', targetId: 'ssh-4' } })
        ?.data
    ).toEqual([])
    expect(cache.get(selfRef)?.orphanCount).toBe(1)

    // Invalidation preserves cached rows for SWR paint while marking the entry stale for revalidation.
    cache.invalidateKey(hostStableKey(selfRef))
    expect(cache.get(selfRef)?.data.map((row) => row.automation.id)).toEqual(['self-1'])
    expect(cache.freshness(selfRef)).toBe('stale')

    // Explicit single-host retry still routes through the fenced single-selector RPC.
    await scheduler.retry(targets[3])
    expect(listScoped).toHaveBeenCalledTimes(1)

    scheduler.dispose()
  })

  it('skips mount worktree storms, closed-detail run history, and revisit spinner/skeleton flashes', async () => {
    const fetchAllWorktrees = vi.fn(async () => [])
    const row = {
      key: 'desktop:self:a-1',
      automation: makeAutomation({ id: 'a-1', name: 'Morning digest' }),
      catalogRef: { authority: { kind: 'desktop' as const }, selector: { kind: 'self' as const } },
      hostLabel: 'This computer',
      usageSummary: null
    } satisfies AutomationListRow

    const store = {
      fetchAllWorktrees,
      startupWorktreeRefreshCompleted: true,
      pendingAutomationRunNavigation: null,
      runtimeEnvironments: [],
      selectedId: null,
      defaultAgent: 'claude',
      setSelectedId: () => undefined
    } as unknown as AutomationsPageStoreState
    const list = {
      scopedExternal: { reload: async () => undefined },
      selectedRow: row
    } as unknown as AutomationsPageListState
    const destination = {
      automationHostTargetFor: () => ({ kind: 'local' as const }),
      automationDispatchContext: {
        capturedOwners: new Map(),
        authority: { kind: 'desktop' as const }
      },
      getDefaultTarget: () => ({ projectId: '', workspaceId: '' })
    } as unknown as AutomationsPageDestinationState

    let resolveListing!: (rows: Automation[]) => void
    listMock.mockImplementation(
      () =>
        new Promise<Automation[]>((resolve) => {
          resolveListing = resolve
        })
    )

    const snapshots: { isLoading: boolean; loadingList: boolean; count: number }[] = []
    let triggerManualRefresh!: () => Promise<void>
    function Harness(): React.JSX.Element {
      const local = useAutomationsPageLocalState(store)
      const pageRefresh = useAutomationsPageRefresh({ store, local, list, destination })
      triggerManualRefresh = () => pageRefresh.refresh()
      const loadingList = isAutomationsFirstLoadPending({
        isLoading: local.isLoading,
        hasListItems: local.automations.length > 0,
        hasCompletedInitialLoad: local.hasCompletedInitialLoad
      })
      snapshots.push({
        isLoading: local.isLoading,
        loadingList,
        count: local.automations.length
      })
      return <div data-loading={String(loadingList)} />
    }

    const first = render(<Harness />)
    expect(fetchAllWorktrees).toHaveBeenCalledTimes(0)
    expect(observedRunHistorySelected.every((entry) => entry === null)).toBe(true)
    expect(snapshots.at(-1)).toEqual({ isLoading: true, loadingList: true, count: 0 })

    await act(async () => {
      resolveListing([row.automation])
    })
    await waitFor(() =>
      expect(snapshots.at(-1)).toEqual({ isLoading: false, loadingList: false, count: 1 })
    )
    first.unmount()

    // Revisit renders cached rows immediately with neither skeleton nor header spinner.
    snapshots.length = 0
    const second = render(<Harness />)
    expect(snapshots[0]).toEqual({ isLoading: false, loadingList: false, count: 1 })
    expect(snapshots.every((snap) => !snap.isLoading && !snap.loadingList)).toBe(true)
    expect(fetchAllWorktrees).toHaveBeenCalledTimes(0)
    expect(observedRunHistorySelected.every((entry) => entry === null)).toBe(true)

    await act(async () => {
      resolveListing([row.automation])
    })

    // Focus and automations-changed background refreshes keep the header spinner calm.
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(snapshots.at(-1)?.isLoading).toBe(false)
    await act(async () => {
      resolveListing([row.automation])
    })

    act(() => {
      window.dispatchEvent(new CustomEvent(AUTOMATIONS_CHANGED_EVENT, { detail: {} }))
    })
    expect(snapshots.at(-1)?.isLoading).toBe(false)
    await act(async () => {
      resolveListing([row.automation])
    })

    // Manual Refresh still spins the header button without restoring the skeleton.
    act(() => {
      void triggerManualRefresh()
    })
    expect(snapshots.at(-1)).toEqual({ isLoading: true, loadingList: false, count: 1 })
    await act(async () => {
      resolveListing([row.automation])
    })
    await waitFor(() => expect(snapshots.at(-1)?.isLoading).toBe(false))
    second.unmount()
  })

  it('reuses cached Runs dashboard entries across tab switches without blanking or refetching within TTL', async () => {
    const row: AutomationListRow = {
      key: 'desktop:self:a-1',
      automation: makeAutomation({ id: 'a-1', name: 'Morning digest' }),
      catalogRef: { authority: { kind: 'desktop' }, selector: { kind: 'self' } },
      hostLabel: 'This computer',
      usageSummary: null
    }
    listOwnedRunsPageMock.mockResolvedValue({
      ok: true,
      value: { runs: [makeRun('run-1', 'a-1')], nextCursor: null }
    })

    const rows = [row]
    const context = { capturedOwners: new Map(), authority: { kind: 'desktop' as const } }
    const legacyTarget = () => ({ kind: 'local' as const })
    const authorityForRow = () => ({ kind: 'desktop' as const })

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useAutomationRunsDashboard({
          enabled,
          rows,
          context,
          legacyTarget,
          authorityForRow,
          reloadToken: 0
        }),
      { initialProps: { enabled: true } }
    )

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries).toHaveLength(1)
    expect(listOwnedRunsPageMock).toHaveBeenCalledTimes(1)

    // Switch to Automations tab and back to Runs tab: cached entries render immediately with 0 refetches.
    rerender({ enabled: false })
    rerender({ enabled: true })

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.entries).toHaveLength(1)
    expect(listOwnedRunsPageMock).toHaveBeenCalledTimes(1)
  })
})
