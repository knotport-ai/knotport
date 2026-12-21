import type { RefObject } from 'react'

export function scrollEnd(element: Element): number {
  return Math.max(0, element.scrollHeight - element.clientHeight)
}

function scrollDirection(key: string, shift: boolean): number {
  switch (key) {
    case 'ArrowUp':
    case 'PageUp':
    case 'Home':
      return -1
    case 'ArrowDown':
    case 'PageDown':
    case 'End':
      return 1
    case ' ':
      return shift ? -1 : 1
    default:
      return 0
  }
}

function reachesViewport(target: EventTarget | null, viewport: HTMLElement, direction: number) {
  for (
    let node = target instanceof Element ? target : null;
    node && node !== viewport;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node)
    if (
      scrollEnd(node) > 0 &&
      /^(auto|scroll)$/.test(style.overflowY) &&
      ((direction < 0 ? node.scrollTop > 0 : node.scrollTop < scrollEnd(node)) ||
        /^(contain|none)$/.test(style.overscrollBehaviorY))
    ) {
      return false
    }
  }
  return true
}

/** A scroll event has no source. Require a preceding gesture and matching physical movement. */
export function bindScrollIntent(
  viewport: HTMLElement,
  pending: RefObject<boolean>,
  moved: () => void,
  scrollByReader: (delta: number) => void,
  sync: () => void,
  align: () => void,
  isProgrammaticScroll: (event: Event) => boolean
) {
  const input = new AbortController()
  let gesture: { direction: number; top: number; end: number; height: number } | null = null
  let touchY: number | undefined
  let dragging = false
  let expiry: number | null = null
  const clear = () => {
    pending.current = false
    gesture = null
    if (expiry !== null) {
      cancelAnimationFrame(expiry)
      expiry = null
    }
  }
  const arm = (direction: number, persistent = false) => {
    clear()
    gesture = {
      direction,
      top: viewport.scrollTop,
      end: scrollEnd(viewport),
      height: viewport.clientHeight
    }
    pending.current = direction <= 0
    if (!persistent) {
      expiry = requestAnimationFrame(() => {
        // Compositor scrolling may reach the main thread a frame after input.
        expiry = requestAnimationFrame(() => {
          clear()
          align()
        })
      })
    }
  }
  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void
  ) => viewport.addEventListener(type, handler, { passive: true, signal: input.signal })

  // These gestures can be applied synchronously. Native scroll events can be delayed across layout
  // commits, which would otherwise obscure whether the gesture or the layout moved the viewport.
  const listenerOptions = { signal: input.signal }
  viewport.addEventListener(
    'wheel',
    (event) => {
      const direction = Math.sign(event.deltaY)
      if (
        direction &&
        !event.ctrlKey &&
        !event.defaultPrevented &&
        event.cancelable &&
        Math.abs(event.deltaY) >= Math.abs(event.deltaX) &&
        reachesViewport(event.target, viewport, direction) &&
        (direction < 0 ? viewport.scrollTop > 0 : viewport.scrollTop < scrollEnd(viewport))
      ) {
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1
        clear()
        event.preventDefault()
        scrollByReader(event.deltaY * scale)
      }
    },
    { ...listenerOptions, passive: false }
  )
  viewport.addEventListener(
    'keydown',
    (event) => {
      const direction = scrollDirection(event.key, event.shiftKey)
      const target = event.target
      const usesKeys =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [role="menu"], [role="listbox"]') ||
          (event.key === ' ' && target.closest('button, summary, [role="button"]')))
      if (
        !direction ||
        usesKeys ||
        !reachesViewport(target, viewport, direction) ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      ) {
        return
      }
      const distance =
        event.key === 'Home' || event.key === 'End'
          ? scrollEnd(viewport)
          : event.key.startsWith('Arrow')
            ? 40
            : viewport.clientHeight * 0.875
      clear()
      event.preventDefault()
      scrollByReader(direction * distance)
    },
    listenerOptions
  )
  listen('touchstart', (event) => {
    touchY = event.touches[0]?.clientY
  })
  listen('touchmove', (event) => {
    const next = event.touches[0]?.clientY
    if (next !== undefined && touchY !== undefined) {
      const direction = Math.sign(touchY - next)
      if (direction && reachesViewport(event.target, viewport, direction)) {
        arm(direction)
      }
    }
    touchY = next
  })
  listen('pointerdown', (event) => {
    // Classic scrollbars consume the click outside the client box. Overlay scrollbars sit at its edge.
    const rect = viewport.getBoundingClientRect()
    const x = event.clientX - rect.left
    const inGutter = x < viewport.clientLeft || x >= viewport.clientLeft + viewport.clientWidth
    if (
      event.pointerType !== 'touch' &&
      event.target === viewport &&
      scrollEnd(viewport) > 0 &&
      (inGutter || x >= rect.width - 12)
    ) {
      dragging = true
      arm(0, true)
    }
  })
  const release = () => {
    if (dragging) {
      dragging = false
      clear()
    }
  }
  viewport.ownerDocument.addEventListener('pointerup', release, { signal: input.signal })
  viewport.ownerDocument.addEventListener('pointercancel', release, { signal: input.signal })
  listen('scrollend', clear)
  listen('scroll', (event) => {
    if (!isProgrammaticScroll(event) && gesture) {
      const top = viewport.scrollTop
      const end = scrollEnd(viewport)
      const direction = Math.sign(top - gesture.top)
      // A viewport resize or a shrinking range can clamp the old offset.
      const clamped = end < gesture.end && Math.abs(top - Math.min(gesture.top, end)) <= 0.5
      if (
        direction &&
        (direction === gesture.direction || gesture.direction === 0) &&
        viewport.clientHeight === gesture.height &&
        !clamped
      ) {
        moved()
        if (!dragging && gesture) {
          gesture.top = top
        }
      }
      if (dragging) {
        arm(0, true)
      }
    }
    sync()
  })
  return {
    clear,
    disconnect: () => {
      clear()
      input.abort()
    }
  }
}
