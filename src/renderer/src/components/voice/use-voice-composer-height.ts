import { useLayoutEffect, useRef } from 'react'

// The dock and its bottom-pinned transcript share this height. Animate the actual
// space the card occupies, without scaling the text or the device-pixel canvas.
export function useVoiceComposerHeight(voiceActive: boolean | undefined) {
  const card = useRef<HTMLDivElement>(null)
  const height = useRef(0)
  const previous = useRef(voiceActive)
  const running = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const element = card.current
    if (!element || voiceActive === undefined) {
      return
    }
    const changed = previous.current !== voiceActive
    previous.current = voiceActive
    const from = running.current ? element.getBoundingClientRect().height : height.current
    running.current?.cancel()
    running.current = null
    const to = element.getBoundingClientRect().height
    height.current = to

    if (
      changed &&
      from > 0 &&
      to > 0 &&
      typeof element.animate === 'function' &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      element.dataset.composerVoiceMoving = ''
      const animation = element.animate([{ height: `${from}px` }, { height: `${to}px` }], {
        duration: 260,
        easing: 'cubic-bezier(0.33, 0, 0.4, 1)',
        fill: 'both'
      })
      running.current = animation
      animation.onfinish = () => {
        if (running.current === animation) {
          running.current = null
          animation.cancel()
          delete element.dataset.composerVoiceMoving
          height.current = element.getBoundingClientRect().height
        }
      }
    }

    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => {
      if (!running.current) {
        height.current = element.getBoundingClientRect().height
      }
    })
    observer.observe(element)
    // The next layout effect measures an interrupted animation before cancelling it.
    return () => observer.disconnect()
  }, [voiceActive])

  useLayoutEffect(() => () => running.current?.cancel(), [])
  return card
}
