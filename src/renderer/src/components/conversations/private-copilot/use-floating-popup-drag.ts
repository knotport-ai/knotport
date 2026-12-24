// Bounded header-drag and Escape-to-collapse behavior for the floating Your Copilot popup.
import { useCallback, useEffect, useRef, useState } from 'react'

export type PopupOffset = { x: number; y: number }

export type RectBox = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

const INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, [role="button"]'

/**
 * Clamps a candidate translate offset so the popup stays inside `container` with `margin` padding.
 */
export function clampPopupDragOffset(
  candidate: PopupOffset,
  baseRect: RectBox,
  container: RectBox,
  margin = 8
): PopupOffset {
  const minX = container.left + margin - baseRect.left
  const maxX = Math.max(minX, container.right - margin - baseRect.right)
  const minY = container.top + margin - baseRect.top
  const maxY = Math.max(minY, container.bottom - margin - baseRect.bottom)
  return {
    x: Math.round(Math.min(maxX, Math.max(minX, candidate.x))),
    y: Math.round(Math.min(maxY, Math.max(minY, candidate.y)))
  }
}

type DragSession = {
  pointerId: number
  startClientX: number
  startClientY: number
  startOffset: PopupOffset
  baseRect: RectBox
  containerRect: RectBox
}

export function useFloatingPopupDrag({ open, onEscape }: { open: boolean; onEscape?: () => void }) {
  const popupRef = useRef<HTMLElement | null>(null)
  const dragRef = useRef<DragSession | null>(null)
  const [offset, setOffset] = useState<PopupOffset>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    if (!open || !onEscape) {
      return undefined
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault()
        onEscape()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onEscape])

  const onHeaderPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) {
        return
      }
      if (event.target instanceof Element && event.target.closest(INTERACTIVE_SELECTOR)) {
        return
      }
      const popup = popupRef.current
      if (!popup) {
        return
      }
      const parent =
        popup.offsetParent instanceof HTMLElement ? popup.offsetParent : popup.parentElement
      const rect = popup.getBoundingClientRect()
      const containerRect: RectBox = parent
        ? parent.getBoundingClientRect()
        : {
            left: 0,
            top: 0,
            right: window.innerWidth,
            bottom: window.innerHeight,
            width: window.innerWidth,
            height: window.innerHeight
          }
      const baseRect: RectBox = {
        left: rect.left - offset.x,
        top: rect.top - offset.y,
        right: rect.right - offset.x,
        bottom: rect.bottom - offset.y,
        width: rect.width,
        height: rect.height
      }
      dragRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startOffset: offset,
        baseRect,
        containerRect
      }
      event.currentTarget.setPointerCapture?.(event.pointerId)
      setDragging(true)
    },
    [offset]
  )

  const onHeaderPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) {
      return
    }
    const candidate: PopupOffset = {
      x: session.startOffset.x + (event.clientX - session.startClientX),
      y: session.startOffset.y + (event.clientY - session.startClientY)
    }
    setOffset(clampPopupDragOffset(candidate, session.baseRect, session.containerRect))
  }, [])

  const endDrag = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const session = dragRef.current
    if (!session || session.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    setDragging(false)
  }, [])

  return {
    popupRef,
    offset,
    dragging,
    dragHeaderProps: {
      onPointerDown: onHeaderPointerDown,
      onPointerMove: onHeaderPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag
    }
  }
}
