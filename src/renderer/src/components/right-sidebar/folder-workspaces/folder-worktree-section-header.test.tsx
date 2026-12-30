// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawnText, smartLabel, stubSmartLabels } from '@/components/ui/smart-truncate.test-fixture'
import {
  openTooltips,
  restPointerOn,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { FolderWorktreeSectionHeader } from './folder-worktree-section-header'

const BRANCH = 'feature/harbor/shorten-long-tide-labels-204'

let box: LabelBox

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: 22 * 7, lines: 1 }
  stubSmartLabels(box)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function renderHeader(expanded = false): void {
  render(
    <TooltipProvider>
      <FolderWorktreeSectionHeader
        repoName="harbor"
        worktreeName="Tide labels"
        branch={BRANCH}
        changeCount={3}
        expanded={expanded}
        onToggle={() => {}}
        onOpen={() => {}}
        actionsSlotRef={() => {}}
      />
    </TooltipProvider>
  )
}

/** The control that covers the header, wherever the pointer is over it. */
function restOnHeader(): void {
  restPointerOn(() => screen.getByRole('button', { name: /^harbor/ }))
  act(() => {
    vi.advanceTimersByTime(400)
  })
}

describe('FolderWorktreeSectionHeader', () => {
  it('keeps the end of the branch, and says every name whole on hover', () => {
    renderHeader()
    expect(drawnText(smartLabel(BRANCH))).toBe('feature/…de-labels-204')
    restOnHeader()
    expect(openTooltips().map((tip) => tip.text)).toEqual([`harbor · Tide labels · ${BRANCH}`])
    expect(document.querySelector('[title]')).toBeNull()
  })

  it('says nothing more while every name fits', () => {
    box.width = 100 * 7
    renderHeader()
    restOnHeader()
    expect(openTooltips()).toEqual([])
  })
})
