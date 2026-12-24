import { act } from '@testing-library/react'
import { vi } from 'vitest'

export type TimelineFrames = {
  /** Frames asked for and not run yet. */
  pending: () => number
  /** Runs one frame, 16ms later. */
  step: () => void
  /** Runs frames until none is asked for; returns how many ran. */
  settle: () => number
  advance: (ms: number) => void
}

/** Drives animation frames and the clock by hand. Undone by `vi.restoreAllMocks`. */
export function fakeTimelineFrames(): TimelineFrames {
  let now = 1000
  let nextId = 1
  const queue = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((callback) => {
    queue.set(nextId, callback)
    return nextId++
  })
  vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation((id) => {
    queue.delete(id)
  })
  const step = (): void => {
    now += 16
    const due = [...queue.values()]
    queue.clear()
    act(() => {
      for (const callback of due) {
        callback(now)
      }
    })
  }
  return {
    pending: () => queue.size,
    step,
    settle: () => {
      let ran = 0
      while (queue.size > 0) {
        step()
        ran += 1
        if (ran > 600) {
          throw new Error('The drum never came to rest')
        }
      }
      return ran
    },
    advance: (ms) => {
      now += ms
    }
  }
}
