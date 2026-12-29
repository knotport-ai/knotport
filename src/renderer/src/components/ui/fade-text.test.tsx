// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FadeText } from './fade-text'
import {
  openTooltips,
  restPointerOn,
  stubLabelBox,
  takePointerOff,
  type LabelBox
} from './text-overflow.test-fixture'
import { TooltipProvider } from './tooltip'

const LONG = 'Choose between one shared export queue and one per workspace'
const SHORT = 'Pick the channel'

let box: LabelBox
// An open tooltip watches its label as well, so one element can have several observers.
const observers = new Set<TestResizeObserver>()

class TestResizeObserver implements ResizeObserver {
  readonly seen = new Set<Element>()
  constructor(private readonly notify: ResizeObserverCallback) {
    observers.add(this)
  }
  observe(element: Element): void {
    this.seen.add(element)
  }
  unobserve(element: Element): void {
    this.seen.delete(element)
  }
  disconnect(): void {
    observers.delete(this)
  }
  fire(): void {
    this.notify([], this)
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  box = { width: 200, lines: 1 }
  stubLabelBox(box)
})

afterEach(() => {
  cleanup()
  observers.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const label = (text: string) => (): HTMLElement =>
  screen.getByText(text, { selector: '[data-slot="fade-text"]' })

function resize(node: HTMLElement, width: number): void {
  box.width = width
  const watching = [...observers].filter((observer) => observer.seen.has(node))
  expect(watching).not.toEqual([])
  act(() => watching.forEach((observer) => observer.fire()))
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('FadeText', () => {
  it('marks only a label that is too long, and draws no ellipsis over the fade', () => {
    render(
      <>
        <FadeText>{LONG}</FadeText>
        <FadeText>{SHORT}</FadeText>
      </>
    )
    expect(label(LONG)().dataset.overflow).toBe('true')
    expect(label(SHORT)().hasAttribute('data-overflow')).toBe(false)
    for (const text of [LONG, SHORT]) {
      // Under the keyboard's focus the fade gives way to the ring, so there an ellipsis says it is cut.
      expect([...label(text)().classList].filter((name) => /truncate|ellipsis/.test(name))).toEqual(
        ['focus-visible:text-ellipsis']
      )
    }
  })

  it('masks the end the text runs to, and only while it is marked', () => {
    render(<FadeText>{LONG}</FadeText>)
    const masks = [...label(LONG)().classList].filter((name) => name.includes('mask-image'))
    expect(masks).toHaveLength(2)
    // Never while it has the keyboard's focus: the mask would cut the ring around the text.
    expect(masks[0]).toMatch(
      /^data-\[overflow=true\]:not-focus-visible:\[mask-image:linear-gradient\(to_right,#000/
    )
    expect(masks[1]).toMatch(
      /^rtl:data-\[overflow=true\]:not-focus-visible:\[mask-image:linear-gradient\(to_left,#000/
    )
  })

  it('fades 32px unless told otherwise, and keeps the style it is given', () => {
    render(
      <>
        <FadeText>{LONG}</FadeText>
        <FadeText fadeWidth={16} style={{ color: 'red' }}>
          {SHORT}
        </FadeText>
      </>
    )
    expect(label(LONG)().style.getPropertyValue('--fade-width')).toBe('32px')
    expect(label(SHORT)().style.getPropertyValue('--fade-width')).toBe('16px')
    expect(label(SHORT)().style.color).toBe('red')
  })

  it('wears one focus ring, in the color of the surface it is on', () => {
    render(
      <>
        <FadeText className="text-muted-foreground">{LONG}</FadeText>
        <FadeText focusRing="sidebar">{SHORT}</FadeText>
      </>
    )
    const rings = (text: string): string[] =>
      [...label(text)().classList].filter((name) => /ring-(?!1$)/.test(name))
    expect(rings(LONG)).toEqual(['focus-visible:ring-ring'])
    expect(rings(SHORT)).toEqual(['focus-visible:ring-worktree-sidebar-ring'])
    expect(label(LONG)().classList).toContain('text-muted-foreground')
  })

  it('follows its box and its text', () => {
    const { rerender } = render(<FadeText>{LONG}</FadeText>)
    const node = label(LONG)()
    resize(node, 900)
    expect(node.hasAttribute('data-overflow')).toBe(false)
    resize(node, 200)
    expect(node.dataset.overflow).toBe('true')
    rerender(<FadeText>{SHORT}</FadeText>)
    expect(label(SHORT)()).toBe(node)
    expect(node.hasAttribute('data-overflow')).toBe(false)
  })

  it('stops watching when it goes', () => {
    const { unmount } = render(<FadeText>{LONG}</FadeText>)
    expect(observers.size).toBe(1)
    unmount()
    expect(observers.size).toBe(0)
  })

  it('mounts no tooltip parts unless asked to', () => {
    render(
      <TooltipProvider>
        <FadeText>{LONG}</FadeText>
      </TooltipProvider>
    )
    restPointerOn(label(LONG))
    act(() => vi.advanceTimersByTime(400))
    expect(document.querySelector('[data-slot="tooltip-trigger"], [data-state]')).toBeNull()
  })

  it('shows the whole text on hover only while cut off, and keeps its fade once armed', () => {
    render(
      <TooltipProvider>
        <FadeText withTooltip>{LONG}</FadeText>
        <FadeText withTooltip>{SHORT}</FadeText>
      </TooltipProvider>
    )
    restPointerOn(label(SHORT))
    act(() => vi.advanceTimersByTime(400))
    expect(openTooltips()).toEqual([])

    const before = label(LONG)()
    restPointerOn(label(LONG))
    act(() => vi.advanceTimersByTime(400))
    expect(openTooltips()).toEqual([{ text: LONG, state: 'delayed-open' }])
    // Arming mounted a new node: it is marked and watched like the first.
    expect(label(LONG)()).not.toBe(before)
    expect(label(LONG)().dataset.overflow).toBe('true')
    resize(label(LONG)(), 900)
    expect(label(LONG)().hasAttribute('data-overflow')).toBe(false)
  })

  it('says something else in the tooltip when given it', () => {
    render(
      <TooltipProvider>
        <FadeText tooltipContent="The whole story">{LONG}</FadeText>
      </TooltipProvider>
    )
    restPointerOn(label(LONG))
    act(() => vi.advanceTimersByTime(400))
    expect(openTooltips().map((tip) => tip.text)).toEqual(['The whole story'])
  })

  it('takes a no over the text it was given for the tooltip', () => {
    render(
      <TooltipProvider>
        <FadeText withTooltip={false} tooltipContent="The whole story">
          {LONG}
        </FadeText>
      </TooltipProvider>
    )
    restPointerOn(label(LONG))
    act(() => vi.advanceTimersByTime(400))
    expect(openTooltips()).toEqual([])
    expect(label(LONG)().dataset.overflow).toBe('true')
  })

  describe.each([
    ['its box grows', false],
    ['its text gets shorter', true]
  ])('when a hovered label comes to fit because %s', (_name, shorter) => {
    const NEXT = 'Confirm the retry limit for uploads that stall'

    function hoverUntilItFits(hoveredFor: number): void {
      const list = (text: string): React.JSX.Element => (
        <TooltipProvider>
          <FadeText withTooltip>{text}</FadeText>
          <FadeText withTooltip>{NEXT}</FadeText>
        </TooltipProvider>
      )
      const { rerender } = render(list(LONG))
      restPointerOn(label(LONG))
      wait(hoveredFor)
      const node = label(LONG)()
      if (shorter) {
        rerender(list(SHORT))
        expect(label(SHORT)()).toBe(node)
      } else {
        resize(node, 900)
        box.width = 200
      }
    }
    const next = (): void => {
      takePointerOff(label(shorter ? SHORT : LONG)())
      restPointerOn(label(NEXT))
    }

    it('drops the tooltip it was waiting to open, and the next label waits in full', () => {
      hoverUntilItFits(200)
      wait(1000)
      expect(openTooltips()).toEqual([])
      next()
      wait(399)
      expect(openTooltips()).toEqual([])
      wait(1)
      expect(openTooltips()).toEqual([{ text: NEXT, state: 'delayed-open' }])
    })

    it('closes the tooltip at once, and the next label waits in full after a pause', () => {
      hoverUntilItFits(400)
      expect(openTooltips()).toEqual([])
      wait(300)
      next()
      wait(399)
      expect(openTooltips()).toEqual([])
      wait(1)
      expect(openTooltips()).toEqual([{ text: NEXT, state: 'delayed-open' }])
    })
  })

  it('keeps the tooltip open while the label is still cut off', () => {
    const { rerender } = render(<FadeText withTooltip>{LONG}</FadeText>, {
      wrapper: TooltipProvider
    })
    restPointerOn(label(LONG))
    wait(400)
    resize(label(LONG)(), 160)
    const longer = `${LONG}, and who decides`
    rerender(<FadeText withTooltip>{longer}</FadeText>)
    expect(openTooltips()).toEqual([{ text: longer, state: 'delayed-open' }])
  })
})
