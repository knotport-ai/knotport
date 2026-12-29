// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  findOffscreenOpenedTabStripSlot,
  isDockedTabStripElement,
  revealTabStripSlot,
  selectedTabSpan,
  updateTabStripDockAttributes
} from './tab-strip-slot-geometry'
import { updateScrollFade } from '@/components/ui/scroll-fade'
import { TAB_STRIP_GAP_PX, TAB_STRIP_INSET_PX } from './tab-strip-pill-metrics'
import { TAB_PILL_MIN_WIDTH_PX } from './tab-width-rules'

function rect(left: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    top: 0,
    bottom: 32,
    width,
    height: 32,
    x: left,
    y: 0,
    toJSON: () => ({})
  }
}

function makeStrip({
  clientWidth,
  scrollLeft,
  paddingLeft = TAB_STRIP_INSET_PX,
  paddingRight = TAB_STRIP_GAP_PX,
  slots
}: {
  clientWidth: number
  scrollLeft: number
  paddingLeft?: number
  paddingRight?: number
  slots: { id: string; width: number; activeDock?: boolean }[]
}): { strip: HTMLElement; elements: Map<string, HTMLElement> } {
  const strip = document.createElement('div')
  strip.style.paddingLeft = `${paddingLeft}px`
  strip.style.paddingRight = `${paddingRight}px`
  strip.style.columnGap = `${TAB_STRIP_GAP_PX}px`
  Object.defineProperty(strip, 'clientWidth', { configurable: true, value: clientWidth })
  Object.defineProperty(strip, 'clientLeft', { configurable: true, value: 0 })
  strip.scrollLeft = scrollLeft
  strip.getBoundingClientRect = () => rect(0, clientWidth)

  const elements = new Map<string, HTMLElement>()
  let cursor = paddingLeft
  for (const spec of slots) {
    const naturalLeft = cursor
    cursor += spec.width + TAB_STRIP_GAP_PX
    const slot = document.createElement('div')
    slot.dataset.tabStripSlot = spec.id
    if (spec.activeDock) {
      slot.dataset.activeTabDock = ''
    }
    // Live rect tracks strip.scrollLeft, matching browser layout as revealTabStripSlot scrolls.
    slot.getBoundingClientRect = () => rect(naturalLeft - strip.scrollLeft, spec.width)
    strip.appendChild(slot)
    elements.set(spec.id, slot)
  }
  document.body.appendChild(strip)
  return { strip, elements }
}

describe('tab-strip-slot-geometry inset edges', () => {
  it('treats slots inside the horizontal inset (10px start, 2px end) as offscreen and agrees with revealTabStripSlot', () => {
    // Strip width 240, paddingLeft 10, paddingRight 2 => padded viewport is [10, 238].
    // Slots: a=[10, 110], b=[112, 212], c=[214, 314].
    // At scrollLeft=3: a sits at [7, 107] (3px into the start inset), b at [109, 209].
    const { strip, elements } = makeStrip({
      clientWidth: 240,
      scrollLeft: 3,
      slots: [
        { id: 'a', width: 100, activeDock: true },
        { id: 'b', width: 100 },
        { id: 'c', width: 100 }
      ]
    })
    const slotA = elements.get('a')!
    const slotC = elements.get('c')!

    // Start inset: slot a's left edge (7) is inside the 10px start inset, so both dock and reveal agree.
    expect(isDockedTabStripElement(strip, slotA)).toBe(true)
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['b', 'c']))).toBe(slotA)

    revealTabStripSlot(strip, slotA)
    expect(strip.scrollLeft).toBe(0)
    expect(isDockedTabStripElement(strip, slotA)).toBe(false)
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['b', 'c']))).toBeUndefined()

    // End gap: scroll to 74 so slot c sits at [140, 240] — 2px past the 238px padded end edge
    // while still inside the 240px unpadded strip edge.
    strip.scrollLeft = 74
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['a', 'b']))).toBe(slotC)

    revealTabStripSlot(strip, slotC)
    expect(strip.scrollLeft).toBe(76)
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['a', 'b']))).toBeUndefined()

    strip.remove()
  })

  it('tracks 2px start and 2px end padding cleanly when adjacent to a pinned Home tab', () => {
    // Strip width 240, paddingLeft 2, paddingRight 2 => padded viewport is [2, 238].
    // Slots: a=[2, 102], b=[104, 204], c=[206, 306].
    const { strip, elements } = makeStrip({
      clientWidth: 240,
      scrollLeft: 2,
      paddingLeft: TAB_STRIP_GAP_PX,
      paddingRight: TAB_STRIP_GAP_PX,
      slots: [
        { id: 'a', width: 100, activeDock: true },
        { id: 'b', width: 100 },
        { id: 'c', width: 100 }
      ]
    })
    const slotA = elements.get('a')!
    const slotC = elements.get('c')!

    expect(isDockedTabStripElement(strip, slotA)).toBe(true)
    revealTabStripSlot(strip, slotA)
    expect(strip.scrollLeft).toBe(0)
    expect(isDockedTabStripElement(strip, slotA)).toBe(false)

    strip.scrollLeft = 66
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['a', 'b']))).toBe(slotC)
    revealTabStripSlot(strip, slotC)
    expect(strip.scrollLeft).toBe(68)
    expect(findOffscreenOpenedTabStripSlot(strip, new Set(['a', 'b']))).toBeUndefined()

    strip.remove()
  })

  it('disables the sticky active dock only when another compact pill cannot fit beside it', () => {
    const minInnerWidth = TAB_PILL_MIN_WIDTH_PX * 2 + TAB_STRIP_GAP_PX
    const minClientWidth = minInnerWidth + TAB_STRIP_INSET_PX + TAB_STRIP_GAP_PX
    const fits = makeStrip({
      clientWidth: minClientWidth,
      scrollLeft: 0,
      slots: [
        { id: 'a', width: TAB_PILL_MIN_WIDTH_PX, activeDock: true },
        { id: 'b', width: TAB_PILL_MIN_WIDTH_PX }
      ]
    })
    updateTabStripDockAttributes(fits.strip)
    expect(fits.strip.hasAttribute('data-active-tab-dock-disabled')).toBe(false)
    fits.strip.remove()

    const tooNarrow = makeStrip({
      clientWidth: minClientWidth - 1,
      scrollLeft: 0,
      slots: [
        { id: 'a', width: TAB_PILL_MIN_WIDTH_PX, activeDock: true },
        { id: 'b', width: TAB_PILL_MIN_WIDTH_PX }
      ]
    })
    updateTabStripDockAttributes(tooNarrow.strip)
    expect(tooNarrow.strip.hasAttribute('data-active-tab-dock-disabled')).toBe(true)
    tooNarrow.strip.remove()
  })
})

describe('selectedTabSpan', () => {
  const slots = Array.from({ length: 8 }, (_, index) => ({ id: `tab-${index}`, width: 100 }))
  const fades = (strip: HTMLElement): string[] => [
    strip.style.getPropertyValue('--scroll-fade-left'),
    strip.style.getPropertyValue('--scroll-fade-right')
  ]
  function overflowing(selected: string, at: DOMRect): HTMLElement {
    const { strip, elements } = makeStrip({ clientWidth: 300, scrollLeft: 200, slots })
    Object.defineProperty(strip, 'scrollWidth', { value: 826 })
    strip.style.setProperty('--tab-surface-shoulder', '10px')
    const tab = elements.get(selected)!
    tab.dataset.activeTabSlot = ''
    tab.getBoundingClientRect = () => at
    return strip
  }

  it('is null without a selected tab, so both edges fade', () => {
    const strip = overflowing('tab-3', rect(120, 100))
    strip.querySelector('[data-active-tab-slot]')!.removeAttribute('data-active-tab-slot')
    expect(selectedTabSpan(strip)).toBeNull()
    updateScrollFade(strip, { keepClear: selectedTabSpan(strip) })
    expect(fades(strip)).toEqual(['24px', '24px'])
  })

  it('takes in the shoulders, so a tab docked at one edge fades only the other', () => {
    const start = overflowing('tab-0', rect(10, 100))
    expect(selectedTabSpan(start)).toEqual({ left: 0, right: 120 })
    updateScrollFade(start, { keepClear: selectedTabSpan(start) })
    expect(fades(start)).toEqual(['0px', '24px'])

    const end = overflowing('tab-7', rect(190, 100))
    expect(selectedTabSpan(end)).toEqual({ left: 180, right: 300 })
    updateScrollFade(end, { keepClear: selectedTabSpan(end) })
    expect(fades(end)).toEqual(['24px', '0px'])
  })
})
