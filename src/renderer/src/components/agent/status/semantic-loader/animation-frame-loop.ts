/** Advances by the seconds since its last frame and returns whether it needs another. */
export type FrameStep = (seconds: number) => boolean

export type FrameLoopHandle = {
  /** Ask for frames again after a step returned false. */
  wake: () => void
  stop: () => void
}

type Entry = { step: FrameStep; awake: boolean; onScreen: boolean; lastAt: number | null }

/** A frame after a stall moves things on by this much at most, so nothing leaps. */
const LONGEST_FRAME_SECONDS = 0.1

const entries = new Set<Entry>()
const entryByElement = new Map<Element, Entry>()
let frame: number | null = null
let observer: IntersectionObserver | null = null

const needsFrame = (entry: Entry): boolean => entry.awake && entry.onScreen

function run(now: number): void {
  frame = null
  for (const entry of entries) {
    if (!needsFrame(entry)) {
      entry.lastAt = null
      continue
    }
    const seconds =
      entry.lastAt === null ? 1 / 60 : Math.min(LONGEST_FRAME_SECONDS, (now - entry.lastAt) / 1000)
    entry.lastAt = now
    entry.awake = entry.step(Math.max(0, seconds))
    if (!entry.awake) {
      entry.lastAt = null
    }
  }
  schedule()
}

function schedule(): void {
  if (frame !== null || document.visibilityState === 'hidden') {
    return
  }
  for (const entry of entries) {
    if (needsFrame(entry)) {
      frame = requestAnimationFrame(run)
      return
    }
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
    for (const entry of entries) {
      entry.lastAt = null
    }
    return
  }
  schedule()
}

function watchElement(element: Element, entry: Entry): void {
  if (typeof IntersectionObserver !== 'function') {
    return
  }
  observer ??= new IntersectionObserver((changes) => {
    for (const change of changes) {
      const watched = entryByElement.get(change.target)
      if (watched) {
        watched.onScreen = change.isIntersecting
      }
    }
    schedule()
  })
  entryByElement.set(element, entry)
  observer.observe(element)
}

/** Every animation here shares one requestAnimationFrame, which stops when none is on screen and moving. */
export function joinFrameLoop(element: Element, step: FrameStep): FrameLoopHandle {
  const entry: Entry = { step, awake: true, onScreen: true, lastAt: null }
  if (entries.size === 0) {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  entries.add(entry)
  watchElement(element, entry)
  schedule()
  return {
    wake: () => {
      entry.awake = entries.has(entry)
      schedule()
    },
    stop: () => {
      entries.delete(entry)
      if (entryByElement.get(element) === entry) {
        entryByElement.delete(element)
        observer?.unobserve(element)
      }
      if (entries.size > 0) {
        return
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
      observer?.disconnect()
      observer = null
      if (frame !== null) {
        cancelAnimationFrame(frame)
        frame = null
      }
    }
  }
}
