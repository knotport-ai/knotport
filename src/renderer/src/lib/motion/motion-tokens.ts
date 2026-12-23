// Reads the CSS motion tokens for animations that have to be started from script.

export function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const EASING_FALLBACKS = {
  '--ease-out': 'cubic-bezier(0, 0, 0.58, 1)',
  '--ease-out-strong': 'cubic-bezier(0.22, 1, 0.36, 1)',
  '--ease-in': 'cubic-bezier(0.42, 0, 1, 1)'
} as const

/** Web Animations cannot resolve `var()`, so hand them the token's value. */
export function motionEasing(token: keyof typeof EASING_FALLBACKS): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue(token).trim() ||
    EASING_FALLBACKS[token]
  )
}

/** Holds an animation on its first keyframe until that frame has been painted. Selecting a row or
 *  sending a message also renders new content, and that work would otherwise use up the motion unseen. */
export function playFromFirstFrame(animation: Animation): Animation {
  animation.pause()
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      // One that was cancelled or finished in the meantime stays that way.
      if (animation.playState === 'paused') {
        animation.play()
      }
    })
  )
  return animation
}
