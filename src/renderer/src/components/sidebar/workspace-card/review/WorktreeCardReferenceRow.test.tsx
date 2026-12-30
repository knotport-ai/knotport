// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  type LabelBox
} from '@/components/ui/text-overflow.test-fixture'
import { TooltipProvider } from '@/components/ui/tooltip'
import { WorktreeCardReferenceRow } from './WorktreeCardReferenceRow'

const TITLE = 'Keep the harbor lights on while the tide table loads'

let box: LabelBox

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: 180, lines: 1 }
  stubLabelBox(box)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function renderRow(url?: string): void {
  render(
    <TooltipProvider>
      <WorktreeCardReferenceRow
        review={null}
        kind="pr"
        title={TITLE}
        label="#204"
        provider="GitHub"
        url={url}
        onOpen={() => {}}
        onManage={() => {}}
      />
    </TooltipProvider>
  )
}

function wait(): void {
  act(() => {
    vi.advanceTimersByTime(400)
  })
}

describe('WorktreeCardReferenceRow', () => {
  it.each([
    ['a link', 'link', 'https://github.com/example/harbor/pull/204'],
    ['a button', 'button', undefined]
  ])('fades a long title on %s and says it whole on hover', (_kind, role, url) => {
    renderRow(url)
    const title = screen.getByText(TITLE, { selector: '[data-slot="fade-text"]' })
    expect(title.dataset.overflow).toBe('true')
    restPointerOn(() => screen.getByRole(role, { name: 'Open #204' }))
    wait()
    expect(openTooltips()).toEqual([{ text: TITLE, state: 'delayed-open' }])
  })

  it('says it whole for the keyboard too, where it is the control that takes the focus', () => {
    renderRow('https://github.com/example/harbor/pull/204')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => screen.getByRole('link', { name: 'Open #204' }).focus())
    expect(openTooltips().map((tip) => tip.text)).toEqual([TITLE])
  })

  it('leaves a title that fits alone', () => {
    box.width = 900
    renderRow('https://github.com/example/harbor/pull/204')
    const title = screen.getByText(TITLE, { selector: '[data-slot="fade-text"]' })
    expect(title.hasAttribute('data-overflow')).toBe(false)
    restPointerOn(() => screen.getByRole('link', { name: 'Open #204' }))
    wait()
    expect(openTooltips()).toEqual([])
  })
})
