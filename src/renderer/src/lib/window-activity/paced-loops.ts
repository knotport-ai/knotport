import type React from 'react'
import { OFFSCREEN_ANIMATION_ATTRIBUTE, OFFSCREEN_ROW_ATTRIBUTE } from './offscreen-animation-pause'
import { nextPacedFrame, pacedFrames } from './paced-frames'

// A loop the compositor can't draw (a shimmer in text, parts of an SVG) makes the whole window run its styles, layout
// and paint at the display's full rate, for motion of a pixel or two. These play the same loop at a steady rate.
const LOOPS_PER_SECOND = 30
/** How often to look whether a loop scrolled out of view is back; meanwhile no frame is asked for. */
const HELD_CHECK_MS = 250
const LONGEST_STEP_MS = 100
const HELD = `[${OFFSCREEN_ANIMATION_ATTRIBUTE}],[${OFFSCREEN_ROW_ATTRIBUTE}]`

type Loop = { animation: Animation; target: Element; time: number; lastAt: number | undefined }

const loops = new Set<Loop>()
let waiting = false

function step(at: number): void {
  waiting = false
  let drew = false
  for (const loop of loops) {
    if (loop.target.closest(HELD)) {
      loop.lastAt = undefined
      continue
    }
    drew = true
    if (loop.lastAt !== undefined) {
      // After a pause in frames (a hidden window) the loop goes on from where it was.
      loop.time += Math.min(at - loop.lastAt, LONGEST_STEP_MS)
      loop.animation.currentTime = loop.time
    }
    loop.lastAt = at
  }
  if (loops.size === 0) {
    return
  }
  waiting = true
  if (drew) {
    pacedFrames.request(step, nextPacedFrame(at, LOOPS_PER_SECOND))
  } else {
    setTimeout(() => step(performance.now()), HELD_CHECK_MS)
  }
}

/** On an element whose loops repaint: plays each at the paced rate from its first frame. */
export function handlePacedLoopStart(event: React.AnimationEvent): void {
  const { target, animationName } = event
  if (!(target instanceof Element) || typeof target.getAnimations !== 'function') {
    return
  }
  const animation = target
    .getAnimations()
    .find((each) => 'animationName' in each && each.animationName === animationName)
  if (!animation || animation.effect?.getTiming().iterations !== Infinity) {
    return
  }
  const loop: Loop = {
    animation,
    target,
    time: Number(animation.currentTime ?? 0),
    lastAt: undefined
  }
  animation.pause()
  loops.add(loop)
  // Asking an animation for its state restyles the page, and this comes before the next frame's steps.
  animation.addEventListener('cancel', () => loops.delete(loop), { once: true })
  if (!waiting) {
    waiting = true
    pacedFrames.request(step)
  }
}
