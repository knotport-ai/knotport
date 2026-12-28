import { isFirstTabSelected } from '@/components/tab-bar/strip/first-tab-card-join'
import {
  anchoredKeyframe,
  capKeyframe,
  capWidth,
  cornerSquareAt,
  foldShift,
  foldStops,
  listKeyframe,
  pageKeyframe,
  restOfCardKeyframe,
  shiftKeyframe,
  squaringCorner,
  topBarKeyframe,
  type CardCorner,
  type FoldAlign,
  type FoldBox,
  type FoldFrame
} from './sidebar-fold-geometry'

const FOLD_MS = 210
const FOLD_EASING = 'cubic-bezier(0.25, 0.7, 0.25, 1)'

const STRIPS = '.titlebar, [data-tab-group-strip-id]'
/** A bot's chat, or a bot group's room. */
const CHAT_PANE = '[data-structured-agent-session-overlay-tab-id], [data-room-overlay-tab-id]'

/** One moving element: how it is drawn with the list `open` by 0 to 1. */
type FoldPart = { element: Element; pseudoElement?: string; at: (open: number) => Keyframe }

export type SidebarFold = {
  /** Heads the other way from where the edge is now. */
  turn: (open: boolean) => void
  /** Drops the motion; the page shows its own layout. */
  stop: () => void
}

type Span = { left: number; right: number }

function isShown(element: Element): boolean {
  return element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
}

function readPx(element: Element, property: string): number {
  return Number.parseFloat(getComputedStyle(element).getPropertyValue(property)) || 0
}

/** How far the start of a header can go before it stands right beside the end of the same row. */
function roomBeforeEnd(start: Element): number {
  const row = start.parentElement
  const end = row?.querySelector(':scope > [data-pane-side="end"]')?.getBoundingClientRect()
  const box = start.getBoundingClientRect()
  return row && end && end.top < box.bottom && box.top < end.bottom
    ? end.left - box.right - readPx(row, 'column-gap')
    : Infinity
}

function movePart(
  parts: FoldPart[],
  element: Element,
  align: FoldAlign,
  group: Span,
  frame: FoldFrame,
  { startRoom = 0, cardCorner }: { startRoom?: number; cardCorner?: CardCorner } = {}
): void {
  const { left, right, top, bottom } = element.getBoundingClientRect()
  if (right <= left || bottom - top <= 1) {
    return
  }
  const box: FoldBox = {
    left,
    right,
    groupLeft: group.left,
    groupRight: group.right,
    startRoom
  }
  const shift = foldShift(box, align, frame)
  if (group.left === frame.left) {
    // The page's own moving edge cuts the first group; only a pane at the card's corner is shaped by it.
    if (cardCorner) {
      shift.cardCorner = cardCorner
    } else {
      shift.clipLeft = 0
    }
  }
  if (shift.x !== 0 || shift.clipLeft > 0 || shift.clipRight > 0) {
    parts.push({ element, at: (open) => shiftKeyframe(shift, open) })
  }
  // A page moves as one, the way its content reads. What is anchored to one of its sides makes up the difference.
  const [toStart, toEnd] = (['start', 'end'] as const).map(
    (side) => foldShift(box, side, frame).x - shift.x
  )
  for (const anchored of element.querySelectorAll('[data-pane-side]')) {
    const anchoredShift =
      anchored.getAttribute('data-pane-side') === 'start'
        ? { x: toStart, approach: toStart - toEnd, room: roomBeforeEnd(anchored) }
        : { x: toEnd }
    parts.push({ element: anchored, at: (open) => anchoredKeyframe(anchoredShift, open) })
  }
}

/** Beside the open list the header's room and the first tab's inset both go, so the tab stands on the card's edge. */
function releasedStartRoom(strip: Element, row: Element): number {
  const headerRoom = strip.querySelector('[data-collapsed-header-room]')
  return headerRoom
    ? headerRoom.getBoundingClientRect().width + readPx(row, '--tab-strip-inset')
    : 0
}

/** How far the list is open when the card's corner turns square; null when no selected tab comes to stand on it. */
function findCornerSquareAt(card: Element): number | null {
  for (const strip of card.querySelectorAll(STRIPS)) {
    const row = strip.querySelector('[data-tab-strip-row]')
    if (row && isFirstTabSelected(row) && isShown(strip)) {
      const tabRoom = releasedStartRoom(strip, row)
      if (tabRoom > 0) {
        return cornerSquareAt(tabRoom, readPx(row, '--tab-surface-shoulder'))
      }
    }
  }
  return null
}

/** A strip's tabs keep to its start and its buttons to its end. */
function moveStrip(parts: FoldPart[], strip: Element, frame: FoldFrame): void {
  const group = strip.getBoundingClientRect()
  const row = strip.querySelector('[data-tab-strip-row]')
  if (!row) {
    return
  }
  const startRoom = releasedStartRoom(strip, row)
  if (row.hasAttribute('data-contact-chat-tab-strip')) {
    movePart(parts, row, 'start', group, frame, { startRoom })
    return
  }
  const [tabs, ...buttons] = row.children
  if (tabs) {
    movePart(parts, tabs, 'start', group, frame, { startRoom })
  }
  for (const button of buttons) {
    movePart(parts, button, 'end', group, frame)
  }
}

function movePage(parts: FoldPart[], card: Element, frame: FoldFrame, corner: CardCorner): void {
  const column = card.querySelector('[data-app-page-column]')
  const whole = { left: frame.left, right: frame.left + frame.width }
  const cardTop = card.querySelector('[data-shell-card-cap]')?.getBoundingClientRect().top ?? 0
  const cornerFor = (box: DOMRect): CardCorner | undefined =>
    box.left === frame.left && Math.abs(box.top - cardTop) < 2 ? corner : undefined
  for (const strip of card.querySelectorAll(STRIPS)) {
    moveStrip(parts, strip, frame)
  }
  for (const page of column?.children ?? []) {
    if (!page.hasAttribute('data-terminal-workbench-container') && isShown(page)) {
      movePart(parts, page, 'center', whole, frame)
    }
  }
  for (const body of card.querySelectorAll('[data-tab-group-body-id]')) {
    if (!isShown(body)) {
      continue
    }
    const group = body.getBoundingClientRect()
    // The body itself stays: panes are anchored to it and would follow, moving twice.
    for (const content of body.children) {
      // A file reads from the left like a terminal; a new tab is centered.
      const align = content.hasAttribute('data-shown-editor') ? 'start' : 'center'
      movePart(parts, content, align, group, frame, { cardCorner: cornerFor(group) })
    }
    for (const notice of body.parentElement?.children ?? []) {
      if (notice !== body && !notice.hasAttribute('data-tab-group-strip-id')) {
        movePart(parts, notice, 'center', group, frame)
      }
    }
  }
  // Panes are drawn over their group's body, not in it. Terminals and pages read from the left; a chat is centered.
  for (const pane of card.querySelectorAll('[data-retained-pane-host]')) {
    if (isShown(pane)) {
      const isChat = pane.matches(CHAT_PANE)
      const group = pane.getBoundingClientRect()
      // A pane of its own moves inside its host, which is anchored to the group and is laid out again whenever it moves
      // itself. Beside another group the host has to move, because it would cut the pane.
      for (const moved of group.width === frame.width ? pane.children : [pane]) {
        movePart(parts, moved, isChat ? 'center' : 'start', group, frame, {
          cardCorner: cornerFor(group)
        })
      }
    }
  }
  for (const divider of card.querySelectorAll('.tab-group-split-resize-handle')) {
    if (isShown(divider)) {
      const { left, right } = divider.getBoundingClientRect()
      const middle = (left + right) / 2
      movePart(parts, divider, 'center', { left: middle, right: middle }, frame)
    }
  }
}

/** Beside another group, a group is drawn past its own box while the list opens; returns what puts its clip back. */
function uncutSplitGroups(card: Element, frame: FoldFrame): () => void {
  const uncut = new Set<HTMLElement>()
  for (const group of card.querySelectorAll<HTMLElement>('[data-split-group]')) {
    if (!isShown(group) || group.getBoundingClientRect().width === frame.width) {
      continue
    }
    let box: HTMLElement | null = group
    while (box && !box.classList.contains('tab-group-canvas')) {
      uncut.add(box)
      box = box.parentElement
    }
  }
  for (const box of uncut) {
    box.style.overflow = 'visible'
  }
  return () => {
    for (const box of uncut) {
      box.style.overflow = ''
    }
  }
}

function foldParts(
  shell: Element,
  listWidth: number
): { parts: FoldPart[]; squareAt: number | null; restore: () => void } | null {
  const card = shell.querySelector('[data-workspace-shell-content]')
  const cap = card?.querySelector<HTMLElement>(':scope > [data-shell-card-cap]')
  const page = card?.querySelector('[data-app-page-column]')
  const list = shell.querySelector('[data-left-column-list]')
  if (!card || !cap || !page || !list) {
    return null
  }
  cap.style.display = 'block'
  cap.style.width = `${capWidth(listWidth)}px`
  const { left, width } = card.getBoundingClientRect()
  if (width <= listWidth) {
    cap.style.display = ''
    return null
  }
  const frame: FoldFrame = { left, width, listWidth }
  const radius = Number.parseFloat(getComputedStyle(cap).borderBottomLeftRadius) || 0
  // A page below its own top bar is the whole card; a workspace's strips stand above the card's top corners.
  const cornersAtTop =
    page.closest('[data-shell-page-frame]')?.getAttribute('data-shell-page-frame') === 'card'
  const squareAt = findCornerSquareAt(card)
  const corner: CardCorner = squareAt === null ? () => radius : squaringCorner(radius, squareAt)
  const parts: FoldPart[] = [
    { element: list, at: (open) => listKeyframe(frame, open) },
    {
      element: page,
      at: (open) =>
        pageKeyframe(frame, { top: cornersAtTop ? corner(open) : 0, bottom: radius }, open)
    },
    { element: cap, at: (open) => capKeyframe(frame, corner, open) },
    { element: card, pseudoElement: '::before', at: () => restOfCardKeyframe(frame) }
  ]
  movePage(parts, card, frame, corner)
  const topBar = card.querySelector(':scope > .titlebar')
  if (topBar) {
    parts.push({ element: topBar, at: (open) => topBarKeyframe(frame, open) })
  }
  const recut = uncutSplitGroups(card, frame)
  return {
    parts,
    squareAt,
    restore: () => {
      recut()
      cap.style.display = ''
    }
  }
}

/**
 * Starts the motion over the page laid out beside a folded list, or returns null when there is no list to move.
 * Every part is measured once, here, before anything is animated.
 */
export function playSidebarFold(
  shell: Element,
  open: boolean,
  onDone: () => void
): SidebarFold | null {
  const listWidth =
    shell.querySelector('[data-sidebar-content-shell]')?.getBoundingClientRect().width ?? 0
  const moving = listWidth > 0 ? foldParts(shell, listWidth) : null
  if (!moving) {
    return null
  }
  let animations: Animation[] = []
  let from = open ? 0 : 1
  let to = from

  const run = (target: number): void => {
    const progress = animations[0]?.effect?.getComputedTiming().progress ?? 1
    from = from + (to - from) * progress
    to = target
    const stops = foldStops(from, to, moving.squareAt)
    const replaced = animations
    animations = moving.parts.map(({ element, pseudoElement, at }) =>
      element.animate(
        // Chromium shows a composited clip-path a frame later than a composited transform, which tears the moving edge
        // open. One changing property the compositor cannot animate keeps every part on the main thread, so they all
        // land in the same frame. A scroll margin draws nothing and moves no layout.
        stops.map(({ open, offset }) => ({ ...at(open), scrollMarginLeft: `${open}px`, offset })),
        {
          duration: FOLD_MS * Math.abs(to - from),
          easing: FOLD_EASING,
          fill: 'both',
          pseudoElement
        }
      )
    )
    for (const animation of replaced) {
      animation.onfinish = null
      animation.cancel()
    }
    animations[0].onfinish = onDone
  }
  run(open ? 1 : 0)

  return {
    turn: (next) => run(next ? 1 : 0),
    stop: () => {
      for (const animation of animations) {
        animation.cancel()
      }
      animations = []
      moving.restore()
    }
  }
}
