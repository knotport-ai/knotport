// Continuous FLIP for the cards around an exit. Layout changes at once (the list drops the card in
// the click's own task); each frame while an exit runs, every tracked card's layout position is read,
// any jump becomes an offset that holds until its exit's reflow time and then springs to zero. Offsets
// from consecutive exits add up, so a card already moving keeps its velocity. Nudges (Peel's tug,
// Blocks' push) ride on the same transform. Positions are read against their scrollers' content, so
// scrolling while a gap closes is never mistaken for a layout shift.
import { colorAlpha, springCoefficients, stepSpring, type SpringConfig } from './exit-math'

export const EXIT_ITEM_ATTR = 'data-exit-motion-item'
export const EXIT_LIST_ATTR = 'data-exit-motion-list'
export const EXIT_SCOPE_ATTR = 'data-exit-motion-scope'

type Axis = { value: number; velocity: number }
type Offset = { x: Axis; y: Axis; holdUntil: number }

export type TrackedCard = {
  el: HTMLElement
  /** Ancestors whose scroll positions move it without a layout change. */
  scrollers: HTMLElement[]
  layout: { x: number; y: number } | null
  /** The visual rect this frame (CSS px, viewport), transforms included. */
  rect: DOMRect
  offsets: Offset[]
  nudge: { x: Axis; y: Axis }
  /** Tug targets by the effect asking for them. */
  tugs: Map<object, { x: number; y: number }>
  appliedX: number
  appliedY: number
  /** Its own fill hides what is behind it, so backlight is cut out where it shows. */
  opaque: boolean
  /** Heat haze this frame, applied by the neighbour visuals. */
  shimmer: number
  shimmerTop: boolean
}

const NO_SCROLLERS: HTMLElement[] = []

/** The scrollers above `node`, inclusive; cards in one column share the walk through the cache. */
function scrollersFrom(
  node: HTMLElement | null,
  cache: Map<HTMLElement, HTMLElement[]>
): HTMLElement[] {
  if (!node || node === document.body) {
    return NO_SCROLLERS
  }
  const known = cache.get(node)
  if (known) {
    return known
  }
  const above = scrollersFrom(node.parentElement, cache)
  const style = getComputedStyle(node)
  const own = /(auto|scroll|overlay)/.test(style.overflowX + style.overflowY)
  const list = own ? [node, ...above] : above
  cache.set(node, list)
  return list
}

function collectFlowing(el: Element, out: HTMLElement[]): void {
  if (!(el instanceof HTMLElement)) {
    return
  }
  const style = getComputedStyle(el)
  if (style.display === 'contents') {
    for (const child of el.children) {
      collectFlowing(child, out)
    }
    return
  }
  if (style.display !== 'none' && !/^(fixed|absolute|sticky)$/.test(style.position)) {
    out.push(el)
  }
}

/**
 * What comes after a scope inside its scroller, such as the sections under a list. It moves when the
 * scope shrinks, so it closes the gap together with the scope's cards instead of jumping ahead.
 */
function followersOf(scope: HTMLElement, cache: Map<HTMLElement, HTMLElement[]>): HTMLElement[] {
  const [scroller] = scrollersFrom(scope, cache)
  if (!scroller || scroller === scope) {
    return []
  }
  const out: HTMLElement[] = []
  for (let node: Element | null = scope; node && node !== scroller; node = node.parentElement) {
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
      collectFlowing(next, out)
    }
  }
  return out
}

function opaqueFill(el: HTMLElement): boolean {
  return colorAlpha(getComputedStyle(el).backgroundColor) > 0.5
}

function settled(axis: Axis): boolean {
  return Math.abs(axis.value) < 0.05 && Math.abs(axis.velocity) < 0.5
}

/** Every reflowing element: cards and the blocks (group sections) that carry them. */
export class ReflowField {
  private readonly tracked = new Map<HTMLElement, TrackedCard>()
  /** Each tracked scope with the blocks that follow it. */
  private readonly scopes = new Map<HTMLElement, HTMLElement[]>()
  private readonly scrollerCache = new Map<HTMLElement, HTMLElement[]>()
  /** Layout shifts seen in the next frames belong to the exit that just committed. */
  private pendingHold: { until: number; frames: number } | null = null

  track(scope: HTMLElement): void {
    if (!this.scopes.has(scope)) {
      this.scopes.set(scope, followersOf(scope, this.scrollerCache))
    }
    this.enter(scope)
  }

  private enter(scope: HTMLElement): void {
    for (const el of scope.querySelectorAll<HTMLElement>(`[${EXIT_ITEM_ATTR}]`)) {
      this.entry(el)
    }
    for (const el of this.scopes.get(scope) ?? []) {
      if (el.isConnected) {
        this.entry(el)
      }
    }
  }

  /** The exit that is about to commit: shifts its commit causes wait until `until` to close. */
  holdShiftsUntil(until: number): void {
    this.pendingHold = { until: Math.max(until, this.pendingHold?.until ?? 0), frames: 2 }
  }

  get(el: HTMLElement): TrackedCard | undefined {
    return this.tracked.get(el)
  }

  cardsIn(scope: HTMLElement): TrackedCard[] {
    const out: TrackedCard[] = []
    for (const card of this.tracked.values()) {
      if (card.el.isConnected && scope.contains(card.el)) {
        out.push(card)
      }
    }
    return out
  }

  private entry(el: HTMLElement): TrackedCard {
    let card = this.tracked.get(el)
    if (!card) {
      card = {
        el,
        scrollers: scrollersFrom(el.parentElement, this.scrollerCache),
        layout: null,
        rect: el.getBoundingClientRect(),
        offsets: [],
        nudge: { x: { value: 0, velocity: 0 }, y: { value: 0, velocity: 0 } },
        tugs: new Map(),
        appliedX: 0,
        appliedY: 0,
        opaque: opaqueFill(el),
        shimmer: 0,
        shimmerTop: false
      }
      card.layout = this.layoutOf(card)
      this.tracked.set(el, card)
    }
    return card
  }

  /** The transform its tracked ancestors apply to it, as last written. */
  private inherited(card: TrackedCard): { x: number; y: number } {
    let x = 0
    let y = 0
    for (let node = card.el.parentElement; node; node = node.parentElement) {
      const parent = this.tracked.get(node)
      if (parent) {
        x += parent.appliedX
        y += parent.appliedY
      }
    }
    return { x, y }
  }

  private layoutOf(card: TrackedCard): { x: number; y: number } {
    const rect = card.el.getBoundingClientRect()
    card.rect = rect
    const up = this.inherited(card)
    let x = rect.left - card.appliedX - up.x
    let y = rect.top - card.appliedY - up.y
    for (const scroller of card.scrollers) {
      x += scroller.scrollLeft
      y += scroller.scrollTop
    }
    return { x, y }
  }

  /** Read phase: new cards join, shifted cards get an offset back to where they showed. */
  measure(now: number): void {
    for (const scope of this.scopes.keys()) {
      if (!scope.isConnected) {
        this.scopes.delete(scope)
        continue
      }
      this.enter(scope)
    }
    const shifts = new Map<TrackedCard, { x: number; y: number }>()
    for (const card of this.tracked.values()) {
      if (!card.el.isConnected) {
        this.tracked.delete(card.el)
        continue
      }
      const before = card.layout
      const after = this.layoutOf(card)
      card.layout = after
      if (before) {
        shifts.set(card, { x: before.x - after.x, y: before.y - after.y })
      }
    }
    const holdUntil = this.pendingHold ? this.pendingHold.until : now
    for (const [card, shift] of shifts) {
      // Offsets are relative: a row inside a moving group only makes up its own move.
      let parentShift = { x: 0, y: 0 }
      for (let node = card.el.parentElement; node; node = node.parentElement) {
        const parent = this.tracked.get(node)
        const found = parent ? shifts.get(parent) : undefined
        if (found) {
          parentShift = found
          break
        }
      }
      const dx = shift.x - parentShift.x
      const dy = shift.y - parentShift.y
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        card.offsets.push({
          x: { value: dx, velocity: 0 },
          y: { value: dy, velocity: 0 },
          holdUntil
        })
      }
    }
    if (this.pendingHold && --this.pendingHold.frames <= 0) {
      this.pendingHold = null
    }
  }

  /** Simulate and write: one translate per moved card, removed again as soon as it rests. */
  step(now: number, dt: number, spring: SpringConfig, nudge: SpringConfig): void {
    const sp = springCoefficients(spring)
    const np = springCoefficients(nudge)
    for (const card of this.tracked.values()) {
      for (const offset of card.offsets) {
        if (now >= offset.holdUntil) {
          stepSpring(offset.x, 0, sp, dt)
          stepSpring(offset.y, 0, sp, dt)
        }
      }
      card.offsets = card.offsets.filter(
        (offset) => now < offset.holdUntil || !settled(offset.x) || !settled(offset.y)
      )
      let tx = 0
      let ty = 0
      for (const tug of card.tugs.values()) {
        tx += tug.x
        ty += tug.y
      }
      stepSpring(card.nudge.x, tx, np, dt)
      stepSpring(card.nudge.y, ty, np, dt)
      let x = card.nudge.x.value
      let y = card.nudge.y.value
      for (const offset of card.offsets) {
        x += offset.x.value
        y += offset.y.value
      }
      if (Math.abs(x) < 0.05 && Math.abs(y) < 0.05) {
        x = 0
        y = 0
      }
      if (x !== card.appliedX || y !== card.appliedY) {
        card.el.style.transform = x || y ? `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)` : ''
        // Keep the visual rect current for this frame's rims without another layout read.
        card.rect = new DOMRect(
          card.rect.x + x - card.appliedX,
          card.rect.y + y - card.appliedY,
          card.rect.width,
          card.rect.height
        )
        card.appliedX = x
        card.appliedY = y
      }
    }
  }

  /** Nothing is moving or waiting to move. */
  resting(): boolean {
    for (const card of this.tracked.values()) {
      if (card.offsets.length || card.tugs.size) {
        return false
      }
      if (!settled(card.nudge.x) || !settled(card.nudge.y) || card.appliedX || card.appliedY) {
        return false
      }
    }
    return true
  }

  /** Idle: every transform this field wrote is removed and nothing is kept. */
  clear(): void {
    for (const card of this.tracked.values()) {
      if (card.appliedX || card.appliedY) {
        card.el.style.transform = ''
      }
    }
    this.tracked.clear()
    this.scopes.clear()
    this.scrollerCache.clear()
    this.pendingHold = null
  }
}
