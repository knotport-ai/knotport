// happy-dom lays nothing out and draws nothing, so a test says how wide each label's box is, and every
// character is 7px wide, on the page and on the canvas alike.
import { act } from '@testing-library/react'
import { vi } from 'vitest'
import { CHARACTER_PX, stubLabelBox, type LabelBox } from './text-overflow.test-fixture'

/** Every observer of the file: the labels share one, which outlives the test that mounted the first. */
const observers = new Set<TestResizeObserver>()

class TestResizeObserver implements ResizeObserver {
  readonly seen = new Set<Element>()
  constructor(private readonly callback: ResizeObserverCallback) {
    observers.add(this)
  }
  // The browser tells of a newly watched element before it draws the page.
  observe(element: Element): void {
    this.seen.add(element)
    this.tell([element])
  }
  unobserve(element: Element): void {
    this.seen.delete(element)
  }
  disconnect(): void {
    this.seen.clear()
  }
  tell(elements: readonly Element[]): void {
    this.callback(
      elements.map((target) => {
        const contentRect = target.getBoundingClientRect()
        const size = [{ inlineSize: contentRect.width, blockSize: contentRect.height }]
        return {
          target,
          contentRect,
          borderBoxSize: size,
          contentBoxSize: size,
          devicePixelContentBoxSize: size
        }
      }),
      this
    )
  }
}

/** Undone by `vi.restoreAllMocks` and `vi.unstubAllGlobals`. */
export function stubSmartLabels(box: LabelBox): void {
  vi.stubGlobal('ResizeObserver', TestResizeObserver)
  stubLabelBox(box)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, 0, box.width, 20)
  )
  vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
    return new DOMRect(0, 0, this.toString().length * CHARACTER_PX, 20)
  })
  const context = {
    font: '',
    letterSpacing: '',
    measureText: (text: string) => ({ width: text.length * CHARACTER_PX })
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    // happy-dom's own answer is null.
    () => Object.assign(Object.create(null), context)
  )
}

/**
 * From now on a newly watched label is only told of when the returned function is called, as the browser
 * does: once React is done, before the page is drawn. Undone by `vi.restoreAllMocks`.
 */
export function holdSmartLabels(): () => void {
  const held = new Map<TestResizeObserver, Set<Element>>()
  vi.spyOn(TestResizeObserver.prototype, 'observe').mockImplementation(function (
    this: TestResizeObserver,
    element
  ) {
    this.seen.add(element)
    held.set(this, (held.get(this) ?? new Set()).add(element))
  })
  return () => {
    const told = [...held]
    held.clear()
    act(() => {
      for (const [observer, elements] of told) {
        observer.tell([...elements].filter((element) => observer.seen.has(element)))
      }
    })
  }
}

/** All of these change size in one go, as a list does when its column gets narrower. */
export function resizeSmartLabels(box: LabelBox, width: number): void {
  box.width = width
  act(() => {
    for (const observer of observers) {
      const elements = [...observer.seen].filter((element) => element.isConnected)
      if (elements.length > 0) {
        observer.tell(elements)
      }
    }
  })
}

/** Whether anything still watches an element. */
export function isWatched(element: Element): boolean {
  return [...observers].some((observer) => observer.seen.has(element))
}

/** The label of a text, found by the whole of it. */
export function smartLabel(text: string, within: ParentNode = document): HTMLElement {
  const label = [...within.querySelectorAll<HTMLElement>('[data-slot="smart-truncate"]')].find(
    (element) => element.textContent === text
  )
  if (!label) {
    throw new Error(`No label says ${text}`)
  }
  return label
}

/** What a label shows: the text it is shortened to, which may be nothing, or all of it. */
export function drawnText(label: HTMLElement): string {
  return label.dataset.shortened ?? label.textContent ?? ''
}
