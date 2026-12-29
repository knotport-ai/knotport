// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorktreeTitleInlineRename } from './WorktreeTitleInlineRename'

const NAME = 'Move the export queue to the new storage bucket'

let box: LabelBox

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: 200, lines: 1 }
  stubLabelBox(box)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function draw(props: Partial<React.ComponentProps<typeof WorktreeTitleInlineRename>> = {}): void {
  render(
    <TooltipProvider>
      <WorktreeTitleInlineRename displayName={NAME} onRename={() => {}} {...props} />
    </TooltipProvider>
  )
}
const title = (): HTMLElement =>
  document.querySelector<HTMLElement>('[data-worktree-title-inline-rename]')!
function rest(): void {
  restPointerOn(title)
  act(() => {
    vi.advanceTimersByTime(400)
  })
}

it('fades a title its row cuts off and shows it whole on hover, without the word for unread', () => {
  draw({ showUnreadEmphasis: true })
  expect(title().dataset.overflow).toBe('true')
  expect(title().textContent).toBe(`Unread:${NAME}`)
  rest()
  expect(openTooltips()).toEqual([{ text: NAME, state: 'delayed-open' }])
})

it('leaves the hover to the row where the row shows the whole title', () => {
  draw({ titleTooltip: false })
  expect(title().dataset.overflow).toBe('true')
  rest()
  expect(openTooltips()).toEqual([])
})

it('neither fades nor opens for a title that fits or wraps', () => {
  box.width = 900
  draw()
  expect(title().hasAttribute('data-overflow')).toBe(false)
  rest()
  expect(openTooltips()).toEqual([])
  cleanup()
  box.width = 200
  draw({ wrapTitle: true })
  expect(title().hasAttribute('data-overflow')).toBe(false)
  rest()
  expect(openTooltips()).toEqual([])
})

it('still starts a rename on a double click once the hover has armed its tooltip', async () => {
  draw()
  rest()
  vi.useRealTimers()
  fireEvent.doubleClick(title())
  expect(await screen.findByRole('textbox', { name: 'Rename workspace' })).toBeTruthy()
})
