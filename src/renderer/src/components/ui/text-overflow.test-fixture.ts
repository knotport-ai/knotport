// happy-dom lays nothing out, so tests say how wide and tall a label's box is and derive its text from
// the characters in it. Pointer moves follow the order Chromium sends them in.
import { act } from '@testing-library/react'
import { vi } from 'vitest'

export const CHARACTER_PX = 7
const LINE_PX = 20

export type LabelBox = { width: number; lines: number }

/** Every element measures as `box`, read again on each measure. Undone by `vi.restoreAllMocks`. */
export function stubLabelBox(box: LabelBox): void {
  // The line in a smart label clips the whole text: only the short one can run past the label's box.
  const drawn = ({ dataset, textContent }: HTMLElement): string =>
    dataset.slot === 'smart-truncate' ? (dataset.shortened ?? '') : (textContent ?? '')
  const textWidth = (element: HTMLElement): number => drawn(element).length * CHARACTER_PX
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box.width)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
    () => box.lines * LINE_PX
  )
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return box.lines > 1 ? box.width : Math.max(box.width, textWidth(this))
  })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    const lines = box.lines > 1 ? Math.ceil(textWidth(this) / box.width) : 1
    return Math.max(box.lines, lines) * LINE_PX
  })
}

function send(node: Element, type: string, relatedTarget: Element | null = null): void {
  node.dispatchEvent(
    new PointerEvent(type, { bubbles: true, pointerType: 'mouse', relatedTarget, buttons: 0 })
  )
}

/** One move onto a label, after which the pointer stays still. */
export function restPointerOn(find: () => HTMLElement): void {
  const before = find()
  act(() => {
    send(before, 'pointerover')
    send(before, 'pointermove')
  })
  // A label mounted again under a still pointer hears only this, from the parent the old one left.
  if (find() !== before) {
    act(() => send(find(), 'pointerover', find().parentElement))
  }
}

/** The list scrolls a label under a pointer that never moved. */
export function scrollUnderPointer(find: () => HTMLElement): void {
  act(() => send(find(), 'pointerover'))
  act(() => send(find(), 'pointerover', find().parentElement))
}

export function takePointerOff(node: HTMLElement): void {
  act(() => send(node, 'pointerout', document.body))
}

/** The labels on screen now, with how each came to open. */
export function openTooltips(): { text: string; state: string | null }[] {
  return [...document.querySelectorAll('[data-slot="tooltip-content"]')].map((node) => ({
    text: node.querySelector('[role="tooltip"]')?.textContent ?? node.textContent ?? '',
    state: node.getAttribute('data-state')
  }))
}
