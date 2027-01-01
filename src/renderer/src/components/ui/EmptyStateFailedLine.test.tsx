// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EmptyStateFailedLine } from './EmptyStateFailedLine'
import { openTooltips, stubLabelBox, type LabelBox } from './text-overflow.test-fixture'
import { TooltipProvider } from './tooltip'

const TITLE = 'Не удалось загрузить статус интерфейса командной строки'

let box: LabelBox

// Like the browser's, it answers once as soon as it starts watching.
class AnsweringResizeObserver implements ResizeObserver {
  constructor(private readonly notify: ResizeObserverCallback) {}
  observe(): void {
    this.notify([], this)
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', AnsweringResizeObserver)
  box = { width: 1000, lines: 1 }
  stubLabelBox(box)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function renderLine(): HTMLElement {
  render(
    <TooltipProvider>
      <EmptyStateFailedLine title={TITLE} onRetry={() => {}} />
    </TooltipProvider>
  )
  return screen.getByRole('status')
}

describe('EmptyStateFailedLine', () => {
  it('keeps a title that fits out of the keyboard and never opens a tooltip for it', () => {
    const title = renderLine()
    expect(title.textContent).toBe(TITLE)
    expect(title.hasAttribute('tabindex')).toBe(false)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => title.focus())
    expect(openTooltips()).toEqual([])
  })

  it('lets the keyboard reach a title cut short and shows it whole, still saying all of it', () => {
    box.width = 90
    const title = renderLine()
    expect(title.getAttribute('tabindex')).toBe('0')
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => screen.getByRole('status').focus())
    expect(document.activeElement).toBe(screen.getByRole('status'))
    expect(openTooltips()).toEqual([{ text: TITLE, state: 'instant-open' }])
    expect(screen.getByRole('status').textContent).toBe(TITLE)
  })
})
