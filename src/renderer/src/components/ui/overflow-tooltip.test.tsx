// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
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

  it('tells of the Escape it takes, but not of one that ends a composition', () => {
    const onEscapeKeyDown = vi.fn()
    render(
      <TooltipProvider>
        <OverflowTooltip content={LONG} onEscapeKeyDown={onEscapeKeyDown}>
          <button type="button">{LONG}</button>
        </OverflowTooltip>
      </TooltipProvider>
    )
    restPointerOn(label(LONG))
    wait(400)
    fireEvent.keyDown(document.body, { key: 'Escape', isComposing: true })
    expect(onEscapeKeyDown).not.toHaveBeenCalled()
    expect(openTooltips()).toHaveLength(1)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(onEscapeKeyDown).toHaveBeenCalledTimes(1)
    expect(openTooltips()).toEqual([])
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

  describe('for a label inside or under a control', () => {
    function Row({ text }: { text: string }): React.JSX.Element {
      const label = useRef<HTMLSpanElement>(null)
      return (
        <div>
          <OverflowTooltip label={label} content={text}>
            <button type="button" aria-label={`Open ${text}`} />
          </OverflowTooltip>
          <span ref={label}>{text}</span>
        </div>
      )
    }
    const control = (text: string) => (): HTMLElement =>
      screen.getByRole('button', { name: `Open ${text}` })

    it('opens over the control while the label is cut off, by pointer and by keyboard', () => {
      render(
        <TooltipProvider>
          <Row text={LONG} />
          <Row text={LONGER} />
        </TooltipProvider>
      )
      restPointerOn(control(LONG))
      wait(400)
      expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
      takePointerOff(control(LONG)())
      fireEvent.keyDown(document.body, { key: 'Tab' })
      act(() => control(LONGER)().focus())
      expect(document.activeElement).toBe(control(LONGER)())
      expect(openTooltips()).toEqual([{ text: LONGER, state: 'instant-open' }])
    })

    it('stays shut for a label that fits, and leaves the next one its wait', () => {
      render(
        <TooltipProvider>
          <Row text={SHORT} />
          <Row text={LONG} />
        </TooltipProvider>
      )
      restPointerOn(control(SHORT))
      wait(1000)
      expect(openTooltips()).toEqual([])
      takePointerOff(control(SHORT)())
      restPointerOn(control(LONG))
      wait(399)
      expect(openTooltips()).toEqual([])
      wait(1)
      expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
    })

    it.each([
      ['opens for one piece of the line cut short', undefined, 1],
      ['skips words only a screen reader gets', 'absolute' as const, 0]
    ])('%s', (_name, position, count) => {
      function Line(): React.JSX.Element {
        const line = useRef<HTMLSpanElement>(null)
        return (
          <div>
            <OverflowTooltip label={line} content={SHORT}>
              <button type="button" aria-label={`Open ${SHORT}`} />
            </OverflowTooltip>
            <span ref={line}>
              Pick <b style={{ position }}>the</b> channel
            </span>
          </div>
        )
      }
      render(<Line />, { wrapper: TooltipProvider })
      const piece = screen.getByText('the')
      vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
        this: HTMLElement
      ) {
        return this === piece ? 400 : 200
      })
      restPointerOn(control(SHORT))
      wait(400)
      expect(openTooltips()).toHaveLength(count)
    })
  })
})
