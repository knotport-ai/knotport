// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RailPage } from '@/components/rail-page/RailPage'
import { RailPageNav } from '@/components/rail-page/RailPageToolbar'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AutomationsPageListPanel } from './AutomationsPageListPanel'
import { ExternalAutomationUncheckedHostsLine } from './external/ExternalAutomationUncheckedHostsLine'
import type { ExternalAutomationUncheckedSummary } from './external/external-automation-unchecked-hosts'
import type { AutomationHostCatalogView } from './hosts/use-automation-host-catalog'
import { EMPTY_AUTOMATION_LIST_FILTER } from './listing/automation-list-view'
import { AutomationRunsDashboard } from './runs/AutomationRunsDashboard'
import {
  AUTOMATIONS_HEADER_BAND_CLASS,
  AUTOMATIONS_NAV_ITEM_CLASS
} from './use-automations-list-chrome'
import type { AutomationsPageController } from './use-automations-page-controller'

vi.mock('../sidebar/host-lifecycle/HostRemoveDialog', () => ({
  HostRemoveDialog: ({ open, label }: { open: boolean; label: string }) =>
    open ? <div role="dialog" aria-label={`Remove ${label}`} /> : null
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const noop = (): void => {}

const hostCatalog: AutomationHostCatalogView = {
  catalog: {
    entries: [],
    byStableKey: new Map(),
    hydration: {
      runtimeCatalogSettled: true,
      desktopSshHydrated: true,
      runtimeSshHydratedByEnvironmentId: new Map(),
      savedRuntimeEnvironmentIds: new Set(),
      orphanSettledAuthorityKeys: new Set(),
      unavailableAuthorityKeys: new Set()
    }
  },
  entries: [],
  resolution: { effective: { kind: 'all' }, entry: null, status: 'all', announceFallback: false },
  desktopAliasEnvironmentId: null,
  rows: { rows: [], automations: [], capturedOwners: new Map(), groups: [], answered: true },
  loadCounts: { failedHostCount: 0, totalHostCount: 1 },
  selectHost: noop,
  recover: noop,
  refreshHosts: noop,
  notifyAuthorityChange: noop
}

const uncheckedSummary: ExternalAutomationUncheckedSummary = {
  text: "Couldn't check 18 hosts",
  hosts: [
    {
      key: 'ssh:devbox',
      label: 'devbox',
      reasons: ['Connection refused'],
      entry: null,
      removal: { hostId: 'ssh:devbox', target: { kind: 'ssh', targetId: 'devbox' } }
    },
    {
      key: 'ssh:build-1',
      label: 'build-1',
      reasons: ['Timed out'],
      entry: null,
      removal: null
    }
  ]
}

function makeController(overrides: { isLoading?: boolean } = {}): AutomationsPageController {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: focused panel stub containing only fields read by AutomationsPageListPanel.
  return {
    store: {
      projectHostSetups: [],
      repoMap: new Map(),
      worktreeMap: new Map(),
      sshConnectionStates: new Map(),
      sshStateByEnvironment: new Map(),
      runtimeStatusByEnvironmentId: new Map(),
      repoForRow: () => undefined,
      worktreeForRow: () => undefined
    },
    local: {
      listSearchQuery: '',
      setListSearchQuery: noop,
      listFilter: EMPTY_AUTOMATION_LIST_FILTER,
      setListFilter: noop,
      listSort: null,
      setListSort: noop,
      relativeNow: Date.UTC(2026, 10, 28, 12),
      externalActionKey: null,
      selectedExternalKey: null,
      selectExternalKey: noop,
      setActivePaneTab: noop,
      isLoading: overrides.isLoading ?? false
    },
    list: {
      hostCatalog,
      hasListItems: false,
      hasFilteredListItems: false,
      isListSearchQueryTooLarge: false,
      selectedRow: null,
      searchCounts: { hostRowCount: 0, visibleRowCount: 0, searchActive: false },
      sortedListItems: [],
      selectAutomationRow: noop,
      externalManagersUnchecked: uncheckedSummary,
      scopedExternal: { failures: [] }
    },
    destination: {
      canCreateAutomation: true,
      automationHostTargetFor: () => null,
      isAutomationRowActionEnabled: () => true,
      rowRecoveryHost: () => null
    },
    pageRefresh: { refresh: async () => undefined },
    runActions: { runNow: async () => undefined },
    editorActions: { openCreateDialog: noop, openEditDialog: async () => undefined },
    managementActions: {
      toggleAutomation: async () => undefined,
      reviewSkippedSetup: noop,
      requestDeleteAutomation: noop
    },
    externalActions: { requestExternalAction: noop },
    presentation: { hostLabelById: new Map() }
  } as unknown as AutomationsPageController
}

const renderTabs = (current: 'automations' | 'runs') => (
  <RailPageNav
    label="Automations"
    itemClassName={AUTOMATIONS_NAV_ITEM_CLASS}
    items={[
      {
        key: 'automations',
        label: 'Automations',
        current: current === 'automations',
        onSelect: noop
      },
      { key: 'runs', label: 'Runs', current: current === 'runs', onSelect: noop }
    ]}
  />
)

describe('Automations page layout stability', () => {
  it('keeps header actions, toolbar controls and standard 52px header band mounted during initial load', () => {
    const controller = makeController({ isLoading: true })
    const { container } = render(
      <TooltipProvider>
        <RailPage>
          <AutomationsPageListPanel
            loadingList
            title="Automations"
            count={null}
            tabs={renderTabs('automations')}
            notice={null}
            uncheckedHostsControl={(focusFallbackRef) => (
              <ExternalAutomationUncheckedHostsLine
                summary={uncheckedSummary}
                focusFallbackRef={focusFallbackRef}
                onRetry={noop}
              />
            )}
            controller={controller}
            onOpenDetail={noop}
          />
        </RailPage>
      </TooltipProvider>
    )

    const header = container.querySelector('[data-rail-page-header]')
    expect(header?.className).toContain('h-13')
    expect(header?.className).not.toContain('h-11')
    expect(AUTOMATIONS_HEADER_BAND_CLASS).not.toContain('h-11')

    const refresh = screen.getByRole('button', { name: 'Refresh automations' })
    expect(refresh.getAttribute('aria-busy')).toBe('true')
    expect(screen.getByRole('button', { name: 'New automation' })).toBeTruthy()

    const toolbar = container.querySelector('[data-rail-page-toolbar]')
    expect(toolbar).not.toBeNull()
    expect(toolbar?.contains(screen.getByRole('button', { name: 'Filters' }))).toBe(true)
    expect(toolbar?.contains(screen.getByRole('textbox', { name: 'Search automations' }))).toBe(
      true
    )
    expect(container.querySelector('[aria-label="Loading automations"]')).not.toBeNull()
  })

  it('renders unchecked hosts inside RailPageToolbar on both Automations and Runs tabs with popover actions', async () => {
    const onRetry = vi.fn()
    const controller = makeController()
    const { container, unmount } = render(
      <TooltipProvider>
        <RailPage>
          <AutomationsPageListPanel
            loadingList={false}
            title="Automations"
            count={null}
            tabs={renderTabs('automations')}
            notice={null}
            uncheckedHostsControl={(focusFallbackRef) => (
              <ExternalAutomationUncheckedHostsLine
                summary={uncheckedSummary}
                focusFallbackRef={focusFallbackRef}
                onRetry={onRetry}
              />
            )}
            controller={controller}
            onOpenDetail={noop}
          />
        </RailPage>
      </TooltipProvider>
    )

    const toolbar = container.querySelector('[data-rail-page-toolbar]')
    const indicator = container.querySelector('[data-external-managers="unchecked"]')
    expect(toolbar).not.toBeNull()
    expect(indicator).not.toBeNull()
    expect(toolbar?.contains(indicator)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: "Couldn't check 18 hosts" }))
    expect(await screen.findByText('devbox')).toBeTruthy()
    expect(screen.getByText('Connection refused')).toBeTruthy()
    expect(screen.getByText('build-1')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Remove devbox…' }))
    expect(await screen.findByRole('dialog', { name: 'Remove devbox' })).toBeTruthy()
    unmount()

    const runsView = render(
      <TooltipProvider>
        <RailPage>
          <AutomationRunsDashboard
            tabs={renderTabs('runs')}
            notice={null}
            uncheckedHostsControl={(focusFallbackRef) => (
              <ExternalAutomationUncheckedHostsLine
                summary={uncheckedSummary}
                focusFallbackRef={focusFallbackRef}
                onRetry={onRetry}
              />
            )}
            rows={[]}
            entries={[]}
            failures={[]}
            loading={false}
            hasMore={false}
            onLoadMore={noop}
            now={Date.UTC(2026, 10, 28, 12)}
            onOpenRun={noop}
            worktreeForRun={() => null}
          />
        </RailPage>
      </TooltipProvider>
    )

    const runsToolbar = runsView.container.querySelector('[data-rail-page-toolbar]')
    const runsIndicator = runsView.container.querySelector('[data-external-managers="unchecked"]')
    expect(runsToolbar).not.toBeNull()
    expect(runsIndicator).not.toBeNull()
    expect(runsToolbar?.contains(runsIndicator)).toBe(true)
  })
})
