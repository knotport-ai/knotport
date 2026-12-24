import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { bindScrollIntent, scrollEnd } from './scroll-follow-input'

export const SCROLL_FOLLOW_THRESHOLD_PX = 4
export { scrollEnd }

type ScrollFollowOptions = {
  scrollRef: RefObject<HTMLElement | null>
  contentRef?: RefObject<HTMLElement | null>
  threadKey?: string
  active?: boolean
  initiallyFollowing?: boolean
  followingRef?: RefObject<boolean>
  onChange?: (following: boolean) => void
  /** A virtualizer can own the write while the controller owns the decision and its timing. */
  alignEnd?: () => void
  /** The caller handles navigation and input from additional surfaces, such as an embedded tool. */
  managedInput?: boolean
  isProgrammaticScroll?: (event: Event, viewport: HTMLElement) => boolean
  /** Allow a surface to maintain a separate reader anchor or defer a pending navigation. */
  beforeAlign?: () => boolean
  /** Blank space the caller reserves below the content, which Jump to latest must not count. */
  endRoom?: () => number
  onLayout?: () => void
  /** A hidden/revealed virtualized surface may need to restore its offset before committing. */
  alignOnCommit?: boolean
}

/** Reports a new size of the viewport, its content or the content's frame. Returns the way to stop. */
function watchSizes(viewport: HTMLElement, content: Element | null, changed: () => void) {
  if (typeof ResizeObserver === 'undefined') {
    return () => {}
  }
  const observer = new ResizeObserver(changed)
  observer.observe(viewport)
  if (content && content !== viewport) {
    observer.observe(content, { box: 'border-box' })
    const frame = content.parentElement
    if (frame && frame !== viewport) {
      observer.observe(frame, { box: 'border-box' })
    }
  }
  return () => observer.disconnect()
}

export function useScrollFollow(options: ScrollFollowOptions) {
  const localFollow = useRef(options.initiallyFollowing ?? true)
  const followingRef = options.followingRef ?? localFollow
  const committed = useRef(options)
  const [showJump, setShowJump] = useState(false)
  const shown = useRef(false)
  const reported = useRef(true)
  const frame = useRef<number | null>(null)
  const settling = useRef<number | null>(null)
  const pendingInput = useRef(false)
  const clearInput = useRef<() => void>(() => {})
  const binding = useRef<{
    viewport: HTMLElement | null
    content: Element | null
    disconnect: () => void
  } | null>(null)
  const previousKey = useRef(options.threadKey)

  const sync = useCallback(() => {
    const { scrollRef, active = true, onChange, endRoom } = committed.current
    if (reported.current !== followingRef.current) {
      reported.current = followingRef.current
      onChange?.(followingRef.current)
    }
    const viewport = scrollRef.current
    const next =
      active &&
      !followingRef.current &&
      viewport !== null &&
      viewport.clientHeight > 0 &&
      // Reserved room can also leave the reader below the content end.
      Math.abs(scrollEnd(viewport) - (endRoom?.() ?? 0) - viewport.scrollTop) >
        SCROLL_FOLLOW_THRESHOLD_PX
    if (shown.current !== next) {
      shown.current = next
      setShowJump(next)
    }
  }, [followingRef])

  const align = useCallback(() => {
    const { scrollRef, active = true, alignEnd, beforeAlign } = committed.current
    const viewport = scrollRef.current
    if (!active || !viewport || viewport.clientHeight <= 0 || viewport.clientWidth <= 0) {
      return
    }
    if (!beforeAlign?.() && followingRef.current && !pendingInput.current) {
      const end = scrollEnd(viewport)
      if (Math.abs(viewport.scrollTop - end) > 0.5) {
        if (alignEnd) {
          alignEnd()
        } else {
          viewport.scrollTop = end
        }
      }
    }
    sync()
  }, [followingRef, sync])

  const schedule = useCallback(() => {
    if (frame.current === null) {
      frame.current = requestAnimationFrame(() => {
        frame.current = null
        align()
      })
    }
  }, [align])

  // A second look once the next frame is laid out and drawn. In the frame itself, before its layout, every read here
  // would lay the page out an extra time; a real change of size is aligned by the observer before it paints anyway.
  const settle = useCallback(() => {
    if (settling.current === null) {
      const channel = new MessageChannel()
      settling.current = requestAnimationFrame(() => channel.port2.postMessage(null))
      channel.port1.addEventListener(
        'message',
        () => {
          channel.port1.close()
          if (settling.current !== null) {
            settling.current = null
            align()
          }
        },
        { once: true }
      )
      channel.port1.start()
    }
  }, [align])

  const resumeAfterCommit = useCallback(() => {
    clearInput.current()
    followingRef.current = true
    sync()
    schedule()
  }, [followingRef, schedule, sync])

  const resume = useCallback(() => {
    resumeAfterCommit()
    align()
  }, [align, resumeAfterCommit])

  const pause = useCallback(() => {
    followingRef.current = false
    sync()
  }, [followingRef, sync])

  const readerMoved = useCallback(
    (allowDetach = true) => {
      const { scrollRef } = committed.current
      const viewport = scrollRef.current
      if (!viewport) {
        return false
      }
      const nearEnd = scrollEnd(viewport) - viewport.scrollTop <= SCROLL_FOLLOW_THRESHOLD_PX
      if (nearEnd) {
        resume()
      } else if (allowDetach) {
        pause()
      }
      return nearEnd
    },
    [pause, resume]
  )

  const scrollByReader = useCallback(
    (delta: number) => {
      const viewport = committed.current.scrollRef.current
      if (viewport) {
        const previous = viewport.scrollTop
        viewport.scrollTop += delta
        if (viewport.scrollTop !== previous) {
          readerMoved()
        }
      }
    },
    [readerMoved]
  )

  useLayoutEffect(() => {
    committed.current = options
    if (previousKey.current !== options.threadKey) {
      previousKey.current = options.threadKey
      clearInput.current()
      followingRef.current = options.initiallyFollowing ?? true
    }

    const viewport = options.scrollRef.current
    const content = options.contentRef?.current ?? viewport?.firstElementChild ?? null
    if (binding.current?.viewport !== viewport || binding.current?.content !== content) {
      binding.current?.disconnect()
      if (viewport) {
        const input = options.managedInput
          ? undefined
          : bindScrollIntent(
              viewport,
              pendingInput,
              readerMoved,
              scrollByReader,
              sync,
              align,
              (event) => committed.current.isProgrammaticScroll?.(event, viewport) ?? false
            )
        clearInput.current = input?.clear ?? (() => {})
        const stopWatching = watchSizes(viewport, content, () => {
          committed.current.onLayout?.()
          // ResizeObserver runs before paint. Align now and reconcile any virtual row measurements.
          align()
          settle()
        })
        binding.current = {
          viewport,
          content,
          disconnect: () => {
            input?.disconnect()
            stopWatching()
          }
        }
      } else {
        binding.current = null
      }
    }
    if (options.alignOnCommit !== false) {
      align()
    }
  })

  useLayoutEffect(
    () => () => {
      binding.current?.disconnect()
      binding.current = null
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current)
        frame.current = null
      }
      if (settling.current !== null) {
        cancelAnimationFrame(settling.current)
        settling.current = null
      }
    },
    []
  )

  return { showJump, align, resume, resumeAfterCommit, pause, sync, readerMoved, scrollByReader }
}
