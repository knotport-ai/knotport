// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OverflowTooltip } from './overflow-tooltip'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  takePointerOff,
  type LabelBox
} from './text-overflow.test-fixture'
import { TooltipProvider } from './tooltip'

const LONG = 'Choose between one shared export queue and one per workspace'
const LONGER = 'Confirm the retry limit for uploads that stall on a slow connection'
const SHORT = 'Pick the channel'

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

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}
const label = (text: string) => (): HTMLElement => screen.getByText(text, { selector: 'button' })
const armed = (): number => document.querySelectorAll('[data-slot="tooltip-trigger"]').length

function Labels({ texts, nowrap = false }: { texts: string[]; nowrap?: boolean }) {
  return (
    <TooltipProvider>
      {texts.map((text) => (
        <OverflowTooltip key={text} content={text}>
          <button type="button" style={nowrap ? { whiteSpace: 'nowrap' } : undefined}>
            {text}
          </button>
        </OverflowTooltip>
      ))}
    </TooltipProvider>
  )
}

describe('OverflowTooltip', () => {
  it('mounts no tooltip for a list at rest', () => {
    render(<Labels texts={[LONG, LONGER, SHORT]} />)
    expect(armed()).toBe(0)
    expect(openTooltips()).toEqual([])
  })

  it('shows the whole text of a cut-off label once the wait is over', () => {
    render(<Labels texts={[LONG]} />)
    restPointerOn(label(LONG))
    wait(399)
    expect(openTooltips()).toEqual([])
    wait(1)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
    // No arrow: it would hold the label off its own row and cut through the next one.
    expect(document.querySelector('[data-slot="tooltip-content"] svg')).toBeNull()
  })

  it('never opens for a label that fits, by pointer or by keyboard', () => {
    render(<Labels texts={[SHORT]} />)
    restPointerOn(label(SHORT))
    wait(2000)
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => label(SHORT)().focus())
    wait(2000)
    expect(armed()).toBe(0)
    expect(openTooltips()).toEqual([])
  })

  it('counts one pixel of rounding as fitting', () => {
    render(<Labels texts={[SHORT]} />)
    box.width = SHORT.length * 7 - 1
    restPointerOn(label(SHORT))
    wait(400)
    expect(openTooltips()).toEqual([])
    takePointerOff(label(SHORT)())
    box.width -= 1
    restPointerOn(label(SHORT))
    wait(400)
    expect(openTooltips()).toEqual([{ text: SHORT, state: 'delayed-open' }])
  })

  it('swaps to the next cut-off label with no wait, and leaves none of the last one', () => {
    render(<Labels texts={[LONG, LONGER, SHORT]} />)
    restPointerOn(label(LONG))
    wait(400)
    takePointerOff(label(LONG)())
    restPointerOn(label(LONGER))
    expect(openTooltips()).toEqual([{ text: LONGER, state: 'instant-open' }])
    takePointerOff(label(LONGER)())
    restPointerOn(label(SHORT))
    expect(openTooltips()).toEqual([])
  })

  it('stops opening for a label that has been given room since', () => {
    render(<Labels texts={[LONG]} />)
    restPointerOn(label(LONG))
    wait(400)
    takePointerOff(label(LONG)())
    box.width = 900
    restPointerOn(label(LONG))
    wait(1000)
    expect(openTooltips()).toEqual([])
  })

  it('opens for a clamped block with lines left over, not for one that holds its text', () => {
    box.lines = 2
    render(<Labels texts={[LONG, SHORT]} />)
    restPointerOn(label(SHORT))
    wait(400)
    expect(openTooltips()).toEqual([])
    takePointerOff(label(SHORT)())
    restPointerOn(label(LONG))
    wait(400)
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
  })

  it('takes tall glyphs in a tight single line as fitting', () => {
    render(<Labels nowrap texts={[SHORT]} />)
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(28)
    restPointerOn(label(SHORT))
    wait(400)
    expect(openTooltips()).toEqual([])
  })

  it('opens at once for keyboard focus and stays shut for a pointer press', () => {
    render(<Labels texts={[LONG, LONGER]} />)
    fireEvent.pointerDown(label(LONG)())
    act(() => label(LONG)().focus())
    expect(document.activeElement).toBe(label(LONG)())
    expect(openTooltips()).toEqual([])
    fireEvent.pointerUp(label(LONG)())
    fireEvent.keyDown(label(LONG)(), { key: 'Tab' })
    act(() => label(LONGER)().focus())
    expect(document.activeElement).toBe(label(LONGER)())
    expect(openTooltips()).toEqual([{ text: LONGER, state: 'instant-open' }])
  })
})
