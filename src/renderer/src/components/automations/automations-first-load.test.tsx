// @vitest-environment happy-dom
import { useRef } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Automation } from '../../../../shared/automations/automation-definition'
import { useAppStore } from '@/store/index'
import { makeAutomation } from './automations-page-fixtures'
import { AUTOMATIONS_CHANGED_EVENT } from './events/automations-changed-window-event'
import { ExternalAutomationUncheckedHostsLine } from './external/ExternalAutomationUncheckedHostsLine'
import type {
  ExternalAutomationUncheckedHost,
  ExternalAutomationUncheckedSummary
} from './external/external-automation-unchecked-hosts'
import { isAutomationsFirstLoadPending } from './automations-first-load'
import type * as HostClientModule from './hosts/automation-host-client'
import { listAutomationsForTarget } from './hosts/automation-host-client'
import type { AutomationsPageDestinationState } from './authoring/use-automations-page-destination-state'
import type { AutomationsPageListState } from './listing/use-automations-page-list-state'
import { useAutomationsPageLocalState } from './use-automations-page-local-state'
import { useAutomationsPageRefresh } from './use-automations-page-refresh'
import type { AutomationsPageStoreState } from './use-automations-page-store-state'

vi.mock('./hosts/automation-host-client', async (importOriginal) => ({
  ...(await importOriginal<typeof HostClientModule>()),
  listAutomationsForTarget: vi.fn()
}))
// Run history is out of scope here; it would otherwise reach for window.api on mount.
vi.mock('./runs/use-selected-automation-run-history', () => ({
  useSelectedAutomationRunHistory: () => undefined
}))
// The real dialog is lazy and store-backed; only whether it stays mounted matters here.
vi.mock('../sidebar/host-lifecycle/HostRemoveDialog', () => ({
  HostRemoveDialog: ({ open, label }: { open: boolean; label: string }) =>
    open ? <div role="dialog" aria-label={`Remove ${label}`} /> : null
}))

const listMock = vi.mocked(listAutomationsForTarget)
type Listing = { resolve: (rows: Automation[]) => void; reject: (error: Error) => void }
let listings: Listing[] = []

// Every listing stays in flight until the test settles it, so assertions can run mid-refresh.
beforeEach(() => {
  listings = []
  useAppStore.setState({
    automationsPageCachedAutomations: [],
    automationsPageHasCompletedInitialLoad: false
  })
  listMock.mockImplementation(
    () =>
      new Promise<Automation[]>((resolve, reject) => {
        listings.push({ resolve, reject })
      })
  )
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// Stable references: refresh() is memoized on them, and a new one per render would refire the mount refresh.
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial stub of only the fields the page's local state and refresh hook read.
const store = {
  fetchAllWorktrees: async () => undefined,
  startupWorktreeRefreshCompleted: false,
  pendingAutomationRunNavigation: null,
  runtimeEnvironments: [],
  selectedId: null,
  defaultAgent: 'claude',
  setSelectedId: () => undefined
} as unknown as AutomationsPageStoreState
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial stub of only the fields the page's local state and refresh hook read.
const list = {
  scopedExternal: { reload: async () => undefined },
  selectedRow: null
} as unknown as AutomationsPageListState
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial stub of only the fields the page's local state and refresh hook read.
const destination = {
  automationHostTargetFor: () => null,
  automationDispatchContext: null,
  getDefaultTarget: () => null
} as unknown as AutomationsPageDestinationState

const devbox: ExternalAutomationUncheckedHost = {
  key: 'ssh:devbox',
  label: 'devbox',
  reasons: ['ssh: connect to host devbox port 22: Connection refused'],
  entry: null,
  removal: { hostId: 'ssh:devbox', target: { kind: 'ssh', targetId: 'devbox' } }
}
const removable: ExternalAutomationUncheckedSummary = {
  text: "Couldn't check devbox",
  hosts: [devbox]
}
const unremovable: ExternalAutomationUncheckedSummary = {
  ...removable,
  hosts: [{ ...devbox, removal: null }]
}

// The list panel in miniature: the page's own local state, refresh and first-load gate around the real toolbar control.
function Harness({
  summary
}: {
  summary: ExternalAutomationUncheckedSummary | null
}): React.JSX.Element {
  const local = useAutomationsPageLocalState(store)
  const pageRefresh = useAutomationsPageRefresh({ store, local, list, destination })
  const toolbarRef = useRef<HTMLDivElement>(null)
  const loadingList = isAutomationsFirstLoadPending({
    isLoading: local.isLoading,
    hasListItems: local.automations.length > 0,
    hasCompletedInitialLoad: local.hasCompletedInitialLoad
  })
  return (
    <>
      <div ref={toolbarRef} data-rail-page-toolbar="">
        {loadingList ? null : (
          <ExternalAutomationUncheckedHostsLine
            summary={summary}
            focusFallbackRef={toolbarRef}
            onRetry={() => void pageRefresh.refresh()}
          />
        )}
        <button type="button" data-rail-page-filter="">
          Filters
        </button>
      </div>
      {loadingList ? (
        <div data-testid="skeleton" />
      ) : (
        <div data-testid="list" data-count={local.automations.length} />
      )}
    </>
  )
}

const indicator = (): Element | null =>
  document.querySelector('[data-external-managers="unchecked"]')
const trigger = (): HTMLElement => screen.getByRole('button', { name: "Couldn't check devbox" })

async function settleLatest(outcome: 'fail' | 'empty' | Automation[]): Promise<void> {
  const listing = listings.at(-1)!
  await act(async () => {
    if (outcome === 'fail') {
      listing.reject(new Error('listing failed'))
    } else if (outcome === 'empty') {
      listing.resolve([])
    } else {
      listing.resolve(outcome)
    }
  })
}

function expectPanelKept(): void {
  expect(screen.queryByTestId('skeleton')).toBeNull()
  expect(indicator()).not.toBeNull()
}

it('shows the skeleton only for a failed first load and keeps the popover, dialog and focus through later refreshes', async () => {
  const view = render(<Harness summary={removable} />)
  expect(screen.getByTestId('skeleton')).toBeTruthy()
  expect(indicator()).toBeNull()

  await settleLatest('fail')
  await waitFor(() => expectPanelKept())

  // Open the popover and verify Retry, window focus and automations-changed keep it and focus intact.
  fireEvent.click(trigger())
  const retryButton = await screen.findByRole('button', { name: 'Retry' })
  const removeButton = await screen.findByRole('button', { name: 'Remove host…' })
  expect(removeButton).toBeTruthy()

  const triggers: (() => void)[] = [
    () => fireEvent.click(retryButton),
    () => window.dispatchEvent(new Event('focus')),
    () => window.dispatchEvent(new CustomEvent(AUTOMATIONS_CHANGED_EVENT, { detail: {} }))
  ]
  for (const runTrigger of triggers) {
    retryButton.focus()
    const before = listings.length
    act(runTrigger)
    expect(listings.length).toBeGreaterThan(before)
    expectPanelKept()
    expect(document.activeElement).toBe(retryButton)
    await settleLatest('fail')
    expectPanelKept()
  }

  // An open Remove dialog survives a refresh.
  fireEvent.click(removeButton)
  expect(await screen.findByRole('dialog', { name: 'Remove devbox' })).toBeTruthy()
  act(() => window.dispatchEvent(new Event('focus')))
  expectPanelKept()
  expect(screen.getByRole('dialog', { name: 'Remove devbox' })).toBeTruthy()
  await settleLatest('fail')
  expect(screen.getByRole('dialog', { name: 'Remove devbox' })).toBeTruthy()

  // Reopen the popover and focus Remove; if the host stops being removable mid-refresh, Remove disappears and focus lands on Retry.
  fireEvent.click(trigger())
  const reopenedRemove = await screen.findByRole('button', { name: 'Remove host…' })
  reopenedRemove.focus()
  act(() => window.dispatchEvent(new Event('focus')))
  view.rerender(<Harness summary={unremovable} />)
  expect(screen.queryByRole('dialog', { name: 'Remove devbox' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Remove host…' })).toBeNull()
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Retry' }))
  )
  await settleLatest('fail')

  // The host clears mid-refresh: the toolbar control goes and focus lands on the list's Filters.
  act(() => window.dispatchEvent(new Event('focus')))
  view.rerender(<Harness summary={null} />)
  expect(indicator()).toBeNull()
  expect(screen.queryByTestId('skeleton')).toBeNull()
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Filters' }))
  )
  await settleLatest('empty')
  expect(screen.queryByTestId('skeleton')).toBeNull()
})

it('does not flash the skeleton when revisiting Automations after an empty or populated initial load', async () => {
  const firstVisit = render(<Harness summary={null} />)
  expect(screen.getByTestId('skeleton')).toBeTruthy()

  await settleLatest('empty')
  await waitFor(() => expect(screen.queryByTestId('skeleton')).toBeNull())
  firstVisit.unmount()

  // Revisit after empty initial load: list mounts immediately while background refresh runs.
  const secondVisit = render(<Harness summary={null} />)
  expect(screen.queryByTestId('skeleton')).toBeNull()
  expect(screen.getByTestId('list').getAttribute('data-count')).toBe('0')
  await settleLatest([makeAutomation({ id: 'a-1', name: 'Nightly audit' })])
  expect(screen.getByTestId('list').getAttribute('data-count')).toBe('1')
  secondVisit.unmount()

  // Revisit after populated load: cached automations render immediately with no skeleton flash.
  const thirdVisit = render(<Harness summary={null} />)
  expect(screen.queryByTestId('skeleton')).toBeNull()
  expect(screen.getByTestId('list').getAttribute('data-count')).toBe('1')
  await settleLatest([makeAutomation({ id: 'a-1', name: 'Nightly audit' })])
  thirdVisit.unmount()
})
