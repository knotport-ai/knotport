import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export type TrackpadScrollPhase = 'begin' | 'lift' | 'cancel'
/** `ageMs`: how long ago AppKit saw the event, by the event's own timestamp. */
type PhaseListener = (phase: TrackpadScrollPhase, windowNumber: number, ageMs: number) => void
type PhaseAddon = { start: (callback: PhaseListener) => boolean; stop: () => void }

const requireNative = createRequire(import.meta.url)
const listeners = new Set<PhaseListener>()
let addon: PhaseAddon | null | undefined
let generation = 0

function isPhaseAddon(value: unknown): value is PhaseAddon {
  return (
    typeof value === 'object' &&
    value !== null &&
    'start' in value &&
    typeof value.start === 'function' &&
    'stop' in value &&
    typeof value.stop === 'function'
  )
}

function loadAddon(): PhaseAddon | null {
  if (addon !== undefined) {
    return addon
  }
  addon = null
  try {
    const loaded: unknown = requireNative(
      join(
        app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'out/native'),
        'knotport_history_swipe.node'
      )
    )
    if (isPhaseAddon(loaded)) {
      addon = loaded
    }
  } catch (error) {
    console.warn('[history-swipe] Trackpad phase monitor unavailable:', error)
  }
  return addon
}

function dispatch(phase: TrackpadScrollPhase, windowNumber: number, ageMs: number): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener(phase, windowNumber, ageMs)
    } catch (error) {
      console.error('[history-swipe] Trackpad phase listener failed:', error)
    }
  }
}

/**
 * Finger down/lift for trackpad scrolls on macOS, or null where that is unavailable.
 * The AppKit monitor runs only while someone listens.
 */
export function subscribeTrackpadScrollPhases(listener: PhaseListener): (() => void) | null {
  if (process.platform !== 'darwin') {
    return null
  }
  const native = loadAddon()
  if (!native) {
    return null
  }
  listeners.add(listener)
  if (listeners.size === 1) {
    // AppKit can still have callbacks queued after the previous monitor stopped.
    const activeGeneration = ++generation
    if (
      !native.start((phase, windowNumber, ageMs) => {
        if (generation === activeGeneration) {
          dispatch(phase, windowNumber, ageMs)
        }
      })
    ) {
      listeners.delete(listener)
      return null
    }
  }
  return () => {
    if (listeners.delete(listener) && listeners.size === 0) {
      generation++
      native.stop()
    }
  }
}
