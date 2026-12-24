// The first snapshot in a session pays once for compiling the painter and setting up its canvases
// (about 25 ms, against 3 ms after). That is paid in idle time, the first time the pointer rests on
// a closable card, so the first close starts as quickly as every later one. Nothing runs after it.
import { snapshotCard } from './card-snapshot'
import { EXIT_ITEM_ATTR } from './exit-reflow'

let armed = false

function onPointerOver(event: PointerEvent): void {
  const target = event.target
  const card =
    target instanceof Element ? target.closest<HTMLElement>(`[${EXIT_ITEM_ATTR}="card"]`) : null
  if (!card) {
    return
  }
  document.removeEventListener('pointerover', onPointerOver, true)
  const warm = (): void => {
    if (!card.isConnected) {
      return
    }
    try {
      snapshotCard(card, window.devicePixelRatio || 1)
    } catch {
      // Warming only: a real close reports its own failure.
    }
  }
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 500 })
  } else {
    window.setTimeout(warm, 0)
  }
}

/** Arms the warm-up once per session. Cheap and idempotent, so every closable list may call it. */
export function armCardExitWarmup(): void {
  if (armed || typeof document === 'undefined') {
    return
  }
  armed = true
  document.addEventListener('pointerover', onPointerOver, { capture: true, passive: true })
}

/** Tests only: arm again in a fresh document. */
export function resetCardExitWarmup(): void {
  document.removeEventListener('pointerover', onPointerOver, true)
  armed = false
}
