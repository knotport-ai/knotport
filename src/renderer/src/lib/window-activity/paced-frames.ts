/** Runs a step in the first animation frame at or after its time, whatever the display's rate. */
export type PacedFrameStep = (at: number) => void

/** Frames land a little early or late; a step asked for this much before its frame still gets it. */
const EARLY_MS = 6

/** No rate asks for a longer wait; one this long means the clock was set back. */
const LONGEST_WAIT_MS = 50

/** When a step that ran in the frame at `at` may run again to keep `perSecond`. Steps of one rate land together, and
 *  on the frames of any faster one, so slow drawing adds no frames to fast drawing. */
export function nextPacedFrame(at: number, perSecond: number): number {
  const every = 1000 / perSecond
  return (Math.round(at / every) + 1) * every - EARLY_MS
}

type Waiting = { step: PacedFrameStep; from: number }

function createPacedFrames() {
  const waiting = new Map<number, Waiting>()
  let nextId = 0
  let frame: number | undefined
  let sleep: ReturnType<typeof setTimeout> | undefined
  const disarm = (): void => {
    if (frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
    clearTimeout(sleep)
    sleep = undefined
  }
  // Asking for a frame wakes the renderer at the display's full rate, so the time until a step is due is slept through.
  const arm = (): void => {
    if (frame !== undefined || waiting.size === 0) {
      return
    }
    clearTimeout(sleep)
    sleep = undefined
    let from = Infinity
    for (const each of waiting.values()) {
      from = Math.min(from, each.from)
    }
    const wait = from - performance.now()
    if (wait > 0 && wait < LONGEST_WAIT_MS) {
      sleep = setTimeout(() => {
        sleep = undefined
        frame ??= requestAnimationFrame(run)
      }, wait)
      return
    }
    frame = requestAnimationFrame(run)
  }
  const run = (at: number): void => {
    frame = undefined
    const due = [...waiting].filter(([, { from }]) => from <= at + 1 || from > at + LONGEST_WAIT_MS)
    for (const [id, { step }] of due) {
      // A step can cancel one that comes after it.
      if (waiting.delete(id)) {
        step(at)
      }
    }
    arm()
  }
  return {
    /** Each request runs once. With none waiting, no frame is asked for. */
    request(step: PacedFrameStep, from = -Infinity): number {
      waiting.set(++nextId, { step, from })
      arm()
      return nextId
    },
    cancel(id: number): void {
      if (waiting.delete(id) && waiting.size === 0) {
        disarm()
      }
    }
  }
}

/** The one frame clock for the window's timed drawing. */
export const pacedFrames = createPacedFrames()
