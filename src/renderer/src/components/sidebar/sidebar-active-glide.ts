// Moves one shared highlight from the row that was selected to the row that is.
import { motionEasing, playFromFirstFrame, prefersReducedMotion } from '@/lib/motion/motion-tokens'

const GLIDE_MS = 260
const FADE_MS = 160
const MAX_GLIDE_ROWS = 10
/** React and the immediate workspace highlight can clear the old row a beat before the new one. */
const HANDOVER_MS = 120
const ROW = '[data-sidebar-interactive-row], [data-worktree-card-surface]'
const ACTIVE =
  "[data-sidebar-active-row='true'], [data-worktree-card-surface][data-worktree-card-active='primary']"
const SECTION = '[data-sidebar-page], [data-worktree-sidebar]'
const TARGET = 'data-sidebar-glide-target'

/** Where a row sits in its own list, unaffected by scrolling. */
function listOffset(row: HTMLElement, viewport: HTMLElement): number {
  let offset = row.getBoundingClientRect().top
  for (let node = row.parentElement; node && node !== viewport; node = node.parentElement) {
    offset += node.scrollTop
  }
  return offset + viewport.scrollTop
}

/** Rows scrolled out of their list have nowhere visible to leave from. */
function isInView(row: HTMLElement, section: Element | null): boolean {
  const bounds = section?.getBoundingClientRect()
  const rect = row.getBoundingClientRect()
  return !bounds || (rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1)
}

function rowsBetween(viewport: HTMLElement, a: HTMLElement, b: HTMLElement): number {
  const rows = [...viewport.querySelectorAll<HTMLElement>(ROW)]
  return Math.abs(rows.indexOf(a) - rows.indexOf(b))
}

/** A short trip within one list, between rows that have not moved since the reader last acted. */
export function shouldGlide({
  sameSection,
  rows,
  moved
}: {
  sameSection: boolean
  rows: number
  moved: boolean
}): boolean {
  return sameSection && rows <= MAX_GLIDE_ROWS && !moved
}

export function installSidebarActiveGlide(viewport: HTMLElement): () => void {
  let active = viewport.querySelector<HTMLElement>(ACTIVE)
  let clearedAt: number | null = null
  let running: { overlay: HTMLElement; end: () => void } | null = null
  /** Offsets as the reader last saw them, to tell a fold or a reorder from a plain selection. */
  const settled = new Map<HTMLElement, number>()

  const remember = (event?: Event): void => {
    settled.clear()
    const pressed = event?.target instanceof Element ? event.target.closest(ROW) : null
    for (const row of [active, pressed]) {
      if (row instanceof HTMLElement && row.isConnected) {
        settled.set(row, listOffset(row, viewport))
      }
    }
  }
  const rememberBeforeShortcut = (event: KeyboardEvent): void => {
    // Measuring costs a layout, so plain typing elsewhere in the window skips it.
    const inside = event.target instanceof Node && viewport.contains(event.target)
    if (inside || event.metaKey || event.ctrlKey || event.altKey) {
      remember()
    }
  }
  const hasMoved = (row: HTMLElement): boolean => {
    const before = settled.get(row)
    return before !== undefined && Math.abs(before - listOffset(row, viewport)) > 1
  }

  const move = (from: HTMLElement | null, to: HTMLElement): void => {
    const inFlight = running?.overlay.getBoundingClientRect() ?? null
    running?.end()
    // A favorite opens a chat whose row can be on a page out of sight.
    if (typeof to.animate !== 'function' || prefersReducedMotion() || to.closest('[inert]')) {
      return
    }
    const target = to.getBoundingClientRect()
    const style = getComputedStyle(to)
    const paint = `${style.backgroundColor} ${style.backgroundImage}`
    // A family card or a custom theme may paint its selection elsewhere; leave those alone.
    if (target.height === 0 || style.backgroundImage === 'none') {
      return
    }
    const section = to.closest(SECTION)
    const glides =
      from !== null &&
      from.isConnected &&
      isInView(from, section) &&
      shouldGlide({
        sameSection: from.closest(SECTION) === section,
        rows: rowsBetween(viewport, from, to),
        moved: hasMoved(from) || hasMoved(to)
      })

    const frame = viewport.getBoundingClientRect()
    const overlay = document.createElement('div')
    overlay.setAttribute('aria-hidden', 'true')
    overlay.className = 'sidebar-active-glide'
    Object.assign(overlay.style, {
      top: `${target.top - frame.top + viewport.scrollTop}px`,
      left: `${target.left - frame.left + viewport.scrollLeft}px`,
      width: `${target.width}px`,
      height: `${target.height}px`,
      borderRadius: style.borderRadius,
      background: paint
    })
    viewport.append(overlay)
    to.setAttribute(TARGET, '')
    const end = (): void => {
      if (running?.overlay === overlay) {
        running = null
      }
      overlay.remove()
      to.removeAttribute(TARGET)
    }
    running = { overlay, end }

    let motion: Animation
    if (glides) {
      const start = inFlight ?? from.getBoundingClientRect()
      // Rows of one size need only the transform, which keeps moving while the new page renders.
      const resizes = start.height !== target.height || start.width !== target.width
      const { left, width, height } = overlay.style
      motion = overlay.animate(
        [
          {
            transform: `translateY(${start.top - target.top}px)`,
            ...(resizes && {
              left: `${start.left - frame.left + viewport.scrollLeft}px`,
              width: `${start.width}px`,
              height: `${start.height}px`
            })
          },
          { transform: 'translateY(0)', ...(resizes && { left, width, height }) }
        ],
        { duration: GLIDE_MS, easing: motionEasing('--ease-out-strong') }
      )
    } else {
      motion = overlay.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: FADE_MS,
        easing: motionEasing('--ease-out')
      })
    }
    playFromFirstFrame(motion).finished.then(end, end)
  }

  const observer = new MutationObserver((records) => {
    let next: HTMLElement | null = null
    for (const { target } of records) {
      if (target instanceof HTMLElement && target !== active && target.matches(ACTIVE)) {
        next = target
      }
    }
    if (next) {
      const from = clearedAt === null || performance.now() - clearedAt < HANDOVER_MS ? active : null
      active = next
      clearedAt = null
      move(from, next)
      remember()
    } else if (active?.matches(ACTIVE)) {
      clearedAt = null
    } else if (active && clearedAt === null) {
      clearedAt = performance.now()
      running?.end()
    }
  })
  observer.observe(viewport, {
    subtree: true,
    attributes: true,
    attributeFilter: ['data-sidebar-active-row', 'data-worktree-card-active']
  })

  let pressed: HTMLElement | null = null
  const release = (): void => {
    pressed?.removeAttribute('data-sidebar-pressed')
    pressed = null
  }
  const press = (event: PointerEvent): void => {
    remember(event)
    release()
    if (event.button !== 0 || !(event.target instanceof Element)) {
      return
    }
    const row = event.target.closest<HTMLElement>(ROW)
    const control = event.target.closest('button, a, input, [role="button"]')
    // Pressing a control inside the row presses that control, not the row.
    if (row && (!control || control === row || control.contains(row))) {
      pressed = row
      row.setAttribute('data-sidebar-pressed', '')
    }
  }
  viewport.addEventListener('pointerdown', press, true)
  window.addEventListener('keydown', rememberBeforeShortcut, true)
  const releases = ['pointerup', 'pointercancel', 'dragstart', 'blur'] as const
  for (const type of releases) {
    window.addEventListener(type, release, true)
  }
  return () => {
    observer.disconnect()
    viewport.removeEventListener('pointerdown', press, true)
    window.removeEventListener('keydown', rememberBeforeShortcut, true)
    for (const type of releases) {
      window.removeEventListener(type, release, true)
    }
    release()
    running?.end()
  }
}
