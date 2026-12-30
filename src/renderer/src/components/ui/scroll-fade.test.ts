// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { updateScrollFade } from './scroll-fade'

function scroller({
  content,
  view = 300,
  at = 0,
  rtl = false
}: {
  content: number
  view?: number
  at?: number
  rtl?: boolean
}): HTMLElement {
  const element = document.createElement('div')
  Object.defineProperties(element, {
    scrollWidth: { value: content },
    clientWidth: { value: view, configurable: true }
  })
  element.scrollLeft = at
  element.style.direction = rtl ? 'rtl' : 'ltr'
  // It stands 100px into the window.
  element.getBoundingClientRect = () => new DOMRect(100, 0, view, 40)
  document.body.append(element)
  return element
}

function fades(element: HTMLElement): { left: string; right: string; masked: boolean } {
  return {
    left: element.style.getPropertyValue('--scroll-fade-left'),
    right: element.style.getPropertyValue('--scroll-fade-right'),
    masked: element.hasAttribute('data-scroll-fade')
  }
}

describe('updateScrollFade', () => {
  it('leaves a row that fits without a mask', () => {
    const row = scroller({ content: 300 })
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '0px', right: '0px', masked: false })
  })

  it('fades only the side with more past it', () => {
    const row = scroller({ content: 800 })
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '0px', right: '24px', masked: true })
    row.scrollLeft = 250
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '24px', right: '24px', masked: true })
    row.scrollLeft = 500
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '24px', right: '0px', masked: true })
  })

  it('closes the fade as an end comes in, and drops it a rounding short of the end', () => {
    const row = scroller({ content: 800, at: 490 })
    updateScrollFade(row)
    expect(fades(row).right).toBe('10px')
    row.scrollLeft = 499.5
    updateScrollFade(row)
    expect(fades(row).right).toBe('0px')
    row.scrollLeft = 6
    updateScrollFade(row)
    expect(fades(row).left).toBe('6px')
  })

  it('takes the mask away once the row fits again', () => {
    const row = scroller({ content: 800 })
    updateScrollFade(row)
    expect(fades(row).masked).toBe(true)
    Object.defineProperty(row, 'clientWidth', { value: 800 })
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '0px', right: '0px', masked: false })
  })

  it('counts from the right end in a right-to-left row', () => {
    const row = scroller({ content: 800, rtl: true })
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '24px', right: '0px', masked: true })
    row.scrollLeft = -500
    updateScrollFade(row)
    expect(fades(row)).toEqual({ left: '0px', right: '24px', masked: true })
  })

  it('stops short of the part that must stay whole', () => {
    const row = scroller({ content: 800, at: 250 })
    // Held at the left edge: nothing fades there, the other side still does.
    updateScrollFade(row, { keepClear: { left: 95, right: 200 } })
    expect(fades(row)).toEqual({ left: '0px', right: '24px', masked: true })
    // Eight pixels in from the right edge at 400.
    updateScrollFade(row, { keepClear: { left: 300, right: 392 } })
    expect(fades(row)).toEqual({ left: '24px', right: '8px', masked: true })
    // Scrolled out of view, it holds nothing back.
    updateScrollFade(row, { keepClear: { left: -60, right: 40 } })
    expect(fades(row)).toEqual({ left: '24px', right: '24px', masked: true })
  })

  it('takes a narrower fade', () => {
    const row = scroller({ content: 800, at: 250 })
    updateScrollFade(row, { width: 12 })
    expect(fades(row)).toEqual({ left: '12px', right: '12px', masked: true })
  })
})
