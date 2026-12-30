// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawnText, smartLabel, stubSmartLabels } from '@/components/ui/smart-truncate.test-fixture'
import {
  openTooltips,
  restPointerOn,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { BranchPicker } from './BranchPicker'

const CURRENT = 'feature/harbor/shorten-long-tide-labels-204'
const OTHER = 'feature/harbor/shorten-long-tide-labels-205'

vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: async () => ({ current: CURRENT, branches: [CURRENT, OTHER, 'main'] }),
  searchRuntimeRemoteBranches: async () => ({ refs: [], truncated: false }),
  switchRuntimeGitBranch: vi.fn(),
  branchSwitchExistingBranch: () => null
}))

let box: LabelBox

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: 24 * 7, lines: 1 }
  stubSmartLabels(box)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function openPicker(): Promise<HTMLElement> {
  render(
    <TooltipProvider>
      <BranchPicker
        branch={CURRENT}
        blocker={null}
        context={{ target: { kind: 'local' }, worktreeId: 'w1', worktreePath: '/repos/harbor' }}
        repoId="r1"
        hostId="local"
        hostLabel="This computer"
        workspaceLabel="harbor"
        workspaces={new Map()}
        onOpenWorkspace={() => {}}
        onSwitched={() => {}}
      />
    </TooltipProvider>
  )
  const trigger = screen.getByRole('button', { name: `Switch branch: ${CURRENT}` })
  await act(async () => {
    fireEvent.click(trigger)
    await vi.advanceTimersByTimeAsync(300)
  })
  return trigger
}

const row = (branch: string) => (): HTMLElement =>
  smartLabel(branch, document.querySelector('[data-slot="popover-content"]') ?? undefined)

function showWhole(branch: string): void {
  restPointerOn(row(branch))
  act(() => {
    vi.advanceTimersByTime(400)
  })
  expect(openTooltips().map((tip) => tip.text)).toEqual([branch])
}

describe('BranchPicker', () => {
  it('tells apart branches that differ at their end, in the header and in the list', async () => {
    const trigger = await openPicker()
    expect(drawnText(smartLabel(CURRENT, trigger))).toBe('feature/…tide-labels-204')
    expect(drawnText(row(CURRENT)())).toBe('feature/…tide-labels-204')
    expect(drawnText(row(OTHER)())).toBe('feature/…tide-labels-205')
    expect(drawnText(row('main')())).toBe('main')
    expect(document.querySelector('[title]')).toBeNull()
  })

  it('closes on one Escape while a name is showing whole', async () => {
    const trigger = await openPicker()
    showWhole(OTHER)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(openTooltips()).toEqual([])
  })

  it('stays open for the Escape that ends a composition', async () => {
    const trigger = await openPicker()
    showWhole(OTHER)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape', isComposing: true })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })
})
