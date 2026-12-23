// Reads the rows of a transcript column: plain flow rows, or the positioned rows of a virtual list.
import type { Box } from './bubble-vapor'

const COLUMN = '[data-native-chat-transcript-column], [data-private-transcript-column]'
const MESSAGE = '[data-native-chat-message-id]'
const BURST = '[data-message-burst]'
const MERGED = ':scope > [data-burst-merged]'
export const EXIT_LAYER_ATTRIBUTE = 'data-transcript-exit-layer'

export type SenderMark = {
  row: HTMLElement
  sender: string
  nameTop: number | null
  avatarTop: number | null
  /** The name and avatar as drawn, kept for when the row stops showing them. */
  drawn: readonly { element: HTMLElement; rect: Box }[]
}

export function transcriptColumn(scroller: HTMLElement | null): HTMLElement | null {
  return scroller?.querySelector<HTMLElement>(COLUMN) ?? null
}

function burstOf(item: HTMLElement): HTMLElement | null {
  if (item.matches(BURST)) {
    return item
  }
  return item.hasAttribute('data-index') ? item.querySelector<HTMLElement>(BURST) : null
}

/** A burst sets its own height for as long as its bubbles run together or apart. */
export function isBurstMoving(item: HTMLElement): boolean {
  return Boolean(burstOf(item)?.style.height)
}

/** The rows of an open burst move one by one. Folded or changing shape, it moves as a whole. */
function itemsWithin(element: HTMLElement): HTMLElement[] {
  const burst = burstOf(element)
  if (!burst || isBurstMoving(burst) || burst.querySelector(MERGED)) {
    return [element]
  }
  const rows = [...burst.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement && child.matches(MESSAGE)
  )
  return rows.length > 0 ? rows : [element]
}

/** Every element that moves as one row, in reading order. */
export function transcriptItems(column: HTMLElement): HTMLElement[] {
  const items: HTMLElement[] = []
  for (const child of column.children) {
    if (!(child instanceof HTMLElement) || child.hasAttribute(EXIT_LAYER_ATTRIBUTE)) {
      continue
    }
    if (child.hasAttribute('data-virtualized-transcript')) {
      const rows = [...child.children].filter((row) => row instanceof HTMLElement)
      // Keyed rows can sit out of order in the document after the window moves.
      items.push(
        ...rows
          .toSorted((a, b) => Number(a.dataset.index) - Number(b.dataset.index))
          .flatMap(itemsWithin)
      )
    } else {
      items.push(...itemsWithin(child))
    }
  }
  return items
}

/** The row that shows an item's sender and bubble. */
export function messageRowOf(item: HTMLElement): HTMLElement | null {
  if (item.matches(MESSAGE)) {
    return item
  }
  return (
    burstOf(item)?.querySelector<HTMLElement>(MERGED) ?? item.querySelector<HTMLElement>(MESSAGE)
  )
}

/** Every message an item shows: one, or all those of a folded burst. */
export function messageIdsOf(item: HTMLElement): string[] {
  const shown = item.matches(MESSAGE) ? [item] : item.querySelectorAll<HTMLElement>(MESSAGE)
  return [...new Set([...shown].map((element) => element.dataset.nativeChatMessageId ?? ''))]
}

/** The element to draw when a row leaves: a virtual row's positioned wrapper stays behind. */
export function visualOf(item: HTMLElement): HTMLElement {
  const content = item.hasAttribute('data-index') ? item.firstElementChild : null
  return burstOf(item) ?? messageRowOf(item) ?? (content instanceof HTMLElement ? content : item)
}

/** The count beside an open burst, which belongs to the burst's first row. */
export function burstBadgeBeside(item: HTMLElement): HTMLElement | null {
  const burst = item.parentElement
  return burst?.matches(BURST) && burst.firstElementChild === item
    ? burst.querySelector<HTMLElement>(':scope > [data-burst-badge]')
    : null
}

export function dateLabelOf(item: HTMLElement): string | null {
  const divider = item.matches('[data-chat-date-divider]')
    ? item
    : item.querySelector('[data-chat-date-divider]')
  return divider?.textContent ?? null
}

export function isOwnRow(row: HTMLElement): boolean {
  return row.dataset.nativeChatMessageAuthor === 'user'
}

export const senderNameOf = (row: HTMLElement): HTMLElement | null =>
  row.querySelector<HTMLElement>('[data-message-sender-header]')

/** The avatar's slot, which every row of a run keeps but only its first row fills. */
export const senderAvatarOf = (row: HTMLElement): HTMLElement | null =>
  row.querySelector<HTMLElement>('[data-message-sender-avatar]:not(:empty)')

/** Where a row shows its sender's name and avatar, or null when the row above already does. */
export function senderMarkOf(row: HTMLElement): SenderMark | null {
  const name = senderNameOf(row)
  const avatar = senderAvatarOf(row)
  const nameTop = name?.getBoundingClientRect().top ?? null
  const avatarTop = avatar?.getBoundingClientRect().top ?? null
  if (nameTop === null && avatarTop === null) {
    return null
  }
  const { nativeChatSenderKind: kind, nativeChatSenderId: id } = row.dataset
  const drawn = [name, avatar?.firstElementChild].flatMap((element) =>
    element instanceof HTMLElement ? [{ element, rect: boxOf(element) }] : []
  )
  return { row, sender: `${kind}:${id}`, nameTop, avatarTop, drawn }
}

/** The bubble, card or attachments of a message, without its name, actions or status marks. */
export function bubbleOf(row: HTMLElement): HTMLElement | null {
  const wrapper = row.querySelector('[data-message-bubble-wrapper]')
  let bubble: HTMLElement | null = null
  let largest = 0
  for (const child of wrapper?.children ?? []) {
    if (
      !(child instanceof HTMLElement) ||
      child.matches('[data-message-sender-header], [data-message-hover-actions]')
    ) {
      continue
    }
    const { width, height } = child.getBoundingClientRect()
    if (width * height > largest) {
      largest = width * height
      bubble = child
    }
  }
  return bubble
}

/** Child indexes from `root` down to `target`, to find the same element in a clone. */
export function pathWithin(root: Element, target: Element): number[] {
  const path: number[] = []
  for (let node = target; node !== root && node.parentElement; node = node.parentElement) {
    path.unshift([...node.parentElement.children].indexOf(node))
  }
  return path
}

export function followPath(root: HTMLElement, path: readonly number[]): HTMLElement | null {
  let node: Element | undefined = root
  for (const index of path) {
    node = node?.children[index]
  }
  return node instanceof HTMLElement ? node : null
}

/** Everything in a row beside its bubble: avatar, name, discussion link, delivery status. */
export function partsBeside(row: HTMLElement, bubble: HTMLElement): HTMLElement[] {
  const parts: HTMLElement[] = []
  for (let node: HTMLElement = bubble; node !== row && node.parentElement;) {
    const parent: HTMLElement = node.parentElement
    for (const sibling of parent.children) {
      if (sibling !== node && sibling instanceof HTMLElement) {
        parts.push(sibling)
      }
    }
    node = parent
  }
  return parts
}

export function boxOf(element: Element): Box {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { left, top, width, height }
}

export function intersect(a: Box, b: Box): Box | null {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const width = Math.min(a.left + a.width, b.left + b.width) - left
  const height = Math.min(a.top + a.height, b.top + b.height) - top
  return width > 0 && height > 0 ? { left, top, width, height } : null
}
