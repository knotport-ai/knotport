// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { joinFrameLoop, type FrameLoopHandle } from './animation-frame-loop'

let queued: FrameRequestCallback[] = []
let now = 0
let intersect: ((changes: { target: Element; isIntersecting: boolean }[]) => void) | null = null
let handles: FrameLoopHandle[] = []

function frame(ms = 16): void {
  now += ms
  const due = queued
  queued = []
  for (const callback of due) {
    callback(now)
  }
}

const join = (
  step: (seconds: number) => boolean
): { element: Element; handle: FrameLoopHandle } => {
  const element = document.createElement('i')
  const handle = joinFrameLoop(element, step)
  handles.push(handle)
  return { element, handle }
}

beforeEach(() => {
  queued = []
  now = 0
  handles = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => queued.push(callback))
  vi.stubGlobal('cancelAnimationFrame', () => {
    queued = []
  })
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: typeof intersect) {
        intersect = callback
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  )
})

afterEach(() => {
  for (const handle of handles) {
    handle.stop()
  }
  vi.unstubAllGlobals()
})

describe('joinFrameLoop', () => {
  it('drives every loader from one animation frame', () => {
    const steps = [vi.fn(() => true), vi.fn(() => true), vi.fn(() => true)]
    steps.forEach(join)
    expect(queued).toHaveLength(1)
    frame()
    frame()
    expect(steps.map((step) => step.mock.calls.length)).toEqual([2, 2, 2])
    expect(queued).toHaveLength(1)
  })

  it('stops once every loader has settled, and starts again when one wakes', () => {
    const step = vi.fn(() => false)
    const { handle } = join(step)
    frame()
    expect(queued).toHaveLength(0)
    handle.wake()
    expect(queued).toHaveLength(1)
  })

  it('stops while off screen and does not leap when it returns', () => {
    const step = vi.fn((_seconds: number) => true)
    const { element } = join(step)
    frame()
    intersect?.([{ target: element, isIntersecting: false }])
    frame()
    expect(queued).toHaveLength(0)
    now += 60_000
    intersect?.([{ target: element, isIntersecting: true }])
    frame()
    expect(step).toHaveBeenCalledTimes(2)
    expect(step.mock.calls[1]![0]).toBeCloseTo(1 / 60, 6)
  })

  it('caps the time a stalled frame moves things by', () => {
    const step = vi.fn((_seconds: number) => true)
    join(step)
    frame()
    frame(5_000)
    expect(step.mock.calls[1]![0]).toBe(0.1)
  })

  it('leaves no frame behind once the last loader goes', () => {
    const { handle } = join(() => true)
    handle.stop()
    expect(queued).toHaveLength(0)
    handle.wake()
    expect(queued).toHaveLength(0)
  })
})
