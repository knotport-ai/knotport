// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAsyncCache } from '@/hooks/use-cached-async'
import { useAppStore } from '@/store'
import { emitWorkspaceCleanupRunFinishedWindowEvent } from '@/components/workspace-cleanup/events/workspace-cleanup-run-finished-window-event'
import { getDefaultSettings } from '../../../../../shared/knotport-profiles/constants'
import { getDefaultWorkspaceCleanupRules } from '../../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type {
  WorkspaceCleanupPreview,
  WorkspaceCleanupReport
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { TooltipProvider } from '../../ui/tooltip'
import { hostReports, lastPreviews } from './use-workspace-cleanup-host-activity'
import { WorkspaceCleanupSettingsPane } from './WorkspaceCleanupSettingsPane'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('./resource-manager-section', () => ({ ResourceManagerSection: () => null }))
vi.mock('./workspace-cleanup-manual-section', () => ({ WorkspaceCleanupManualSection: () => null }))

const initial = useAppStore.getState()
const report: WorkspaceCleanupReport = { running: false, nextRunAt: null, runs: [] }

type Call = {
  method: string
  answer: (result: unknown) => Promise<void>
  fail: () => Promise<void>
}
const calls: Call[] = []
/** How many report reads fail before one answers, and how many were asked for. */
const reportReads = { failing: 0, asked: 0 }
const asked = (method: string): Call[] => calls.filter((call) => call.method === method)
const previews = (): Call[] => asked('workspaceCleanup.preview')
const runs = (): Call[] => asked('workspaceCleanup.runNow')
const settle = (): Promise<void> => act(async () => {})

/** What a host whose merged rule matches these workspaces answers. */
const matching = (...names: string[]): WorkspaceCleanupPreview => ({
  evaluatedAt: 0,
  rows: names.map((name) => ({
    worktreeId: `app::/fixture/${name}`,
    repoId: 'app',
    repoName: 'app',
    displayName: name,
    branch: name,
    path: `/fixture/${name}`,
    evaluation: { action: 'delete', reason: 'merged' }
  }))
})

const settings = {
  ...getDefaultSettings('/fixture-home'),
  workspaceCleanupPolicy: { ...getDefaultWorkspaceCleanupRules(), merged: { enabled: true } }
}

async function openPage(): Promise<void> {
  render(
    <WorkspaceCleanupSettingsPane
      hostScope={{ target: { kind: 'local' }, available: true }}
      settings={settings}
      updateSettings={() => {}}
    />,
    { wrapper: TooltipProvider }
  )
  await settle()
}

/** Opens the page once with an answer and leaves it, so the next visit has something remembered. */
async function visitWith(preview: WorkspaceCleanupPreview): Promise<void> {
  await openPage()
  await previews()[0].answer(preview)
  cleanup()
  calls.length = 0
}

const CHECKING = 'Checking which workspaces match…'
const runButton = (): HTMLElement => screen.getByRole('button', { name: /Run rules now|Running/ })
const dialog = (): HTMLElement | null => screen.queryByRole('dialog')

beforeEach(() => {
  calls.length = 0
  reportReads.failing = 0
  reportReads.asked = 0
  clearAsyncCache(hostReports)
  clearAsyncCache(lastPreviews)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('api', {
    runtime: {
      call: ({ method }: { method: string }) => {
        if (method === 'workspaceCleanup.report') {
          reportReads.asked += 1
          if (reportReads.failing > 0) {
            reportReads.failing -= 1
            return Promise.reject(new Error('The host is away'))
          }
          return Promise.resolve({ id: 'test', ok: true, result: report })
        }
        return new Promise((resolve, reject) =>
          calls.push({
            method,
            answer: async (result) => {
              resolve({ id: 'test', ok: true, result })
              await settle()
            },
            fail: async () => {
              reject(new Error('The host is away'))
              await settle()
            }
          })
        )
      }
    }
  })
  useAppStore.setState({ settings, settingsSearchQuery: '' })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
  vi.mocked(toast.error).mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('what the rules match', () => {
  it('is not said to match now until the host has been asked again', async () => {
    await visitWith(matching('login-form', 'old-api'))
    await openPage()
    // The line keeps its place without the count, or the list, from the last visit.
    expect(screen.getByText(CHECKING)).toBeTruthy()
    expect(screen.queryByText(/Matches/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull()
    await previews()[0].answer(matching('login-form'))
    expect(screen.getByText(/Matches 1 workspace now/)).toBeTruthy()
    expect(screen.queryByText(CHECKING)).toBeNull()
  })

  it('says so when the host cannot be asked, shows no old matches, and tries again', async () => {
    await visitWith(matching('login-form'))
    await openPage()
    await previews()[0].fail()
    expect(screen.getByRole('alert').textContent).toContain(
      "Couldn't check which workspaces match."
    )
    expect(screen.queryByText(/Matches/)).toBeNull()
    expect(screen.queryByText(CHECKING)).toBeNull()
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Try again' }))
    await settle()
    await previews()[1].answer(matching('login-form'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText(/Matches 1 workspace now/)).toBeTruthy()
  })

  it('ignores an answer from before the last cleanup that comes in late', async () => {
    await openPage()
    act(() =>
      emitWorkspaceCleanupRunFinishedWindowEvent({
        environmentId: null,
        run: {
          id: 'run',
          trigger: 'hourly',
          startedAt: 0,
          finishedAt: 1,
          counts: { removed: 1, archived: 0, kept: 0, failed: 0 },
          freedBytes: 0
        }
      })
    )
    await settle()
    await previews()[1].answer(matching('old-api'))
    await previews()[0].answer(matching('login-form', 'old-api'))
    expect(screen.getByText(/Matches 1 workspace now/)).toBeTruthy()
  })
})

describe('activity', () => {
  it('reads only the report again when its Try again is pressed', async () => {
    reportReads.failing = 1
    await openPage()
    await previews()[0].answer(matching('login-form'))
    expect(screen.getByText('Couldn’t load activity')).toBeTruthy()
    expect(reportReads.asked).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await settle()

    expect(reportReads.asked).toBe(2)
    expect(screen.getByText('No cleanup runs yet')).toBeTruthy()
    // What the rules match was read once and still stands.
    expect(previews()).toHaveLength(1)
    expect(screen.getByText(/Matches 1 workspace now/)).toBeTruthy()
  })
})

describe('Run rules now', () => {
  it('asks the host again and runs when it still matches what is shown', async () => {
    await openPage()
    await previews()[0].answer(matching('login-form', 'old-api'))
    fireEvent.click(runButton())
    await settle()
    expect(runs()).toHaveLength(0)
    expect(previews()).toHaveLength(2)
    expect(runButton()).toHaveProperty('disabled', true)
    await previews()[1].answer(matching('login-form'))
    expect(dialog()).toBeNull()
    expect(runs()).toHaveLength(1)
    await runs()[0].answer({})
    expect(runButton()).toHaveProperty('disabled', false)
  })

  it('shows what it would delete first when that is more than the page showed', async () => {
    await openPage()
    await previews()[0].answer(matching('login-form'))
    fireEvent.click(runButton())
    await settle()
    await previews()[1].answer(matching('login-form', 'old-api'))
    expect(runs()).toHaveLength(0)
    const review = within(screen.getByRole('dialog'))
    expect(review.getAllByRole('listitem')).toHaveLength(2)
    // Another workspace came to match while the dialog was open, so it is asked about too.
    fireEvent.click(review.getByRole('button', { name: 'Run rules now' }))
    await settle()
    await previews()[2].answer(matching('login-form', 'old-api', 'new-docs'))
    expect(runs()).toHaveLength(0)
    expect(within(screen.getByRole('dialog')).getAllByRole('listitem')).toHaveLength(3)
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Run rules now' })
    )
    await settle()
    await previews()[3].answer(matching('login-form', 'old-api', 'new-docs'))
    expect(dialog()).toBeNull()
    expect(runs()).toHaveLength(1)
  })

  it('does not trust a list remembered from the last visit', async () => {
    await visitWith(matching('login-form'))
    await openPage()
    fireEvent.click(runButton())
    await settle()
    await previews()[1].answer(matching('login-form'))
    expect(runs()).toHaveLength(0)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await settle()
    expect(dialog()).toBeNull()
    expect(runs()).toHaveLength(0)
    expect(runButton()).toHaveProperty('disabled', false)
  })

  it('runs nothing when the host cannot say what matches', async () => {
    await openPage()
    await previews()[0].answer(matching('login-form'))
    fireEvent.click(runButton())
    await settle()
    await previews()[1].fail()
    expect(runs()).toHaveLength(0)
    expect(toast.error).toHaveBeenCalledWith("Couldn't run cleanup.", {
      description: 'Nothing was lost; try again in a moment.'
    })
    expect(screen.getByRole('alert').textContent).toContain('Try again')
    expect(screen.queryByText(/Matches/)).toBeNull()
  })
})
