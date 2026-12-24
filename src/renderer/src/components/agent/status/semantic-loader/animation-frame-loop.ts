import { nextPacedFrame, pacedFrames } from '@/lib/window-activity/paced-frames'

/** Advances by the seconds since its last frame and returns whether it needs another. */
export type FrameStep = (seconds: number) => boolean

export type FrameLoopHandle = {
  /** Ask for frames again after a step returned false. */
  wake: () => void
  stop: () => void
}

type Entry = {
  step: FrameStep
  perSecond: number
  awake: boolean
  onScreen: boolean
  lastAt: number | null
}

/** Enough for motion that follows the layout; slower figures ask for fewer. */
const FRAMES_PER_SECOND = 60

/** A frame after a stall moves things on by this much at most, so nothing leaps. */
const LONGEST_FRAME_SECONDS = 0.1

const entries = new Set<Entry>()
const entryByElement = new Map<Element, Entry>()
let frame: number | null = null
let observer: IntersectionObserver | null = null

const needsFrame = (entry: Entry): boolean => entry.awake && entry.onScreen
/** The earliest frame an entry may draw in; one that is starting may draw in the next. */
const drawsFrom = (entry: Entry): number =>
  entry.lastAt === null ? -Infinity : nextPacedFrame(entry.lastAt, entry.perSecond)

function run(now: number): void {
  frame = null
  for (const entry of entries) {
    if (!needsFrame(entry)) {
      entry.lastAt = null
      continue
    }
    if (drawsFrom(entry) > now + 1) {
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
  let from = Infinity
  for (const entry of entries) {
    if (needsFrame(entry)) {
      from = Math.min(from, drawsFrom(entry))
    } else {
      // Its next frame starts afresh, however long it was away.
      entry.lastAt = null
    }
  }
  if (from < Infinity) {
    frame = pacedFrames.request(run, from)
  }
}

/** Asks again, in case an entry that just woke can draw before the frame already asked for. */
function reschedule(): void {
  if (frame !== null) {
    pacedFrames.cancel(frame)
    frame = null
  }
  schedule()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') {
    if (frame !== null) {
      pacedFrames.cancel(frame)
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
    reschedule()
  })
  entryByElement.set(element, entry)
  observer.observe(element)
}

/** Every animation here shares the window's paced frames, which stop when none is on screen and moving. */
export function joinFrameLoop(
  element: Element,
  step: FrameStep,
  perSecond = FRAMES_PER_SECOND
): FrameLoopHandle {
  const entry: Entry = { step, perSecond, awake: true, onScreen: true, lastAt: null }
  if (entries.size === 0) {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  entries.add(entry)
  watchElement(element, entry)
  reschedule()
  return {
    wake: () => {
      entry.awake = entries.has(entry)
      reschedule()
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
        pacedFrames.cancel(frame)
        frame = null
      }
    }
  }
}
