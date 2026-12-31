import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/lib/motion/motion-tokens'
import {
  effortPointerTarget,
  effortSliderSettled,
  effortSliderShape,
  kickEffortReadout,
  restingEffortSlider,
  stepEffortSlider,
  trackEffortPointer
} from './effort-slider-spring'

/** The first and last stops sit this far inside the track's ends, in px. */
export const EFFORT_STOP_INSET = 9

type Parts = {
  /** As wide as the run of stops, so a percentage of it is a place on the track. */
  carrier: HTMLElement
  thumb: HTMLElement
  fill: HTMLElement
  track: HTMLElement
  readout: HTMLElement
}

function createEffortSliderMotion() {
  let state = restingEffortSlider(0)
  let parts: Partial<Parts> = {}
  let frame: number | null = null
  let last = 0
  let stop = 0
  let count = 0
  let moved = 0

  const paint = (): void => {
    const shape = effortSliderShape(state)
    const percent = (shape.position * 100).toFixed(3)
    parts.carrier?.style.setProperty('transform', `translate3d(${percent}%, 0, 0)`)
    parts.thumb?.style.setProperty(
      'transform',
      `scale(${shape.thumbX.toFixed(3)}, ${shape.thumbY.toFixed(3)})`
    )
    const rest = ((1 - shape.position) * 100).toFixed(3)
    const inset = ((2 * shape.position - 1) * EFFORT_STOP_INSET).toFixed(2)
    parts.fill?.style.setProperty(
      'clip-path',
      `inset(0 calc(${rest}% + ${inset}px) 0 0 round 99px)`
    )
    parts.track?.style.setProperty(
      'transform',
      `scale(${shape.trackX.toFixed(4)}, ${shape.trackY.toFixed(3)})`
    )
    parts.readout?.style.setProperty('transform', `scale(${shape.readout.toFixed(3)})`)
  }
  const halt = (): void => {
    if (frame !== null) {
      cancelAnimationFrame(frame)
      frame = null
    }
  }
  const snap = (position: number): void => {
    halt()
    state = { ...restingEffortSlider(position), held: state.held, tracking: state.tracking }
    paint()
  }
  const reach = (next: number): void => {
    if (next !== stop) {
      stop = next
      kickEffortReadout(state)
    }
  }
  const tick = (now: number): void => {
    stepEffortSlider(state, (now - last) / 1000)
    last = now
    if (effortSliderSettled(state)) {
      snap(state.target)
      return
    }
    paint()
    frame = requestAnimationFrame(tick)
  }
  const run = (): void => {
    if (frame === null) {
      last = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  return {
    attach: (next: Partial<Parts>): void => {
      parts = next
    },
    halt,
    snap: (index: number, stops: number): void => {
      stop = index
      count = stops
      snap(index / Math.max(1, stops - 1))
    },
    /** Springs to a stop. With reduced motion it is simply there. */
    settle: (index: number): void => {
      const target = index / Math.max(1, count - 1)
      if (state.held || (state.target === target && frame !== null)) {
        return
      }
      reach(index)
      if (state.target === target && effortSliderSettled(state)) {
        return
      }
      state.target = target
      if (prefersReducedMotion()) {
        snap(target)
      } else {
        run()
      }
    },
    /** Presses at a point of the track: the thumb springs there until the pointer moves. */
    press: (ratio: number, index: number): void => {
      state.held = true
      reach(index)
      if (prefersReducedMotion()) {
        snap(Math.min(1, Math.max(0, ratio)))
        return
      }
      state.target = effortPointerTarget(ratio)
      moved = performance.now()
      run()
    },
    /** Draws the thumb under the pointer now, not on a later frame. */
    follow: (ratio: number, index: number): void => {
      reach(index)
      if (prefersReducedMotion()) {
        snap(Math.min(1, Math.max(0, ratio)))
        return
      }
      const now = performance.now()
      trackEffortPointer(state, ratio, (now - moved) / 1000)
      moved = now
      paint()
      run()
    },
    release: (): void => {
      state.held = false
      state.tracking = false
    }
  }
}

/**
 * Drives the slider's parts directly: from the pointer while it moves and from the animation frame
 * otherwise, so a drag re-renders React only when it crosses a stop. `stopsKey` names the set of stops: another model's levels are drawn in place, unanimated.
 */
export function useEffortSliderMotion(index: number, count: number, stopsKey: string) {
  const [motion] = useState(createEffortSliderMotion)
  const carrier = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLSpanElement>(null)
  const drawnStops = useRef<string | null>(null)
  // Every render: a drag that ends on a refused level has to spring back to an unchanged one.
  useLayoutEffect(() => {
    motion.attach({
      carrier: carrier.current ?? undefined,
      thumb: thumb.current ?? undefined,
      fill: fill.current ?? undefined,
      track: track.current ?? undefined,
      readout: readout.current ?? undefined
    })
    if (drawnStops.current !== stopsKey) {
      drawnStops.current = stopsKey
      motion.snap(index, count)
    } else {
      motion.settle(index)
    }
  })
  useEffect(() => motion.halt, [motion])
  return { motion, carrier, thumb, fill, track, readout }
}
