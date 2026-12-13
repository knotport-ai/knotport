// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  canScrollTowardDelta,
  isHistorySwipeIgnoredAt,
  type HorizontalScrollProbe
} from './history-swipe-ignore'

const scroller: HorizontalScrollProbe = {
  overflowX: 'auto',
  direction: 'ltr',
  flexDirection: 'row',
  display: 'block',
  scrollWidth: 600,
  clientWidth: 200,
  scrollLeft: 0,
  isTextInput: false
}

describe('canScrollTowardDelta', () => {
  it('lets a swipe through at the edge it would scroll past', () => {
    // At the left edge: fingers right (negative deltaX) can't scroll further left.
    expect(canScrollTowardDelta(scroller, -10)).toBe(false)
    expect(canScrollTowardDelta(scroller, 10)).toBe(true)
    // At the right edge it is the other way round.
    expect(canScrollTowardDelta({ ...scroller, scrollLeft: 400 }, 10)).toBe(false)
    expect(canScrollTowardDelta({ ...scroller, scrollLeft: 400 }, -10)).toBe(true)
  })

  it('reads right-to-left boxes from their right edge', () => {
    const rtl = { ...scroller, direction: 'rtl' }
    expect(canScrollTowardDelta(rtl, 10)).toBe(false)
    expect(canScrollTowardDelta(rtl, -10)).toBe(true)
    expect(canScrollTowardDelta({ ...rtl, scrollLeft: -400 }, -10)).toBe(false)
  })

  it('ignores boxes that clip or do not overflow', () => {
    expect(canScrollTowardDelta({ ...scroller, overflowX: 'hidden' }, 10)).toBe(false)
    expect(canScrollTowardDelta({ ...scroller, scrollWidth: 201 }, 10)).toBe(false)
    // A text input scrolls its value without an overflow style.
    expect(canScrollTowardDelta({ ...scroller, overflowX: 'visible', isTextInput: true }, 10)).toBe(
      true
    )
  })
})

describe('isHistorySwipeIgnoredAt', () => {
  afterEach(() => {
    document.body.replaceChildren()
  })

  function mount(html: string): HTMLElement {
    const root = document.createElement('div')
    root.innerHTML = html
    document.body.append(root)
    return root
  }

  function setScroll(element: HTMLElement, scrollLeft: number): void {
    element.style.overflowX = 'auto'
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 800 })
    Object.defineProperty(element, 'clientWidth', { configurable: true, value: 300 })
    Object.defineProperty(element, 'scrollLeft', { configurable: true, value: scrollLeft })
  }

  it('keeps page content, including list pages, for history', () => {
    const root = mount(
      '<main><p><span id="target">text</span></p>' +
        '<div role="listbox"><div role="option"><span id="row">skill</span></div></div></main>'
    )
    expect(isHistorySwipeIgnoredAt(root.querySelector('#target'), -20)).toBe(false)
    expect(isHistorySwipeIgnoredAt(root.querySelector('#row'), -20)).toBe(false)
  })

  it('leaves surfaces marked with the ignore attribute alone', () => {
    const root = mount(
      '<section data-knotport-history-swipe-ignore><div><b id="inside">x</b></div></section>' +
        '<section data-knotport-history-swipe-ignore="false"><b id="opted-in">x</b></section>'
    )
    expect(isHistorySwipeIgnoredAt(root.querySelector('#inside'), -20)).toBe(true)
    expect(isHistorySwipeIgnoredAt(root.querySelector('#opted-in'), -20)).toBe(false)
  })

  it('leaves terminals, editors, tables, the built-in browser and menus alone', () => {
    const root = mount(
      '<div class="xterm-container"><canvas id="terminal"></canvas></div>' +
        '<div class="monaco-editor"><div><span id="editor">code</span></div></div>' +
        '<table><tbody><tr><td id="cell">1</td></tr></tbody></table>' +
        '<div data-browser-page-pane-id="tab-1"><div id="browser-toolbar"></div></div>' +
        '<div data-radix-popper-content-wrapper><div role="menu"><div id="menu-item"></div></div></div>'
    )
    for (const id of ['terminal', 'editor', 'cell', 'browser-toolbar', 'menu-item']) {
      expect(isHistorySwipeIgnoredAt(root.querySelector(`#${id}`), -20), id).toBe(true)
    }
  })

  it('gives the swipe to an ancestor that can still scroll that way', () => {
    const root = mount('<div id="strip"><div><button id="chip">chip</button></div></div>')
    const strip = root.querySelector<HTMLElement>('#strip')!
    const chip = root.querySelector('#chip')
    setScroll(strip, 0)
    // At its left edge the strip can't scroll left, so fingers moving right go back.
    expect(isHistorySwipeIgnoredAt(chip, -20)).toBe(false)
    expect(isHistorySwipeIgnoredAt(chip, 20)).toBe(true)
    setScroll(strip, 250)
    expect(isHistorySwipeIgnoredAt(chip, -20)).toBe(true)
  })
})
