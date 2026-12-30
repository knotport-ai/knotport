// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { createRef, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OverflowTooltip } from './overflow-tooltip'
import { SmartTruncate } from './smart-truncate'
import {
  drawnText,
  holdSmartLabels,
  isWatched,
  resizeSmartLabels,
  smartLabel,
  stubSmartLabels
} from './smart-truncate.test-fixture'
import {
  openTooltips,
  restPointerOn,
  takePointerOff,
  type LabelBox
} from './text-overflow.test-fixture'
import { TooltipProvider } from './tooltip'

const FILE = 'packages/harbor/src/components/tide-table/TideTableHeader.tsx'
const OTHER_FILE = 'packages/harbor/src/components/tide-table/TideTableFooter.tsx'
const LONGER_FILE = 'packages/harbor/src/components/tide-table/TideTableFooter.fixture.tsx'
const PULL_REQUEST = 'https://github.com/example/harbor-lights/pull/204'
const SHORT = 'index.ts'

let box: LabelBox
const fonts = new EventTarget()
Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })

/** Room for this many characters. */
const room = (characters: number): number => characters * 7

beforeEach(() => {
  vi.useFakeTimers()
  box = { width: room(32), lines: 1 }
  stubSmartLabels(box)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

describe('SmartTruncate', () => {
  it('shortens each kind of text where it says least', () => {
    render(
      <>
        <SmartTruncate mode="path" text={FILE} />
        <SmartTruncate mode="url" text={PULL_REQUEST} />
        <SmartTruncate mode="email" text="marina.delacroix@northern-harbor-lights.example.com" />
        <SmartTruncate text="Quarterly planning notes for the harbor team (final) 2.pdf" />
      </>
    )
    const drawn = [...document.querySelectorAll<HTMLElement>('[data-slot="smart-truncate"]')].map(
      drawnText
    )
    expect(drawn).toEqual([
      'packages/…/TideTableHeader.tsx',
      'github.com/example/…/pull/204',
      'marina.delacroix@norther…ple.com',
      'Quarterly plann…am (final) 2.pdf'
    ])
  })

  it('leaves text that fits alone', () => {
    render(<SmartTruncate mode="path" text={SHORT} />)
    expect(smartLabel(SHORT).hasAttribute('data-shortened')).toBe(false)
  })

  it('keeps the whole text for a copy and a screen reader, and draws the short one over it', () => {
    render(<SmartTruncate mode="path" text={FILE} className="text-muted-foreground" />)
    const label = smartLabel(FILE)
    expect(label.textContent).toBe(FILE)
    expect(label.querySelector('[aria-hidden]')).toBeNull()
    expect(label.hasAttribute('title')).toBe(false)
    expect(label.hasAttribute('aria-label')).toBe(false)
    // Generated content with an empty alternative: neither selected nor read.
    expect(label.classList).toContain("data-shortened:after:content-[attr(data-shortened)/'']")
    expect(label.classList).toContain('text-muted-foreground')
    // Until it is measured, and where it can't be, the end is cut the usual way.
    expect(label.firstElementChild?.classList).toContain('truncate')
  })

  it('follows its box and its text on the same element', () => {
    const { rerender } = render(<SmartTruncate mode="path" text={FILE} />)
    const label = smartLabel(FILE)
    resizeSmartLabels(box, room(24))
    expect(drawnText(label)).toBe('…/TideTableHeader.tsx')
    resizeSmartLabels(box, room(80))
    expect(label.hasAttribute('data-shortened')).toBe(false)
    resizeSmartLabels(box, room(24))
    rerender(<SmartTruncate mode="path" text={OTHER_FILE} />)
    expect(smartLabel(OTHER_FILE)).toBe(label)
    expect(drawnText(label)).toBe('…/TideTableFooter.tsx')
    rerender(<SmartTruncate mode="path" text={SHORT} />)
    expect(drawnText(label)).toBe(SHORT)
    expect(label.hasAttribute('data-shortened')).toBe(false)
  })

  it('reads a whole list before it changes any of it', () => {
    render(
      <>
        <SmartTruncate mode="path" text={FILE} />
        <SmartTruncate mode="path" text={OTHER_FILE} />
        <SmartTruncate mode="url" text={PULL_REQUEST} />
      </>
    )
    const steps: string[] = []
    const measureText = vi.mocked(Range.prototype.getBoundingClientRect)
    const read = measureText.getMockImplementation()
    measureText.mockImplementation(function (this: Range) {
      steps.push('read')
      return read?.call(this) ?? new DOMRect()
    })
    const setAttribute = Element.prototype.setAttribute
    vi.spyOn(Element.prototype, 'setAttribute').mockImplementation(function (
      this: Element,
      name,
      value
    ) {
      if (name === 'data-shortened') {
        steps.push('write')
      }
      setAttribute.call(this, name, value)
    })
    resizeSmartLabels(box, room(23))
    expect(steps).toEqual(['read', 'read', 'read', 'write', 'write', 'write'])
  })

  it('takes a little more off text the page draws wider than the canvas measured it', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return Math.max(box.width, (this.dataset.shortened ?? '').length * 7 + 10)
    })
    render(<SmartTruncate text="abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz" />)
    const [label] = document.querySelectorAll<HTMLElement>('[data-slot="smart-truncate"]')
    expect(label.scrollWidth).toBeLessThanOrEqual(box.width)
    expect(drawnText(label)).toHaveLength(30)
  })

  it('draws nothing where not even an ellipsis has room, and is itself again with more', () => {
    render(<SmartTruncate mode="path" text={FILE} />)
    const label = smartLabel(FILE)
    // No room at all, half an ellipsis, and a pixel short of a whole one.
    for (const width of [0, room(0.5), room(1) - 1]) {
      resizeSmartLabels(box, width)
      expect(drawnText(label), `${width}px`).toBe('')
      expect(label.hasAttribute('data-shortened'), `${width}px`).toBe(true)
      expect(label.textContent).toBe(FILE)
    }
    resizeSmartLabels(box, room(1))
    expect(drawnText(label)).toBe('…')
    resizeSmartLabels(box, room(24))
    expect(drawnText(label)).toBe('…/TideTableHeader.tsx')
    resizeSmartLabels(box, 0)
    resizeSmartLabels(box, room(80))
    expect(label.hasAttribute('data-shortened')).toBe(false)
  })

  it('draws nothing where the page draws the ellipsis wider than the canvas measured it', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return Math.max(box.width, (this.dataset.shortened ?? '').length * 9)
    })
    box.width = room(1) + 1
    render(<SmartTruncate mode="path" text={FILE} />)
    expect(drawnText(smartLabel(FILE))).toBe('')
  })

  it('measures again once a web font has arrived', () => {
    render(<SmartTruncate mode="path" text={FILE} />)
    // The new font is narrower: the same box has room for all of it.
    box.width = room(80)
    expect(drawnText(smartLabel(FILE))).toBe('packages/…/TideTableHeader.tsx')
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(drawnText(smartLabel(FILE))).toBe(FILE)
  })

  it('stops watching when it goes', () => {
    const { unmount } = render(<SmartTruncate mode="path" text={FILE} />)
    const label = smartLabel(FILE)
    expect(isWatched(label)).toBe(true)
    unmount()
    expect(isWatched(label)).toBe(false)
  })

  it('reads paths and addresses from the left in every language, and names in their own direction', () => {
    render(
      <div dir="rtl">
        <SmartTruncate mode="path" text={FILE} />
        <SmartTruncate mode="url" text={PULL_REQUEST} />
        <SmartTruncate mode="email" text="kim@example.com" />
        <SmartTruncate text={SHORT} />
      </div>
    )
    const directions = [...document.querySelectorAll('[data-slot="smart-truncate"]')].map((label) =>
      label.getAttribute('dir')
    )
    expect(directions).toEqual(['ltr', 'ltr', 'ltr', null])
  })

  describe('its tooltip', () => {
    const list = (
      <TooltipProvider>
        <SmartTruncate mode="path" text={FILE} />
        <SmartTruncate mode="path" text={OTHER_FILE} />
        <SmartTruncate mode="path" text={SHORT} />
      </TooltipProvider>
    )

    it('shows the whole text after the wait, and the next one at once', () => {
      render(list)
      restPointerOn(() => smartLabel(FILE))
      wait(399)
      expect(openTooltips()).toEqual([])
      wait(1)
      expect(openTooltips()).toEqual([{ text: FILE, state: 'delayed-open' }])
      takePointerOff(smartLabel(FILE))
      restPointerOn(() => smartLabel(OTHER_FILE))
      expect(openTooltips()).toEqual([{ text: OTHER_FILE, state: 'instant-open' }])
    })

    it('stays shut for text that fits, and for text given room since', () => {
      render(list)
      restPointerOn(() => smartLabel(SHORT))
      wait(2000)
      expect(openTooltips()).toEqual([])
      takePointerOff(smartLabel(SHORT))
      restPointerOn(() => smartLabel(FILE))
      wait(400)
      expect(openTooltips()).toHaveLength(1)
      takePointerOff(smartLabel(FILE))
      resizeSmartLabels(box, room(80))
      restPointerOn(() => smartLabel(FILE))
      wait(2000)
      expect(openTooltips()).toEqual([])
    })

    describe.each([
      { when: 'before the wait is over', waited: 200, next: [] },
      {
        when: 'once it is open',
        waited: 400,
        next: [{ text: LONGER_FILE, state: 'instant-open' }]
      }
    ])('closes $when', ({ waited, next }) => {
      const page = (row: ReactNode) => (
        <TooltipProvider>
          {row}
          <SmartTruncate mode="path" text={LONGER_FILE} />
        </TooltipProvider>
      )
      /** One that never opened makes the next label wait, and one that did lets it open at once. */
      const expectClosed = (trigger: HTMLElement): void => {
        expect(openTooltips()).toEqual([])
        wait(200)
        expect(openTooltips()).toEqual([])
        takePointerOff(trigger)
        restPointerOn(() => smartLabel(LONGER_FILE))
        expect(openTooltips()).toEqual(next)
      }

      it('when new text fits a box of the same size', () => {
        const { rerender } = render(page(<SmartTruncate mode="path" text={FILE} />))
        restPointerOn(() => smartLabel(FILE))
        wait(waited)
        const measureLabels = holdSmartLabels()
        rerender(page(<SmartTruncate mode="path" text={SHORT} />))
        // React is done, and the label is still the shortened one until the observer tells of it.
        expect(smartLabel(SHORT).hasAttribute('data-shortened')).toBe(true)
        measureLabels()
        expect(smartLabel(SHORT).hasAttribute('data-shortened')).toBe(false)
        expectClosed(smartLabel(SHORT))
      })

      it('when a web font makes room for all of the text', () => {
        render(page(<SmartTruncate mode="path" text={FILE} />))
        restPointerOn(() => smartLabel(FILE))
        wait(waited)
        box.width = room(FILE.length)
        act(() => {
          fonts.dispatchEvent(new Event('loadingdone'))
        })
        expectClosed(smartLabel(FILE))
      })

      it('when the label is beside what opens it', () => {
        const line = createRef<HTMLDivElement>()
        const row = (text: string) => (
          <div ref={line}>
            <SmartTruncate mode="path" text={text} withTooltip={false} />
            <OverflowTooltip content={text} label={line}>
              <button type="button" aria-label="Open" />
            </OverflowTooltip>
          </div>
        )
        const { rerender, getByRole } = render(page(row(FILE)))
        restPointerOn(() => getByRole('button'))
        wait(waited)
        const measureLabels = holdSmartLabels()
        rerender(page(row(SHORT)))
        measureLabels()
        expectClosed(getByRole('button'))
      })
    })

    it('stays open for new text that is too long as well', () => {
      const labelled = (text: string) => (
        <TooltipProvider>
          <SmartTruncate mode="path" text={text} />
        </TooltipProvider>
      )
      const { rerender } = render(labelled(FILE))
      restPointerOn(() => smartLabel(FILE))
      wait(400)
      const measureLabels = holdSmartLabels()
      rerender(labelled(OTHER_FILE))
      measureLabels()
      expect(openTooltips()).toEqual([{ text: OTHER_FILE, state: 'delayed-open' }])
    })

    it('leaves the label shortened after it is mounted again for the tooltip', () => {
      render(list)
      const before = smartLabel(FILE)
      restPointerOn(() => smartLabel(FILE))
      const after = smartLabel(FILE)
      expect(after).not.toBe(before)
      expect(drawnText(after)).toBe('packages/…/TideTableHeader.tsx')
      expect(isWatched(before)).toBe(false)
      expect(isWatched(after)).toBe(true)
    })

    it('opens for a pointer that stops before the label mounted again is measured', () => {
      render(list)
      vi.spyOn(ResizeObserver.prototype, 'observe').mockImplementation(() => {})
      restPointerOn(() => smartLabel(FILE))
      expect(smartLabel(FILE).hasAttribute('data-shortened')).toBe(false)
      wait(400)
      expect(openTooltips()).toEqual([{ text: FILE, state: 'delayed-open' }])
    })

    it('is left out where the row has one, and can say more than the label', () => {
      render(
        <TooltipProvider>
          <SmartTruncate mode="path" text={FILE} withTooltip={false} />
          <SmartTruncate mode="path" text={OTHER_FILE} tooltipContent="Renamed today" />
        </TooltipProvider>
      )
      restPointerOn(() => smartLabel(FILE))
      wait(2000)
      expect(openTooltips()).toEqual([])
      expect(document.querySelector('[data-slot="tooltip-trigger"]')).toBeNull()
      takePointerOff(smartLabel(FILE))
      restPointerOn(() => smartLabel(OTHER_FILE))
      wait(400)
      expect(openTooltips()).toEqual([{ text: 'Renamed today', state: 'delayed-open' }])
    })
  })
})

describe('SmartTruncate without a canvas', () => {
  it('leaves the text whole, to be cut at its end the usual way', async () => {
    vi.resetModules()
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => null)
    const { SmartTruncate: Fresh } = await import('./smart-truncate')
    render(<Fresh mode="path" text={FILE} withTooltip={false} />)
    expect(smartLabel(FILE).hasAttribute('data-shortened')).toBe(false)
    expect(smartLabel(FILE).firstElementChild?.classList).toContain('truncate')
  })
})
