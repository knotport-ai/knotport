// Reads where a burst's bubbles and words sit at rest, relative to the burst itself.
import { glideOffsetOf } from '../../conversations/delete-motion/transcript-glide'

export type Box = { x: number; y: number; w: number; h: number }
export type Corners = readonly [number, number, number, number]

export type BubbleLayout = {
  bubble: HTMLElement
  text: HTMLElement
  meta: HTMLElement | null
  box: Box
  textBox: Box
  metaBox: Box | null
  corners: Corners
  wraps: boolean
}

export type MergedLayout = BubbleLayout & {
  /** One per message: where its first line starts, on the same line box as an expanded bubble. */
  parts: readonly { x: number; y: number; wraps: boolean }[]
}

function boxOf(element: Element, origin: DOMRect): Box {
  const rect = element.getBoundingClientRect()
  return { x: rect.left - origin.left, y: rect.top - origin.top, w: rect.width, h: rect.height }
}

function lineHeightOf(element: Element): number {
  return Number.parseFloat(getComputedStyle(element).lineHeight) || 20
}

function cornersOf(element: Element): Corners {
  const style = getComputedStyle(element)
  const read = (value: string): number => Number.parseFloat(value) || 0
  return [
    read(style.borderTopLeftRadius),
    read(style.borderTopRightRadius),
    read(style.borderBottomRightRadius),
    read(style.borderBottomLeftRadius)
  ]
}

function readBubble(bubble: HTMLElement, origin: DOMRect): BubbleLayout | null {
  const text = bubble.querySelector<HTMLElement>('[data-message-text]')
  if (!text) {
    return null
  }
  const meta = bubble.querySelector<HTMLElement>('[data-message-meta]')
  const textBox = boxOf(text, origin)
  return {
    bubble,
    text,
    meta,
    box: boxOf(bubble, origin),
    textBox,
    metaBox: meta ? boxOf(meta, origin) : null,
    corners: cornersOf(bubble),
    wraps: textBox.h > lineHeightOf(text) * 1.5
  }
}

/** A message that is still rising into place would be measured where it is not going to be. */
export function endRowEntrances(root: HTMLElement): void {
  for (const row of root.querySelectorAll<HTMLElement>(':scope > [data-contact-message]')) {
    row.getAnimations?.().forEach((animation) => {
      if (!(animation instanceof CSSTransition)) {
        animation.cancel()
      }
    })
  }
}

export function readExpandedLayout(root: HTMLElement): BubbleLayout[] {
  const { x, y, width, height } = root.getBoundingClientRect()
  const rootGlide = glideOffsetOf(root)
  return [...root.querySelectorAll<HTMLElement>(':scope > [data-contact-message]')].flatMap(
    (row) => {
      const bubble = row.querySelector<HTMLElement>('[data-chat-bubble]')
      // A row closing a deleted message's gap is still drawn off its place.
      const origin = new DOMRect(x, y + glideOffsetOf(row) - rootGlide, width, height)
      const layout = bubble ? readBubble(bubble, origin) : null
      return layout ? [layout] : []
    }
  )
}

export function readMergedLayout(root: HTMLElement): MergedLayout | null {
  const origin = root.getBoundingClientRect()
  const bubble = root.querySelector<HTMLElement>(':scope > [data-burst-merged] [data-chat-bubble]')
  const layout = bubble ? readBubble(bubble, origin) : null
  if (!layout) {
    return null
  }
  const lineHeight = lineHeightOf(layout.text)
  const parts = [...layout.text.querySelectorAll('[data-burst-part]')].map((part) => {
    const lines = [...part.getClientRects()]
    const first = lines[0] ?? part.getBoundingClientRect()
    return {
      x: first.left - origin.left,
      // An inline box is as tall as its glyphs; an expanded bubble's text is a full line box.
      y: first.top - origin.top + (first.height - lineHeight) / 2,
      wraps: lines.some((line) => Math.abs(line.top - first.top) > lineHeight / 2)
    }
  })
  return { ...layout, parts }
}

/** How far the burst reaches below its lowest bubble. */
export function trailingSpace(root: HTMLElement, bubbles: readonly BubbleLayout[]): number {
  return (
    root.getBoundingClientRect().height - Math.max(0, ...bubbles.map(({ box }) => box.y + box.h))
  )
}
