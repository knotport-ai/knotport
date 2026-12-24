// Moves the switcher's capsule, the stretching search field and the page carousel. React renders at rest; this
// writes only styles while something moves. The carousel itself slides on compositor transitions, so opening a page
// that renders a long list never stutters it.
import {
  clamp,
  EASE,
  FrameLoop,
  moveEdges,
  REDUCED_MS,
  rubberScale,
  Tween,
  type Edges
} from './sidebar-motion'
import {
  capsuleEdges,
  draggedCapsule,
  draggedReveal,
  landingPage,
  rubberBand,
  SEARCH_BUTTON_SIZE,
  tabWidths,
  toolbarGeometry,
  type ToolbarGeometry
} from './sidebar-toolbar-geometry'

const GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const GLIDE_MS = 520
const CAPSULE_TIMING = { leadMs: 280, trailMs: 500, trailDelayMs: 80, trail: EASE.trail }
const UNFOLD_MS = 360
const FOLD_MS = 260
const OPEN_MS = 460
const CLOSE_MS = 400
/** A page this far off centre is this much dimmer. */
const PAGE_DIM = 0.35
/** Let go this far into the next page and it takes over. */
export const RELEASE_THRESHOLD = 0.18

type Parts = {
  track: HTMLElement
  capsule: HTMLElement
  ink: HTMLElement
  /** Both copies of each tab: the muted row and the ink the capsule reveals. */
  tabs: { muted: HTMLElement[]; ink: HTMLElement[] }
  labels: { muted: HTMLElement[]; ink: HTMLElement[] }
  dots: HTMLElement[]
  search: HTMLElement
  searchFill: HTMLElement
  searchField: HTMLElement
  carousel: HTMLElement
  pages: HTMLElement[]
}

function collect(bar: HTMLElement, host: HTMLElement): Parts {
  const one = (root: HTMLElement, name: string): HTMLElement =>
    root.querySelector<HTMLElement>(`[data-part="${name}"]`)!
  const all = (root: HTMLElement, name: string): HTMLElement[] => [
    ...root.querySelectorAll<HTMLElement>(`[data-part="${name}"]`)
  ]
  const muted = one(bar, 'tabs')
  const ink = one(bar, 'ink')
  return {
    track: one(bar, 'track'),
    capsule: one(bar, 'capsule'),
    ink,
    tabs: { muted: all(muted, 'tab'), ink: all(ink, 'tab') },
    labels: { muted: all(muted, 'label'), ink: all(ink, 'label') },
    dots: all(muted, 'dot'),
    search: one(bar, 'search'),
    searchFill: one(bar, 'search-fill'),
    searchField: one(bar, 'search-field'),
    carousel: one(host, 'carousel'),
    pages: all(host, 'page')
  }
}

export class SidebarPagesController {
  private readonly parts: Parts
  private readonly loop: FrameLoop
  private readonly capsule: Edges
  private readonly reveal: Tween[]
  private readonly searchWidth = new Tween(SEARCH_BUTTON_SIZE)
  private readonly switcher = new Tween(1)
  private readonly searchFill = new Tween(0)
  private geometry: ToolbarGeometry
  private rowWidth = 0
  private labelWidths: number[] = [0, 0, 0]
  private page: number
  private drag: { from: number; position: number } | null = null
  private rubber: { kind: 'open' | 'close'; at: number } | null = null
  private searchOpen = false
  private nextDelay = 0
  private settleTimer: number | undefined

  constructor(
    private readonly bar: HTMLElement,
    private readonly host: HTMLElement,
    page: number,
    private readonly reducedMotion: () => boolean
  ) {
    this.parts = collect(bar, host)
    this.page = page
    this.geometry = toolbarGeometry(0)
    this.capsule = { left: new Tween(0), right: new Tween(0) }
    this.reveal = [0, 1, 2].map((index) => new Tween(index === page ? 1 : 0))
    this.loop = new FrameLoop(
      (now) => this.paint(now),
      (now) => this.busy(now)
    )
    this.settlePages()
    this.resize()
  }

  dispose(): void {
    this.loop.stop()
    window.clearTimeout(this.settleTimer)
  }

  /** Reads the row's and the labels' sizes again: the sidebar was resized, or the language or font changed. */
  resize(): void {
    this.rowWidth = this.bar.clientWidth
    this.labelWidths = this.parts.labels.muted.map((label) =>
      label.firstElementChild instanceof HTMLElement ? label.firstElementChild.offsetWidth : 0
    )
    this.geometry = toolbarGeometry(this.parts.track.clientWidth)
    const { left, right } = capsuleEdges(this.geometry, this.page)
    this.capsule.left.set(left)
    this.capsule.right.set(right)
    if (this.searchOpen) {
      this.searchWidth.set(this.rowWidth)
    }
    this.paint(performance.now())
  }

  /** Holds the next page change back, for the search field to get out of the way first. */
  delayNextPage(ms: number): void {
    this.nextDelay = ms
  }

  goTo(page: number): void {
    const delay = this.reducedMotion() ? 0 : this.nextDelay
    this.nextDelay = 0
    if (page === this.page && !this.drag) {
      return
    }
    const now = performance.now()
    const reduced = this.reducedMotion()
    const revealed = this.revealAt(now)
    this.drag = null
    this.page = page
    const target = capsuleEdges(this.geometry, page)
    moveEdges(this.capsule, target, now, CAPSULE_TIMING, reduced, delay)
    this.reveal.forEach((tween, index) => {
      tween.set(revealed[index]!)
      const to = index === page ? 1 : 0
      if (reduced) {
        tween.go(to, now, REDUCED_MS, EASE.out)
      } else if (to === 1) {
        tween.go(to, now, UNFOLD_MS, EASE.glide, delay + 20)
      } else {
        tween.go(to, now, FOLD_MS, EASE.out, delay)
      }
    })
    this.slidePages(page, reduced ? REDUCED_MS : GLIDE_MS, delay)
    this.loop.kick()
  }

  // ----- swipes and capsule drags -----

  /** Moves by `delta` pages from where the pages stand now. Returns how far this drag has gone, in pages. */
  dragBy(delta: number): number {
    if (!this.drag) {
      const position = this.carouselPosition()
      this.drag = { from: this.page, position }
      window.clearTimeout(this.settleTimer)
      this.parts.pages.forEach((page) => {
        page.style.visibility = 'visible'
      })
    }
    this.drag.position += delta
    const shown = rubberBand(this.drag.position)
    const { left, right } = draggedCapsule(this.geometry, shown, shown - this.drag.from)
    this.capsule.left.set(left)
    this.capsule.right.set(right)
    this.placePages(shown, null, 0)
    this.loop.kick()
    return shown - this.drag.from
  }

  isDragging(): boolean {
    return this.drag !== null
  }

  /** The page the drag would land on if let go now. */
  dragLanding(threshold = RELEASE_THRESHOLD): number {
    return this.drag
      ? landingPage(this.drag.from, rubberBand(this.drag.position), threshold)
      : this.page
  }

  // ----- search -----

  openSearch(): void {
    if (this.searchOpen) {
      return
    }
    this.searchOpen = true
    const now = performance.now()
    const reduced = this.reducedMotion()
    this.rubber = reduced ? null : { kind: 'open', at: now }
    this.searchWidth.go(
      this.rowWidth,
      now,
      reduced ? REDUCED_MS : OPEN_MS,
      reduced ? EASE.out : EASE.searchOpen
    )
    this.switcher.go(0, now, reduced ? REDUCED_MS : 180, EASE.out)
    this.searchFill.go(1, now, REDUCED_MS, EASE.out)
    this.loop.kick()
  }

  closeSearch(): void {
    if (!this.searchOpen) {
      return
    }
    this.searchOpen = false
    const now = performance.now()
    const reduced = this.reducedMotion()
    this.rubber = reduced ? null : { kind: 'close', at: now }
    this.searchWidth.go(
      SEARCH_BUTTON_SIZE,
      now,
      reduced ? REDUCED_MS : CLOSE_MS,
      reduced ? EASE.out : EASE.searchClose
    )
    this.switcher.go(1, now, reduced ? REDUCED_MS : 260, EASE.out, reduced ? 0 : 90)
    this.searchFill.go(0, now, reduced ? REDUCED_MS : 220, EASE.out, reduced ? 0 : 120)
    this.loop.kick()
  }

  // ----- the carousel -----

  private carouselPosition(): number {
    const width = this.host.clientWidth
    const transform = getComputedStyle(this.parts.carousel).transform
    if (!width || !transform || transform === 'none') {
      return this.page
    }
    return -new DOMMatrixReadOnly(transform).m41 / width
  }

  private placePages(position: number, transition: string | null, delay: number): void {
    const { carousel, pages } = this.parts
    const timing = transition ? `${transition} ${delay}ms` : ''
    carousel.style.transition = timing && `transform ${timing}`
    // Flat at rest: a 3D transform keeps the three pages in a layer, and the whole card beside it in more over that one.
    carousel.style.transform = `translateX(${(-position * 100) / pages.length}%)`
    pages.forEach((page, index) => {
      page.style.transition = timing && `opacity ${timing}`
      page.style.opacity = String(1 - Math.min(PAGE_DIM, Math.abs(position - index) * PAGE_DIM))
    })
  }

  private slidePages(page: number, duration: number, delay: number): void {
    window.clearTimeout(this.settleTimer)
    this.parts.pages.forEach((each) => {
      each.style.visibility = 'visible'
    })
    this.parts.carousel.style.willChange = 'transform'
    this.placePages(page, `${duration}ms ${GLIDE}`, delay)
    this.settleTimer = window.setTimeout(() => this.settlePages(), duration + delay + 40)
  }

  /** Pages out of sight stop painting and animating, and keep their size and scroll. */
  private settlePages(): void {
    this.placePages(this.page, null, 0)
    this.parts.carousel.style.willChange = ''
    this.parts.pages.forEach((page, index) => {
      page.style.visibility = index === this.page ? '' : 'hidden'
    })
  }

  // ----- the frame -----

  private revealAt(now: number): number[] {
    return this.drag
      ? draggedReveal(rubberBand(this.drag.position))
      : this.reveal.map((tween) => clamp(tween.at(now), 0, 1))
  }

  private busy(now: number): boolean {
    return (
      this.capsule.left.busy(now) ||
      this.capsule.right.busy(now) ||
      this.reveal.some((tween) => tween.busy(now)) ||
      this.searchWidth.busy(now) ||
      this.switcher.busy(now) ||
      this.searchFill.busy(now) ||
      (this.rubber !== null && now - this.rubber.at < 480)
    )
  }

  private paint(now: number): void {
    const { parts, geometry } = this
    const left = this.capsule.left.at(now)
    const right = this.capsule.right.at(now)
    // Stretched, the capsule thins a little; gathered, it swells.
    const thin = clamp(((right - left) / geometry.capsule - 1) * 3.2, -0.8, 2.6)
    parts.capsule.style.transform = `translateX(${left.toFixed(2)}px)`
    parts.capsule.style.width = `${(right - left).toFixed(2)}px`
    parts.capsule.style.top = `${(3 + thin).toFixed(2)}px`
    parts.capsule.style.bottom = `${(3 + thin).toFixed(2)}px`
    parts.ink.style.clipPath = `inset(0 ${(geometry.trackWidth - right).toFixed(2)}px 0 ${left.toFixed(2)}px round 14px)`

    const reveal = this.revealAt(now)
    const widths = tabWidths(geometry, reveal)
    reveal.forEach((open, index) => {
      const label = Math.min(this.labelWidths[index]!, geometry.label)
      for (const row of ['muted', 'ink'] as const) {
        parts.tabs[row][index]!.style.width = `${widths[index]!.toFixed(2)}px`
        const box = parts.labels[row][index]!
        box.style.width = `${(label * open).toFixed(2)}px`
        box.style.opacity = (open ** 1.4).toFixed(3)
        box.toggleAttribute('data-moving', open > 0.001 && open < 0.999)
      }
      // At rest only the ink copy shows inside the capsule, so its edges stay crisp.
      parts.tabs.muted[index]!.style.opacity = (1 - open).toFixed(3)
      const dot = clamp(1 - open * 1.8, 0, 1)
      parts.dots[index]!.style.opacity = dot.toFixed(3)
      parts.dots[index]!.style.transform = `scale(${(0.5 + dot / 2).toFixed(3)})`
    })

    const shown = this.switcher.at(now)
    parts.track.style.opacity = shown.toFixed(3)
    parts.track.style.transform =
      shown === 1 || this.reducedMotion() ? '' : `scale(${(0.94 + 0.06 * shown).toFixed(4)})`
    const width = this.searchWidth.at(now)
    const [scaleX, scaleY] = this.rubber
      ? rubberScale(this.rubber.kind, now - this.rubber.at)
      : [1, 1]
    parts.search.style.width = `${width.toFixed(2)}px`
    parts.search.style.transform =
      scaleX === 1 && scaleY === 1 ? '' : `scale(${scaleX.toFixed(4)}, ${scaleY.toFixed(4)})`
    parts.searchFill.style.opacity = this.searchFill.at(now).toFixed(3)
    const room = Math.max(1, this.rowWidth - SEARCH_BUTTON_SIZE)
    parts.searchField.style.opacity = clamp(
      ((width - SEARCH_BUTTON_SIZE) / room - 0.35) / 0.45,
      0,
      1
    ).toFixed(3)
  }
}
