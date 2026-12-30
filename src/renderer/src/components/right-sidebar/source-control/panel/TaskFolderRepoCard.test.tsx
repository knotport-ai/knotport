// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { drawnText, smartLabel, stubSmartLabels } from '@/components/ui/smart-truncate.test-fixture'
import {
  openTooltips,
  restPointerOn,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { TaskFolderRepoCard } from './TaskFolderRepoCard'

const BRANCH = 'feature/harbor/shorten-long-tide-labels-204'
const FOLDER = 'packages/harbor/src/components'
const FILE = 'TideTableSpringAndNeapHeader.test.tsx'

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

function renderCard(): void {
  render(
    <TooltipProvider>
      <TaskFolderRepoCard
        worktreeId="w1"
        repo={{
          rootPath: '/repos/harbor',
          relativePath: 'harbor',
          displayName: 'harbor',
          branch: BRANCH,
          upstream: null,
          ahead: 0,
          behind: 0,
          changes: [
            {
              path: `${FOLDER}/${FILE}`,
              indexStatus: ' ',
              worktreeStatus: 'M',
              staged: false,
              unstaged: true,
              untracked: false
            }
          ]
        }}
        showIncludeToggle={false}
        included
        onToggleInclude={() => {}}
        defaultExpanded
        isPushing={false}
        onPushAndPr={() => {}}
      />
    </TooltipProvider>
  )
}

describe('TaskFolderRepoCard', () => {
  it('keeps the end of the branch, the file type and the last folder in sight', () => {
    renderCard()
    expect(drawnText(smartLabel(BRANCH))).toBe('feature/…tide-labels-204')
    expect(drawnText(smartLabel(FILE))).toBe('TideTableSp…der.test.tsx')
    expect(drawnText(smartLabel(FOLDER))).toBe('packages/…/components')
  })

  it('says the whole path on hover, over the file and over its folder', () => {
    renderCard()
    for (const part of [FILE, FOLDER]) {
      restPointerOn(() => smartLabel(part))
      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(openTooltips().at(-1)?.text).toBe(`${FOLDER}/${FILE}`)
    }
  })

  it('says nothing on hover while it all fits', () => {
    box.width = 900
    renderCard()
    restPointerOn(() => smartLabel(FILE))
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(openTooltips()).toEqual([])
  })
})
