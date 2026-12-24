// Plays one card's exit. Call it in the click handler before the list drops the card: the card is
// pictured, its neighbours' positions noted and the first frame drawn right away, so committing the
// removal in the same task never blocks on the animation and the next card can go at once.
import type {
  CardExitAction,
  CardExitEffect,
  CardExitShape
} from '../../../../shared/settings/card-exit-motion'
import { snapshotCard } from './card-snapshot'
import {
  exitSeed,
  FadeFx,
  SlideFx,
  type ExitBounds,
  type ExitFx,
  type ExitFxInit,
  type ExitNeighbor,
  type ExitRect
} from './exit-fx-base'
import { BlocksFx } from './exit-fx-blocks'
import { BurnFx } from './exit-fx-burn'
import { PeelFx } from './exit-fx-peel'
import { PlumeFx } from './exit-fx-plume'
import { clamp } from './exit-math'
import { EXIT_ITEM_ATTR, EXIT_LIST_ATTR, EXIT_SCOPE_ATTR, type TrackedCard } from './exit-reflow'
import { exitStage, type ActiveExit } from './exit-stage'
import { EVERYDAY_TEMPO, REDUCED_TEMPO, reflowDelay, type ExitTempo } from './exit-tempo'

/** Marks the element whose rect bounds an exit's drawing (the board); else the card's scroller. */
export const EXIT_CLIP_ATTR = 'data-exit-motion-clip'

export type CardExitRequest = {
  element: HTMLElement
  action: CardExitAction
  effect: CardExitEffect
  /** Where the pointer was (client px); keyboard and menu exits start from the card's corner. */
  point?: { x: number; y: number } | null
  /** Seeds the effect: one card always burns the same way. */
  key: string
  /** A wide row fades without shrinking; absent means a card. */
  shape?: CardExitShape
}

/** How long a hidden card waits for its list to drop it before it shows again (the write failed). */
const RESTORE_AFTER_MS = 4000
const SIDE_REACH_PX = 120

const leaving = new WeakSet<HTMLElement>()
let counter = 0

function rectOf(r: DOMRect): ExitRect {
  return { x: r.left, y: r.top, w: r.width, h: r.height }
}

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (/(auto|scroll|overlay)/.test(style.overflowY)) {
      return node
    }
  }
  return null
}

function visibleBounds(el: Element | null): ExitBounds {
  const r = el?.getBoundingClientRect()
  return {
    left: Math.max(0, r?.left ?? 0),
    top: Math.max(0, r?.top ?? 0),
    right: Math.min(window.innerWidth, r?.right ?? window.innerWidth),
    bottom: Math.min(window.innerHeight, r?.bottom ?? window.innerHeight)
  }
}

function listOf(el: HTMLElement, scope: HTMLElement): HTMLElement {
  const list = el.parentElement?.closest<HTMLElement>(`[${EXIT_LIST_ATTR}]`)
  return list && scope.contains(list) ? list : scope
}

/** The card above and below in its own list, and the nearest card in the lists on either side. */
function findNeighbors(
  el: HTMLElement,
  rect: DOMRect,
  scope: HTMLElement,
  cards: readonly TrackedCard[]
) {
  const own = listOf(el, scope)
  const candidates = cards.filter(
    (card) =>
      card.el !== el &&
      card.el.getAttribute(EXIT_ITEM_ATTR) === 'card' &&
      !card.el.contains(el) &&
      !el.contains(card.el)
  )
  let above: TrackedCard | null = null
  let below: TrackedCard | null = null
  const sides = new Map<HTMLElement, { card: TrackedCard; gap: number; list: DOMRect }>()
  const cy = rect.top + rect.height / 2
  for (const card of candidates) {
    const r = card.rect
    const list = listOf(card.el, scope)
    if (list === own) {
      const overlaps = r.left < rect.right && r.right > rect.left
      if (overlaps && r.bottom <= rect.top + 2 && (!above || r.bottom > above.rect.bottom)) {
        above = card
      }
      if (overlaps && r.top >= rect.bottom - 2 && (!below || r.top < below.rect.top)) {
        below = card
      }
      continue
    }
    const gap = Math.abs(r.top + r.height / 2 - cy)
    const best = sides.get(list)
    if (gap < SIDE_REACH_PX && (!best || gap < best.gap)) {
      sides.set(list, { card, gap, list: list.getBoundingClientRect() })
    }
  }
  const left = [...sides.values()]
    .filter((s) => s.list.right <= rect.left + 1)
    .sort((a, b) => b.list.right - a.list.right)[0]
  const right = [...sides.values()]
    .filter((s) => s.list.left >= rect.right - 1)
    .sort((a, b) => a.list.left - b.list.left)[0]
  const out: { card: TrackedCard; role: ExitNeighbor['role'] }[] = []
  if (above) {
    out.push({ card: above, role: 'above' })
  }
  if (below) {
    out.push({ card: below, role: 'below' })
  }
  for (const side of [left, right]) {
    if (side) {
      out.push({ card: side.card, role: 'side' })
    }
  }
  return out
}

function neighborView(card: TrackedCard, role: ExitNeighbor['role'], owner: object): ExitNeighbor {
  const radius = Number.parseFloat(getComputedStyle(card.el).borderTopLeftRadius) || 0
  return {
    role,
    get rect() {
      return rectOf(card.rect)
    },
    radius,
    kick: (vx, vy) => {
      card.nudge.x.velocity += vx
      card.nudge.y.velocity += vy
    },
    tug: (x, y) => {
      if (x === 0 && y === 0) {
        card.tugs.delete(owner)
      } else {
        card.tugs.set(owner, { x, y })
      }
    }
  }
}

function createFx(
  effect: CardExitEffect,
  shape: CardExitShape,
  init: ExitFxInit,
  tempo: ExitTempo
): ExitFx {
  switch (effect) {
    case 'burn':
      return new BurnFx(init, tempo.burn)
    case 'plume':
      return new PlumeFx(init, tempo.plume)
    case 'blocks':
      return new BlocksFx(init, tempo.blocks)
    case 'peel':
      return new PeelFx(init, tempo.peel)
    case 'slide':
      return new SlideFx(init, tempo.slide)
    case 'fade':
      return new FadeFx(init, tempo.fade.total, shape === 'wide-row' ? 0 : 0.02)
  }
}

/**
 * Plays the exit, or does nothing when the card cannot be pictured: a close never waits on, or
 * fails because of, its animation.
 */
export function playCardExit(request: CardExitRequest): void {
  const el = request.element
  if (leaving.has(el) || !el.isConnected) {
    return
  }
  try {
    startExit(request)
  } catch (error) {
    leaving.delete(el)
    el.style.visibility = ''
    el.style.pointerEvents = ''
    exitStage().settleIfIdle()
    console.warn('Card exit motion skipped', error)
  }
}

function startExit(request: CardExitRequest): void {
  const started = performance.now()
  const { element: el, effect } = request
  const rect = el.getBoundingClientRect()
  if (rect.width < 2 || rect.height < 2) {
    return
  }
  leaving.add(el)
  const stage = exitStage()
  // A fade or a slide leaves its neighbours alone until they close the gap: no tug, rim or haze.
  const calm = effect === 'fade' || effect === 'slide'
  const tempo = calm ? REDUCED_TEMPO : EVERYDAY_TEMPO
  const scope = el.closest<HTMLElement>(`[${EXIT_SCOPE_ATTR}]`) ?? el.parentElement ?? document.body
  stage.field.track(scope)
  const scale = window.devicePixelRatio || 1
  const snapshot = snapshotCard(el, scale)
  const point = request.point
  const origin = point
    ? { x: clamp(point.x - rect.left, 0, rect.width), y: clamp(point.y - rect.top, 0, rect.height) }
    : { x: rect.width - 18, y: Math.min(17, rect.height / 2) }
  const clipEl = el.closest(`[${EXIT_CLIP_ATTR}]`) ?? scrollerOf(el)
  const clip = visibleBounds(clipEl)
  const floorEl = scrollerOf(el)
  const floor = Math.min(clip.bottom, visibleBounds(floorEl).bottom) - 4
  const owner = {}
  const found = calm ? [] : findNeighbors(el, rect, scope, stage.field.cardsIn(scope))
  const neighbors = found.map(({ card, role }) => ({ card, view: neighborView(card, role, owner) }))
  const fx = createFx(
    effect,
    request.shape ?? 'card',
    {
      snapshot,
      rect: rectOf(rect),
      origin,
      action: request.action,
      dark: document.documentElement.classList.contains('dark'),
      seed: exitSeed(request.key, counter++),
      neighbors: neighbors.map((n) => n.view),
      bounds: { ...clip, bottom: floor }
    },
    tempo
  )
  const exit: ActiveExit = { fx, clip, neighbors, tugKey: owner }
  el.style.visibility = 'hidden'
  el.style.pointerEvents = 'none'
  stage.field.holdShiftsUntil(started + reflowDelay(effect, tempo))
  stage.add(exit, tempo, started)
  window.setTimeout(
    () => {
      leaving.delete(el)
      if (el.isConnected) {
        el.style.visibility = ''
        el.style.pointerEvents = ''
      }
    },
    Math.max(RESTORE_AFTER_MS, fx.total + 200)
  )
}
